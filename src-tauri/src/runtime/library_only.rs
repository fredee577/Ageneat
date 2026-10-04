use super::{
    constants::ATOMIC_FILE_SEQUENCE,
    filesystem::{copy_node, replace_file_atomically},
    library::guarded_library_path,
    resource, skill,
    storage::read_registry,
};
use crate::{
    errors::AppError,
    models::{
        library_only::LibraryOnlyRequest,
        skill_organize::{NativeSkillOrganizeCandidate, SkillSourceMode},
    },
};
use chrono::{SecondsFormat, Utc};
use std::{fs, path::Path, sync::atomic::Ordering};

pub(crate) fn import_at_home(home: &Path, request: &LibraryOnlyRequest) -> Result<(), AppError> {
    let registry_path = guarded_library_path(home, "registry.json")?;
    let registry = read_registry(&registry_path)
        .map_err(|error| error.with_reason("libraryOnlyStorageUnavailable"))?;
    match request {
        LibraryOnlyRequest::Skill(input) => {
            let candidate = skill::prepare_skill_candidate(
                home,
                &NativeSkillOrganizeCandidate {
                    agent_id: input.agent_id.clone(),
                    original_path: input.original_path.clone(),
                    expected_entry_type: input.expected_entry_type,
                    source_mode: SkillSourceMode::Copy,
                    remove_source: false,
                },
            )?
            .ok_or_else(AppError::precondition_failed)?;
            let relative = format!("skills/{}", candidate.skill_name);
            insert_resource(
                home,
                registry,
                &candidate.resource_id,
                "skill",
                &relative,
                |staging| {
                    let entity = skill::resolved_skill_entity_path(home, &candidate)?;
                    copy_node(&entity, &staging.join(&relative))?;
                    let target = staging.join(&relative);
                    if skill::skill_package_checksum(&target)? != candidate.checksum {
                        return Err(AppError::precondition_failed());
                    }
                    // 元信息只能写入暂存普通文件，不能沿复制的链接写回来源。 / Never follow a copied metadata link back to the source.
                    if fs::symlink_metadata(target.join("resource-meta.json"))
                        .is_ok_and(|m| m.file_type().is_symlink())
                    {
                        return Err(AppError::path_out_of_bounds());
                    }
                    skill::write_skill_metadata(
                        &target,
                        &candidate.resource_id,
                        &candidate,
                        &candidate.checksum,
                    )
                },
            )
        }
        LibraryOnlyRequest::Mcp(input) => {
            let candidate = resource::prepare_mcp_candidate(home, input)?;
            let relative = resource::mcp_library_path(&candidate.resource_id);
            insert_resource(
                home,
                registry,
                &candidate.resource_id,
                "mcp",
                &relative,
                |staging| resource::write_mcp_resource(staging, &candidate.resource_id, &candidate),
            )
        }
        LibraryOnlyRequest::Plugin(input) => {
            let candidate = resource::prepare_plugin_candidate(home, input)?;
            let relative = resource::plugin_library_path(&candidate.resource_id);
            insert_resource(
                home,
                registry,
                &candidate.resource_id,
                "plugin",
                &relative,
                |staging| {
                    resource::write_plugin_resource(staging, &candidate.resource_id, &candidate)
                },
            )
        }
        LibraryOnlyRequest::ApiKey(input) => {
            // 凭据目录不得借软链接写到外部。 / Credential storage must not follow symlinks outside its directory.
            for relative in [".ageneat/secrets", ".ageneat/secrets/api-registry.json"] {
                if fs::symlink_metadata(home.join(relative))
                    .is_ok_and(|m| m.file_type().is_symlink())
                {
                    return Err(AppError::path_out_of_bounds());
                }
            }
            let candidate = resource::prepare_api_key_candidate(home, input)?;
            if candidate.library_status == "new" {
                super::api_key_registry::collect_scanned_api_keys(home, &[candidate])?;
            }
            Ok(())
        }
    }
}

fn insert_resource(
    home: &Path,
    mut registry: serde_json::Value,
    id: &str,
    kind: &str,
    relative: &str,
    write: impl FnOnce(&Path) -> Result<(), AppError>,
) -> Result<(), AppError> {
    let target = guarded_library_path(home, relative)?;
    // 已登记或已有本体均不覆盖，包括不同版本。 / Never overwrite registered or existing resources, including different versions.
    if registry["entries"].get(id).is_some() || fs::symlink_metadata(&target).is_ok() {
        return Ok(());
    }
    let staging = guarded_library_path(
        home,
        &format!(
            ".library-only-{}-{}",
            std::process::id(),
            ATOMIC_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed)
        ),
    )?;
    fs::create_dir(&staging).map_err(|_| AppError::operation_failed())?;
    let result = (|| {
        fs::create_dir_all(
            staging
                .join(relative)
                .parent()
                .ok_or_else(AppError::invalid_request)?,
        )
        .map_err(|_| AppError::operation_failed())?;
        write(&staging)?;
        guarded_library_path(home, relative)?;
        fs::create_dir_all(target.parent().ok_or_else(AppError::invalid_request)?)
            .map_err(|_| AppError::operation_failed())?;
        if fs::symlink_metadata(&target).is_ok() {
            return Ok(());
        }
        resource::update_resource_registry(&mut registry, id, kind, relative)?;
        registry["updatedAt"] = Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true).into();
        let bytes =
            serde_json::to_vec_pretty(&registry).map_err(|_| AppError::operation_failed())?;
        fs::rename(staging.join(relative), &target).map_err(|_| AppError::operation_failed())?;
        let saved = replace_file_atomically(&guarded_library_path(home, "registry.json")?, &bytes);
        if let Err(error) = saved {
            let _ = fs::remove_dir_all(&target);
            return Err(error.with_reason("libraryOnlyStorageUnavailable"));
        }
        Ok(())
    })();
    let _ = fs::remove_dir_all(staging);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{
        backup::BackupEntryType,
        library_only::LibraryOnlySkill,
        resource_organize::{
            NativeApiKeyOrganizeCandidate, NativeMcpOrganizeCandidate,
            NativePluginOrganizeCandidate,
        },
        source_snapshot::{SourceReference, SourceSnapshot},
    };

    struct Home(std::path::PathBuf);
    impl Home {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "ageneat-library-only-{}-{}",
                std::process::id(),
                ATOMIC_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(path.join(".ageneat/library")).unwrap();
            fs::write(
                path.join(".ageneat/library/registry.json"),
                r#"{"entries":{}}"#,
            )
            .unwrap();
            Self(path)
        }
        fn snapshot(&self, path: &str, text: &str) -> SourceSnapshot {
            fs::create_dir_all(self.0.join(path).parent().unwrap()).unwrap();
            fs::write(self.0.join(path), text).unwrap();
            super::super::source_snapshot::read_source_at_home(
                &self.0,
                &SourceReference {
                    agent_id: "claude".into(),
                    path: path.into(),
                    allow_read_only_symlinks: false,
                },
            )
            .unwrap()
        }
        fn skill(&self, name: &str, content: &str) -> LibraryOnlyRequest {
            let path = format!(".claude/skills/{name}");
            fs::create_dir_all(self.0.join(&path)).unwrap();
            fs::write(
                self.0.join(&path).join("SKILL.md"),
                format!("---\nname: {name}\ndescription: test\n---\n{content}"),
            )
            .unwrap();
            LibraryOnlyRequest::Skill(LibraryOnlySkill {
                agent_id: "claude".into(),
                original_path: path,
                expected_entry_type: BackupEntryType::Directory,
            })
        }
    }
    impl Drop for Home {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn copies_skill_without_source_changes_or_backup_and_skips_existing_versions() {
        let home = Home::new();
        let request = home.skill("sample", "original");
        import_at_home(&home.0, &request).unwrap();
        let target = home.0.join(".ageneat/library/skills/sample/SKILL.md");
        let original = fs::read(&target).unwrap();
        assert_eq!(
            original,
            fs::read(home.0.join(".claude/skills/sample/SKILL.md")).unwrap()
        );
        let registry = fs::read(home.0.join(".ageneat/library/registry.json")).unwrap();
        import_at_home(&home.0, &request).unwrap();
        let changed = home.skill("sample", "changed");
        import_at_home(&home.0, &changed).unwrap();
        assert_eq!(original, fs::read(target).unwrap());
        assert_eq!(
            registry,
            fs::read(home.0.join(".ageneat/library/registry.json")).unwrap()
        );
        assert!(!home.0.join(".ageneat/backups").exists());
    }

    #[test]
    fn registers_mcp_plugin_and_secret_without_native_writes() {
        let home = Home::new();
        let source = home.snapshot(".claude.json", "{}");
        let settings = home.snapshot(".claude/settings.json", "{}");
        let mcp = NativeMcpOrganizeCandidate {
            source: Some(source.clone()),
            agent_id: "claude".into(),
            original_path: ".claude.json".into(),
            name: "example".into(),
            definition: serde_json::json!({"command":"example"}),
            definition_transport: "stdio".into(),
            ..Default::default()
        };
        import_at_home(&home.0, &LibraryOnlyRequest::Mcp(mcp.clone())).unwrap();
        let stored = fs::read(
            home.0
                .join(".ageneat/library/mcp/example/resource-meta.json"),
        )
        .unwrap();
        import_at_home(
            &home.0,
            &LibraryOnlyRequest::Mcp(NativeMcpOrganizeCandidate {
                definition: serde_json::json!({"command":"changed"}),
                ..mcp
            }),
        )
        .unwrap();
        assert_eq!(
            stored,
            fs::read(
                home.0
                    .join(".ageneat/library/mcp/example/resource-meta.json")
            )
            .unwrap()
        );
        let plugin = NativePluginOrganizeCandidate {
            source: Some(source.clone()),
            settings: Some(settings),
            agent_id: "claude".into(),
            original_path: ".claude.json".into(),
            settings_path: ".claude/settings.json".into(),
            identifier: "example@market".into(),
            name: "example".into(),
            library_resource_id: "plugin/example".into(),
            catalog: serde_json::json!({}),
            native_enabled: true,
            ..Default::default()
        };
        import_at_home(&home.0, &LibraryOnlyRequest::Plugin(plugin.clone())).unwrap();
        let stored = fs::read(
            home.0
                .join(".ageneat/library/plugins/example/resource-meta.json"),
        )
        .unwrap();
        import_at_home(
            &home.0,
            &LibraryOnlyRequest::Plugin(NativePluginOrganizeCandidate {
                manifest: Some(serde_json::json!({"version":"new"})),
                ..plugin
            }),
        )
        .unwrap();
        assert_eq!(
            stored,
            fs::read(
                home.0
                    .join(".ageneat/library/plugins/example/resource-meta.json")
            )
            .unwrap()
        );
        let key = NativeApiKeyOrganizeCandidate {
            source: Some(source),
            value: "library-only-test-secret".into(),
            agent_id: "claude".into(),
            original_path: ".claude.json".into(),
            key_name: "ANTHROPIC_API_KEY".into(),
            ..Default::default()
        };
        import_at_home(&home.0, &LibraryOnlyRequest::ApiKey(key.clone())).unwrap();
        import_at_home(&home.0, &LibraryOnlyRequest::ApiKey(key)).unwrap();
        let registry: serde_json::Value = serde_json::from_slice(
            &fs::read(home.0.join(".ageneat/secrets/api-registry.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(registry["entries"].as_array().unwrap().len(), 1);
        assert_eq!(
            fs::read_to_string(home.0.join(".claude.json")).unwrap(),
            "{}"
        );
        assert_eq!(
            fs::read_to_string(home.0.join(".claude/settings.json")).unwrap(),
            "{}"
        );
        assert!(!home.0.join(".ageneat/backups").exists());
    }

    #[test]
    fn failure_does_not_register_and_later_item_can_succeed() {
        let home = Home::new();
        let mut bad = home.skill("bad", "bad");
        if let LibraryOnlyRequest::Skill(candidate) = &mut bad {
            candidate.original_path = "../escape".into();
        }
        assert!(import_at_home(&home.0, &bad).is_err());
        import_at_home(&home.0, &home.skill("good", "good")).unwrap();
        let registry = read_registry(&home.0.join(".ageneat/library/registry.json")).unwrap();
        assert!(registry["entries"].get("skill/bad").is_none());
        assert!(registry["entries"].get("skill/good").is_some());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_library_and_copied_metadata_symlinks() {
        let home = Home::new();
        let request = home.skill("sample", "text");
        let outside = home.0.join("outside");
        fs::write(&outside, "untouched").unwrap();
        std::os::unix::fs::symlink(
            &outside,
            home.0.join(".claude/skills/sample/resource-meta.json"),
        )
        .unwrap();
        assert!(import_at_home(&home.0, &request).is_err());
        assert_eq!(fs::read_to_string(&outside).unwrap(), "untouched");
        assert!(!home.0.join(".ageneat/library/skills/sample").exists());
        fs::create_dir_all(home.0.join("elsewhere")).unwrap();
        std::os::unix::fs::symlink(
            home.0.join("elsewhere"),
            home.0.join(".ageneat/library/skills"),
        )
        .unwrap();
        assert!(import_at_home(&home.0, &request).is_err());
    }

    #[test]
    fn selected_library_content_wins_across_agents_and_stale_sources_fail() {
        let home = Home::new();
        import_at_home(&home.0, &home.skill("same", "selected")).unwrap();
        fs::create_dir_all(home.0.join(".codex/skills/same")).unwrap();
        fs::write(
            home.0.join(".codex/skills/same/SKILL.md"),
            "---\nname: same\ndescription: test\n---\nunselected",
        )
        .unwrap();
        import_at_home(
            &home.0,
            &LibraryOnlyRequest::Skill(LibraryOnlySkill {
                agent_id: "codex".into(),
                original_path: ".codex/skills/same".into(),
                expected_entry_type: BackupEntryType::Directory,
            }),
        )
        .unwrap();
        assert!(
            fs::read_to_string(home.0.join(".ageneat/library/skills/same/SKILL.md"))
                .unwrap()
                .ends_with("selected")
        );
        let snapshot = home.snapshot(".claude.json", "{}");
        fs::write(home.0.join(".claude.json"), "{\"changed\":true}").unwrap();
        assert!(import_at_home(
            &home.0,
            &LibraryOnlyRequest::Mcp(NativeMcpOrganizeCandidate {
                source: Some(snapshot),
                agent_id: "claude".into(),
                original_path: ".claude.json".into(),
                name: "stale".into(),
                definition: serde_json::json!({}),
                definition_transport: "stdio".into(),
                ..Default::default()
            })
        )
        .is_err());
        assert!(!home.0.join(".ageneat/library/mcp/stale").exists());
    }

    #[test]
    fn contract_rejects_source_mutations() {
        assert!(serde_json::from_value::<LibraryOnlyRequest>(serde_json::json!({"kind":"skill","candidate":{"agentId":"claude","originalPath":".claude/skills/a","expectedEntryType":"directory","removeSource":true}})).is_err());
    }
}
