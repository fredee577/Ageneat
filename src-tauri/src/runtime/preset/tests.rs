use super::*;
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
        fs::write(self.0.join(".ageneat/library").join(relative), text).unwrap()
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
        .join(".ageneat/library/preset-write.json")
        .exists());
    assert_eq!(
        fs::read_dir(fixture.0.join(".ageneat/library/preset-backups"))
            .unwrap()
            .count(),
        2
    );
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
    request.preset.resources[1].resource_id = "plugin/codex-cli/example".to_owned();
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
    std::os::unix::fs::symlink("presets", fixture.0.join(".ageneat/library/preset-backups"))
        .unwrap();
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
}

#[test]
fn recovers_interrupted_pair_but_keeps_external_edits() {
    let fixture = Fixture::new();
    let previous_registry = fixture.read("registry.json");
    let next_preset = serde_json::to_string(&fixture.request().preset).unwrap();
    let journal = PresetWriteJournal {
        resource_id: "preset/new-preset".to_owned(),
        previous_preset: None,
        previous_registry: Some(previous_registry.clone()),
        next_preset_checksum: sha256(next_preset.as_bytes()),
        next_registry_checksum: Some(sha256(b"next-registry")),
    };
    fixture.write(
        "preset-write.json",
        &serde_json::to_string(&journal).unwrap(),
    );
    fixture.write("presets/new-preset.json", &next_preset);
    recover_pending(&fixture.0).unwrap();
    assert_eq!(fixture.read("registry.json"), previous_registry);
    assert!(!fixture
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
fn records_plugin_version_and_rejects_stale_version_or_metadata_updates() {
    let fixture = Fixture::new();
    fs::create_dir_all(
        fixture
            .0
            .join(".ageneat/library/plugins/claude-cli/example"),
    )
    .unwrap();
    fixture.write("plugins/claude-cli/example/resource-meta.json", &json!({"resourceId":"plugin/claude-cli/example","type":"plugin","spec":{"plugin":{"version":"2.0"}}}).to_string());
    let mut registry: Value = serde_json::from_str(&fixture.read("registry.json")).unwrap();
    registry["entries"]["plugin/claude-cli/example"] =
        json!({"type":"plugin","path":"plugins/claude-cli/example","status":"active"});
    fixture.write("registry.json", &registry.to_string());
    let mut request = fixture.request();
    request.preset.resources = vec![crate::models::preset::PresetResourceReference {
        resource_id: "plugin/claude-cli/example".to_owned(),
        version: Some("1.0".to_owned()),
        order: None,
    }];
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
    request.preset.resources[0].version = Some("2.0".to_owned());
    let saved = save_preset_at_home(&fixture.0, &request).unwrap();
    assert_eq!(
        saved.preset.unwrap().resources[0].version.as_deref(),
        Some("2.0")
    );
    request.expected_checksum = saved.checksum;
    request.preset.name = "Renamed".to_owned();
    assert!(save_preset_at_home(&fixture.0, &request).is_err());
}

#[test]
fn finalizes_completed_transaction_and_rejects_empty_definition() {
    let fixture = Fixture::new();
    let next_preset = serde_json::to_string(&fixture.request().preset).unwrap();
    let registry = fixture.read("registry.json");
    let journal = PresetWriteJournal {
        resource_id: "preset/new-preset".to_owned(),
        previous_preset: None,
        previous_registry: Some(registry.clone()),
        next_preset_checksum: sha256(next_preset.as_bytes()),
        next_registry_checksum: Some(sha256(registry.as_bytes())),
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
            .join(".ageneat/library/plugins/claude-cli/example"),
    )
    .unwrap();
    fixture.write(
        "plugins/claude-cli/example/resource-meta.json",
        &json!({"resourceId":"plugin/claude-cli/example","type":"plugin","spec":{"plugin":{}}})
            .to_string(),
    );
    let mut registry: Value = serde_json::from_str(&fixture.read("registry.json")).unwrap();
    registry["entries"]["plugin/claude-cli/example"] =
        json!({"type":"plugin","path":"plugins/claude-cli/example","status":"active"});
    fixture.write("registry.json", &registry.to_string());
    let mut request = fixture.request();
    request.preset.resources = vec![crate::models::preset::PresetResourceReference {
        resource_id: "plugin/claude-cli/example".to_owned(),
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
    assert_eq!(catalog.resources.len(), 3);
    fixture.write("registry.json", &json!({"entries": {"preset/missing": {"type":"preset", "status":"active", "path":"presets/missing.json"}}}).to_string());
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert_eq!(catalog.resources.len(), 3);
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
        previous_registry: None,
        next_preset_checksum: sha256(next.as_bytes()),
        next_registry_checksum: None,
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
