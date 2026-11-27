use super::*;
use crate::runtime::constants::ATOMIC_FILE_SEQUENCE;
use std::sync::atomic::Ordering;
use serde_json::Value;
use std::path::PathBuf;

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let sequence = ATOMIC_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let home = std::env::temp_dir().join(format!(
            "ageneat-presets-{}-{}-{sequence}",
            std::process::id(),
            chrono::Utc::now().timestamp_micros()
        ));
        fn copy(source: &Path, target: &Path) {
            fs::create_dir_all(target).unwrap();
            for item in fs::read_dir(source).unwrap() {
                let item = item.unwrap();
                if item.file_type().unwrap().is_dir() {
                    copy(&item.path(), &target.join(item.file_name()));
                } else {
                    fs::copy(item.path(), target.join(item.file_name())).unwrap();
                }
            }
        }
        copy(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures/preset-library"),
            &home.join(".ageneat/library"),
        );
        Self(home)
    }
    fn read(&self, relative: &str) -> String {
        fs::read_to_string(self.0.join(".ageneat/library").join(relative)).unwrap()
    }
    fn write(&self, relative: &str, text: &str) {
        let path = if relative == JOURNAL_PATH { crate::runtime::filesystem::operation_temp_path(&self.0, relative).unwrap() } else { self.0.join(".ageneat/library").join(relative) };
        fs::write(path, text).unwrap()
    }
    fn request(&self) -> SavePresetRequest {
        let mut preset: PresetDefinition =
            serde_json::from_str(&self.read("presets/code-review.json")).unwrap();
        preset.resource_id = "preset/new-preset".to_owned();
        preset.name = "New Preset".to_owned();
        SavePresetRequest {
            preset,
            expected_checksum: None,
        }
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn reads_two_test_presets_and_creates_then_updates_only_library() {
    let fixture = Fixture::new();
    assert_eq!(
        read_library_at_home(&fixture.0)
            .unwrap()
            .resources
            .iter()
            .filter(|r| r.kind == "preset")
            .count(),
        2
    );
    let original_registry = fixture.read("registry.json");
    let mut request = fixture.request();
    let created = save_preset_at_home(&fixture.0, &request).unwrap();
    assert_eq!(created.preset.unwrap().name, "New Preset");
    request.expected_checksum = created.checksum;
    request.preset.resources.truncate(1);
    let updated = save_preset_at_home(&fixture.0, &request).unwrap();
    assert_eq!(fixture.read("registry.json"), original_registry);
    assert_ne!(updated.checksum, request.expected_checksum);
    assert_eq!(updated.preset.unwrap().resources.len(), 1);
    assert!(!fixture.0.join(".claude").exists());
    assert!(!fixture
        .0
        .join(".ageneat/tmp/preset-write.json")
        .exists());
    assert!(!fixture.0.join(".ageneat/library/preset-backups").exists());
}

#[test]
fn rejects_duplicates_stale_updates_and_invalid_references_without_writes() {
    let fixture = Fixture::new();
    let mut request = fixture.request();
    let created = save_preset_at_home(&fixture.0, &request).unwrap();
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
    request.expected_checksum = Some("stale".to_owned());
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
    request.expected_checksum = created.checksum;
    request.preset.resources[0].resource_id = "instruction/missing".to_owned();
    let before = fixture.read("registry.json");
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
    assert_eq!(before, fixture.read("registry.json"));
}

#[test]
fn rejects_nested_presets_duplicate_order_and_foreign_plugin() {
    let fixture = Fixture::new();
    let mut request = fixture.request();
    request.preset.resources[1].resource_id = "preset/code-review".to_owned();
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
    request.preset.resources[1].resource_id = "instruction/project-context".to_owned();
    request.preset.resources[1].order = Some(0);
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
    request.preset.resources[1].resource_id = "plugin/codex/example".to_owned();
    request.preset.resources[1].order = None;
    request.preset.resources[1].version = Some("1.0".to_owned());
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
    assert!(!fixture
        .0
        .join(".ageneat/library/presets/new-preset.json")
        .exists());
}

#[cfg(unix)]
#[test]
fn rejects_symlinked_preset_or_backup_directory_and_path_traversal() {
    let fixture = Fixture::new();
    let mut request = fixture.request();
    request.preset.resource_id = "preset/../registry".to_owned();
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
    request.preset.resource_id = "preset/new-preset".to_owned();
    std::os::unix::fs::symlink(
        "code-review.json",
        fixture.0.join(".ageneat/library/presets/new-preset.json"),
    )
    .unwrap();
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
    fs::remove_file(fixture.0.join(".ageneat/library/presets/new-preset.json")).unwrap();
    fs::remove_dir(fixture.0.join(".ageneat/tmp")).unwrap();
    std::os::unix::fs::symlink("library", fixture.0.join(".ageneat/tmp"))
        .unwrap();
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
}

#[test]
fn recovers_completed_preset_but_keeps_external_edits() {
    let fixture = Fixture::new();
    let previous_registry = fixture.read("registry.json");
    let next_preset = serde_json::to_string(&fixture.request().preset).unwrap();
    let journal = PresetWriteJournal {
        resource_id: "preset/new-preset".to_owned(),
        previous_preset: None,
        next_preset_checksum: sha256(next_preset.as_bytes()),
    };
    fixture.write(
        "preset-write.json",
        &serde_json::to_string(&journal).unwrap(),
    );
    fixture.write("presets/new-preset.json", &next_preset);
    recover_pending(&fixture.0).unwrap();
    assert_eq!(fixture.read("registry.json"), previous_registry);
    assert!(fixture
        .0
        .join(".ageneat/library/presets/new-preset.json")
        .exists());
    fixture.write(
        "preset-write.json",
        &serde_json::to_string(&journal).unwrap(),
    );
    fixture.write("presets/new-preset.json", "external-edit");
    assert!(recover_pending(&fixture.0).is_err());
    assert_eq!(fixture.read("presets/new-preset.json"), "external-edit");
}

#[test]
fn ignores_plugin_version_and_preserves_metadata_update_guards() {
    let fixture = Fixture::new();
    fs::create_dir_all(
        fixture
            .0
            .join(".ageneat/library/plugins/claude/example"),
    )
    .unwrap();
    fixture.write("plugins/claude/example/resource-meta.json", &json!({"resourceId":"plugin/claude/example","type":"plugin","spec":{"plugin":{"version":"2.0"}}}).to_string());
    let mut registry: Value = serde_json::from_str(&fixture.read("registry.json")).unwrap();
    registry["entries"]["plugin/claude/example"] =
        json!({"type":"plugin","path":"plugins/claude/example","status":"active"});
    fixture.write("registry.json", &registry.to_string());
    let mut request = fixture.request();
    request.preset.resources = vec![crate::models::preset::PresetResourceReference {
        resource_id: "plugin/claude/example".to_owned(),
        version: Some("1.0".to_owned()),
        order: None,
    }];
    let saved = save_preset_at_home(&fixture.0, &request).unwrap();
    assert_eq!(
        saved.preset.unwrap().resources[0].version.as_deref(),
        None
    );
    request.expected_checksum = saved.checksum;
    request.preset.name = "Renamed".to_owned();
    assert_eq!(save_preset_at_home(&fixture.0, &request).unwrap().name, "Renamed");
}

#[test]
fn finalizes_completed_transaction_and_rejects_empty_definition() {
    let fixture = Fixture::new();
    let next_preset = serde_json::to_string(&fixture.request().preset).unwrap();
    let journal = PresetWriteJournal {
        resource_id: "preset/new-preset".to_owned(),
        previous_preset: None,
        next_preset_checksum: sha256(next_preset.as_bytes()),
    };
    fixture.write(
        "preset-write.json",
        &serde_json::to_string(&journal).unwrap(),
    );
    fixture.write("presets/new-preset.json", &next_preset);
    recover_pending(&fixture.0).unwrap();
    assert_eq!(fixture.read("presets/new-preset.json"), next_preset);
    let mut request = fixture.request();
    request.preset.resources.clear();
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
}

#[test]
fn saves_updates_and_reads_plugins_without_versions() {
    let fixture = Fixture::new();
    fs::create_dir_all(
        fixture
            .0
            .join(".ageneat/library/plugins/claude/example"),
    )
    .unwrap();
    fixture.write(
        "plugins/claude/example/resource-meta.json",
        &json!({"resourceId":"plugin/claude/example","type":"plugin","spec":{"plugin":{}}})
            .to_string(),
    );
    let mut registry: Value = serde_json::from_str(&fixture.read("registry.json")).unwrap();
    registry["entries"]["plugin/claude/example"] =
        json!({"type":"plugin","path":"plugins/claude/example","status":"active"});
    fixture.write("registry.json", &registry.to_string());
    let mut request = fixture.request();
    request.preset.resources = vec![crate::models::preset::PresetResourceReference {
        resource_id: "plugin/claude/example".to_owned(),
        version: None,
        order: None,
    }];
    let saved = save_preset_at_home(&fixture.0, &request).unwrap();
    assert!(saved.preset.unwrap().resources[0].version.is_none());
    assert!(!fixture.read("presets/new-preset.json").contains("version"));
    request.expected_checksum = saved.checksum;
    let updated = save_preset_at_home(&fixture.0, &request).unwrap();
    assert!(updated.preset.unwrap().resources[0].version.is_none());
    assert!(read_library_at_home(&fixture.0)
        .unwrap()
        .resources
        .iter()
        .any(|resource| resource.id == request.preset.resource_id));
    request.expected_checksum = updated.checksum;
    request.preset.resources[0].version = Some("1.0".to_owned());
    assert!(save_preset_at_home(&fixture.0, &request).is_ok());
}

#[test]
fn discovers_unregistered_files_without_registry_and_ignores_stale_entries() {
    let fixture = Fixture::new();
    let request = fixture.request();
    fixture.write(
        "presets/new-preset.json",
        &serde_json::to_string(&request.preset).unwrap(),
    );
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert_eq!(
        catalog
            .resources
            .iter()
            .filter(|r| r.kind == "preset")
            .count(),
        3
    );
    fs::remove_file(fixture.0.join(".ageneat/library/registry.json")).unwrap();
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert_eq!(catalog.resources.iter().filter(|r| r.kind == "preset").count(), 3);
    fixture.write("registry.json", &json!({"entries": {"preset/missing": {"type":"preset", "status":"active", "path":"presets/missing.json"}}}).to_string());
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert_eq!(catalog.resources.iter().filter(|r| r.kind == "preset").count(), 3);
    assert_eq!(catalog.unavailable_count, 0);
}

#[test]
fn isolates_invalid_files_and_does_not_recurse() {
    let fixture = Fixture::new();
    fixture.write("presets/broken.json", "{broken");
    fixture.write(
        "presets/wrong-id.json",
        &fixture.read("presets/code-review.json"),
    );
    let nested = fixture.0.join(".ageneat/library/presets/nested");
    fs::create_dir_all(&nested).unwrap();
    fs::write(nested.join("hidden.json"), "{broken").unwrap();
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert_eq!(
        catalog
            .resources
            .iter()
            .filter(|r| r.kind == "preset")
            .count(),
        2
    );
    assert_eq!(catalog.unavailable_count, 2);
}

#[test]
fn new_journal_recovery_does_not_read_or_restore_registry() {
    let fixture = Fixture::new();
    let next = serde_json::to_string(&fixture.request().preset).unwrap();
    let journal = PresetWriteJournal {
        resource_id: "preset/new-preset".into(),
        previous_preset: None,
        next_preset_checksum: sha256(next.as_bytes()),
    };
    let text = serde_json::to_string(&journal).unwrap();
    assert!(!text.contains("Registry"));
    fixture.write("registry.json", "external registry change");
    fixture.write("preset-write.json", &text);
    recover_pending(&fixture.0).unwrap();
    assert_eq!(fixture.read("registry.json"), "external registry change");
    fixture.write("preset-write.json", &text);
    fixture.write("presets/new-preset.json", &next);
    recover_pending(&fixture.0).unwrap();
    assert_eq!(fixture.read("presets/new-preset.json"), next);
    fixture.write("preset-write.json", &text);
    fixture.write("presets/new-preset.json", "external preset change");
    assert!(recover_pending(&fixture.0).is_err());
    assert_eq!(
        fixture.read("presets/new-preset.json"),
        "external preset change"
    );
}

#[cfg(unix)]
#[test]
fn directory_discovery_rejects_symlink_files() {
    let fixture = Fixture::new();
    std::os::unix::fs::symlink(
        "code-review.json",
        fixture.0.join(".ageneat/library/presets/link.json"),
    )
    .unwrap();
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert_eq!(
        catalog
            .resources
            .iter()
            .filter(|r| r.kind == "preset")
            .count(),
        2
    );
    assert_eq!(catalog.unavailable_count, 1);
}

#[test]
fn direct_delete_removes_only_preset_and_rejects_unsafe_targets() {
    let f = Fixture::new();
    let original = f.read("presets/code-review.json");
    save_preset_at_home(&f.0, &f.request()).unwrap();
    assert!(remove_preset_at_home(&f.0, "preset/../code-review").is_err());
    remove_preset_at_home(&f.0, "preset/new-preset").unwrap();
    assert!(!f.0.join(".ageneat/library/presets/new-preset.json").exists());
    assert_eq!(f.read("presets/code-review.json"), original);
    assert!(remove_preset_at_home(&f.0, "preset/new-preset").is_err());
    #[cfg(unix)] {
        let outside = f.0.join("outside.json");
        fs::write(&outside, &original).unwrap();
        fs::remove_file(f.0.join(".ageneat/library/presets/code-review.json")).unwrap();
        std::os::unix::fs::symlink(&outside, f.0.join(".ageneat/library/presets/code-review.json")).unwrap();
        assert!(remove_preset_at_home(&f.0, "preset/code-review").is_err());
        assert_eq!(fs::read_to_string(outside).unwrap(), original);
    }
}

#[test]
fn universal_scope_is_derived_on_read_and_persisted_on_save() {
    let f = Fixture::new();
    let original = f.read("presets/code-review.json");
    let catalog = read_library_at_home(&f.0).unwrap();
    assert_eq!(catalog.resources.iter().find(|r| r.id == "preset/code-review").unwrap().preset.as_ref().unwrap().agent_id, "all");
    assert_eq!(f.read("presets/code-review.json"), original);
    let mut request = f.request();
    request.preset.resources.retain(|r| !r.resource_id.starts_with("plugin/"));
    save_preset_at_home(&f.0, &request).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&f.read("presets/new-preset.json")).unwrap()["agentId"], "all");
    request.preset.agent_id = "all".into();
    request.preset.resources.push(crate::models::preset::PresetResourceReference { resource_id: "plugin/claude/example".into(), order: None, version: None });
    assert!(validate_definition(&request.preset).is_err());
    request.preset.resources.clear();
    assert!(validate_definition(&request.preset).is_ok());
}

#[test]
fn details_edit_preserves_identity_references_and_rejects_stale_or_duplicate_name() {
    let f = Fixture::new();
    let text = f.read("presets/code-review.json");
    let original: Value = serde_json::from_str(&text).unwrap();
    let mut request = crate::models::preset::UpdatePresetDetailsRequest { resource_id: "preset/code-review".into(), expected_checksum: sha256(text.as_bytes()), name: Some("Renamed review".into()), note: None };
    let saved = update_details_at_home(&f.0, &request).unwrap();
    assert_eq!(saved.name, "Renamed review");
    assert!(update_details_at_home(&f.0, &request).is_err());
    let next: Value = serde_json::from_str(&f.read("presets/code-review.json")).unwrap();
    assert_eq!(next["resources"], original["resources"]);
    assert_eq!(next["resourceId"], original["resourceId"]);
    request.expected_checksum = saved.checksum.unwrap();
    request.name = None;
    request.note = Some(String::new());
    let cleared = update_details_at_home(&f.0, &request).unwrap();
    assert_eq!(cleared.note.as_deref(), Some(""));
    assert!(cleared.description.is_empty());
    let stored: Value = serde_json::from_str(&f.read("presets/code-review.json")).unwrap();
    assert_eq!(stored["note"], "");
    assert!(stored.get("description").is_none());
    request.expected_checksum = cleared.checksum.unwrap();
    request.note = None;
    request.name = Some(" ".into());
    assert!(update_details_at_home(&f.0, &request).is_err());
    let other: Value = serde_json::from_str(&f.read("presets/project-starter.json")).unwrap();
    request.name = Some(other["name"].as_str().unwrap().into());
    assert!(update_details_at_home(&f.0, &request).is_err());
    request.resource_id = "preset/../outside".into();
    assert!(update_details_at_home(&f.0, &request).is_err());
}

#[test]
fn removes_only_readonly_references_with_fresh_checksum() {
    let f = Fixture::new();
    let plugin_root = f.0.join(".ageneat/library/plugins/codex/protected");
    fs::create_dir_all(&plugin_root).unwrap();
    fs::write(plugin_root.join("resource-meta.json"), serde_json::json!({"resourceId":"plugin/codex/protected","type":"plugin","name":"protected","source":{"discoveredBy":"codex"},"spec":{"identifier":"computer-use@openai-bundled"}}).to_string()).unwrap();
    let path = f.0.join(".ageneat/library/presets/cleanup.json");
    let preset = serde_json::json!({"resourceId":"preset/cleanup","type":"preset","name":"Cleanup","note":"Keep note","agentId":"codex","resources":[{"resourceId":"instruction/review-guidelines","order":2},{"resourceId":"plugin/codex/protected"}]});
    let text = preset.to_string();
    fs::write(&path, &text).unwrap();
    assert!(remove_readonly_references(&f.0, "preset/cleanup", "stale").is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), text);
    let definition: PresetDefinition = serde_json::from_str(&text).unwrap();
    let mut edit = SavePresetRequest { preset: definition, expected_checksum: Some(sha256(text.as_bytes())) };
    edit.preset.note = Some("Updated".into());
    let kept = save_preset_at_home(&f.0, &edit).unwrap();
    assert_eq!(kept.preset.as_ref().unwrap().resources.len(), 2);
    edit.expected_checksum = None;
    edit.preset.resource_id = "preset/forbidden-copy".into();
    edit.preset.name = "Forbidden copy".into();
    assert!(save_preset_at_home(&f.0, &edit).is_err());
    fs::write(&path, &text).unwrap();
    let saved = remove_readonly_references(&f.0, "preset/cleanup", &sha256(text.as_bytes())).unwrap();
    let result = saved.preset.unwrap();
    assert_eq!(result.agent_id, "all");
    assert_eq!(result.resources.len(), 1);
    assert_eq!(result.resources[0].order, Some(2));
    assert_eq!(result.note.as_deref(), Some("Keep note"));
    assert!(plugin_root.join("resource-meta.json").exists());
}

#[test]
fn edit_metadata_and_skill_modes_keep_identity_and_require_fresh_checksum() {
    let fixture = Fixture::new();
    let mut request = fixture.request();
    let created = save_preset_at_home(&fixture.0, &request).unwrap();
    request.expected_checksum = created.checksum;
    request.preset.name = "Updated name".into();
    request.preset.note = Some("Updated note".into());
    let skill = request.preset.resources.iter().find(|item| item.resource_id.starts_with("skill/")).unwrap().resource_id.clone();
    request.preset.skill_modes.insert(skill.clone(), "symlink".into());
    let saved = save_preset_at_home(&fixture.0, &request).unwrap();
    assert_eq!(saved.id, request.preset.resource_id);
    assert_eq!(saved.preset.unwrap().skill_modes.get(&skill).unwrap(), "symlink");
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
    request.preset.skill_modes.insert("skill/missing".into(), "copy".into());
    assert!(validate_definition(&request.preset).is_err());
    request.preset.skill_modes.remove("skill/missing");
    request.preset.skill_modes.insert(skill, "unknown".into());
    assert!(validate_definition(&request.preset).is_err());
}
