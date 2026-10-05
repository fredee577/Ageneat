use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;
use std::fs;
use std::path::Path;

use crate::errors::AppError;
use crate::models::backup::{
    BackupEntryType, BackupModule, BackupPlannedOperation, NativeBackupRequest,
    NativeRestoreBackupRequest,
};
use crate::models::initialization::{
    InitializationStage, NativeDiscardPreparedBackupRequest, NativeSetInitializationStatusRequest,
};
use crate::models::instruction_organize::{
    InstructionOrganizeSource, InstructionSourceType, NativeInstructionOrganizeRequest,
    NativePrepareInstructionOrganizeRequest,
};
use crate::models::local_file_action::{LocalFileBoundary, LocalFileReference};
use crate::models::new_instruction::{
    NativeApplyNewInstructionRequest, NativeApplyNewInstructionTarget,
    NativePrepareNewInstructionRequest, NewInstructionTarget,
};
use crate::models::resource_organize::{
    NativeApiKeyOrganizeCandidate, NativeMcpOrganizeCandidate, NativePluginOrganizeCandidate,
    NativePrepareResourceOrganizeRequest, NativePrepareResourceOrganizeResult,
    NativeResourceOrganizeRequest, NativeResourceOrganizeResult,
};
use crate::models::scan_result::SupportedPlatform;
use crate::models::skill_organize::{
    NativeOrganizeSkillsRequest, NativePrepareSkillOrganizeRequest,
};

use crate::platform::{is_command_name_safe, PlatformCommandResolver};
use crate::runtime::backup::{
    create_user_backup_at_home, operation_accepts_node_type, restore_backup_at_home,
};
use crate::runtime::constants::MAX_TEXT_FILE_BYTES;
use crate::runtime::initialization::{
    complete_initialization_at_home, discard_prepared_backup_at_home,
    get_initialization_status_at_home, initialize_ageneat_data_at_home,
    read_resource_policy_at_home, recover_interrupted_initialization_at_home,
    set_initialization_status_at_home,
};
use crate::runtime::instruction::{organize_instructions_at_home, prepare_instructions_at_home};
use crate::runtime::local_file::{is_dangling_symlink_node, resolve_local_file_at_home};
use crate::runtime::new_instruction::{
    apply_new_instruction_at_home, prepare_new_instruction_at_home,
};
use crate::runtime::resource::{
    organize_resources_at_home as execute_resource_plan,
    prepare_resources_at_home as execute_resource_preflight,
};
use crate::runtime::scanner::{
    scan_files_at_home as scan_agent_files_at_home, scan_shared_skills_at_home,
};
use crate::runtime::skill::{organize_skills_at_home, prepare_skills_at_home};

use crate::models::backup::{AgentBackupPlan, BackupPlanEntry};

use crate::models::skill_organize::NativeSkillOrganizeCandidate;

#[test]
fn writes_only_the_selected_claude_main_instruction() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-new-instruction-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let claude_root = temporary_home.join(".claude");
    fs::create_dir_all(claude_root.join("rules")).expect("应创建 Claude 目录");
    fs::write(claude_root.join("CLAUDE.md"), "原始主提示词").expect("应写入主提示词");
    fs::write(claude_root.join("rules/keep.md"), "保留规则").expect("应写入规则");
    let target = NewInstructionTarget {
        agent_id: "claude".to_owned(),
        file_name: "CLAUDE.md".to_owned(),
        original_path: ".claude/CLAUDE.md".to_owned(),
    };
    let prepared = prepare_new_instruction_at_home(
        &temporary_home,
        &NativePrepareNewInstructionRequest {
            targets: vec![target],
        },
    )
    .expect("应预检新提示词");
    assert_eq!(prepared.targets[0].current_estimated_tokens, 5);
    apply_new_instruction_at_home(
        &temporary_home,
        &NativeApplyNewInstructionRequest {
            content: "新的最小提示词".to_owned(),
            targets: vec![NativeApplyNewInstructionTarget {
                agent_id: "claude".to_owned(),
                expected_checksum: prepared.targets[0].current_checksum.clone(),
                file_name: "CLAUDE.md".to_owned(),
                original_path: ".claude/CLAUDE.md".to_owned(),
            }],
        },
    )
    .expect("应写入新提示词");
    assert_eq!(
        fs::read_to_string(claude_root.join("CLAUDE.md")).expect("应读取主提示词"),
        "新的最小提示词"
    );
    assert_eq!(
        fs::read_to_string(claude_root.join("rules/keep.md")).expect("应读取规则"),
        "保留规则"
    );
    fs::remove_dir_all(temporary_home).expect("应清理临时目录");
}

#[test]
fn registers_resources_then_disables_only_their_native_entries() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-resource-organize-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let plugin_root = temporary_home.join(".claude/plugins/cache/market/example");
    let manifestless_plugin_root =
        temporary_home.join(".claude/plugins/cache/official/session-report/abc123");
    fs::create_dir_all(plugin_root.join(".claude-plugin")).expect("应创建 Plugin 目录");
    fs::write(
        plugin_root.join(".claude-plugin/plugin.json"),
        r#"{"name":"example","description":"Example plugin"}"#,
    )
    .expect("应写入 Plugin 清单");
    fs::create_dir_all(plugin_root.join("skills/example")).expect("应创建 Plugin Skill 目录");
    fs::write(
        plugin_root.join("skills/example/SKILL.md"),
        "# Example skill\n",
    )
    .expect("应写入 Plugin Skill");
    fs::create_dir_all(manifestless_plugin_root.join("skills/session-report"))
        .expect("应创建无 manifest Plugin 目录");
    fs::write(
        manifestless_plugin_root.join("skills/session-report/SKILL.md"),
        "---\nname: session-report\n---\n# Session report\n",
    )
    .expect("应写入无 manifest Plugin Skill");
    fs::create_dir_all(temporary_home.join(".claude")).expect("应创建 Claude 目录");
    fs::write(
        temporary_home.join(".claude.json"),
        r#"{"mcpServers":{"github":{"command":"github-mcp","args":["serve"]}}}"#,
    )
    .expect("应写入 MCP 配置");
    fs::write(
        temporary_home.join(".claude/settings.json"),
        r#"{"enabledPlugins":{"example@market":true,"session-report@official":false},"env":{"ANTHROPIC_AUTH_TOKEN":"sk-test-secret","ANTHROPIC_BASE_URL":"https://api.example.test"}}"#,
    )
    .expect("应写入设置");
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");

    let preparation_request = NativePrepareResourceOrganizeRequest {
        api_keys: vec![NativeApiKeyOrganizeCandidate {
            agent_id: "claude".to_owned(),
            base_url_key: Some("ANTHROPIC_BASE_URL".to_owned()),
            key_name: "ANTHROPIC_AUTH_TOKEN".to_owned(),
            original_path: ".claude/settings.json".to_owned(),
            ..Default::default()
        }],
        mcps: vec![NativeMcpOrganizeCandidate {
            agent_id: "claude".to_owned(),
            name: "github".to_owned(),
            original_path: ".claude.json".to_owned(),
            ..Default::default()
        }],
        plugins: vec![
            NativePluginOrganizeCandidate {
                agent_id: "claude".to_owned(),
                identifier: "example@market".to_owned(),
                name: "example".to_owned(),
                original_path: ".claude/plugins/cache/market/example".to_owned(),
                settings_path: ".claude/settings.json".to_owned(),
                ..Default::default()
            },
            NativePluginOrganizeCandidate {
                agent_id: "claude".to_owned(),
                identifier: "session-report@official".to_owned(),
                name: "session-report".to_owned(),
                original_path: ".claude/plugins/cache/official/session-report/abc123".to_owned(),
                settings_path: ".claude/settings.json".to_owned(),
                ..Default::default()
            },
        ],
    };
    let preparation =
        prepare_resources_at_home(&temporary_home, &preparation_request).expect("应完成资源预检");
    assert!(preparation.conflicts.is_empty());
    let backup = create_user_backup_at_home(
        &temporary_home,
        &NativeBackupRequest {
            plans: vec![AgentBackupPlan {
                agent_id: "claude".to_owned(),
                entries: vec![
                    BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::File),
                        modules: vec![BackupModule::Mcp],
                        original_path: ".claude.json".to_owned(),
                        planned_operation: BackupPlannedOperation::Modify,
                    },
                    BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::File),
                        modules: vec![BackupModule::Plugin],
                        original_path: ".claude/settings.json".to_owned(),
                        planned_operation: BackupPlannedOperation::Modify,
                    },
                ],
            }],
        },
    )
    .expect("应创建资源备份");
    let result = organize_resources_at_home(
        &temporary_home,
        &NativeResourceOrganizeRequest {
            native_writes: vec![],
            api_keys: preparation_request.api_keys,
            backup_id: backup.backup_id,
            decisions: vec![],
            mcps: preparation_request.mcps,
            plugins: preparation_request.plugins,
            prepared: preparation,
        },
    )
    .expect("应入库资源");

    assert_eq!(result.mcps.len(), 1);
    assert_eq!(result.plugins.len(), 2);
    assert!(result
        .plugins
        .iter()
        .all(|plugin| plugin.action == "userScopeDisable"));
    assert_eq!(result.api_keys[0].masked_value, "sk-t••••••cret");
    let mcp_config: serde_json::Value = serde_json::from_slice(
        &fs::read(temporary_home.join(".claude.json")).expect("应读取更新后的 MCP 配置"),
    )
    .expect("MCP 配置应为 JSON");
    assert!(mcp_config["mcpServers"]["github"].is_null());
    let settings: serde_json::Value = serde_json::from_slice(
        &fs::read(temporary_home.join(".claude/settings.json")).expect("应读取更新后的设置"),
    )
    .expect("设置应为 JSON");
    assert_eq!(settings["enabledPlugins"]["example@market"], false);
    assert_eq!(settings["enabledPlugins"]["session-report@official"], false);
    assert_eq!(settings["env"]["ANTHROPIC_AUTH_TOKEN"], "sk-test-secret");
    let unchanged_plugin = prepare_resources_at_home(
        &temporary_home,
        &NativePrepareResourceOrganizeRequest {
            api_keys: vec![],
            mcps: vec![],
            plugins: vec![NativePluginOrganizeCandidate {
                agent_id: "claude".to_owned(),
                identifier: "example@market".to_owned(),
                name: "example".to_owned(),
                original_path: ".claude/plugins/cache/market/example".to_owned(),
                settings_path: ".claude/settings.json".to_owned(),
                ..Default::default()
            }],
        },
    )
    .expect("已禁用的既有 Plugin 应可预检");
    assert!(unchanged_plugin.conflicts.is_empty());
    assert_eq!(unchanged_plugin.plugins[0].library_action, "upToDate");
    assert!(!unchanged_plugin.plugins[0].user_enabled);
    fs::write(
        plugin_root.join("skills/example/SKILL.md"),
        "# Changed plugin skill\n",
    )
    .expect("应修改 Plugin 定义");
    let updated_plugin = prepare_resources_at_home(
        &temporary_home,
        &NativePrepareResourceOrganizeRequest {
            api_keys: vec![],
            mcps: vec![],
            plugins: vec![NativePluginOrganizeCandidate {
                agent_id: "claude".to_owned(),
                identifier: "example@market".to_owned(),
                name: "example".to_owned(),
                original_path: ".claude/plugins/cache/market/example".to_owned(),
                settings_path: ".claude/settings.json".to_owned(),
                ..Default::default()
            }],
        },
    )
    .expect("变化后的 Plugin 应可预检");
    assert!(
        updated_plugin.conflicts.is_empty(),
        "Plugin 变化应自动更新而非冲突"
    );
    assert_eq!(updated_plugin.plugins[0].library_action, "update");
    let existing_key = prepare_resources_at_home(
        &temporary_home,
        &NativePrepareResourceOrganizeRequest {
            api_keys: vec![NativeApiKeyOrganizeCandidate {
                agent_id: "claude".to_owned(),
                base_url_key: Some("ANTHROPIC_BASE_URL".to_owned()),
                key_name: "ANTHROPIC_AUTH_TOKEN".to_owned(),
                original_path: ".claude/settings.json".to_owned(),
                ..Default::default()
            }],
            mcps: vec![],
            plugins: vec![],
        },
    )
    .expect("既有 API Key 应可预检");
    assert_eq!(existing_key.api_keys[0].library_status, "existing");
    assert!(temporary_home
        .join(".ageneat/library/mcp/github/resource-meta.json")
        .is_file());
    assert!(temporary_home
        .join(".ageneat/library/plugins/claude/example/catalog.json")
        .is_file());
    let manifestless_metadata: serde_json::Value = serde_json::from_slice(
        &fs::read(
            temporary_home
                .join(".ageneat/library/plugins/claude/session-report/resource-meta.json"),
        )
        .expect("应读取无 manifest Plugin 元数据"),
    )
    .expect("无 manifest Plugin 元数据应为 JSON");
    assert_eq!(manifestless_metadata["spec"]["manifestStatus"], "missing");
    fs::write(
        temporary_home.join(".claude.json"),
        r#"{"mcpServers":{"github":{"url":"https://mcp.example.test"}}}"#,
    )
    .expect("应写入变更后的 MCP 配置");
    let changed_mcp = prepare_resources_at_home(
        &temporary_home,
        &NativePrepareResourceOrganizeRequest {
            api_keys: vec![],
            mcps: vec![NativeMcpOrganizeCandidate {
                agent_id: "claude".to_owned(),
                name: "github".to_owned(),
                original_path: ".claude.json".to_owned(),
                ..Default::default()
            }],
            plugins: vec![],
        },
    )
    .expect("变更后的 MCP 应可预检");
    assert_eq!(changed_mcp.conflicts.len(), 1, "同名但参数不同必须冲突");
    let keys: serde_json::Value = serde_json::from_slice(
        &fs::read(temporary_home.join(".ageneat/secrets/api-registry.json"))
            .expect("应读取密钥注册表"),
    )
    .expect("密钥注册表应为 JSON");
    assert!(keys["entries"][0].get("value").is_none(), "Registry 不得保存明文 Key");
    assert_eq!(keys["entries"][0]["secretRef"]["store"], "macosKeychain");
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn scans_organizes_configures_and_restores_skills_for_both_agents() {
    for agent in ["claude", "codex"] {
        let temporary_home = std::env::temp_dir().join(format!(
            "ageneat-skill-organize-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("系统时间应有效")
                .as_nanos()
        ));
        let skill = temporary_home.join(format!(".{agent}/skills/example-skill"));
        fs::create_dir_all(&skill).expect("应创建 Skill");
        fs::write(
            skill.join("SKILL.md"),
            "---\nname: example-skill\ndescription: Example skill\n---\n# Skill\n",
        )
        .expect("应写入 Skill");
        let scan =
            scan_agent_files_at_home(&temporary_home, agent, &[format!(".{agent}/skills")], &[])
                .unwrap();
        assert!(!scan.files.is_empty());
        initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
        let preparation = prepare_skills_at_home(
            &temporary_home,
            &NativePrepareSkillOrganizeRequest {
                candidates: vec![NativeSkillOrganizeCandidate {
                    agent_id: agent.to_owned(),
                    original_path: format!(".{agent}/skills/example-skill"),
                    expected_entry_type: BackupEntryType::Directory,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                    remove_source: true,
                }],
            },
        )
        .expect("应完成 Skill 预检");
        assert!(preparation.conflicts.is_empty());
        let backup = create_user_backup_at_home(
            &temporary_home,
            &NativeBackupRequest {
                plans: vec![AgentBackupPlan {
                    agent_id: agent.to_owned(),
                    entries: vec![BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::Directory),
                        modules: vec![BackupModule::Skill],
                        original_path: format!(".{agent}/skills/example-skill"),
                        planned_operation: BackupPlannedOperation::Move,
                    }],
                }],
            },
        )
        .expect("应创建 Skill 备份");
        assert!(temporary_home
            .join(format!(
                ".ageneat/backups/{}/{agent}/.{agent}/skills/example-skill/SKILL.md",
                backup.backup_id
            ))
            .is_file());
        let result = organize_skills_at_home(
            &temporary_home,
            &NativeOrganizeSkillsRequest {
                backup_id: backup.backup_id.clone(),
                candidates: preparation.candidates,
                decisions: vec![],
                native_writes: vec![],
            },
        )
        .expect("应入库 Skill");
        assert_eq!(result.skills.len(), 1);
        assert!(!skill.exists());
        assert!(temporary_home
            .join(".ageneat/library/skills/example-skill/SKILL.md")
            .is_file());
        let metadata: serde_json::Value = serde_json::from_slice(
            &fs::read(
                temporary_home.join(".ageneat/library/skills/example-skill/resource-meta.json"),
            )
            .expect("应读取 Skill 元数据"),
        )
        .expect("Skill 元数据应为 JSON");
        assert_eq!(metadata["name"], "example-skill");
        assert_eq!(
            metadata["metrics"]["skillTotalBytes"],
            metadata["metrics"]["fullLoadBytes"]
        );
        assert_eq!(metadata["metrics"]["extraFileCount"], 0);
        let registry: serde_json::Value = serde_json::from_slice(
            &fs::read(temporary_home.join(".ageneat/library/registry.json")).expect("应读取注册表"),
        )
        .expect("注册表应为 JSON");
        let entry = &registry["entries"]["skill/example-skill"];
        assert!(entry.get("description").is_none());
        assert!(entry.get("summary").is_none());
        let project_root = temporary_home.join("project");
        fs::create_dir_all(&project_root).unwrap();
        let input = crate::models::project::ProjectInput {
            path: project_root.to_string_lossy().into_owned(),
            agent_id: agent.into(),
            resources: vec![crate::models::preset::PresetResourceReference {
                resource_id: "skill/example-skill".into(),
                order: None,
                version: None,
            }],
            git_ignore_mode: None,
        };
        let plan = crate::models::project::ProjectPlan {
            snapshot: super::project::snapshot(&temporary_home, &input).unwrap(),
            resources: input.resources.clone(),
            writes: vec![],
            conflicts: vec![],
            retained_paths: vec![],
            skills: vec![crate::models::project::ProjectSkillWrite {
                resource_id: Some("skill/example-skill".into()),
                path: format!(".{agent}/skills/example-skill"),
                replace: false,
            }],
        };
        super::project::apply(&temporary_home, &plan).unwrap();
        let lock: serde_json::Value = serde_json::from_slice(
            &fs::read(project_root.join(format!(".ageneat/{agent}/project-lock.json"))).unwrap(),
        )
        .unwrap();
        assert_eq!(lock["agentId"], agent);
        assert_eq!(lock["resources"][0]["resourceId"], "skill/example-skill");
        assert!(project_root
            .join(format!(".{agent}/skills/example-skill/SKILL.md"))
            .is_file());
        restore_backup_at_home(
            &temporary_home,
            &NativeRestoreBackupRequest {
                backup_id: backup.backup_id.clone(),
                agent_id: Some(agent.to_owned()),
            },
        )
        .expect("应恢复 Agent Skill 目录");
        assert!(skill.join("SKILL.md").is_file());
        fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
    }
}


#[cfg(unix)]
#[test]
fn copies_an_unselected_agent_skill_and_keeps_its_source() {
    use std::os::unix::fs::symlink;

    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-skill-copy-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let source_skill = temporary_home.join("custom-skills/shared-skill");
    let claude_link = temporary_home.join(".claude/skills/shared-skill");
    fs::create_dir_all(&source_skill).expect("应创建自定义 Skill");
    fs::create_dir_all(claude_link.parent().expect("应创建 Claude Skill 目录"))
        .expect("应创建 Claude Skill 目录");
    fs::write(
        source_skill.join("SKILL.md"),
        "---\nname: shared-skill\ndescription: Shared skill\n---\n# Skill\n",
    )
    .expect("应写入 Pi Skill");
    symlink("../../custom-skills/shared-skill", &claude_link).expect("应创建 Claude 链接");
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
    let preparation = prepare_skills_at_home(
        &temporary_home,
        &NativePrepareSkillOrganizeRequest {
            candidates: vec![NativeSkillOrganizeCandidate {
                agent_id: "claude".to_owned(),
                original_path: ".claude/skills/shared-skill".to_owned(),
                expected_entry_type: BackupEntryType::Symlink,
                source_mode: crate::models::skill_organize::SkillSourceMode::Copy,
                remove_source: true,
            }],
        },
    )
    .expect("应预检目录外来源的 Skill");
    assert_eq!(
        preparation.candidates[0].source_mode,
        crate::models::skill_organize::SkillSourceMode::Copy
    );
    assert_eq!(preparation.candidates[0].entity_scope, "externalTarget");
    let backup = create_user_backup_at_home(
        &temporary_home,
        &NativeBackupRequest {
            plans: vec![AgentBackupPlan {
                agent_id: "claude".to_owned(),
                entries: vec![BackupPlanEntry {
                    expected_entry_type: Some(BackupEntryType::Symlink),
                    modules: vec![BackupModule::Skill],
                    original_path: ".claude/skills/shared-skill".to_owned(),
                    planned_operation: BackupPlannedOperation::Remove,
                }],
            }],
        },
    )
    .expect("应创建软链接备份");
    organize_skills_at_home(
        &temporary_home,
        &NativeOrganizeSkillsRequest {
            backup_id: backup.backup_id.clone(),
            candidates: preparation.candidates,
            decisions: vec![],
            native_writes: vec![],
        },
    )
    .expect("应复制入库");
    assert!(!claude_link.exists());
    assert!(source_skill.is_dir(), "未选择整理的外部来源不得被改动");
    assert!(temporary_home
        .join(".ageneat/library/skills/shared-skill")
        .is_dir());
    fs::write(
        temporary_home.join(".ageneat/library/skills/shared-skill/SKILL.md"),
        "---\nname: shared-skill\ndescription: Updated by user\n---\n# Updated\n",
    )
    .expect("用户可更新 Library Skill");
    restore_backup_at_home(
        &temporary_home,
        &NativeRestoreBackupRequest {
            backup_id: backup.backup_id,
            agent_id: Some("claude".to_owned()),
        },
    )
    .expect("恢复软链接不应校验 Library Skill 版本");
    assert_eq!(
        fs::read_link(&claude_link).expect("应恢复为 Library 链接"),
        std::path::PathBuf::from("../../.ageneat/library/skills/shared-skill")
    );
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[cfg(unix)]
#[test]
fn classifies_a_link_target_in_the_scanned_entity_batch() {
    use std::os::unix::fs::symlink;

    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-scanned-link-target-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let shared_skill = temporary_home.join(".agents/skills/shared-skill");
    let claude_link = temporary_home.join(".claude/skills/shared-skill");
    fs::create_dir_all(&shared_skill).expect("应创建共享 Skill");
    fs::create_dir_all(claude_link.parent().expect("应创建 Claude Skill 目录"))
        .expect("应创建 Claude Skill 目录");
    fs::write(
        shared_skill.join("SKILL.md"),
        "---\nname: shared-skill\ndescription: Shared skill\n---\n# Skill\n",
    )
    .expect("应写入共享 Skill");
    symlink("../../.agents/skills/shared-skill", &claude_link).expect("应创建 Claude 链接");
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");

    let preparation = prepare_skills_at_home(
        &temporary_home,
        &NativePrepareSkillOrganizeRequest {
            candidates: vec![
                NativeSkillOrganizeCandidate {
                    agent_id: "claude".to_owned(),
                    original_path: ".claude/skills/shared-skill".to_owned(),
                    expected_entry_type: BackupEntryType::Symlink,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Copy,
                    remove_source: true,
                },
                NativeSkillOrganizeCandidate {
                    agent_id: "agentsSharedSkills".to_owned(),
                    original_path: ".agents/skills/shared-skill".to_owned(),
                    expected_entry_type: BackupEntryType::Directory,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                    remove_source: true,
                },
            ],
        },
    )
    .expect("应预检扫描内链接 Target");

    assert!(preparation
        .candidates
        .iter()
        .any(
            |candidate| candidate.expected_entry_type == BackupEntryType::Directory
                && candidate.entity_scope == "source"
        ));
    assert!(preparation
        .candidates
        .iter()
        .any(
            |candidate| candidate.expected_entry_type == BackupEntryType::Symlink
                && candidate.entity_scope == "scannedTarget"
        ));
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[cfg(unix)]
#[test]
fn relinks_an_unselected_scanned_link_after_moving_its_same_batch_target() {
    use std::os::unix::fs::symlink;

    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-same-batch-relink-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let shared_skill = temporary_home.join(".agents/skills/shared-skill");
    let claude_link = temporary_home.join(".claude/skills/shared-skill");
    fs::create_dir_all(&shared_skill).expect("应创建共享 Skill");
    fs::create_dir_all(claude_link.parent().expect("应创建 Claude Skill 目录"))
        .expect("应创建 Claude Skill 目录");
    fs::write(
        shared_skill.join("SKILL.md"),
        "---\nname: shared-skill\ndescription: Shared skill\n---\n# Skill\n",
    )
    .expect("应写入共享 Skill");
    symlink("../../.agents/skills/shared-skill", &claude_link).expect("应创建 Claude 链接");
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");

    let preparation = prepare_skills_at_home(
        &temporary_home,
        &NativePrepareSkillOrganizeRequest {
            candidates: vec![
                NativeSkillOrganizeCandidate {
                    agent_id: "claude".to_owned(),
                    original_path: ".claude/skills/shared-skill".to_owned(),
                    expected_entry_type: BackupEntryType::Symlink,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Copy,
                    remove_source: false,
                },
                NativeSkillOrganizeCandidate {
                    agent_id: "agentsSharedSkills".to_owned(),
                    original_path: ".agents/skills/shared-skill".to_owned(),
                    expected_entry_type: BackupEntryType::Directory,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                    remove_source: true,
                },
            ],
        },
    )
    .expect("应预检同批链接与本体");
    let backup = create_user_backup_at_home(
        &temporary_home,
        &NativeBackupRequest {
            plans: vec![
                AgentBackupPlan {
                    agent_id: "claude".to_owned(),
                    entries: vec![BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::Symlink),
                        modules: vec![BackupModule::Skill],
                        original_path: ".claude/skills/shared-skill".to_owned(),
                        planned_operation: BackupPlannedOperation::Remove,
                    }],
                },
                AgentBackupPlan {
                    agent_id: "agentsSharedSkills".to_owned(),
                    entries: vec![BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::Directory),
                        modules: vec![BackupModule::Skill],
                        original_path: ".agents/skills/shared-skill".to_owned(),
                        planned_operation: BackupPlannedOperation::Move,
                    }],
                },
            ],
        },
    )
    .expect("应备份同批链接与本体");

    organize_skills_at_home(
        &temporary_home,
        &NativeOrganizeSkillsRequest {
            backup_id: backup.backup_id.clone(),
            candidates: preparation.candidates,
            decisions: vec![],
            native_writes: vec![],
        },
    )
    .expect("应入库并重链");

    assert!(!shared_skill.exists(), "已选中的本体应在入库后移除");
    assert!(claude_link.is_symlink(), "未选中的链接应被保留");
    assert_eq!(
        fs::read_link(&claude_link).expect("应读取重链目标"),
        std::path::PathBuf::from("../../.ageneat/library/skills/shared-skill")
    );
    assert!(
        claude_link.join("SKILL.md").is_file(),
        "重链应指向可用的 Library Skill"
    );
    let backup_link = temporary_home
        .join(".ageneat/backups")
        .join(&backup.backup_id)
        .join("claude/.claude/skills/shared-skill");
    assert_eq!(
        fs::read_link(backup_link).expect("备份应保留原始链接"),
        std::path::PathBuf::from("../../.agents/skills/shared-skill")
    );
    fs::remove_dir_all(temporary_home).expect("应清理临时目录");
}

#[test]
fn moves_shared_skill_to_library_and_keeps_custom_copy_source() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-shared-skill-organize-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let moved_skill = temporary_home.join(".agents/skills/moved-skill");
    let copied_skill = temporary_home.join(".agents/skills/copied-skill");
    for skill in [&moved_skill, &copied_skill] {
        fs::create_dir_all(skill).expect("应创建共享 Skill");
        let name = skill.file_name().expect("应有名称").to_string_lossy();
        fs::write(
            skill.join("SKILL.md"),
            format!("---\nname: {name}\ndescription: Shared skill\n---\n# Skill\n"),
        )
        .expect("应写入共享 Skill");
    }
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
    let preparation = prepare_skills_at_home(
        &temporary_home,
        &NativePrepareSkillOrganizeRequest {
            candidates: vec![
                NativeSkillOrganizeCandidate {
                    agent_id: "agentsSharedSkills".to_owned(),
                    original_path: ".agents/skills/moved-skill".to_owned(),
                    expected_entry_type: BackupEntryType::Directory,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                    remove_source: true,
                },
                NativeSkillOrganizeCandidate {
                    agent_id: "agentsSharedSkills".to_owned(),
                    original_path: ".agents/skills/copied-skill".to_owned(),
                    expected_entry_type: BackupEntryType::Directory,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Copy,
                    remove_source: false,
                },
            ],
        },
    )
    .expect("应预检共享 Skill");
    let backup = create_user_backup_at_home(
        &temporary_home,
        &NativeBackupRequest {
            plans: vec![AgentBackupPlan {
                agent_id: "agentsSharedSkills".to_owned(),
                entries: vec![BackupPlanEntry {
                    expected_entry_type: Some(BackupEntryType::Directory),
                    modules: vec![BackupModule::Skill],
                    original_path: ".agents/skills/moved-skill".to_owned(),
                    planned_operation: BackupPlannedOperation::Move,
                }],
            }],
        },
    )
    .expect("应备份待迁移共享 Skill");
    organize_skills_at_home(
        &temporary_home,
        &NativeOrganizeSkillsRequest {
            backup_id: backup.backup_id,
            candidates: preparation.candidates,
            decisions: vec![],
            native_writes: vec![],
        },
    )
    .expect("应整理共享 Skill");
    assert!(!moved_skill.exists(), "move 后共享来源应保持干净");
    assert!(copied_skill.is_dir(), "Custom 未选中的 Skill 应保留原实体");
    assert!(temporary_home
        .join(".ageneat/library/skills/moved-skill")
        .is_dir());
    assert!(temporary_home
        .join(".ageneat/library/skills/copied-skill")
        .is_dir());
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn compares_every_same_name_skill_with_library_when_all_differ() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-library-skill-conflicts-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let library_skill = temporary_home.join(".ageneat/library/skills/shared-name");
    let claude_skill = temporary_home.join(".claude/skills/shared-name");
    let shared_skill = temporary_home.join(".agents/skills/shared-name");
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
    fs::create_dir_all(&library_skill).expect("应创建 Library Skill");
    fs::write(
        library_skill.join("SKILL.md"),
        "---\nname: shared-name\ndescription: Shared skill\n---\n# Library\n",
    )
    .expect("应写入 Library Skill");
    let registry_path = temporary_home.join(".ageneat/library/registry.json");
    let mut registry: serde_json::Value =
        serde_json::from_slice(&fs::read(&registry_path).expect("应读取 Registry"))
            .expect("Registry 应为 JSON");
    registry["entries"]["skill/shared-name"] = serde_json::json!({
        "path": "skills/shared-name",
        "type": "skill",
    });
    fs::write(
        &registry_path,
        serde_json::to_vec(&registry).expect("应序列化 Registry"),
    )
    .expect("应写入 Registry");
    for (path, body) in [(&claude_skill, "# Claude\n"), (&shared_skill, "# Shared\n")] {
        fs::create_dir_all(path).expect("应创建 Agent Skill");
        fs::write(
            path.join("SKILL.md"),
            format!("---\nname: shared-name\ndescription: Shared skill\n---\n{body}"),
        )
        .expect("应写入 Agent Skill");
    }

    let preparation = prepare_skills_at_home(
        &temporary_home,
        &NativePrepareSkillOrganizeRequest {
            candidates: vec![
                NativeSkillOrganizeCandidate {
                    agent_id: "claude".to_owned(),
                    original_path: ".claude/skills/shared-name".to_owned(),
                    expected_entry_type: BackupEntryType::Directory,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                    remove_source: true,
                },
                NativeSkillOrganizeCandidate {
                    agent_id: "agentsSharedSkills".to_owned(),
                    original_path: ".agents/skills/shared-name".to_owned(),
                    expected_entry_type: BackupEntryType::Directory,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                    remove_source: true,
                },
            ],
        },
    )
    .expect("应预检与 Library 的同名 Skill 冲突");

    assert_eq!(preparation.conflicts.len(), 2);
    assert!(preparation
        .conflicts
        .iter()
        .all(|conflict| conflict.existing_source == "Ageneat library"));
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn replaces_the_first_same_batch_skill_with_the_later_conflict_peer() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-skill-conflict-replace-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let claude_skill = temporary_home.join(".claude/skills/shared-name");
    let shared_skill = temporary_home.join(".agents/skills/shared-name");
    for (path, body) in [(&claude_skill, "# Claude\n"), (&shared_skill, "# Shared\n")] {
        fs::create_dir_all(path).expect("应创建 Skill 目录");
        fs::write(
            path.join("SKILL.md"),
            format!("---\nname: shared-name\ndescription: Shared skill\n---\n{body}"),
        )
        .expect("应写入 Skill");
    }
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
    let preparation = prepare_skills_at_home(
        &temporary_home,
        &NativePrepareSkillOrganizeRequest {
            candidates: vec![
                NativeSkillOrganizeCandidate {
                    agent_id: "claude".to_owned(),
                    original_path: ".claude/skills/shared-name".to_owned(),
                    expected_entry_type: BackupEntryType::Directory,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                    remove_source: true,
                },
                NativeSkillOrganizeCandidate {
                    agent_id: "agentsSharedSkills".to_owned(),
                    original_path: ".agents/skills/shared-name".to_owned(),
                    expected_entry_type: BackupEntryType::Directory,
                    source_mode: crate::models::skill_organize::SkillSourceMode::Move,
                    remove_source: true,
                },
            ],
        },
    )
    .expect("应预检同批 Skill 冲突");
    assert_eq!(preparation.conflicts.len(), 1);
    assert_eq!(preparation.conflicts[0].existing_source, "/.agents");

    let backup = create_user_backup_at_home(
        &temporary_home,
        &NativeBackupRequest {
            plans: vec![
                AgentBackupPlan {
                    agent_id: "claude".to_owned(),
                    entries: vec![BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::Directory),
                        modules: vec![BackupModule::Skill],
                        original_path: ".claude/skills/shared-name".to_owned(),
                        planned_operation: BackupPlannedOperation::Move,
                    }],
                },
                AgentBackupPlan {
                    agent_id: "agentsSharedSkills".to_owned(),
                    entries: vec![BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::Directory),
                        modules: vec![BackupModule::Skill],
                        original_path: ".agents/skills/shared-name".to_owned(),
                        planned_operation: BackupPlannedOperation::Move,
                    }],
                },
            ],
        },
    )
    .expect("应备份同批 Skill");
    let result = organize_skills_at_home(
        &temporary_home,
        &NativeOrganizeSkillsRequest {
            backup_id: backup.backup_id,
            candidates: preparation.candidates,
            decisions: vec![crate::models::skill_organize::SkillConflictDecision {
                original_path: ".claude/skills/shared-name".to_owned(),
                resolution: crate::models::skill_organize::SkillConflictResolution::Replace,
                new_skill_name: None,
            }],
            native_writes: vec![],
        },
    )
    .expect("replace 应以 B 写入 Library");
    assert_eq!(result.skills.len(), 1);
    assert!(!shared_skill.exists(), "A 应在替换后清理");
    assert!(!claude_skill.exists(), "B 完成迁移后应清理");
    assert!(
        fs::read_to_string(temporary_home.join(".ageneat/library/skills/shared-name/SKILL.md"))
            .expect("应读取入库 Skill")
            .contains("# Claude"),
        "Library 应保留 B 的内容"
    );
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn initializes_core_data_and_preserves_user_changed_presets() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-initialization-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    fs::create_dir_all(&temporary_home).expect("应创建临时用户目录");

    initialize_ageneat_data_at_home(&temporary_home).expect("应完成初始化");

    let data_root = temporary_home.join(".ageneat");
    let setting: serde_json::Value =
        serde_json::from_slice(&fs::read(data_root.join("setting.json")).expect("应读取设置文件"))
            .expect("设置文件应为 JSON");
    assert_eq!(setting["locale"], "en-US");
    assert_eq!(setting["theme"], "light");
    assert_eq!(setting["resourcePolicy"]["schemaVersion"], 1);

    let registry: serde_json::Value = serde_json::from_slice(
        &fs::read(data_root.join("library/registry.json")).expect("应读取注册表"),
    )
    .expect("注册表应为 JSON");
    assert_eq!(
        registry["entries"].as_object().map(|entries| entries.len()),
        Some(2)
    );
    let entry = &registry["entries"]["instruction/ageneat-default-user"];
    assert_eq!(entry["status"], "active");
    assert!(entry.get("description").is_none());
    assert!(entry.get("summary").is_none());

    let user_module = data_root.join("library/instructions/user/ageneat-default-user.md");
    let project_module = data_root.join("library/instructions/project/ageneat-default-project.md");
    assert!(user_module.is_file());
    assert!(project_module.is_file());
    let user_contents = fs::read_to_string(&user_module).expect("应读取用户预设");
    assert!(user_contents.contains("authorOrigin: preset"));
    assert!(user_contents.contains("bodySizeBytes:"));

    fs::write(&user_module, "# 用户自定义内容\n").expect("应修改用户预设");
    fs::remove_file(&project_module).expect("应删除项目预设");
    initialize_ageneat_data_at_home(&temporary_home).expect("再次初始化应成功");

    assert_eq!(
        fs::read_to_string(&user_module).expect("应保留用户修改"),
        "# 用户自定义内容\n"
    );
    assert!(!project_module.exists(), "已删除的预设不应自动恢复");
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn reads_user_resource_policy_without_agent_specific_handling() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-resource-policy-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let settings_root = temporary_home.join(".ageneat");
    fs::create_dir_all(&settings_root).expect("应创建设置目录");
    fs::write(
        settings_root.join("setting.json"),
        r#"{"resourcePolicy":{"schemaVersion":1,"rules":[{"agentId":"codex","kind":"instruction","scan":false}]}}"#,
    )
    .expect("应写入设置文件");

    assert_eq!(
        read_resource_policy_at_home(&temporary_home).expect("应读取策略"),
        serde_json::json!({
            "schemaVersion": 1,
            "rules": [{ "agentId": "codex", "kind": "instruction", "scan": false }],
        })
    );
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn tracks_completion_separately_from_ageneat_directory_creation() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-completion-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    fs::create_dir_all(&temporary_home).expect("应创建临时用户目录");

    assert_eq!(
        get_initialization_status_at_home(&temporary_home)
            .expect("应读取缺失目录状态")
            .status,
        InitializationStage::FindAgent
    );
    initialize_ageneat_data_at_home(&temporary_home).expect("应创建 Ageneat 数据目录");
    assert_eq!(
        get_initialization_status_at_home(&temporary_home)
            .expect("创建目录后仍应读取状态")
            .status,
        InitializationStage::FindAgent
    );
    complete_initialization_at_home(&temporary_home).expect("应提交初始化完成状态");
    assert_eq!(
        get_initialization_status_at_home(&temporary_home)
            .expect("应读取完成状态")
            .status,
        InitializationStage::Done
    );

    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn restores_backup_and_resets_first_run_data_after_organize_interruption() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-interrupted-initialization-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let source = temporary_home.join(".claude/CLAUDE.md");
    fs::create_dir_all(source.parent().expect("应有父目录")).expect("应创建 Claude 目录");
    fs::write(&source, "整理前内容").expect("应写入原始提示词");
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
    let backup = create_user_backup_at_home(
        &temporary_home,
        &NativeBackupRequest {
            plans: vec![AgentBackupPlan {
                agent_id: "claude".to_owned(),
                entries: vec![BackupPlanEntry {
                    expected_entry_type: Some(BackupEntryType::File),
                    modules: vec![BackupModule::Instruction],
                    original_path: ".claude/CLAUDE.md".to_owned(),
                    planned_operation: BackupPlannedOperation::Remove,
                }],
            }],
        },
    )
    .expect("应创建初始化备份");
    fs::write(&source, "整理中改写内容").expect("应模拟整理改写");
    fs::write(
        temporary_home.join(".ageneat/library/interrupted-resource.txt"),
        "本次整理数据",
    )
    .expect("应模拟 Library 写入");
    set_initialization_status_at_home(
        &temporary_home,
        &NativeSetInitializationStatusRequest {
            status: InitializationStage::Organize,
            backup_id: Some(backup.backup_id.clone()),
        },
    )
    .expect("应写入整理中状态");

    let recovered =
        recover_interrupted_initialization_at_home(&temporary_home).expect("应恢复中断的初始化");

    assert_eq!(recovered.status, InitializationStage::FindAgent);
    assert_eq!(
        fs::read_to_string(&source).expect("应恢复原始提示词"),
        "整理前内容"
    );
    assert!(!temporary_home.join(".ageneat/library").exists());
    assert!(!temporary_home
        .join(".ageneat/backups")
        .join(backup.backup_id)
        .exists());
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn restarts_non_mutating_stages_and_preserves_new_instruction_page() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-initialization-stage-recovery-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
    set_initialization_status_at_home(
        &temporary_home,
        &NativeSetInitializationStatusRequest {
            status: InitializationStage::ConflictCheck,
            backup_id: Some("20260914-041505Z".to_owned()),
        },
    )
    .expect("应写入冲突检查状态");
    let interrupted_backup = temporary_home.join(".ageneat/backups/20260914-041505Z");
    fs::create_dir_all(&interrupted_backup).expect("应创建待清理备份");

    assert_eq!(
        recover_interrupted_initialization_at_home(&temporary_home)
            .expect("应重置无改动阶段")
            .status,
        InitializationStage::FindAgent
    );
    assert!(!interrupted_backup.exists(), "冲突检查中断应删除本次备份");

    set_initialization_status_at_home(
        &temporary_home,
        &NativeSetInitializationStatusRequest {
            status: InitializationStage::NewInstruction,
            backup_id: None,
        },
    )
    .expect("应写入新提示词状态");
    assert_eq!(
        recover_interrupted_initialization_at_home(&temporary_home)
            .expect("应保留新提示词页面")
            .status,
        InitializationStage::NewInstruction
    );
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn discards_only_the_current_prepared_backup_and_returns_to_scan() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-discard-prepared-backup-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
    let backup_id = "20260926-000000Z";
    let backup_path = temporary_home.join(".ageneat/backups").join(backup_id);
    fs::create_dir_all(&backup_path).expect("应创建待丢弃备份");
    set_initialization_status_at_home(
        &temporary_home,
        &NativeSetInitializationStatusRequest {
            status: InitializationStage::ConflictCheck,
            backup_id: Some(backup_id.to_owned()),
        },
    )
    .expect("应写入冲突检查状态");

    let result = discard_prepared_backup_at_home(
        &temporary_home,
        &NativeDiscardPreparedBackupRequest {
            backup_id: backup_id.to_owned(),
        },
    )
    .expect("应丢弃待执行备份");

    assert_eq!(result.status, InitializationStage::Scan);
    assert!(result.backup_id.is_none());
    assert!(!backup_path.exists(), "回退前的备份应被删除");
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn does_not_discard_backup_after_organization_has_started() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-discard-organizing-backup-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
    let backup_id = "20260926-000001Z";
    let backup_path = temporary_home.join(".ageneat/backups").join(backup_id);
    fs::create_dir_all(&backup_path).expect("应创建整理中备份");
    set_initialization_status_at_home(
        &temporary_home,
        &NativeSetInitializationStatusRequest {
            status: InitializationStage::Organize,
            backup_id: Some(backup_id.to_owned()),
        },
    )
    .expect("应写入整理中状态");

    let result = discard_prepared_backup_at_home(
        &temporary_home,
        &NativeDiscardPreparedBackupRequest {
            backup_id: backup_id.to_owned(),
        },
    );

    assert!(result.is_err(), "开始整理后不得丢弃恢复备份");
    assert!(backup_path.exists(), "开始整理后的备份必须保留");
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn disambiguates_same_name_instruction_modules_with_parent_paths() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-instruction-name-disambiguation-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    for path in [
        temporary_home.join(".claude/rules/frontend/style.md"),
        temporary_home.join(".claude/rules/backend/style.md"),
    ] {
        fs::create_dir_all(path.parent().expect("应创建规则目录")).expect("应创建规则目录");
        fs::write(path, "# Style\n").expect("应写入规则文件");
    }
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");

    let preparation = prepare_instructions_at_home(
        &temporary_home,
        &NativePrepareInstructionOrganizeRequest {
            agent_id: "claude".to_owned(),
            sources: vec![
                InstructionOrganizeSource {
                    original_path: ".claude/rules/frontend/style.md".to_owned(),
                    source_type: InstructionSourceType::Rule,
                    module_file_name: "claude-rule-frontend-style.md".to_owned(),
                    remove_source: true,
                    description: "从 Claude Code 迁移的用户级 Instruction".to_owned(),
                },
                InstructionOrganizeSource {
                    original_path: ".claude/rules/backend/style.md".to_owned(),
                    source_type: InstructionSourceType::Rule,
                    module_file_name: "claude-rule-backend-style.md".to_owned(),
                    remove_source: true,
                    description: "从 Claude Code 迁移的用户级 Instruction".to_owned(),
                },
            ],
        },
    )
    .expect("应预检同名规则");
    let names = preparation
        .candidates
        .iter()
        .map(|candidate| candidate.module_file_name.as_str())
        .collect::<BTreeSet<_>>();
    assert_eq!(
        names,
        BTreeSet::from([
            "claude-rule-backend-style.md",
            "claude-rule-frontend-style.md",
        ])
    );
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn migrates_backed_up_claude_instructions_and_keeps_included_files() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-instruction-organize-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let claude_root = temporary_home.join(".claude");
    let main_path = claude_root.join("CLAUDE.md");
    let rule_path = claude_root.join("rules/style.md");
    let included_path = claude_root.join("additional.md");
    fs::create_dir_all(rule_path.parent().expect("应创建规则目录")).expect("应创建规则目录");
    fs::write(&main_path, "# Main\n@additional.md\n").expect("应写入主 Instruction");
    fs::write(&rule_path, "# Rule\n").expect("应写入规则 Instruction");
    fs::write(&included_path, "# Included\n").expect("应写入引用 Instruction");
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
    let preparation = prepare_instructions_at_home(
        &temporary_home,
        &NativePrepareInstructionOrganizeRequest {
            agent_id: "claude".to_owned(),
            sources: vec![
                InstructionOrganizeSource {
                    original_path: ".claude/CLAUDE.md".to_owned(),
                    source_type: InstructionSourceType::Main,
                    module_file_name: "claude-main-CLAUDE.md".to_owned(),
                    remove_source: true,
                    description: "从 Claude Code 迁移的用户级 Instruction".to_owned(),
                },
                InstructionOrganizeSource {
                    original_path: ".claude/rules/style.md".to_owned(),
                    source_type: InstructionSourceType::Rule,
                    module_file_name: "claude-rule-style.md".to_owned(),
                    remove_source: true,
                    description: "从 Claude Code 迁移的用户级 Instruction".to_owned(),
                },
                InstructionOrganizeSource {
                    original_path: ".claude/additional.md".to_owned(),
                    source_type: InstructionSourceType::Included,
                    module_file_name: "claude-included-additional.md".to_owned(),
                    remove_source: false,
                    description: "从 Claude Code 迁移的用户级 Instruction".to_owned(),
                },
            ],
        },
    )
    .expect("应预检 Instruction");

    let backup = create_user_backup_at_home(
        &temporary_home,
        &NativeBackupRequest {
            plans: vec![AgentBackupPlan {
                agent_id: "claude".to_owned(),
                entries: vec![
                    BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::File),
                        modules: vec![BackupModule::Instruction],
                        original_path: ".claude/CLAUDE.md".to_owned(),
                        planned_operation: BackupPlannedOperation::Remove,
                    },
                    BackupPlanEntry {
                        expected_entry_type: Some(BackupEntryType::File),
                        modules: vec![BackupModule::Instruction],
                        original_path: ".claude/rules/style.md".to_owned(),
                        planned_operation: BackupPlannedOperation::Remove,
                    },
                ],
            }],
        },
    )
    .expect("应创建 Instruction 备份");

    let result = organize_instructions_at_home(
        &temporary_home,
        &NativeInstructionOrganizeRequest {
            agent_id: "claude".to_owned(),
            backup_id: backup.backup_id.clone(),
            candidates: preparation.candidates,
            sources: vec![
                InstructionOrganizeSource {
                    original_path: ".claude/CLAUDE.md".to_owned(),
                    source_type: InstructionSourceType::Main,
                    module_file_name: "claude-main-CLAUDE.md".to_owned(),
                    remove_source: true,
                    description: "从 Claude Code 迁移的用户级 Instruction".to_owned(),
                },
                InstructionOrganizeSource {
                    original_path: ".claude/rules/style.md".to_owned(),
                    source_type: InstructionSourceType::Rule,
                    module_file_name: "claude-rule-style.md".to_owned(),
                    remove_source: true,
                    description: "从 Claude Code 迁移的用户级 Instruction".to_owned(),
                },
                InstructionOrganizeSource {
                    original_path: ".claude/additional.md".to_owned(),
                    source_type: InstructionSourceType::Included,
                    module_file_name: "claude-included-additional.md".to_owned(),
                    remove_source: false,
                    description: "从 Claude Code 迁移的用户级 Instruction".to_owned(),
                },
            ],
        },
    )
    .expect("应迁移 Instruction");

    assert_eq!(result.modules.len(), 3);
    assert!(!main_path.exists(), "主文件应已删除");
    assert!(!rule_path.exists(), "规则文件应已删除");
    assert_eq!(
        fs::read_to_string(&included_path).expect("应保留引用文件"),
        "# Included\n"
    );

    let migrated_directory = temporary_home.join(".ageneat/library/instructions/user/migrated");
    let migrated_files = fs::read_dir(&migrated_directory)
        .expect("应读取迁移目录")
        .collect::<Result<Vec<_>, _>>()
        .expect("应读取迁移文件");
    assert_eq!(migrated_files.len(), 3);
    let migrated_contents = migrated_files
        .iter()
        .map(|entry| fs::read_to_string(entry.path()).expect("应读取迁移 Module"))
        .collect::<Vec<_>>();
    assert!(migrated_contents
        .iter()
        .all(|contents| contents.contains("authorOrigin: nativeMigrated")));
    assert!(migrated_contents
        .iter()
        .any(|contents| contents.ends_with("# Main\n@additional.md\n")));
    assert!(migrated_directory
        .join("claude-main-CLAUDE.md")
        .is_file());

    let registry: serde_json::Value = serde_json::from_slice(
        &fs::read(temporary_home.join(".ageneat/library/registry.json")).expect("应读取注册表"),
    )
    .expect("注册表应为 JSON");
    assert_eq!(
        registry["entries"].as_object().map(|entries| entries.len()),
        Some(5)
    );

    let restore = restore_backup_at_home(
        &temporary_home,
        &NativeRestoreBackupRequest {
            backup_id: backup.backup_id,
            agent_id: None,
        },
    )
    .expect("应恢复 Instruction 备份");
    assert_eq!(restore.restored_entry_count, 2);
    assert_eq!(
        fs::read_to_string(&main_path).expect("应恢复主文件"),
        "# Main\n@additional.md\n"
    );
    assert_eq!(
        fs::read_to_string(&rule_path).expect("应恢复规则文件"),
        "# Rule\n"
    );
    let repeated_preparation = prepare_instructions_at_home(
        &temporary_home,
        &NativePrepareInstructionOrganizeRequest {
            agent_id: "claude".to_owned(),
            sources: vec![InstructionOrganizeSource {
                original_path: ".claude/CLAUDE.md".to_owned(),
                source_type: InstructionSourceType::Main,
                module_file_name: "claude-main-CLAUDE.md".to_owned(),
                remove_source: true,
                description: "从 Claude Code 迁移的用户级 Instruction".to_owned(),
            }],
        },
    )
    .expect("相同 Instruction 应可重复预检");
    assert_eq!(repeated_preparation.candidates.len(), 1);
    fs::write(&main_path, "# Updated Main\n").expect("应改写主 Instruction");
    let changed_preparation = prepare_instructions_at_home(
        &temporary_home,
        &NativePrepareInstructionOrganizeRequest {
            agent_id: "claude".to_owned(),
            sources: vec![InstructionOrganizeSource {
                original_path: ".claude/CLAUDE.md".to_owned(),
                source_type: InstructionSourceType::Main,
                module_file_name: "claude-main-CLAUDE.md".to_owned(),
                remove_source: true,
                description: "从 Claude Code 迁移的用户级 Instruction".to_owned(),
            }],
        },
    )
    .expect("变化 Instruction 应可预检");
    assert_eq!(changed_preparation.candidates.len(), 1);
    let second_backup = create_user_backup_at_home(
        &temporary_home,
        &NativeBackupRequest {
            plans: vec![AgentBackupPlan {
                agent_id: "claude".to_owned(),
                entries: vec![BackupPlanEntry {
                    expected_entry_type: Some(BackupEntryType::File),
                    modules: vec![BackupModule::Instruction],
                    original_path: ".claude/CLAUDE.md".to_owned(),
                    planned_operation: BackupPlannedOperation::Remove,
                }],
            }],
        },
    )
    .expect("应备份再次选中的主 Instruction");
    let repeated_result = organize_instructions_at_home(
        &temporary_home,
        &NativeInstructionOrganizeRequest {
            agent_id: "claude".to_owned(),
            backup_id: second_backup.backup_id,
            candidates: changed_preparation.candidates,
            sources: vec![InstructionOrganizeSource {
                original_path: ".claude/CLAUDE.md".to_owned(),
                source_type: InstructionSourceType::Main,
                module_file_name: "claude-main-CLAUDE.md".to_owned(),
                remove_source: true,
                description: "从 Claude Code 迁移的用户级 Instruction".to_owned(),
            }],
        },
    )
    .expect("已有 migrate module 时应直接清理再次选中的主文件");
    assert!(!main_path.exists());
    assert_eq!(repeated_result.modules[0].source_action, "remove");
    assert!(
        fs::read_to_string(migrated_directory.join("claude-main-CLAUDE.md"))
            .expect("应读取首次迁移 module")
            .ends_with("# Main\n@additional.md\n"),
        "首次迁移版本不应被后续原生内容覆盖"
    );
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[cfg(unix)]
#[test]
fn removes_linked_instruction_without_ingesting_its_target() {
    let temporary_home = std::env::temp_dir().join(format!(
        "ageneat-linked-instruction-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let claude_root = temporary_home.join(".claude");
    fs::create_dir_all(&claude_root).expect("应创建 Claude 目录");
    let target = claude_root.join("shared-instruction.md");
    let link = claude_root.join("CLAUDE.md");
    fs::write(&target, "# Shared\n").expect("应写入链接目标");
    std::os::unix::fs::symlink("shared-instruction.md", &link).expect("应创建 Instruction 链接");
    initialize_ageneat_data_at_home(&temporary_home).expect("应初始化数据目录");
    let source = InstructionOrganizeSource {
        original_path: ".claude/CLAUDE.md".to_owned(),
        source_type: InstructionSourceType::Main,
        module_file_name: "claude-main-CLAUDE.md".to_owned(),
        remove_source: true,
        description: "从 Claude Code 迁移的用户级 Instruction".to_owned(),
    };
    let preparation = prepare_instructions_at_home(
        &temporary_home,
        &NativePrepareInstructionOrganizeRequest {
            agent_id: "claude".to_owned(),
            sources: vec![source.clone()],
        },
    )
    .expect("链接节点应可预检删除");
    let backup = create_user_backup_at_home(
        &temporary_home,
        &NativeBackupRequest {
            plans: vec![AgentBackupPlan {
                agent_id: "claude".to_owned(),
                entries: vec![BackupPlanEntry {
                    expected_entry_type: Some(BackupEntryType::Symlink),
                    modules: vec![BackupModule::Instruction],
                    original_path: source.original_path.clone(),
                    planned_operation: BackupPlannedOperation::Remove,
                }],
            }],
        },
    )
    .expect("应备份链接节点");

    let result = organize_instructions_at_home(
        &temporary_home,
        &NativeInstructionOrganizeRequest {
            agent_id: "claude".to_owned(),
            backup_id: backup.backup_id.clone(),
            candidates: preparation.candidates,
            sources: vec![source],
        },
    )
    .expect("应仅删除链接节点");

    assert_eq!(result.modules[0].source_action, "remove");
    assert!(fs::symlink_metadata(&link).is_err(), "链接节点应被删除");
    assert_eq!(
        fs::read_to_string(&target).expect("目标应保留"),
        "# Shared\n"
    );
    assert!(!temporary_home
        .join(".ageneat/library/instructions/user/migrated/claude-main-CLAUDE.md")
        .exists());
    restore_backup_at_home(
        &temporary_home,
        &NativeRestoreBackupRequest {
            backup_id: backup.backup_id,
            agent_id: None,
        },
    )
    .expect("应恢复链接节点");
    assert!(fs::symlink_metadata(&link)
        .expect("链接应恢复")
        .file_type()
        .is_symlink());
    fs::remove_dir_all(temporary_home).expect("应清理临时用户目录");
}

#[test]
fn finds_a_macos_executable_in_path() {
    let temporary_directory = std::env::temp_dir().join(format!(
        "ageneat-macos-command-resolver-{}",
        std::process::id()
    ));
    fs::create_dir_all(&temporary_directory).expect("应创建临时目录");
    let executable = temporary_directory.join("claude");
    fs::write(&executable, "#!/bin/sh\n").expect("应创建测试可执行文件");

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut permissions = fs::metadata(&executable)
            .expect("应读取测试文件")
            .permissions();
        permissions.set_mode(0o755);
        fs::set_permissions(&executable, permissions).expect("应设置可执行权限");
    }

    let resolver = PlatformCommandResolver::for_test(
        SupportedPlatform::Macos,
        vec![temporary_directory.clone()],
        Vec::new(),
    );
    assert_eq!(
        resolver
            .find_executable(&["claude".to_owned()])
            .expect("应解析命令"),
        Some(executable)
    );
    fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
}

#[test]
fn finds_a_windows_command_using_pathext() {
    let temporary_directory = std::env::temp_dir().join(format!(
        "ageneat-windows-command-resolver-{}",
        std::process::id()
    ));
    fs::create_dir_all(&temporary_directory).expect("应创建临时目录");
    let executable = temporary_directory.join("claude.CMD");
    fs::write(&executable, "@echo off\r\n").expect("应创建测试命令文件");

    let resolver = PlatformCommandResolver::for_test(
        SupportedPlatform::Windows,
        vec![temporary_directory.clone()],
        vec![OsString::from(".EXE"), OsString::from(".CMD")],
    );
    assert_eq!(
        resolver
            .find_executable(&["claude".to_owned()])
            .expect("应解析命令"),
        Some(executable)
    );
    fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
}

#[test]
fn rejects_command_names_that_contain_paths() {
    assert!(!is_command_name_safe("../claude"));
    assert!(!is_command_name_safe("C:\\claude"));
    assert!(is_command_name_safe("claude"));
}

#[test]
fn scans_text_files_and_reports_resolved_paths() {
    let temporary_directory =
        std::env::temp_dir().join(format!("ageneat-user-scan-{}", std::process::id()));
    let skill_file = temporary_directory.join(".claude/skills/example/SKILL.md");
    fs::create_dir_all(skill_file.parent().expect("应创建 Skill 目录")).expect("应创建 Skill 目录");
    fs::write(&skill_file, "---\ndescription: Example\n---\n# Skill\n").expect("应写入 Skill 文件");

    let result = scan_files_at_home(&temporary_directory, &[".claude/skills".to_owned()], &[])
        .expect("应扫描用户目录");

    assert_eq!(result.files.len(), 1);
    assert_eq!(
        result.files[0].content.as_deref(),
        Some("---\ndescription: Example\n---\n# Skill\n")
    );
    assert!(result.root_available);
    assert!(result.files[0].resolved_path.ends_with("SKILL.md"));
    fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
}

#[cfg(unix)]
#[test]
fn records_the_original_skill_symlink_while_reading_its_target() {
    use std::os::unix::fs::symlink;

    let temporary_directory =
        std::env::temp_dir().join(format!("ageneat-skill-symlink-{}", std::process::id()));
    let target_skill = temporary_directory.join(".agents/skills/linked-skill/SKILL.md");
    let source_skill = temporary_directory.join(".claude/skills/linked-skill");
    fs::create_dir_all(target_skill.parent().expect("应创建目标 Skill 目录"))
        .expect("应创建目标 Skill 目录");
    fs::create_dir_all(source_skill.parent().expect("应创建 Claude Skill 目录"))
        .expect("应创建 Claude Skill 目录");
    fs::write(&target_skill, "# Linked Skill\n").expect("应写入目标 Skill");
    symlink("../../.agents/skills/linked-skill", &source_skill).expect("应创建 Skill 软链接");

    let result = scan_files_at_home(&temporary_directory, &[".claude/skills".to_owned()], &[])
        .expect("应扫描软链接 Skill");

    assert_eq!(result.files.len(), 1);
    assert_eq!(
        result.symlink_paths,
        vec![source_skill.to_string_lossy().into_owned()]
    );
    fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
}

#[cfg(unix)]
#[test]
fn records_a_dangling_skill_symlink_without_interrupting_the_scan() {
    use std::os::unix::fs::symlink;

    let temporary_directory = std::env::temp_dir().join(format!(
        "ageneat-dangling-skill-symlink-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let source_skill = temporary_directory.join(".claude/skills/missing-skill");
    fs::create_dir_all(source_skill.parent().expect("应创建 Claude Skill 目录"))
        .expect("应创建 Claude Skill 目录");
    symlink("../../.agents/skills/missing-skill", &source_skill).expect("应创建悬空 Skill 软链接");

    let result = scan_files_at_home(&temporary_directory, &[".claude/skills".to_owned()], &[])
        .expect("悬空链接不应中断扫描");

    assert!(result.files.is_empty());
    assert_eq!(
        result.symlink_paths,
        vec![source_skill.to_string_lossy().into_owned()]
    );
    assert_eq!(result.dangling_links.len(), 1);
    assert_eq!(
        result.dangling_links[0].source_path,
        source_skill.to_string_lossy().into_owned()
    );
    assert_eq!(
        result.dangling_links[0].target_path,
        "../../.agents/skills/missing-skill"
    );
    fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
}

#[test]
fn returns_an_empty_normal_result_when_the_claude_root_is_missing() {
    let temporary_directory = std::env::temp_dir().join(format!(
        "ageneat-missing-claude-root-{}",
        std::process::id()
    ));
    fs::create_dir_all(&temporary_directory).expect("应创建用户目录");

    let result = scan_files_at_home(&temporary_directory, &[".claude/skills".to_owned()], &[])
        .expect("缺少 Claude 根目录应返回正常空结果");

    assert!(!result.root_available);
    assert!(result.files.is_empty());
    assert!(result.skipped_paths.is_empty());
    fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
}

#[test]
fn scans_shared_skills_without_requiring_a_claude_root() {
    let temporary_directory =
        std::env::temp_dir().join(format!("ageneat-shared-skill-scan-{}", std::process::id()));
    let skill_file = temporary_directory.join(".agents/skills/example/SKILL.md");
    fs::create_dir_all(skill_file.parent().expect("应创建共享 Skill 目录"))
        .expect("应创建共享 Skill 目录");
    fs::write(
        &skill_file,
        "---\ndescription: Shared\n---\n# Shared skill\n",
    )
    .expect("应写入共享 Skill");

    let result = scan_shared_skills_at_home(&temporary_directory).expect("应扫描共享 Skill");

    assert!(result.agents_root_available);
    assert_eq!(result.files.len(), 1);
    assert!(result.files[0]
        .source_path
        .ends_with(".agents/skills/example/SKILL.md"));
    fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
}

#[test]
fn rejects_scan_roots_outside_the_claude_configuration_boundary() {
    let temporary_directory =
        std::env::temp_dir().join(format!("ageneat-user-scan-boundary-{}", std::process::id()));
    fs::create_dir_all(&temporary_directory).expect("应创建临时目录");

    let error = scan_files_at_home(&temporary_directory, &["Documents".to_owned()], &[])
        .expect_err("应拒绝 Claude 配置目录外的扫描请求");

    assert_eq!(error.code, "invalidRequest");
    fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
}

#[test]
fn exact_file_scan_reads_only_eligible_files_and_silently_skips_invalid_targets() {
    let temporary_home =
        std::env::temp_dir().join(format!("ageneat-exact-file-home-{}", std::process::id()));
    let temporary_external = std::env::temp_dir().join(format!(
        "ageneat-exact-file-external-{}",
        std::process::id()
    ));
    let valid_file = temporary_external.join("instruction.md");
    let directory_target = temporary_external.join("directory-target");
    let oversized_file = temporary_external.join("oversized.md");
    let binary_file = temporary_external.join("binary.bin");
    let missing_file = temporary_external.join("missing.md");

    fs::create_dir_all(&temporary_home).expect("应创建用户目录");
    fs::create_dir_all(temporary_home.join(".claude")).expect("应创建 Claude 根目录");
    fs::create_dir_all(&directory_target).expect("应创建目录目标");
    fs::write(&valid_file, "# 外部指令\n").expect("应创建外部指令");
    fs::write(
        &oversized_file,
        vec![b'a'; (MAX_TEXT_FILE_BYTES + 1) as usize],
    )
    .expect("应创建超限文件");
    fs::write(&binary_file, [0xff, 0x00]).expect("应创建二进制文件");

    let result = scan_files_at_home(
        &temporary_home,
        &[],
        &[
            valid_file.to_string_lossy().into_owned(),
            directory_target.to_string_lossy().into_owned(),
            oversized_file.to_string_lossy().into_owned(),
            binary_file.to_string_lossy().into_owned(),
            missing_file.to_string_lossy().into_owned(),
        ],
    )
    .expect("精确文件扫描不应因无效目标失败");

    assert_eq!(result.files.len(), 1);
    assert!(result.root_available);
    assert_eq!(result.files[0].source_path, valid_file.to_string_lossy());
    assert!(result.skipped_paths.is_empty());
    fs::remove_dir_all(temporary_home).expect("应清理用户目录");
    fs::remove_dir_all(temporary_external).expect("应清理外部目录");
}

#[test]
fn permits_local_file_actions_only_within_declared_boundaries() {
    let temporary_directory =
        std::env::temp_dir().join(format!("ageneat-local-file-actions-{}", std::process::id()));
    let claude_file = temporary_directory.join(".claude/CLAUDE.md");
    let codex_root = temporary_directory.join(".codex");
    let shared_skill_file = temporary_directory.join(".agents/skills/example/SKILL.md");
    let library_file = temporary_directory.join(".ageneat/library/skill/example/SKILL.md");
    let backup_directory = temporary_directory.join(".ageneat/backups/20260908-010000/claude");
    let project_directory = temporary_directory.join("Documents/project");
    let outside_file = temporary_directory.join("private.txt");
    fs::create_dir_all(claude_file.parent().expect("应存在 Claude 父目录"))
        .expect("应创建 Claude 目录");
    fs::create_dir_all(&codex_root).expect("应创建 Codex 目录");
    fs::create_dir_all(shared_skill_file.parent().expect("应存在共享 Skill 父目录"))
        .expect("应创建共享 Skill 目录");
    fs::create_dir_all(library_file.parent().expect("应存在 Library 父目录"))
        .expect("应创建 Library 目录");
    fs::create_dir_all(&backup_directory).expect("应创建备份目录");
    fs::create_dir_all(&project_directory).expect("应创建项目目录");
    fs::write(&claude_file, "# Claude").expect("应创建 Claude 文件");
    fs::write(&shared_skill_file, "# Shared skill").expect("应创建共享 Skill 文件");
    fs::write(&library_file, "# Skill").expect("应创建 Library 文件");
    fs::write(&outside_file, "private").expect("应创建边界外文件");

    let user_scan_reference = LocalFileReference {
        boundary: LocalFileBoundary::UserScan,
        path: claude_file.to_string_lossy().into_owned(),
    };
    let codex_root_reference = LocalFileReference {
        boundary: LocalFileBoundary::UserScan,
        path: codex_root.to_string_lossy().into_owned(),
    };
    let library_reference = LocalFileReference {
        boundary: LocalFileBoundary::AgeneatLibrary,
        path: library_file.to_string_lossy().into_owned(),
    };
    let shared_skill_reference = LocalFileReference {
        boundary: LocalFileBoundary::SharedSkillSource,
        path: shared_skill_file.to_string_lossy().into_owned(),
    };
    let backup_reference = LocalFileReference {
        boundary: LocalFileBoundary::AgeneatBackup,
        path: backup_directory.to_string_lossy().into_owned(),
    };
    let outside_reference = LocalFileReference {
        boundary: LocalFileBoundary::UserScan,
        path: outside_file.to_string_lossy().into_owned(),
    };
    let project_reference = LocalFileReference {
        boundary: LocalFileBoundary::ProjectFolder,
        path: project_directory.to_string_lossy().into_owned(),
    };
    let project_file = project_directory.join("AGENTS.md");
    fs::write(&project_file, "# Project").expect("应创建项目文件");
    let project_file_reference = LocalFileReference {
        boundary: LocalFileBoundary::ProjectFolder,
        path: project_file.to_string_lossy().into_owned(),
    };

    assert!(resolve_local_file_at_home(&temporary_directory, &user_scan_reference).is_ok());
    assert!(resolve_local_file_at_home(&temporary_directory, &codex_root_reference).is_ok());
    assert!(resolve_local_file_at_home(&temporary_directory, &shared_skill_reference).is_ok());
    assert!(resolve_local_file_at_home(&temporary_directory, &library_reference).is_ok());
    assert!(resolve_local_file_at_home(&temporary_directory, &backup_reference).is_ok());
    assert!(resolve_local_file_at_home(&temporary_directory, &project_reference).is_ok());
    assert!(resolve_local_file_at_home(&temporary_directory, &project_file_reference).is_ok());
    assert_eq!(
        resolve_local_file_at_home(&temporary_directory, &outside_reference)
            .expect_err("应拒绝边界外文件")
            .code,
        "pathOutOfBounds"
    );
    fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
}

#[cfg(unix)]
#[test]
fn permits_revealing_a_dangling_link_node_only_within_its_declared_boundary() {
    use std::os::unix::fs::symlink;

    let temporary_directory = std::env::temp_dir().join(format!(
        "ageneat-dangling-local-file-action-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应有效")
            .as_nanos()
    ));
    let dangling_skill = temporary_directory.join(".claude/skills/missing-skill");
    let outside_link = temporary_directory.join("private-link");
    fs::create_dir_all(dangling_skill.parent().expect("应创建 Claude Skill 目录"))
        .expect("应创建 Claude Skill 目录");
    symlink("../../.agents/skills/missing-skill", &dangling_skill).expect("应创建悬空 Skill 链接");
    symlink("missing-target", &outside_link).expect("应创建边界外悬空链接");

    let allowed_reference = LocalFileReference {
        boundary: LocalFileBoundary::UserScan,
        path: dangling_skill.to_string_lossy().into_owned(),
    };
    let outside_reference = LocalFileReference {
        boundary: LocalFileBoundary::UserScan,
        path: outside_link.to_string_lossy().into_owned(),
    };

    assert_eq!(
        resolve_local_file_at_home(&temporary_directory, &allowed_reference)
            .expect("应允许定位边界内悬空链接"),
        fs::canonicalize(dangling_skill.parent().expect("应存在悬空链接父目录"))
            .expect("应解析悬空链接父目录")
            .join("missing-skill")
    );
    assert!(is_dangling_symlink_node(&dangling_skill));
    assert!(!is_dangling_symlink_node(
        &outside_link.parent().expect("应存在边界外链接父目录")
    ));
    assert_eq!(
        resolve_local_file_at_home(&temporary_directory, &outside_reference)
            .expect_err("应拒绝定位边界外悬空链接")
            .code,
        "pathOutOfBounds"
    );
    fs::remove_dir_all(temporary_directory).expect("应清理临时目录");
}

#[cfg(unix)]
#[test]
fn creates_a_verified_backup_with_a_skill_symlink_node() {
    use std::os::unix::fs::symlink;

    let temporary_home =
        std::env::temp_dir().join(format!("ageneat-user-backup-{}", std::process::id()));
    let regular_skill = temporary_home.join(".claude/skills/example");
    let external_skill = temporary_home.join("external-skill");
    let symlink_skill = temporary_home.join(".claude/skills/external-skill");
    fs::create_dir_all(&regular_skill).expect("应创建普通 Skill");
    fs::create_dir_all(&external_skill).expect("应创建外部 Skill");
    fs::write(regular_skill.join("SKILL.md"), "# Example").expect("应写入 Skill");
    fs::write(external_skill.join("SKILL.md"), "# External").expect("应写入外部 Skill");
    symlink("../../external-skill", &symlink_skill).expect("应创建 Skill 软链接");

    let request = NativeBackupRequest {
        plans: vec![AgentBackupPlan {
            agent_id: "claude".to_owned(),
            entries: vec![
                BackupPlanEntry {
                    expected_entry_type: None,
                    modules: vec![BackupModule::Skill],
                    original_path: ".claude/skills/example".to_owned(),
                    planned_operation: BackupPlannedOperation::Move,
                },
                BackupPlanEntry {
                    expected_entry_type: Some(BackupEntryType::Symlink),
                    modules: vec![BackupModule::Skill],
                    original_path: ".claude/skills/external-skill".to_owned(),
                    planned_operation: BackupPlannedOperation::Remove,
                },
            ],
        }],
    };

    let result = create_user_backup_at_home(&temporary_home, &request).expect("应创建备份");
    assert_eq!(result.agent_ids, ["claude"]);
    assert_eq!(result.entries.len(), 2);
    assert!(result.backup_id.ends_with('Z'));
    assert!(temporary_home
        .join(".ageneat/backups")
        .join(&result.backup_id)
        .join("manifest.json")
        .is_file());
    let final_agent_directory = temporary_home
        .join(".ageneat/backups")
        .join(&result.backup_id)
        .join("claude");
    assert_eq!(
        result.agent_backups[0].backup_path,
        final_agent_directory.to_string_lossy()
    );
    assert!(final_agent_directory.is_dir());
    assert!(!result.agent_backups[0].backup_path.contains(".tmp-"));
    let copied_link = temporary_home
        .join(".ageneat/backups")
        .join(&result.backup_id)
        .join("claude/.claude/skills/external-skill");
    assert!(fs::symlink_metadata(&copied_link)
        .expect("应读取备份软链接")
        .file_type()
        .is_symlink());
    assert_eq!(
        fs::read_link(&copied_link).expect("应读取备份软链接 target"),
        std::path::PathBuf::from("../../external-skill")
    );
    assert_eq!(
        result
            .entries
            .iter()
            .find(|entry| entry.entry_type == BackupEntryType::Symlink)
            .expect("应包含软链接条目")
            .planned_operation,
        BackupPlannedOperation::Remove
    );

    fs::remove_dir_all(temporary_home).expect("应清理临时目录");
}

#[test]
fn validates_backup_operation_node_boundaries() {
    assert!(operation_accepts_node_type(
        BackupPlannedOperation::Modify,
        BackupEntryType::File
    ));
    assert!(!operation_accepts_node_type(
        BackupPlannedOperation::Modify,
        BackupEntryType::Directory
    ));
    assert!(operation_accepts_node_type(
        BackupPlannedOperation::Move,
        BackupEntryType::Directory
    ));
    assert!(!operation_accepts_node_type(
        BackupPlannedOperation::Move,
        BackupEntryType::Symlink
    ));
    assert!(operation_accepts_node_type(
        BackupPlannedOperation::Clear,
        BackupEntryType::Directory
    ));
    assert!(!operation_accepts_node_type(
        BackupPlannedOperation::Clear,
        BackupEntryType::File
    ));
    for entry_type in [
        BackupEntryType::File,
        BackupEntryType::Directory,
        BackupEntryType::Symlink,
    ] {
        assert!(operation_accepts_node_type(
            BackupPlannedOperation::Remove,
            entry_type
        ));
    }
}
fn scan_files_at_home(
    home: &std::path::Path,
    paths: &[String],
    exact: &[String],
) -> Result<crate::models::scan_result::NativeScanResult, crate::errors::AppError> {
    scan_agent_files_at_home(home, "claude", paths, exact)
}

fn resource_fixture(
    home: &Path,
    request: &NativePrepareResourceOrganizeRequest,
) -> NativePrepareResourceOrganizeRequest {
    use super::source_snapshot::read_source_at_home;
    use crate::models::source_snapshot::SourceReference;
    let snapshot = |path: &str| {
        read_source_at_home(
            home,
            &SourceReference {
                agent_id: "claude".into(),
                allow_read_only_symlinks: false,
                path: path.into(),
            },
        )
        .expect("应读取测试快照")
    };
    let mut request = request.clone();
    for item in &mut request.mcps {
        let source = snapshot(&item.original_path);
        let config: serde_json::Value =
            serde_json::from_str(source.content.as_ref().unwrap()).unwrap();
        item.definition = config["mcpServers"][&item.name].clone();
        item.definition_transport = if item.definition.get("command").is_some() {
            "stdio"
        } else {
            "streamableHttp"
        }
        .into();
        item.source = Some(source);
    }
    for item in &mut request.plugins {
        let source = snapshot(&item.original_path);
        let settings = snapshot(&item.settings_path);
        let config: serde_json::Value =
            serde_json::from_str(settings.content.as_ref().unwrap()).unwrap();
        item.native_enabled = config["enabledPlugins"][&item.identifier]
            .as_bool()
            .unwrap_or(false);
        item.manifest = source
            .text_files
            .get(".claude-plugin/plugin.json")
            .map(|text| serde_json::from_str(text).unwrap());
        let skills: Vec<_> = source.files.iter().filter(|file| file.path.ends_with("/SKILL.md")).map(|file| serde_json::json!({ "path": file.path, "sizeBytes": file.size_bytes, "estimatedTokens": file.size_bytes / 4 })).collect();
        item.catalog = serde_json::json!({ "skills": skills, "mcpServers": [], "lspServers": [], "hooks": [], "commands": [], "agents": [], "monitors": [], "outputStyles": [], "themes": [], "executables": [] });
        item.library_resource_id = format!("plugin/claude/{}", item.name);
        item.source = Some(source);
        item.settings = Some(settings);
    }
    for item in &mut request.api_keys {
        let source = snapshot(&item.original_path);
        let config: serde_json::Value =
            serde_json::from_str(source.content.as_ref().unwrap()).unwrap();
        item.value = config["env"][&item.key_name].as_str().unwrap().to_owned();
        item.base_url = item
            .base_url_key
            .as_ref()
            .and_then(|key| config["env"][key].as_str())
            .map(str::to_owned);
        item.source = Some(source);
    }
    request
}

fn prepare_resources_at_home(
    home: &Path,
    request: &NativePrepareResourceOrganizeRequest,
) -> Result<NativePrepareResourceOrganizeResult, AppError> {
    execute_resource_preflight(home, &resource_fixture(home, request))
}

fn organize_resources_at_home(
    home: &Path,
    request: &NativeResourceOrganizeRequest,
) -> Result<NativeResourceOrganizeResult, AppError> {
    use crate::models::source_snapshot::NativeFileWrite;
    let mut writes = BTreeMap::new();
    for item in &request.prepared.mcps {
        let source = item.candidate.source.as_ref().unwrap();
        let mut config: serde_json::Value =
            serde_json::from_str(source.content.as_ref().unwrap()).unwrap();
        config["mcpServers"]
            .as_object_mut()
            .unwrap()
            .remove(&item.candidate.name);
        writes.insert(
            source.path.clone(),
            NativeFileWrite {
                agent_id: source.agent_id.clone(),
                original_path: source.path.clone(),
                expected_checksum: source.checksum.clone(),
                content: serde_json::to_string_pretty(&config).unwrap(),
            },
        );
    }
    for item in &request.prepared.plugins {
        let source = item.candidate.settings.as_ref().unwrap();
        let write = writes
            .entry(source.path.clone())
            .or_insert_with(|| NativeFileWrite {
                agent_id: source.agent_id.clone(),
                original_path: source.path.clone(),
                expected_checksum: source.checksum.clone(),
                content: source.content.clone().unwrap(),
            });
        let mut config: serde_json::Value = serde_json::from_str(&write.content).unwrap();
        config["enabledPlugins"][&item.candidate.identifier] = serde_json::json!(false);
        write.content = serde_json::to_string_pretty(&config).unwrap();
    }
    let prepared: NativePrepareResourceOrganizeResult =
        serde_json::from_value(serde_json::to_value(&request.prepared).unwrap()).unwrap();
    let plan = NativeResourceOrganizeRequest {
        backup_id: request.backup_id.clone(),
        decisions: vec![],
        native_writes: writes.into_values().collect(),
        mcps: prepared
            .mcps
            .iter()
            .map(|item| item.candidate.clone())
            .collect(),
        plugins: prepared
            .plugins
            .iter()
            .map(|item| item.candidate.clone())
            .collect(),
        api_keys: prepared
            .api_keys
            .iter()
            .map(|item| item.candidate.clone())
            .collect(),
        prepared,
    };
    execute_resource_plan(home, &plan)
}
