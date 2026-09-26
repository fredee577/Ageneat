use super::{
    backup::create_user_backup_at_home,
    initialization::initialize_ageneat_data_at_home,
    resource::{organize_resources_at_home, prepare_resources_at_home},
    source_snapshot::read_source_at_home,
};
use crate::models::{
    backup::{
        AgentBackupPlan, BackupModule, BackupPlanEntry, BackupPlannedOperation, NativeBackupRequest,
    },
    resource_organize::{NativePrepareResourceOrganizeRequest, NativeResourceOrganizeRequest},
    source_snapshot::{NativeFileWrite, SourceReference},
};
use std::{fs, path::PathBuf};

struct Fixture {
    home: PathBuf,
    plan: NativeResourceOrganizeRequest,
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.home);
    }
}

fn fixture() -> Fixture {
    let value: serde_json::Value =
        serde_json::from_str(include_str!("../../../test/fixtures/resource-plan.json")).unwrap();
    let home = std::env::temp_dir().join(format!(
        "ageneat-plan-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir_all(home.join(".claude")).unwrap();
    for source in value["snapshots"].as_array().unwrap() {
        fs::write(
            home.join(source["path"].as_str().unwrap()),
            source["content"].as_str().unwrap(),
        )
        .unwrap();
    }
    initialize_ageneat_data_at_home(&home).unwrap();
    let request: NativePrepareResourceOrganizeRequest =
        serde_json::from_value(value["resolved"].clone()).unwrap();
    let prepared = prepare_resources_at_home(&home, &request).unwrap();
    // JSON 往返覆盖 Tauri 的 flatten 契约，与 TS 使用同一计划样本。 / Roundtrip covers Tauri flatten contracts using the same fixture as TS.
    let prepared = serde_json::from_value(serde_json::to_value(prepared).unwrap()).unwrap();
    let native_writes: Vec<NativeFileWrite> =
        serde_json::from_value(value["nativeWrites"].clone()).unwrap();
    let backup = create_user_backup_at_home(
        &home,
        &NativeBackupRequest {
            plans: vec![AgentBackupPlan {
                agent_id: "claudeCli".into(),
                entries: native_writes
                    .iter()
                    .map(|write| BackupPlanEntry {
                        expected_entry_type: None,
                        original_path: write.original_path.clone(),
                        modules: vec![BackupModule::Mcp],
                        planned_operation: BackupPlannedOperation::Modify,
                    })
                    .collect(),
            }],
        },
    )
    .unwrap();
    Fixture {
        home,
        plan: NativeResourceOrganizeRequest {
            backup_id: backup.backup_id,
            mcps: request.mcps,
            plugins: request.plugins,
            api_keys: request.api_keys,
            decisions: vec![],
            prepared,
            native_writes,
        },
    }
}

#[test]
fn executes_the_typescript_fixture_without_interpreting_native_fields() {
    let fixture = fixture();
    let result = organize_resources_at_home(&fixture.home, &fixture.plan).unwrap();
    assert_eq!(result.mcps.len(), 1);
    assert_eq!(result.api_keys.len(), 1);
    assert_eq!(
        fs::read_to_string(fixture.home.join(".claude.json")).unwrap(),
        fixture.plan.native_writes[0].content
    );
    let source = read_source_at_home(
        &fixture.home,
        &SourceReference {
            agent_id: "claudeCli".into(),
            allow_read_only_symlinks: false,
            path: ".claude/settings.json".into(),
        },
    )
    .unwrap();
    assert_eq!(
        source.checksum,
        fixture.plan.api_keys[0].source.as_ref().unwrap().checksum
    );
}

#[test]
fn changed_native_source_stops_before_library_writes() {
    let fixture = fixture();
    fs::write(fixture.home.join(".claude.json"), "{\"external\":true}").unwrap();
    let error = organize_resources_at_home(&fixture.home, &fixture.plan).unwrap_err();
    assert_eq!(error.code, "preconditionFailed");
    assert!(!fixture
        .home
        .join(".ageneat/library/mcp/github/resource-meta.json")
        .exists());
    assert_eq!(
        fs::read_to_string(fixture.home.join(".claude.json")).unwrap(),
        "{\"external\":true}"
    );
}

#[test]
fn user_skip_mcp_imports_without_changing_source_or_backup() {
    let mut fixture = fixture();
    let original = fs::read(fixture.home.join(".claude.json")).unwrap();
    let backup_path = fixture
        .home
        .join(".ageneat/backups")
        .join(&fixture.plan.backup_id);
    let manifest = fs::read(backup_path.join("manifest.json")).unwrap();
    fixture.plan.mcps[0].user_skip = true;
    fixture.plan.prepared.mcps[0].candidate.user_skip = true;
    fixture.plan.native_writes.clear();
    let result = organize_resources_at_home(&fixture.home, &fixture.plan).unwrap();
    assert_eq!(result.mcps[0].action, "userSkip");
    assert_eq!(result.mcps[0].user_state, "unchanged");
    assert_eq!(
        fs::read(fixture.home.join(".claude.json")).unwrap(),
        original
    );
    assert_eq!(
        fs::read(backup_path.join("manifest.json")).unwrap(),
        manifest
    );
    let registry = fs::read_to_string(fixture.home.join(".ageneat/library/registry.json")).unwrap();
    assert!(registry.contains(&result.mcps[0].resource_id));
}

#[test]
fn user_skip_does_not_allow_unplanned_settings_write() {
    let mut fixture = fixture();
    fixture.plan.mcps[0].user_skip = true;
    fixture.plan.prepared.mcps[0].candidate.user_skip = true;
    assert!(organize_resources_at_home(&fixture.home, &fixture.plan).is_err());
}

#[cfg(unix)]
#[test]
fn copying_a_skill_keeps_its_same_batch_link_unchanged() {
    let fixture = fixture();
    let original = ".agents/skills/demo";
    fs::create_dir_all(fixture.home.join(original)).unwrap();
    fs::write(
        fixture.home.join(original).join("SKILL.md"),
        "---\nname: demo\ndescription: demo\n---\nbody\n",
    )
    .unwrap();
    fs::create_dir_all(fixture.home.join(".claude/skills")).unwrap();
    let link = fixture.home.join(".claude/skills/demo");
    let target = "../../.agents/skills/demo";
    std::os::unix::fs::symlink(target, &link).unwrap();
    let request = serde_json::from_value(serde_json::json!({"candidates": [
        {"agentId": "agentsSharedSkills", "originalPath": original, "expectedEntryType": "directory", "sourceMode": "copy", "removeSource": false},
        {"agentId": "claudeCli", "originalPath": ".claude/skills/demo", "expectedEntryType": "symlink", "sourceMode": "copy", "removeSource": false}
    ]})).unwrap();
    let prepared = super::skill::prepare_skills_at_home(&fixture.home, &request).unwrap();
    let result = super::skill::organize_skills_at_home(
        &fixture.home,
        &crate::models::skill_organize::NativeOrganizeSkillsRequest {
            backup_id: fixture.plan.backup_id.clone(),
            candidates: prepared.candidates,
            decisions: vec![],
            native_writes: vec![],
        },
    )
    .unwrap();
    assert!(!result.skills.is_empty());
    assert!(fixture.home.join(original).join("SKILL.md").exists());
    assert!(fixture
        .home
        .join(".ageneat/library/skills/demo/SKILL.md")
        .exists());
    assert_eq!(fs::read_link(link).unwrap(), PathBuf::from(target));
}

#[test]
fn user_skip_mixed_mcp_plan_keeps_selected_entry_and_imports_both() {
    let mut fixture = fixture();
    let mut other = fixture.plan.mcps[0].clone();
    other.name = "keep".into();
    other.definition = serde_json::json!({"url": "https://keep.example.test"});
    other.definition_transport = "streamableHttp".into();
    fixture.plan.mcps[0].user_skip = true;
    fixture.plan.mcps.push(other);
    fixture.plan.prepared = prepare_resources_at_home(
        &fixture.home,
        &NativePrepareResourceOrganizeRequest {
            mcps: fixture.plan.mcps.clone(),
            plugins: vec![],
            api_keys: fixture.plan.api_keys.clone(),
        },
    )
    .unwrap();
    let mut config: serde_json::Value = serde_json::from_str(
        fixture.plan.mcps[0]
            .source
            .as_ref()
            .unwrap()
            .content
            .as_ref()
            .unwrap(),
    )
    .unwrap();
    config["mcpServers"].as_object_mut().unwrap().remove("keep");
    fixture.plan.native_writes[0].content = serde_json::to_string(&config).unwrap();
    let result = organize_resources_at_home(&fixture.home, &fixture.plan).unwrap();
    assert_eq!(result.mcps.len(), 2);
    assert_eq!(result.mcps[0].user_state, "unchanged");
    assert_eq!(result.mcps[1].user_state, "disabled");
    assert_eq!(
        fs::read_to_string(fixture.home.join(".claude.json")).unwrap(),
        serde_json::to_string(&config).unwrap()
    );
}

#[test]
fn user_skip_plugin_registers_and_updates_without_disabling() {
    let mut fixture = fixture();
    let path = ".claude/plugins/demo";
    fs::create_dir_all(fixture.home.join(path)).unwrap();
    fs::write(fixture.home.join(path).join("SKILL.md"), "demo").unwrap();
    let read = |path: &str| {
        read_source_at_home(
            &fixture.home,
            &SourceReference {
                agent_id: "claudeCli".into(),
                path: path.into(),
                allow_read_only_symlinks: false,
            },
        )
        .unwrap()
    };
    let settings = read(".claude/settings.json");
    let original = settings.content.clone().unwrap();
    let plugin = crate::models::resource_organize::NativePluginOrganizeCandidate {
        user_skip: true,
        agent_id: "claudeCli".into(),
        original_path: path.into(),
        settings_path: settings.path.clone(),
        source: Some(read(path)),
        settings: Some(settings),
        native_enabled: true,
        identifier: "demo".into(),
        name: "demo".into(),
        library_resource_id: "plugin/claude-cli/demo".into(),
        catalog: serde_json::json!({"skills": [{"path": "SKILL.md"}]}),
        ..Default::default()
    };
    fixture.plan.mcps.clear();
    fixture.plan.api_keys.clear();
    fixture.plan.native_writes.clear();
    fixture.plan.plugins = vec![plugin];
    for revision in 0..2 {
        if revision == 1 {
            fs::write(fixture.home.join(path).join("SKILL.md"), "updated").unwrap();
            fixture.plan.plugins[0].source = Some(read(path));
            fixture.plan.plugins[0].manifest = Some(serde_json::json!({"version": "2"}));
        }
        fixture.plan.prepared = prepare_resources_at_home(
            &fixture.home,
            &NativePrepareResourceOrganizeRequest {
                mcps: vec![],
                api_keys: vec![],
                plugins: fixture.plan.plugins.clone(),
            },
        )
        .unwrap();
        assert_eq!(
            fixture.plan.prepared.plugins[0].library_action,
            if revision == 0 { "register" } else { "update" }
        );
        let result = organize_resources_at_home(&fixture.home, &fixture.plan).unwrap();
        assert_eq!(result.plugins[0].user_state, "unchanged");
        assert_eq!(
            fs::read_to_string(fixture.home.join(".claude/settings.json")).unwrap(),
            original
        );
    }
}

#[test]
fn unplanned_write_and_unknown_agent_cannot_expand_native_scope() {
    let mut fixture = fixture();
    fixture.plan.native_writes[0].original_path = ".claude/unselected.json".into();
    assert!(organize_resources_at_home(&fixture.home, &fixture.plan).is_err());
    assert!(!fixture
        .home
        .join(".ageneat/library/mcp/github/resource-meta.json")
        .exists());
    assert!(read_source_at_home(
        &fixture.home,
        &SourceReference {
            agent_id: "unregistered".into(),
            allow_read_only_symlinks: false,
            path: ".claude.json".into()
        }
    )
    .is_err());
    assert!(read_source_at_home(
        &fixture.home,
        &SourceReference {
            agent_id: "claudeCli".into(),
            allow_read_only_symlinks: false,
            path: ".claude/../private.json".into()
        }
    )
    .is_err());
}

#[cfg(unix)]
#[test]
fn source_snapshots_reject_ancestor_symlink_escape() {
    let fixture = fixture();
    let outside = fixture.home.join("private");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("settings.json"), "{}").unwrap();
    std::os::unix::fs::symlink(&outside, fixture.home.join(".claude/linked")).unwrap();
    let error = read_source_at_home(
        &fixture.home,
        &SourceReference {
            agent_id: "claudeCli".into(),
            allow_read_only_symlinks: false,
            path: ".claude/linked/settings.json".into(),
        },
    )
    .unwrap_err();
    assert_eq!(error.code, "pathOutOfBounds");
}

#[cfg(unix)]
#[test]
fn source_snapshots_allow_bounded_read_only_symlink() {
    let fixture = fixture();
    fs::create_dir_all(fixture.home.join(".claude/cache")).unwrap();
    fs::write(fixture.home.join(".claude/cache/plugin.json"), "{}").unwrap();
    std::os::unix::fs::symlink(
        "cache/plugin.json",
        fixture.home.join(".claude/plugin-alias.json"),
    )
    .unwrap();

    let snapshot = read_source_at_home(
        &fixture.home,
        &SourceReference {
            agent_id: "claudeCli".into(),
            allow_read_only_symlinks: true,
            path: ".claude/plugin-alias.json".into(),
        },
    )
    .expect("受边界约束的只读链接应可读取");

    assert_eq!(snapshot.content.as_deref(), Some("{}"));
    assert!(snapshot.allow_read_only_symlinks);
}

#[test]
fn changed_library_baseline_stops_before_native_writes() {
    let fixture = fixture();
    let resource = fixture.home.join(".ageneat/library/mcp/github");
    fs::create_dir_all(&resource).unwrap();
    fs::write(
        resource.join("resource-meta.json"),
        r#"{"spec":{"definitionChecksum":"different"}}"#,
    )
    .unwrap();
    let path = fixture.home.join(".ageneat/library/registry.json");
    let mut registry: serde_json::Value =
        serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    registry["entries"]["mcp/github"] = serde_json::json!({ "path": "mcp/github" });
    fs::write(path, serde_json::to_vec(&registry).unwrap()).unwrap();
    let error = organize_resources_at_home(&fixture.home, &fixture.plan).unwrap_err();
    assert_eq!(error.code, "preconditionFailed");
    assert_eq!(
        fs::read_to_string(fixture.home.join(".claude.json")).unwrap(),
        fixture.plan.mcps[0]
            .source
            .as_ref()
            .unwrap()
            .content
            .as_ref()
            .unwrap()
            .as_str()
    );
}

#[test]
fn organization_failure_reports_source_and_no_mutation_after_source_change() {
    let fixture = fixture();
    fs::write(fixture.home.join(".claude.json"), "{}").unwrap();
    let error = organize_resources_at_home(&fixture.home, &fixture.plan).unwrap_err();
    assert_eq!(error.params["effect"], "unchanged");
    assert_eq!(error.params["sourcePath"], ".claude.json");
    assert!(error.params.get("blocked").is_none());
}

#[test]
fn shared_registry_failure_blocks_before_mutation() {
    let fixture = fixture();
    fs::write(
        fixture.home.join(".ageneat/library/registry.json"),
        "invalid",
    )
    .unwrap();
    let error = organize_resources_at_home(&fixture.home, &fixture.plan).unwrap_err();
    assert_eq!(error.params["blocked"], true);
    assert_eq!(error.params["effect"], "unchanged");
    assert_eq!(error.params["operation"], "readRegistry");
    assert_eq!(
        fs::read_to_string(fixture.home.join(".claude.json")).unwrap(),
        fixture.plan.mcps[0]
            .source
            .as_ref()
            .unwrap()
            .content
            .as_ref()
            .unwrap()
            .as_str()
    );
}

#[test]
fn library_write_failure_reports_partial_and_preserves_native_settings() {
    let fixture = fixture();
    let library = fixture.home.join(".ageneat/library/mcp/github");
    fs::create_dir_all(library.join("catalog.json")).unwrap();
    let error = organize_resources_at_home(&fixture.home, &fixture.plan).unwrap_err();
    assert_eq!(error.params["effect"], "partial");
    assert_eq!(error.params["sourcePath"], ".claude.json");
    assert_eq!(error.params["itemName"], "github");
    assert!(library.join("resource-meta.json").is_file());
    assert_eq!(
        fs::read_to_string(fixture.home.join(".claude.json")).unwrap(),
        fixture.plan.mcps[0]
            .source
            .as_ref()
            .unwrap()
            .content
            .as_ref()
            .unwrap()
            .as_str()
    );
}

#[test]
fn independent_skill_groups_preserve_all_recovery_entries() {
    use crate::models::skill_organize::{OrganizedSkill, SkillSourceMode};
    let fixture = fixture();
    let library = fixture.home.join(".ageneat/library");
    let backup = fixture
        .home
        .join(".ageneat/backups")
        .join(&fixture.plan.backup_id);
    for name in ["first", "second"] {
        fs::create_dir_all(library.join("skills").join(name)).unwrap();
        fs::write(library.join("skills").join(name).join("SKILL.md"), name).unwrap();
        super::skill::write_skill_operation_record(
            &backup,
            &[OrganizedSkill {
                agent_id: "claudeCli".into(),
                original_path: format!(".claude/skills/{name}"),
                library_path: format!("skills/{name}"),
                resource_id: format!("skill/{name}"),
                source_mode: SkillSourceMode::Move,
            }],
            &library,
        )
        .unwrap();
    }
    let entries = super::backup::read_skill_operation_record(&backup).unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries["claudeCli:.claude/skills/first"], "skills/first");
    assert_eq!(entries["claudeCli:.claude/skills/second"], "skills/second");
}

#[test]
fn backup_failure_identifies_agent_and_source() {
    let fixture = fixture();
    let error = create_user_backup_at_home(
        &fixture.home,
        &NativeBackupRequest {
            plans: vec![AgentBackupPlan {
                agent_id: "claudeCli".into(),
                entries: vec![BackupPlanEntry {
                    original_path: ".claude/CLAUDE.md".into(),
                    modules: vec![BackupModule::Instruction],
                    expected_entry_type: None,
                    planned_operation: BackupPlannedOperation::Remove,
                }],
            }],
        },
    )
    .unwrap_err();
    assert_eq!(error.params["agentId"], "claudeCli");
    assert_eq!(error.params["sourcePath"], ".claude/CLAUDE.md");
}

#[test]
fn skill_preflight_keeps_valid_candidates_and_precise_failures() {
    use crate::models::{
        backup::BackupEntryType,
        skill_organize::{
            NativePrepareSkillOrganizeRequest, NativeSkillOrganizeCandidate, SkillSourceMode,
        },
    };
    let fixture = fixture();
    let root = fixture.home.join(".claude/skills");
    fs::create_dir_all(root.join("good")).unwrap();
    fs::create_dir_all(root.join("bad")).unwrap();
    fs::write(
        root.join("good/SKILL.md"),
        "---\nname: good\ndescription: valid\n---\n",
    )
    .unwrap();
    fs::write(root.join("bad/SKILL.md"), "missing metadata").unwrap();
    let result = super::skill::prepare_skills_at_home(
        &fixture.home,
        &NativePrepareSkillOrganizeRequest {
            candidates: ["bad", "good"]
                .iter()
                .map(|name| NativeSkillOrganizeCandidate {
                    agent_id: "claudeCli".into(),
                    original_path: format!(".claude/skills/{name}"),
                    expected_entry_type: BackupEntryType::Directory,
                    source_mode: SkillSourceMode::Move,
                    remove_source: true,
                })
                .collect(),
        },
    )
    .unwrap();
    assert_eq!(result.candidates.len(), 1);
    assert_eq!(result.candidates[0].skill_name, "good");
    assert_eq!(result.failures.len(), 1);
    assert_eq!(
        result.failures[0].candidate.original_path,
        ".claude/skills/bad"
    );
    assert_eq!(
        result.failures[0].error.params["reason"],
        "invalidSkillMetadata"
    );
    assert!(root.join("good/SKILL.md").is_file());
}
