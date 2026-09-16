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
            path: ".claude.json".into()
        }
    )
    .is_err());
    assert!(read_source_at_home(
        &fixture.home,
        &SourceReference {
            agent_id: "claudeCli".into(),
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
            path: ".claude/linked/settings.json".into(),
        },
    )
    .unwrap_err();
    assert_eq!(error.code, "pathOutOfBounds");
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
