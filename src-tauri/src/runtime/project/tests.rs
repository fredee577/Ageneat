use super::*;
use crate::models::preset::PresetResourceReference;

#[test]
fn management_status_requires_valid_agent_lock() {
    let f = Fixture::new();
    let path = f.root.to_string_lossy();
    assert!(!is_managed(&path, "claude").unwrap());
    apply(&f.home, &f.plan()).unwrap();
    assert!(is_managed(&path, "claude").unwrap());
    let lock = f.root.join(".ageneat/claude/project-lock.json");
    fs::write(&lock, "{}").unwrap();
    assert!(is_managed(&path, "claude").is_err());
    #[cfg(unix)]
    {
        fs::remove_file(&lock).unwrap();
        std::os::unix::fs::symlink(f.root.join(".claude/CLAUDE.md"), &lock).unwrap();
        assert!(is_managed(&path, "claude").is_err());
    }
    assert!(!is_managed(&f.root.join("missing").to_string_lossy(), "claude").unwrap());
}

#[test]
fn project_write_result_always_includes_skipped_skills() {
    let value = serde_json::to_value(ProjectWriteResult {
        project_id: "id".into(),
        path: "/project".into(),
        skipped_skills: vec![],
    })
    .unwrap();
    assert_eq!(value["skippedSkills"], serde_json::json!([]));
}

#[test]
fn clears_unmodified_project_outputs_and_lock() {
    let f = Fixture::new();
    let result = apply(&f.home, &f.plan()).unwrap();
    let request = ProjectClearRequest {
        path: f.root.to_string_lossy().into_owned(),
        agent_id: "claude".into(),
    };
    assert!(
        inspect_clear(&f.home, &request)
            .unwrap()
            .modified_paths
            .is_empty()
    );
    assert!(
        clear(&f.home, &request, ProjectClearMode::DeleteAll)
            .unwrap()
            .failed_paths
            .is_empty()
    );
    assert!(f.root.join(".claude/CLAUDE.md").exists());
    assert!(!f.root.join(".ageneat/claude/project-lock.json").exists());
    assert!(!f.home.join(info_path(&result.project_id).unwrap()).exists());
    assert!(
        !f.home
            .join(format!(".ageneat/projects/{}", result.project_id))
            .exists()
    );
}

#[test]
fn clears_only_registered_project_ageneat_directories() {
    let f = Fixture::new();
    let result = apply(&f.home, &f.plan()).unwrap();
    let unregistered = f.home.join("unregistered/.ageneat");
    fs::create_dir_all(&unregistered).unwrap();

    let cleanup = clear_all_project_ageneat(&f.home).unwrap();

    assert_eq!(cleanup.failed_paths, Vec::<String>::new());
    assert_eq!(
        cleanup.removed_paths,
        vec![f.root.join(".ageneat").to_string_lossy().into_owned()]
    );
    assert!(!f.root.join(".ageneat").exists());
    assert!(unregistered.exists());
    assert!(f.home.join(info_path(&result.project_id).unwrap()).exists());
}

#[cfg(unix)]
#[test]
fn clears_project_ageneat_link_without_following_its_target() {
    let f = Fixture::new();
    apply(&f.home, &f.plan()).unwrap();
    let project_data = f.root.join(".ageneat");
    let external = f.home.join("external-ageneat");
    fs::create_dir_all(&external).unwrap();
    fs::write(external.join("keep"), "unchanged").unwrap();
    fs::remove_dir_all(&project_data).unwrap();
    std::os::unix::fs::symlink(&external, &project_data).unwrap();

    let cleanup = clear_all_project_ageneat(&f.home).unwrap();

    assert_eq!(cleanup.failed_paths, Vec::<String>::new());
    assert_eq!(fs::read_to_string(external.join("keep")).unwrap(), "unchanged");
    assert!(fs::symlink_metadata(project_data).is_err());
}

#[test]
fn keeps_modified_project_outputs_when_requested() {
    let f = Fixture::new();
    apply(&f.home, &f.plan()).unwrap();
    let output = f.root.join(".claude/CLAUDE.md");
    fs::write(&output, "User edit\n").unwrap();
    let request = ProjectClearRequest {
        path: f.root.to_string_lossy().into_owned(),
        agent_id: "claude".into(),
    };
    assert!(
        inspect_clear(&f.home, &request)
            .unwrap()
            .modified_paths
            .is_empty()
    );
    assert!(
        clear(&f.home, &request, ProjectClearMode::RecordsOnly)
            .unwrap()
            .failed_paths
            .is_empty()
    );
    assert_eq!(fs::read_to_string(output).unwrap(), "User edit\n");
    assert!(!is_managed(&request.path, &request.agent_id).unwrap());
}

struct Fixture {
    home: PathBuf,
    root: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let home = std::env::temp_dir().join(format!("ageneat-project-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&home).unwrap();
        let home = fs::canonicalize(home).unwrap();
        let root = home.join("project");
        fs::create_dir(&root).unwrap();
        fs::create_dir_all(home.join(".ageneat/library/instructions/project")).unwrap();
        fs::write(home.join(".ageneat/library/registry.json"), br#"{"entries":{"instruction/context":{"type":"instruction","status":"active","path":"instructions/project/context.md"}}}"#).unwrap();
        fs::write(
            home.join(".ageneat/library/instructions/project/context.md"),
            "---\nresourceId: instruction/context\ntype: instruction\n---\nContext\n",
        )
        .unwrap();
        Self { home, root }
    }
    fn input(&self) -> ProjectInput {
        ProjectInput { existing_resources: vec![], plugin_removal: None, plugin_state: None, removed_resources: vec![], instruction: None, instruction_files: vec![],
            skill_modes: Default::default(),
            path: self.root.to_string_lossy().into_owned(),
            agent_id: "claude".into(),
            resources: vec![PresetResourceReference {
                resource_id: "instruction/context".into(),
                order: Some(0),
                version: None,
            }],
            git_ignore_mode: None,
        }
    }
    fn plan(&self) -> ProjectPlan {
        ProjectPlan {
            snapshot: snapshot(&self.home, &self.input()).unwrap(),
            writes: vec![ProjectWrite {
                plugin_keys: vec![],
                track_hash: true,
                entries: vec![],
                path: ".claude/CLAUDE.md".into(),
                bytes: Some(b"Context\n".to_vec()),
                owned_keys: vec![],
            }],
            skills: vec![],
            resources: self.input().resources,
            conflicts: vec![],
            retained_paths: vec![],
        }
    }
    fn plan_with_git_ignore(&self, mode: Option<ProjectGitIgnoreMode>) -> ProjectPlan {
        let mut plan = self.plan();
        plan.snapshot.input.git_ignore_mode = mode;
        plan.snapshot = snapshot(&self.home, &plan.snapshot.input).unwrap();
        plan
    }
    fn interrupted(&self) -> Operation {
        let plan = self.plan();
        let id = &plan.snapshot.project_id;
        let lock = ProjectLock { api_configuration: None,
            schema_version: "1.0".into(),
            project_id: id.clone(),
            agent_id: "claude".into(),
            updated_at: "now".into(),
            resources: self.input().resources,
            outputs: vec![ProjectOutput {
                plugin_keys: vec![],
                mode: None,
                target: None,
                expected_hash: None,
                entries: vec![],
                path: ".claude/CLAUDE.md".into(),
                hash: Some(sha256(b"Context\n")),
                owned_keys: vec![],
            }],
            git_ignore_mode: None,
            git_ignore_entries: vec![],
        };
        let bytes = encode(&lock).unwrap();
        let op = Operation {
            auto_recovery_attempted: false, recovery_error: None,
            linked_removals: vec![],
            retained: vec![],
            schema_version: "1.0".into(),
            project_id: id.clone(),
            agent_id: "claude".into(),
            path: self.root.to_string_lossy().into_owned(),
            created_at: "now".into(),
            files: vec![OperationFile {
                path: ".claude/CLAUDE.md".into(),
                before_hash: None,
                bytes: Some(b"Context\n".to_vec()),
                after_hash: Some(sha256(b"Context\n")),
            }],
            skills: vec![],
            lock: OperationFile {
                path: lock_path("claude").unwrap(),
                before_hash: None,
                after_hash: Some(sha256(&bytes)),
                bytes: Some(bytes),
            },
        };
        store(
            &self.home,
            &operation_path(id).unwrap(),
            &encode(&op).unwrap(),
        )
        .unwrap();
        op
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.home);
    }
}
#[test]
fn creates_and_updates_without_backup_or_history() {
    let f = Fixture::new();
    fs::create_dir_all(f.root.join(".git/info")).unwrap();
    fs::write(f.root.join(".git/info/exclude"), "keep\n").unwrap();
    let mut plan = f.plan();
    plan.snapshot.input.git_ignore_mode = Some(ProjectGitIgnoreMode::GitInfoExclude);
    plan.snapshot = snapshot(&f.home, &plan.snapshot.input).unwrap();
    let result = apply(&f.home, &plan).unwrap();
    assert!(uuid::Uuid::parse_str(&result.project_id).is_ok());
    assert_eq!(
        fs::read_to_string(f.root.join(".claude/CLAUDE.md")).unwrap(),
        "Context\n"
    );
    let exclude = fs::read_to_string(f.root.join(".git/info/exclude")).unwrap();
    assert!(exclude.contains("keep\n"));
    assert!(!exclude.contains("/.claude/CLAUDE.md\n"));
    assert!(exclude.contains("/.ageneat/\n"));
    assert!(
        !f.home
            .join(operation_path(&result.project_id).unwrap())
            .exists()
    );
    let mut next = f.plan();
    next.writes[0].bytes = Some(b"Updated\n".to_vec());
    assert_eq!(apply(&f.home, &next).unwrap().project_id, result.project_id);
    let central = f
        .home
        .join(format!(".ageneat/projects/{}", result.project_id));
    assert_eq!(fs::read_dir(central).unwrap().count(), 1);
    assert!(!f.home.join(".ageneat/backups").exists());
}

#[test]
fn writes_gitignore_only_when_selected_and_moves_entries_between_targets() {
    let f = Fixture::new();
    let first = apply(&f.home, &f.plan_with_git_ignore(Some(ProjectGitIgnoreMode::Gitignore))).unwrap();
    let gitignore = fs::read_to_string(f.root.join(".gitignore")).unwrap();
    assert!(!gitignore.contains("/.claude/CLAUDE.md\n"));
    assert!(gitignore.contains("/.ageneat/\n"));
    assert!(!gitignore.contains("/.ageneat/claude/project-lock.json"));
    assert!(!f.root.join(".git").exists());

    fs::create_dir_all(f.root.join(".git/info")).unwrap();
    fs::write(f.root.join(".git/info/exclude"), "keep\n").unwrap();
    assert_eq!(
        apply(&f.home, &f.plan_with_git_ignore(Some(ProjectGitIgnoreMode::GitInfoExclude))).unwrap().project_id,
        first.project_id,
    );
    assert!(
        !fs::read_to_string(f.root.join(".gitignore"))
            .unwrap()
            .contains("/.claude/CLAUDE.md")
    );
    let exclude = fs::read_to_string(f.root.join(".git/info/exclude")).unwrap();
    assert!(exclude.contains("keep\n"));
    assert!(!exclude.contains("/.claude/CLAUDE.md\n"));

    assert!(exclude.contains("/.ageneat/\n"));
    assert!(
        !fs::read_to_string(f.root.join(".gitignore"))
            .unwrap()
            .contains("/.ageneat/")
    );
    apply(&f.home, &f.plan_with_git_ignore(None)).unwrap();
    assert!(
        !fs::read_to_string(f.root.join(".git/info/exclude"))
            .unwrap()
            .contains("/.ageneat/")
    );
    assert!(
        !fs::read_to_string(f.root.join(".git/info/exclude"))
            .unwrap()
            .contains("/.claude/CLAUDE.md")
    );
    let lock = read_lock(&f.root.to_string_lossy(), "claude")
        .unwrap()
        .unwrap();
    assert_eq!(lock.git_ignore_mode, None);
    assert!(lock.git_ignore_entries.is_empty());
}

#[test]
fn keeps_matching_gitignore_rules_that_existed_before_ageneat_wrote() {
    let f = Fixture::new();
    fs::write(
        f.root.join(".gitignore"),
        "/.claude/CLAUDE.md\n/.ageneat/\n",
    )
    .unwrap();
    apply(&f.home, &f.plan_with_git_ignore(Some(ProjectGitIgnoreMode::Gitignore))).unwrap();
    let lock = read_lock(&f.root.to_string_lossy(), "claude").unwrap().unwrap();
    assert!(lock.git_ignore_entries.is_empty());

    apply(&f.home, &f.plan_with_git_ignore(None)).unwrap();
    assert_eq!(
        fs::read_to_string(f.root.join(".gitignore")).unwrap(),
        "/.claude/CLAUDE.md\n/.ageneat/\n",
    );
}

#[test]
fn codex_project_scope_allows_only_native_project_targets() {
    let f = Fixture::new();
    let mut input = f.input();
    input.agent_id = "codex".into();
    let snapshot = snapshot(&f.home, &input).unwrap();
    let plan = ProjectPlan {
        snapshot: snapshot.clone(),
        writes: vec![
            ProjectWrite {
                plugin_keys: vec![],
                track_hash: true,
                entries: vec![],
                path: "AGENTS.md".into(),
                bytes: Some(b"Context\n".to_vec()),
                owned_keys: vec![],
            },
            ProjectWrite {
                plugin_keys: vec![],
                track_hash: true,
                entries: vec![],
                path: ".codex/config.toml".into(),
                bytes: Some(b"[plugins.\"demo@local\"]\nenabled = true\n".to_vec()),
                owned_keys: vec![],
            },
        ],
        skills: vec![],
        resources: input.resources.clone(),
        conflicts: vec![],
            retained_paths: vec![],
    };
    let mut unsafe_plan = plan.clone();
    unsafe_plan.writes[0].path = ".codex/plugins/cache/demo".into();
    assert!(apply(&f.home, &unsafe_plan).is_err());
    assert!(!f.root.join(".codex/plugins/cache/demo").exists());

    apply(&f.home, &plan).unwrap();
    assert!(f.root.join("AGENTS.md").is_file());
    assert!(f.root.join(".codex/config.toml").is_file());
}
#[test]
fn preview_is_invalidated_by_library_or_project_changes() {
    let f = Fixture::new();
    let plan = f.plan();
    fs::write(
        f.home
            .join(".ageneat/library/instructions/project/context.md"),
        "---\nresourceId: instruction/context\ntype: instruction\n---\nChanged",
    )
    .unwrap();
    assert!(apply(&f.home, &plan).is_err());
    assert!(!f.root.join(".claude").exists());
    let plan = f.plan();
    fs::create_dir(f.root.join(".claude")).unwrap();
    fs::write(f.root.join(".claude/CLAUDE.md"), "External").unwrap();
    assert!(apply(&f.home, &plan).is_err());
    assert_eq!(
        fs::read_to_string(f.root.join(".claude/CLAUDE.md")).unwrap(),
        "External"
    );
}

#[test]
fn snapshot_cleans_unclaimed_skill_staging_directories() {
    let f = Fixture::new();
    let stage = f.root.join(".claude/skills/.ageneat-stage-abandoned/docx");
    fs::create_dir_all(&stage).unwrap();
    fs::write(stage.join("SKILL.md"), "stale").unwrap();
    snapshot(&f.home, &f.input()).unwrap();
    assert!(!stage.parent().unwrap().exists());
}
#[test]
fn resumes_before_files_after_files_and_after_lock_commit() {
    for stage in 0..3 {
        let f = Fixture::new();
        let op = f.interrupted();
        assert!(snapshot(&f.home, &f.input()).is_err());
        if stage >= 1 {
            apply_file(&f.root, &op.files[0]).unwrap();
        }
        if stage >= 2 {
            apply_file(&f.root, &op.lock).unwrap();
        }
        assert!(pending(&f.home, &f.input().path).unwrap().is_some());
        resume_in(&f.home, &f.input().path, "", WriteScope::Project).unwrap();
        assert!(pending(&f.home, &f.input().path).unwrap().is_none());
        assert!(f.root.join(lock_path("claude").unwrap()).exists());
    }
}
#[test]
fn recovery_stops_on_external_edits_and_keeps_record() {
    let f = Fixture::new();
    let op = f.interrupted();
    apply_file(&f.root, &op.files[0]).unwrap();
    fs::write(f.root.join(".claude/CLAUDE.md"), "External").unwrap();
    assert!(resume_in(&f.home, &f.input().path, "", WriteScope::Project).is_err());
    assert!(pending(&f.home, &f.input().path).unwrap().is_some());
    assert!(!f.root.join(lock_path("claude").unwrap()).exists());
}
#[test]
fn rejects_out_of_bounds_writes_and_tampered_recovery_paths() {
    let f = Fixture::new();
    let mut plan = f.plan();
    plan.writes[0].path = "../escape".into();
    assert!(apply(&f.home, &plan).is_err());
    let mut op = f.interrupted();
    op.files[0].path = "../escape".into();
    store(
        &f.home,
        &operation_path(&op.project_id).unwrap(),
        &encode(&op).unwrap(),
    )
    .unwrap();
    assert!(resume_in(&f.home, &f.input().path, "", WriteScope::Project).is_err());
    assert!(!f.home.join("escape").exists());
}
#[test]
fn moving_keeps_identity_and_copying_is_rejected() {
    let f = Fixture::new();
    let result = apply(&f.home, &f.plan()).unwrap();
    let moved = f.home.join("renamed");
    fs::rename(&f.root, &moved).unwrap();
    let mut input = f.input();
    input.path = moved.to_string_lossy().into_owned();
    assert_eq!(
        snapshot(&f.home, &input).unwrap().project_id,
        result.project_id
    );
    fs::create_dir_all(f.root.join(".ageneat/claude")).unwrap();
    fs::copy(
        moved.join(lock_path("claude").unwrap()),
        f.root.join(lock_path("claude").unwrap()),
    )
    .unwrap();
    assert!(snapshot(&f.home, &f.input()).is_err());
}
#[test]
#[cfg(unix)]
fn rejects_symlink_targets_and_library_sources() {
    use std::os::unix::fs::symlink;
    let f = Fixture::new();
    let plan = f.plan();
    let outside = f.home.join("outside");
    fs::create_dir(&outside).unwrap();
    symlink(&outside, f.root.join(".claude")).unwrap();
    assert!(apply(&f.home, &plan).is_err());
    assert_eq!(fs::read_dir(outside).unwrap().count(), 0);
    fs::remove_file(
        f.home
            .join(".ageneat/library/instructions/project/context.md"),
    )
    .unwrap();
    symlink(
        "/etc/hosts",
        f.home
            .join(".ageneat/library/instructions/project/context.md"),
    )
    .unwrap();
    assert!(snapshot(&f.home, &f.input()).is_err());
}

#[test]
fn preserves_binary_skill_files_and_refuses_modified_skill_directory() {
    let f = Fixture::new();
    let directory = f.home.join(".ageneat/library/skills/example");
    fs::create_dir_all(directory.join("bin")).unwrap();
    fs::write(
        directory.join("resource-meta.json"),
        br#"{"resourceId":"skill/example","type":"skill"}"#,
    )
    .unwrap();
    fs::write(directory.join("SKILL.md"), "# Example").unwrap();
    fs::write(directory.join("bin/tool"), [0, 255, 1, 254]).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(
            directory.join("bin/tool"),
            fs::Permissions::from_mode(0o755),
        )
        .unwrap();
    }
    let registry_path = f.home.join(".ageneat/library/registry.json");
    let mut registry: serde_json::Value =
        serde_json::from_slice(&fs::read(&registry_path).unwrap()).unwrap();
    registry["entries"]["skill/example"] =
        serde_json::json!({"type":"skill","status":"active","path":"skills/example"});
    fs::write(registry_path, encode(&registry).unwrap()).unwrap();
    let mut input = f.input();
    input.resources.push(PresetResourceReference {
        resource_id: "skill/example".into(),
        order: None,
        version: None,
    });
    let snap = snapshot(&f.home, &input).unwrap();
    let writes = f.plan().writes;
    apply(
        &f.home,
        &ProjectPlan {
            snapshot: snap,
            writes,
            skills: vec![ProjectSkillWrite { mode: SkillWriteMode::Copy,  keep_existing: false,
                resource_id: Some("skill/example".into()),
                path: ".claude/skills/example".into(),
                replace: true,
            }],
            resources: input.resources.clone(),
            conflicts: vec![],
            retained_paths: vec![],
        },
    )
    .unwrap();
    assert_eq!(
        fs::read(f.root.join(".claude/skills/example/bin/tool")).unwrap(),
        [0, 255, 1, 254]
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(f.root.join(".claude/skills/example/bin/tool")).unwrap().permissions().mode() & 0o777, 0o755);
    }
    let lock = read_lock(&f.root.to_string_lossy(), "claude")
        .unwrap()
        .unwrap();
    assert!(
        lock.outputs
            .iter()
            .any(|output| output.path == ".claude/skills/example")
    );
    assert!(
        !lock
            .outputs
            .iter()
            .any(|output| output.path.ends_with("/SKILL.md"))
    );
    fs::write(f.root.join(".claude/skills/example/keep.txt"), "User file").unwrap();
    let next_snapshot = snapshot(&f.home, &input).unwrap();
    let next = ProjectPlan {
        snapshot: next_snapshot,
        writes: f.plan().writes,
        skills: vec![ProjectSkillWrite { mode: SkillWriteMode::Copy,  keep_existing: false,
            resource_id: Some("skill/example".into()),
            path: ".claude/skills/example".into(),
            replace: false,
        }],
        resources: input.resources,
        conflicts: vec![],
            retained_paths: vec![],
    };
    let error = apply(&f.home, &next).unwrap_err();
    assert_eq!(
        error.params.get("reason"),
        Some(&"skillReplaceRequired".into())
    );
    assert!(f.root.join(".claude/skills/example/SKILL.md").exists());
    assert_eq!(
        fs::read_to_string(f.root.join(".claude/skills/example/keep.txt")).unwrap(),
        "User file"
    );
}

#[test]
fn streams_large_skill_directories_without_serializing_them_into_the_operation() {
    let f = Fixture::new();
    let directory = f.home.join(".ageneat/library/skills/large");
    fs::create_dir_all(&directory).unwrap();
    fs::write(
        directory.join("resource-meta.json"),
        br#"{"resourceId":"skill/large","type":"skill"}"#,
    )
    .unwrap();
    fs::write(directory.join("SKILL.md"), "# Large").unwrap();
    fs::write(directory.join("payload.bin"), vec![7_u8; MAX_BYTES + 1]).unwrap();
    let registry_path = f.home.join(".ageneat/library/registry.json");
    let mut registry: serde_json::Value =
        serde_json::from_slice(&fs::read(&registry_path).unwrap()).unwrap();
    registry["entries"]["skill/large"] =
        serde_json::json!({"type":"skill","status":"active","path":"skills/large"});
    fs::write(registry_path, encode(&registry).unwrap()).unwrap();
    let mut input = f.input();
    input.resources.push(PresetResourceReference {
        resource_id: "skill/large".into(),
        order: None,
        version: None,
    });
    let snapshot = snapshot(&f.home, &input).unwrap();
    assert_eq!(
        snapshot
            .resources
            .iter()
            .find(|resource| resource.resource_id == "skill/large")
            .unwrap()
            .files[0]
            .bytes,
        None
    );
    let result = apply(
        &f.home,
        &ProjectPlan {
            snapshot,
            writes: f.plan().writes,
            skills: vec![ProjectSkillWrite { mode: SkillWriteMode::Copy,  keep_existing: false,
                resource_id: Some("skill/large".into()),
                path: ".claude/skills/large".into(),
                replace: true,
            }],
            resources: input.resources,
            conflicts: vec![],
            retained_paths: vec![],
        },
    )
    .unwrap();
    assert_eq!(
        fs::metadata(f.root.join(".claude/skills/large/payload.bin"))
            .unwrap()
            .len(),
        (MAX_BYTES + 1) as u64
    );
    assert!(
        !f.home
            .join(operation_path(&result.project_id).unwrap())
            .exists()
    );
}

#[test]
fn rejects_git_info_exclude_without_a_git_directory_and_inconsistent_recovery_lock() {
    let f = Fixture::new();
    fs::write(f.root.join(".git"), "gitdir: /outside").unwrap();
    assert!(snapshot(&f.home, &f.input()).is_ok());
    let mut input = f.input();
    input.git_ignore_mode = Some(ProjectGitIgnoreMode::GitInfoExclude);
    assert!(snapshot(&f.home, &input).is_err());
    fs::remove_file(f.root.join(".git")).unwrap();
    let mut op = f.interrupted();
    let mut lock: ProjectLock = serde_json::from_slice(op.lock.bytes.as_ref().unwrap()).unwrap();
    lock.outputs[0].hash = Some("incorrect".into());
    let bytes = encode(&lock).unwrap();
    op.lock.after_hash = Some(sha256(&bytes));
    op.lock.bytes = Some(bytes);
    store(
        &f.home,
        &operation_path(&op.project_id).unwrap(),
        &encode(&op).unwrap(),
    )
    .unwrap();
    assert!(resume_in(&f.home, &f.input().path, "", WriteScope::Project).is_err());
    assert!(!f.root.join(".claude").exists());
}
#[test]
fn reads_project_lock_without_writing_and_ignores_other_agent() {
    let f = Fixture::new();
    let path = f.root.to_str().unwrap();
    assert!(read_lock(path, "claude").unwrap().is_none());
    assert!(!f.root.join(".ageneat").exists());
    apply(&f.home, &f.plan()).unwrap();
    let lock_file = f.root.join(lock_path("claude").unwrap());
    let original = fs::read(&lock_file).unwrap();
    let mut lock = read_lock(path, "claude").unwrap().unwrap();
    assert_eq!(fs::read(&lock_file).unwrap(), original);
    lock.agent_id = "codex".into();
    fs::write(&lock_file, encode(&lock).unwrap()).unwrap();
    assert!(read_lock(path, "claude").unwrap().is_none());
    lock.agent_id = "claude".into();
    lock.schema_version = "unknown".into();
    fs::write(&lock_file, encode(&lock).unwrap()).unwrap();
    assert!(read_lock(path, "claude").is_err());
}

fn user_plan(f: &Fixture, agent: &str, path: &str) -> ProjectPlan {
    let input = AgentConfigurationInput { existing_resources: vec![], plugin_state: None, removed_resources: vec![], instruction: None, instruction_files: vec![],
        skill_modes: Default::default(),
        agent_id: agent.into(),
        resources: f.input().resources,
    };
    ProjectPlan {
        snapshot: user_snapshot(&f.home, &input).unwrap(),
        writes: vec![ProjectWrite {
            plugin_keys: vec![],
            track_hash: true,
            entries: vec![],
            path: path.into(),
            bytes: Some(b"Context\n".to_vec()),
            owned_keys: vec![],
        }],
        skills: vec![],
        resources: input.resources,
        conflicts: vec![],
            retained_paths: vec![],
    }
}

#[test]
fn user_scope_writes_home_targets_and_keeps_project_identity_separate() {
    for (agent, path) in [
        ("claude", ".claude/CLAUDE.md"),
        ("codex", ".codex/AGENTS.override.md"),
    ] {
        let f = Fixture::new();
        let plan = user_plan(&f, agent, path);
        assert!(apply(&f.home, &plan).is_err());
        let mut forged = plan.clone();
        forged.writes[0].path = ".zshrc".into();
        assert!(apply_in(&f.home, &forged, WriteScope::User).is_err());
        forged.writes[0].path = ".gitignore".into();
        assert!(apply_in(&f.home, &forged, WriteScope::User).is_err());
        apply_in(&f.home, &plan, WriteScope::User).unwrap();
        assert_eq!(fs::read_to_string(f.home.join(path)).unwrap(), "Context\n");
        assert!(!f.root.join(path).exists());
        assert!(!f.home.join(".ageneat/projects").exists());
        let value: serde_json::Value = serde_json::from_slice(
            &fs::read(f.home.join(WriteScope::User.lock_path(agent).unwrap())).unwrap(),
        )
        .unwrap();
        assert!(value.get("projectId").is_none());
        assert!(value.get("gitIgnoreMode").is_none());
        assert_eq!(value["resources"], serde_json::json!([]));
        assert_eq!(value["outputs"], serde_json::json!([]));
        assert!(
            read_agent_lock(&f.home, agent)
                .unwrap()
                .unwrap()
                .outputs
                .is_empty()
        );
        assert!(pending_agent(&f.home, agent).unwrap().is_none());
    }
}

#[test]
fn user_scope_rejects_stale_snapshots_but_ignores_library_instruction_scope() {
    let f = Fixture::new();
    let plan = user_plan(&f, "claude", ".claude/CLAUDE.md");
    fs::create_dir_all(f.home.join(".claude")).unwrap();
    fs::write(f.home.join(".claude/CLAUDE.md"), "external").unwrap();
    assert!(apply_in(&f.home, &plan, WriteScope::User).is_err());
    assert!(read_agent_lock(&f.home, "claude").unwrap().is_none());
    assert_eq!(
        fs::read_to_string(f.home.join(".claude/CLAUDE.md")).unwrap(),
        "external"
    );
    fs::write(
        f.home
            .join(".ageneat/library/instructions/project/context.md"),
        "---\nresourceId: instruction/context\ntype: instruction\nscope: project\n---\nContext\n",
    )
    .unwrap();
    assert!(
        user_snapshot(
            &f.home,
            &AgentConfigurationInput { existing_resources: vec![], plugin_state: None,
                removed_resources: vec![],
                instruction: None, instruction_files: vec![],
                skill_modes: Default::default(),
                agent_id: "claude".into(),
                resources: f.input().resources
            }
        )
        .is_ok()
    );
}

#[cfg(unix)]
#[test]
fn user_scope_rejects_symlinked_native_and_lock_directories() {
    let f = Fixture::new();
    std::os::unix::fs::symlink(&f.root, f.home.join(".claude")).unwrap();
    assert!(
        user_snapshot(
            &f.home,
            &AgentConfigurationInput { existing_resources: vec![], plugin_state: None,
                removed_resources: vec![],
                instruction: None, instruction_files: vec![],
                skill_modes: Default::default(),
                agent_id: "claude".into(),
                resources: f.input().resources
            }
        )
        .is_err()
    );
    fs::remove_file(f.home.join(".claude")).unwrap();
    fs::create_dir_all(f.home.join(".ageneat/agents")).unwrap();
    std::os::unix::fs::symlink(&f.root, f.home.join(".ageneat/agents/claude")).unwrap();
    assert!(read_agent_lock(&f.home, "claude").is_err());
}

#[test]
fn user_scope_copies_skills_and_resumes_with_agent_lock_only() {
    let f = Fixture::new();
    let directory = f.home.join(".ageneat/library/skills/demo");
    fs::create_dir_all(&directory).unwrap();
    fs::write(directory.join("SKILL.md"), "# Demo").unwrap();
    fs::write(
        directory.join("resource-meta.json"),
        r#"{"resourceId":"skill/demo","type":"skill"}"#,
    )
    .unwrap();
    let registry_path = f.home.join(".ageneat/library/registry.json");
    let mut registry: serde_json::Value =
        serde_json::from_slice(&fs::read(&registry_path).unwrap()).unwrap();
    registry["entries"]["skill/demo"] =
        serde_json::json!({"type":"skill","status":"active","path":"skills/demo"});
    fs::write(registry_path, encode(&registry).unwrap()).unwrap();
    let mut plan = user_plan(&f, "claude", ".claude/CLAUDE.md");
    plan.snapshot.input.resources.push(PresetResourceReference {
        resource_id: "skill/demo".into(),
        order: None,
        version: None,
    });
    plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, WriteScope::User).unwrap();
    plan.resources = plan.snapshot.input.resources.clone();
    plan.skills.push(ProjectSkillWrite { mode: SkillWriteMode::Copy,  keep_existing: false,
        resource_id: Some("skill/demo".into()),
        path: ".claude/skills/demo".into(),
        replace: true,
    });
    apply_in(&f.home, &plan, WriteScope::User).unwrap();
    assert_eq!(
        fs::read_to_string(f.home.join(".claude/skills/demo/SKILL.md")).unwrap(),
        "# Demo"
    );
    assert!(directory.join("SKILL.md").exists());
    let mut protected = user_plan(&f, "claude", ".claude/CLAUDE.md");
    protected.snapshot.input.resources = plan.resources.clone();
    protected.snapshot = snapshot_in(&f.home, &protected.snapshot.input, WriteScope::User).unwrap();
    protected.resources = plan.resources.clone();
    apply_in(&f.home, &protected, WriteScope::User).unwrap();
    assert!(
        read_agent_lock(&f.home, "claude")
            .unwrap()
            .unwrap()
            .outputs
            .iter()
            .any(|output| output.path == ".claude/skills/demo")
    );
    // 使用同一日志校验与恢复机制，Lock 最后写入。 / Reuse journal validation and forward recovery, committing the lock last.
    let mut op = f.interrupted();
    op.project_id = "claude".into();
    op.path = f.home.to_string_lossy().into();
    let mut lock = read_agent_lock(&f.home, "claude").unwrap().unwrap();
    lock.outputs
        .retain(|output| output.path == ".claude/CLAUDE.md");
    lock.resources = f.input().resources;
    let lock_file = read_file(&f.home, &WriteScope::User.lock_path("claude").unwrap()).unwrap();
    let bytes = encode(&lock).unwrap();
    op.files[0].before_hash = Some(sha256(b"Context\n"));
    op.lock = OperationFile {
        path: lock_file.path,
        before_hash: lock_file.hash,
        after_hash: Some(sha256(&bytes)),
        bytes: Some(bytes),
    };
    store(
        &f.home,
        &WriteScope::User.operation_path("claude").unwrap(),
        &encode(&op).unwrap(),
    )
    .unwrap();
    assert!(pending_agent(&f.home, "claude").unwrap().is_some());
    resume_in(&f.home, &op.path, "claude", WriteScope::User).unwrap();
    assert!(pending_agent(&f.home, "claude").unwrap().is_none());
}

#[test]
fn instruction_drafts_write_empty_or_remove_once_without_lock_ownership() {
    for scope in [WriteScope::Project, WriteScope::User] {
        for agent in ["claude", "codex"] {
            let f = Fixture::new();
            let instruction = if agent == "claude" { ".claude/CLAUDE.md" } else if scope == WriteScope::User { ".codex/AGENTS.md" } else { "AGENTS.md" };
            let mut plan = if scope == WriteScope::User { user_plan(&f, agent, instruction) } else {
                let mut plan = f.plan();
                plan.snapshot.input.agent_id = agent.into();
                plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
                plan.writes[0].path = instruction.into();
                plan
            };
            apply_in(&f.home, &plan, scope).unwrap();
            let root = if scope == WriteScope::User { &f.home } else { &f.root };
            fs::write(root.join(instruction), "External edit\n").unwrap();
            plan.snapshot.input.resources.clear();
            plan.resources.clear();
            plan.snapshot.input.instruction = Some(crate::models::project::InstructionDraft { path: instruction.into(), expected_hash: Some(sha256(b"External edit\n")), keep_existing: false, removed: false });
            plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
            plan.writes[0].bytes = Some(vec![]);
            apply_in(&f.home, &plan, scope).unwrap();
            assert_eq!(fs::read(root.join(instruction)).unwrap(), b"");
            let lock = scope.decode_lock(&fs::read(root.join(scope.lock_path(agent).unwrap())).unwrap()).unwrap();
            assert!(lock.outputs.is_empty());
            assert!(lock.resources.is_empty());
            plan.snapshot.input.instruction.as_mut().unwrap().removed = true;
            plan.snapshot.input.instruction.as_mut().unwrap().expected_hash = Some(sha256(b""));
            plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
            plan.writes[0].bytes = None;
            fs::write(root.join(instruction), "Changed after preview").unwrap();
            assert!(apply_in(&f.home, &plan, scope).is_err());
            assert!(root.join(instruction).exists());
            fs::write(root.join(instruction), "").unwrap();
            apply_in(&f.home, &plan, scope).unwrap();
            assert!(!root.join(instruction).exists());
        }
    }
}

#[test]
fn retained_paths_cannot_overlap_writes_or_adopt_unmanaged_files() {
    let f = Fixture::new();
    let mut plan = f.plan();
    plan.retained_paths = vec![".claude/CLAUDE.md".into()];
    assert!(apply(&f.home, &plan).is_err());
    plan.retained_paths.clear();
    apply(&f.home, &plan).unwrap();
    plan.snapshot = snapshot(&f.home, &plan.snapshot.input).unwrap();
    plan.retained_paths = vec![".claude/CLAUDE.md".into()];
    assert!(apply(&f.home, &plan).is_err());
    plan.retained_paths = vec!["../outside".into()];
    assert!(apply(&f.home, &plan).is_err());
}

#[test]
fn all_keep_without_previous_lock_does_not_create_files_or_lock() {
    let f = Fixture::new();
    let mut plan = f.plan();
    plan.writes.clear();
    plan.resources.clear();
    apply(&f.home, &plan).unwrap();
    assert!(!f.root.join(".claude").exists());
    assert!(!f.root.join(".ageneat").exists());
}

#[test]
fn configuration_inspection_is_read_only_and_does_not_require_library_resources() {
    let f = Fixture::new();
    apply(&f.home, &f.plan()).unwrap();
    fs::write(f.root.join(".claude/CLAUDE.md"), "External edit").unwrap();
    fs::remove_dir_all(f.home.join(".ageneat/library")).unwrap();
    let lock_path = f.root.join(".ageneat/claude/project-lock.json");
    let baseline = fs::read(&lock_path).unwrap();
    let inspected = inspect_configuration(&f.home, &f.root.to_string_lossy(), "claude", WriteScope::Project).unwrap();
    assert_eq!(inspected[0].hash, Some(sha256(b"External edit")));
    assert_eq!(inspected[0].bytes.as_deref(), Some(b"External edit".as_slice()));
    assert_eq!(fs::read(&lock_path).unwrap(), baseline);
    fs::remove_file(f.root.join(".claude/CLAUDE.md")).unwrap();
    assert!(
        inspect_configuration(
            &f.home,
            &f.root.to_string_lossy(),
            "claude",
            WriteScope::Project
        )
        .unwrap()[0]
            .hash
            .is_none()
    );
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("/etc/hosts", f.root.join(".claude/CLAUDE.md")).unwrap();
        assert!(
            inspect_configuration(
                &f.home,
                &f.root.to_string_lossy(),
                "claude",
                WriteScope::Project
            )
            .is_ok()
        );
    }
}

#[test]
fn modified_skill_retention_survives_other_writes_without_resetting_its_baseline() {
    let f = Fixture::new();
    apply(&f.home, &f.plan()).unwrap();
    let skill_path = ".claude/skills/retained";
    fs::create_dir_all(f.root.join(skill_path)).unwrap();
    fs::write(f.root.join(skill_path).join("SKILL.md"), "Original").unwrap();
    let baseline = skill_directory_hash(&f.root, skill_path).unwrap().unwrap();
    let mut lock = read_lock(&f.root.to_string_lossy(), "claude")
        .unwrap()
        .unwrap();
    lock.outputs.push(ProjectOutput {
        plugin_keys: vec![],
        mode: None,
        target: None,
        expected_hash: None,
        entries: vec![],
        path: skill_path.into(),
        hash: Some(baseline.clone()),
        owned_keys: vec![],
    });
    lock.resources.push(PresetResourceReference {
        resource_id: "skill/retained".into(),
        order: None,
        version: None,
    });
    fs::write(
        f.root.join(lock_path("claude").unwrap()),
        encode(&lock).unwrap(),
    )
    .unwrap();
    fs::write(f.root.join(skill_path).join("SKILL.md"), "User edit").unwrap();
    let mut plan = f.plan();
    plan.resources = lock.resources;
    plan.retained_paths = vec![skill_path.into()];
    plan.writes[0].bytes = Some(b"New instruction\n".to_vec());
    apply(&f.home, &plan).unwrap();
    assert_eq!(
        fs::read_to_string(f.root.join(skill_path).join("SKILL.md")).unwrap(),
        "User edit"
    );
    let saved = read_lock(&f.root.to_string_lossy(), "claude")
        .unwrap()
        .unwrap();
    assert_eq!(
        saved
            .outputs
            .iter()
            .find(|output| output.path == skill_path)
            .unwrap()
            .hash,
        Some(baseline)
    );
    assert!(
        saved
            .resources
            .iter()
            .any(|resource| resource.resource_id == "skill/retained")
    );
    plan.snapshot.input.resources.clear();
    plan.snapshot.input.removed_resources = vec!["skill/retained".into()];
    plan.snapshot = snapshot(&f.home, &plan.snapshot.input).unwrap();
    plan.resources.clear(); plan.writes.clear(); plan.retained_paths.clear();
    plan.skills = vec![ProjectSkillWrite { resource_id: None, path: skill_path.into(), replace: true, mode: SkillWriteMode::Copy, keep_existing: false }];
    fs::write(f.root.join(skill_path).join("SKILL.md"), "Changed after preview").unwrap();
    assert!(apply(&f.home, &plan).is_err());
    plan.snapshot = snapshot(&f.home, &plan.snapshot.input).unwrap();
    apply(&f.home, &plan).unwrap();
    assert!(!f.root.join(skill_path).exists());
}

#[test]
fn recovery_checks_retained_targets_again_before_writing() {
    let f = Fixture::new();
    let mut op = f.interrupted();
    fs::create_dir_all(f.root.join(".claude")).unwrap();
    fs::write(f.root.join(".claude/settings.json"), "{}\n").unwrap();
    op.retained.push(ProjectFile { direct_target: None, content_hash: None, target: None,  path: ".claude/settings.json".into(), bytes: None, hash: Some(sha256(b"{}\n")), directory: false });
    let mut lock: ProjectLock = serde_json::from_slice(op.lock.bytes.as_deref().unwrap()).unwrap();
    lock.outputs.push(ProjectOutput {
        plugin_keys: vec![],
        mode: None,
        target: None,
        expected_hash: None,
        entries: vec![],
        path: ".claude/settings.json".into(),
        hash: Some(sha256(b"baseline")),
        owned_keys: vec![],
    });
    op.lock.bytes = Some(encode(&lock).unwrap());
    op.lock.after_hash = op.lock.bytes.as_deref().map(sha256);
    store(&f.home, &operation_path(&op.project_id).unwrap(), &encode(&op).unwrap()).unwrap();
    fs::write(f.root.join(".claude/settings.json"), "Changed again").unwrap();
    assert!(resume_in(&f.home, &f.root.to_string_lossy(), "", WriteScope::Project).is_err());
    assert!(!f.root.join(".claude/CLAUDE.md").exists());
}

#[test]
fn skill_import_source_and_lock_share_checksum_for_both_agents_and_scopes() {
    for scope in [WriteScope::Project, WriteScope::User] {
        for agent in ["claude", "codex"] {
            let f = Fixture::new();
            let library = f.home.join(".ageneat/library/skills/example");
            fs::create_dir_all(library.join("bin/empty")).unwrap();
            fs::write(library.join("SKILL.md"), "# Example").unwrap();
            fs::write(library.join("bin/tool"), [0, 255, 1]).unwrap();
            fs::write(library.join("bin/resource-meta.json"), "nested content").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(library.join("bin/tool"), fs::Permissions::from_mode(0o755)).unwrap();
            }
            let imported = super::super::skill::skill_package_checksum(&library).unwrap();
            fs::write(library.join("resource-meta.json"), serde_json::to_vec(&serde_json::json!({
                "resourceId": "skill/example", "type": "skill", "spec": { "resourceTotalChecksum": imported }
            })).unwrap()).unwrap();
            assert_eq!(super::super::skill::skill_package_checksum(&library).unwrap(), imported);
            fs::write(f.home.join(".ageneat/library/registry.json"), br#"{"entries":{"skill/example":{"type":"skill","status":"active","path":"skills/example"}}}"#).unwrap();
            let mut input = f.input();
            input.agent_id = agent.into();
            input.resources = vec![PresetResourceReference { resource_id: "skill/example".into(), order: None, version: None }];
            if scope == WriteScope::User { input.path = f.home.to_string_lossy().into_owned(); }
            let snapshot = snapshot_in(&f.home, &input, scope).unwrap();
            assert_eq!(snapshot.resources[0].files[0].hash.as_deref(), Some(imported.as_str()));
            let target = format!(".{agent}/skills/example");
            let plan = ProjectPlan {
                snapshot, writes: vec![], resources: input.resources.clone(), conflicts: vec![], retained_paths: vec![],
                skills: vec![ProjectSkillWrite { mode: SkillWriteMode::Copy,  keep_existing: false, resource_id: Some("skill/example".into()), path: target.clone(), replace: true }],
            };
            apply_in(&f.home, &plan, scope).unwrap();
            let fresh = snapshot_in(&f.home, &input, scope).unwrap();
            assert_eq!(fresh.lock.unwrap().outputs[0].hash, Some(imported.clone()));
            let root = if scope == WriteScope::User { &f.home } else { &f.root };
            assert!(!root.join(&target).join("resource-meta.json").exists());
            assert_eq!(skill_directory_hash(root, &target).unwrap().as_deref(), Some(imported.as_str()));
            fs::write(root.join(&target).join("resource-meta.json"), "unexpected target file").unwrap();
            assert_ne!(skill_directory_hash(root, &target).unwrap().unwrap(), imported);
            fs::remove_file(root.join(&target).join("resource-meta.json")).unwrap();
            fs::write(root.join(&target).join("bin/resource-meta.json"), "changed nested content").unwrap();
            assert_ne!(skill_directory_hash(root, &target).unwrap().unwrap(), imported);
        }
    }
}

#[cfg(unix)]
#[test]
fn unified_skill_checksum_ignores_permissions_and_keeps_symlink_guards() {
    use std::os::unix::{fs::PermissionsExt, fs::symlink};
    let f = Fixture::new();
    let relative = ".ageneat/library/skills/example";
    let library = f.home.join(relative);
    fs::create_dir_all(&library).unwrap();
    let tool = library.join("tool");
    fs::write(&tool, "script").unwrap();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o644)).unwrap();
    let before = super::super::skill::skill_package_checksum(&library).unwrap();
    fs::set_permissions(&tool, fs::Permissions::from_mode(0o755)).unwrap();
    let after = super::super::skill::skill_package_checksum(&library).unwrap();
    assert_eq!(before, after);
    assert_eq!(skill_source_hash(&f.home, relative).unwrap().unwrap(), after);
    symlink("/etc/hosts", library.join("unsafe-link")).unwrap();
    assert!(skill_source_hash(&f.home, relative).is_err());
    assert!(skill_directory_hash(&f.home, relative).is_err());
}

#[test]
fn user_configuration_inspection_uses_home_when_frontend_path_is_empty() {
    for (agent, target) in [("claude", ".claude/CLAUDE.md"), ("codex", ".codex/AGENTS.md")] {
        let f = Fixture::new();
        apply_in(&f.home, &user_plan(&f, agent, target), WriteScope::User).unwrap();
        fs::write(f.home.join(target), "User edit").unwrap();
        let lock_path = f.home.join(WriteScope::User.lock_path(agent).unwrap());
        let lock_before = fs::read(&lock_path).unwrap();
        for path in ["", "/untrusted-root"] {
            let files = inspect_configuration(&f.home, path, agent, WriteScope::User).unwrap();
            let file = files.iter().find(|file| file.path == target).unwrap();
            assert_eq!(file.hash, Some(sha256(b"User edit")));
        }
        assert_eq!(fs::read(&lock_path).unwrap(), lock_before);
        assert!(inspect_configuration(&f.home, "", agent, WriteScope::Project).is_err());
        #[cfg(unix)]
        {
            fs::remove_file(f.home.join(target)).unwrap();
            std::os::unix::fs::symlink("/etc/hosts", f.home.join(target)).unwrap();
            assert!(inspect_configuration(&f.home, "", agent, WriteScope::User).is_ok());
        }
    }
}

fn initial_skill_plan(f: &Fixture, agent: &str) -> ProjectPlan {
    let library = f.home.join(".ageneat/library/skills/demo");
    fs::create_dir_all(&library).unwrap();
    fs::write(library.join("SKILL.md"), "# Demo").unwrap();
    fs::write(library.join("resource-meta.json"), r#"{"resourceId":"skill/demo","type":"skill"}"#).unwrap();
    let registry_path = f.home.join(".ageneat/library/registry.json");
    let mut registry: serde_json::Value = serde_json::from_slice(&fs::read(&registry_path).unwrap()).unwrap();
    registry["entries"]["skill/demo"] = serde_json::json!({"type":"skill","status":"active","path":"skills/demo"});
    fs::write(registry_path, encode(&registry).unwrap()).unwrap();
    let path = format!("{}/demo", WriteScope::User.skill_prefix(agent).unwrap());
    fs::create_dir_all(f.home.join(&path)).unwrap();
    fs::write(f.home.join(&path).join("SKILL.md"), "# Demo").unwrap();
    let input = AgentConfigurationInput { existing_resources: vec![], plugin_state: None, removed_resources: vec![], instruction: None, instruction_files: vec![], skill_modes: Default::default(),  agent_id: agent.into(), resources: vec![PresetResourceReference { resource_id: "skill/demo".into(), order: None, version: None }] };
    ProjectPlan { snapshot: initial_agent_lock_snapshot(&f.home, &input).unwrap(), resources: input.resources,
        writes: vec![], skills: vec![ProjectSkillWrite { mode: SkillWriteMode::Copy,  keep_existing: false, resource_id: Some("skill/demo".into()), path, replace: false }], conflicts: vec![], retained_paths: vec![] }
}

#[test]
fn initial_agent_lock_adopts_matching_copy_without_changing_native_files() {
    for agent in ["claude", "codex"] {
        let f = Fixture::new();
        let plan = initial_skill_plan(&f, agent);
        let source = f.home.join(&plan.skills[0].path).join("SKILL.md");
        let modified = fs::metadata(&source).unwrap().modified().unwrap();
        let source_hash = plan.snapshot.resources[0].files[0].hash.clone().unwrap();
        create_initial_agent_lock(&f.home, &InitialAgentLockRequest { agent_id: agent.into(), plans: vec![plan] }).unwrap();
        let lock = read_agent_lock(&f.home, agent).unwrap().unwrap();
        assert_eq!(lock.resources.len(), 1);
        assert_eq!(lock.outputs[0].hash, Some(source_hash));
        assert_eq!(fs::metadata(&source).unwrap().modified().unwrap(), modified);
        assert!(!f.home.join(".ageneat/backups").exists());
        assert!(pending_agent(&f.home, agent).unwrap().is_none());
        let lock_path = f.home.join(WriteScope::User.lock_path(agent).unwrap());
        let bytes = fs::read(&lock_path).unwrap();
        create_initial_agent_lock(&f.home, &InitialAgentLockRequest { agent_id: agent.into(), plans: vec![] }).unwrap();
        assert_eq!(fs::read(lock_path).unwrap(), bytes);
    }
}

#[test]
fn initial_agent_lock_rejects_changed_missing_and_linked_skill_without_creating_lock() {
    for scenario in ["changed", "missing", "wrongPath", "stale"] {
        let f = Fixture::new();
        let mut plan = initial_skill_plan(&f, "claude");
        let directory = f.home.join(&plan.skills[0].path);
        match scenario {
            "changed" | "stale" => fs::write(directory.join("SKILL.md"), "changed").unwrap(),
            "missing" => fs::remove_dir_all(&directory).unwrap(),
            "wrongPath" => plan.skills[0].path = ".agents/skills/demo".into(),
            _ => unreachable!(),
        }
        if scenario != "stale" {
            plan.snapshot = initial_agent_lock_snapshot(
                &f.home,
                &AgentConfigurationInput { existing_resources: vec![], plugin_state: None,
                    removed_resources: vec![],
                    instruction: None, instruction_files: vec![],
                    skill_modes: Default::default(),
                    agent_id: "claude".into(),
                    resources: plan.resources.clone(),
                },
            )
            .unwrap();
        }
        assert!(
            create_initial_agent_lock(
                &f.home,
                &InitialAgentLockRequest {
                    agent_id: "claude".into(),
                    plans: vec![plan]
                }
            )
            .is_err()
        );
        assert!(read_agent_lock(&f.home, "claude").unwrap().is_none());
    }
    #[cfg(unix)] {
        let f = Fixture::new();
        let plan = initial_skill_plan(&f, "claude");
        let directory = f.home.join(&plan.skills[0].path);
        fs::remove_dir_all(&directory).unwrap();
        std::os::unix::fs::symlink(f.home.join(".ageneat/library/skills/demo"), &directory)
            .unwrap();
        assert!(
            create_initial_agent_lock(
                &f.home,
                &InitialAgentLockRequest {
                    agent_id: "claude".into(),
                    plans: vec![plan]
                }
            )
            .is_err()
        );
        assert!(read_agent_lock(&f.home, "claude").unwrap().is_none());
    }
}

#[test]
fn initial_agent_lock_only_accepts_unchanged_file_bytes_and_is_unavailable_after_initialization() {
    let f = Fixture::new();
    fs::create_dir_all(f.home.join(".claude")).unwrap();
    fs::write(f.home.join(".claude/CLAUDE.md"), "Context\n").unwrap();
    let mut plan = user_plan(&f, "claude", ".claude/CLAUDE.md");
    plan.writes[0].bytes = Some(b"rewrite".to_vec());
    assert!(
        create_initial_agent_lock(
            &f.home,
            &InitialAgentLockRequest {
                agent_id: "claude".into(),
                plans: vec![plan.clone()]
            }
        )
        .is_err()
    );
    assert_eq!(
        fs::read_to_string(f.home.join(".claude/CLAUDE.md")).unwrap(),
        "Context\n"
    );
    plan.writes[0].bytes = Some(b"Context\n".to_vec());
    create_initial_agent_lock(
        &f.home,
        &InitialAgentLockRequest {
            agent_id: "claude".into(),
            plans: vec![plan],
        },
    )
    .unwrap();
    fs::write(
        f.home.join(".ageneat/setting.json"),
        r#"{"initialization":{"status":"done"}}"#,
    )
    .unwrap();
    assert!(
        create_initial_agent_lock(
            &f.home,
            &InitialAgentLockRequest {
                agent_id: "codex".into(),
                plans: vec![]
            }
        )
        .is_err()
    );
    assert!(read_agent_lock(&f.home, "codex").unwrap().is_none());
}

#[test]
fn keeping_skill_registers_expected_hash_without_writing_in_both_scopes() {
    for agent in ["claude", "codex"] {
        for scope in [WriteScope::User, WriteScope::Project] {
            let f = Fixture::new();
            let mut plan = initial_skill_plan(&f, agent);
            let root = if scope == WriteScope::User { &f.home } else { &f.root };
            let target = root.join(&plan.skills[0].path);
            fs::create_dir_all(&target).unwrap();
            fs::write(target.join("SKILL.md"), "Local content").unwrap();
            plan.snapshot.input.path = if scope == WriteScope::User { f.home.to_string_lossy().into_owned() } else { f.root.to_string_lossy().into_owned() };
            plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
            plan.skills[0].keep_existing = true;
            let expected = plan.snapshot.resources[0].files[0].hash.clone();
            let before = fs::metadata(target.join("SKILL.md")).unwrap().modified().unwrap();
            apply_in(&f.home, &plan, scope).unwrap();
            assert_eq!(fs::read_to_string(target.join("SKILL.md")).unwrap(), "Local content");
            assert_eq!(fs::metadata(target.join("SKILL.md")).unwrap().modified().unwrap(), before);
            let mut next = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
            let output = &next.lock.as_ref().unwrap().outputs[0];
            assert_eq!(output.expected_hash, expected);
            assert_ne!(output.hash.clone(), expected);
            assert_eq!(next.lock.as_ref().unwrap().resources[0].resource_id, "skill/demo");
            if scope == WriteScope::Project {
                assert!(
                    inspect_clear(
                        &f.home,
                        &ProjectClearRequest {
                            path: f.root.to_string_lossy().into_owned(),
                            agent_id: agent.into()
                        }
                    )
                    .unwrap()
                    .modified_paths
                    .contains(&plan.skills[0].path)
                );
            }
            fs::write(target.join("SKILL.md"), "Another edit").unwrap();
            next = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
            plan.retained_paths = vec![plan.skills[0].path.clone()];
            plan.skills.clear();
            plan.snapshot = next;
            apply_in(&f.home, &plan, scope).unwrap();
            assert_eq!(snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap().lock.unwrap().outputs[0].expected_hash, expected);
        }
    }
}

#[test]
fn mcp_kept_entries_are_pinned_and_validated_individually_in_both_scopes() {
    for agent in ["claude", "codex"] {
        for scope in [WriteScope::User, WriteScope::Project] {
            let f = Fixture::new();
            let mut input = f.input();
            input.agent_id = agent.into();
            if scope == WriteScope::User { input.path = f.home.to_string_lossy().into_owned(); }
            input.resources = vec![];
            let registry_path = f.home.join(".ageneat/library/registry.json");
            let mut registry: serde_json::Value = serde_json::from_slice(&fs::read(&registry_path).unwrap()).unwrap();
            for name in ["demo", "search"] {
                let relative = format!("mcp/{name}");
                let dir = f.home.join(".ageneat/library").join(&relative);
                fs::create_dir_all(&dir).unwrap();
                fs::write(dir.join("resource-meta.json"), encode(&serde_json::json!({"resourceId":format!("mcp/{name}"), "type":"mcp", "name":name, "spec":{"connection":{"command":name}}})).unwrap()).unwrap();
                registry["entries"][format!("mcp/{name}")] = serde_json::json!({"type":"mcp", "status":"active", "path":relative});
                input.resources.push(PresetResourceReference { resource_id: format!("mcp/{name}"), order: None, version: None });
            }
            fs::write(&registry_path, encode(&registry).unwrap()).unwrap();
            let path = if agent == "codex" { ".codex/config.toml" } else if scope == WriteScope::User { ".claude.json" } else { ".mcp.json" };
            let field = if agent == "codex" { "mcp_servers" } else { "mcpServers" };
            let content = |demo: &str, search: &str| -> Vec<u8> {
                if agent == "codex" { format!("[mcp_servers.demo]\ncommand = \"{demo}\"\n[mcp_servers.search]\ncommand = \"{search}\"\n").into_bytes() }
                else { encode(&serde_json::json!({"mcpServers":{"demo":{"command":demo},"search":{"command":search}}})).unwrap() }
            };
            let root = if scope == WriteScope::User { &f.home } else { &f.root };
            let target = root.join(path);
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(&target, content("local", "search")).unwrap();
            let baseline = |name: &str, value: &str| ConfigurationEntryBaseline { resource_id: format!("mcp/{name}"), key_path: vec![field.into(), name.into()], value: serde_json::json!({"command":value}) };
            let mut plan = ProjectPlan {
                snapshot: snapshot_in(&f.home, &input, scope).unwrap(),
                resources: input.resources.clone(),
                skills: vec![],
                conflicts: vec![],
                retained_paths: vec![],
                writes: vec![ProjectWrite {
                    plugin_keys: vec![],
                    track_hash: false,
                    path: path.into(),
                    bytes: Some(content("local", "search")),
                    owned_keys: vec!["demo".into(), "search".into()],
                    entries: vec![baseline("demo", "demo"), baseline("search", "search")],
                }],
            };
            let before = fs::metadata(&target).unwrap().modified().unwrap();
            if scope == WriteScope::User {
                assert!(
                    create_initial_agent_lock(
                        &f.home,
                        &InitialAgentLockRequest {
                            agent_id: agent.into(),
                            plans: vec![plan.clone()]
                        }
                    )
                    .is_err()
                );
            }
            apply_in(&f.home, &plan, scope).unwrap();
            assert_eq!(fs::metadata(&target).unwrap().modified().unwrap(), before);
            let saved = snapshot_in(&f.home, &input, scope).unwrap();
            let output = &saved.lock.as_ref().unwrap().outputs[0];
            assert!(output.hash.is_none() && output.expected_hash.is_none());
            assert_eq!(output.entries.len(), 2);
            let inspected = inspect_configuration(&f.home, &input.path, agent, scope).unwrap();
            assert!(
                inspected
                    .iter()
                    .find(|file| file.path == path)
                    .unwrap()
                    .bytes
                    .is_some()
            );
            fs::write(&target, content("external", "search")).unwrap();
            plan.snapshot = snapshot_in(&f.home, &input, scope).unwrap();
            plan.writes[0].bytes = Some(content("external", "updated"));
            plan.writes[0].entries[1] = baseline("search", "updated");
            apply_in(&f.home, &plan, scope).unwrap();
            let lock = snapshot_in(&f.home, &input, scope).unwrap().lock.unwrap();
            assert_eq!(lock.outputs[0].entries[0], baseline("demo", "demo"));
            assert_eq!(fs::read(&target).unwrap(), content("external", "updated"));
            plan.snapshot = snapshot_in(&f.home, &input, scope).unwrap();
            plan.writes[0].bytes = Some(content("overwritten", "updated"));
            assert!(apply_in(&f.home, &plan, scope).is_err());
            plan.writes[0].bytes = Some(content("external", "updated"));
            plan.writes[0].entries[0] = baseline("demo", "external");
            assert!(apply_in(&f.home, &plan, scope).is_err());
            assert_eq!(fs::read(&target).unwrap(), content("external", "updated"));
            input.resources.retain(|reference| reference.resource_id != "mcp/demo");
            input.removed_resources = vec!["mcp/demo".into()];
            plan.snapshot = snapshot_in(&f.home, &input, scope).unwrap();
            plan.resources = input.resources.clone();
            plan.writes[0].owned_keys = vec!["search".into()];
            plan.writes[0].entries = vec![baseline("search", "updated")];
            plan.writes[0].bytes = Some(if agent == "codex" { b"[mcp_servers.search]\ncommand = \"updated\"\n".to_vec() } else { br#"{"mcpServers":{"search":{"command":"updated"}}}"#.to_vec() });
            apply_in(&f.home, &plan, scope).unwrap();
            let remaining = entry_document(path, Some(&fs::read(&target).unwrap())).unwrap();
            assert!(entry_at(&remaining, &[field.into(), "demo".into()]).is_none());
            assert_eq!(entry_at(&remaining, &[field.into(), "search".into()]), Some(&serde_json::json!({"command":"updated"})));
        }
    }
}

#[test]
fn ensure_agent_lock_creates_only_empty_lock_and_preserves_existing() {
    let f = Fixture::new();
    let native = f.home.join(".claude/CLAUDE.md");
    fs::create_dir_all(native.parent().unwrap()).unwrap();
    fs::write(&native, "keep native content").unwrap();
    let lock = ensure_agent_lock(&f.home, "claude").unwrap();
    assert!(lock.resources.is_empty() && lock.outputs.is_empty());
    assert_eq!(fs::read_to_string(&native).unwrap(), "keep native content");
    let path = f.home.join(WriteScope::User.lock_path("claude").unwrap());
    let mut existing = lock;
    existing.resources.push(PresetResourceReference { resource_id: "skill/demo".into(), order: None, version: None });
    fs::write(&path, encode(&existing).unwrap()).unwrap();
    let before = fs::read(&path).unwrap();
    assert_eq!(ensure_agent_lock(&f.home, "claude").unwrap().resources.len(), 1);
    assert_eq!(fs::read(&path).unwrap(), before);
}

#[test]
fn ensure_agent_lock_rejects_invalid_or_symlink_lock_without_overwriting() {
    let f = Fixture::new();
    ensure_agent_lock(&f.home, "claude").unwrap();
    let path = f.home.join(WriteScope::User.lock_path("claude").unwrap());
    fs::write(&path, "{}").unwrap();
    assert!(ensure_agent_lock(&f.home, "claude").is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "{}");
    #[cfg(unix)]
    {
        let target = f.home.join("untouched");
        fs::write(&target, "keep").unwrap();
        fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink(&target, &path).unwrap();
        assert!(ensure_agent_lock(&f.home, "claude").is_err());
        assert_eq!(fs::read_to_string(target).unwrap(), "keep");
    }
}

#[test]
fn home_folder_validation_rejects_aliases_but_allows_children() {
    let f = Fixture::new();
    let error = validate_project_folder(&f.home, &f.home.to_string_lossy()).unwrap_err();
    assert_eq!(error.params.get("reason").and_then(serde_json::Value::as_str), Some("homeFolder"));
    let child = f.home.join("ordinary-project");
    fs::create_dir_all(&child).unwrap();
    assert!(validate_project_folder(&f.home, &child.to_string_lossy()).is_ok());
    let alias = child.join("..");
    assert_eq!(validate_project_folder(&f.home, &alias.to_string_lossy()).unwrap_err().params.get("reason").and_then(serde_json::Value::as_str), Some("homeFolder"));
    #[cfg(unix)] {
        let link = f.root.join("home-alias");
        std::os::unix::fs::symlink(&f.home, &link).unwrap();
        assert_eq!(validate_project_folder(&f.home, &link.to_string_lossy()).unwrap_err().params.get("reason").and_then(serde_json::Value::as_str), Some("homeFolder"));
    }
}

#[cfg(unix)]
#[test]
fn configuration_snapshots_ignore_mode_changes_and_omit_permission_fields() {
    use std::os::unix::fs::PermissionsExt;
    let f = Fixture::new();
    apply(&f.home, &f.plan()).unwrap();
    let before = snapshot(&f.home, &f.input()).unwrap();
    let target = f.root.join(".claude/CLAUDE.md");
    fs::set_permissions(&target, fs::Permissions::from_mode(0o700)).unwrap();
    let after = snapshot(&f.home, &f.input()).unwrap();
    assert_eq!(encode(&before).unwrap(), encode(&after).unwrap());
    let serialized = String::from_utf8(encode(&after).unwrap()).unwrap();
    assert!(!serialized.contains("executable"));
    assert!(
        inspect_clear(
            &f.home,
            &ProjectClearRequest {
                path: f.root.to_string_lossy().into(),
                agent_id: "claude".into()
            }
        )
        .unwrap()
        .modified_paths
        .is_empty()
    );
}

#[test]
fn plugin_only_outputs_omit_hash_and_preserve_shared_settings_on_clear() {
    for agent in ["claude", "codex"] {
        let f = Fixture::new();
        let path = if agent == "claude" { ".claude/settings.json" } else { ".codex/config.toml" };
        let content = if agent == "claude" { br#"{"enabledPlugins":{"demo":true}}"#.to_vec() } else { b"[plugins.demo]\nenabled = true\n".to_vec() };
        let mut input = f.input();
        input.agent_id = agent.into();
        let mut plan = ProjectPlan {
            snapshot: snapshot(&f.home, &input).unwrap(),
            writes: vec![ProjectWrite {
                plugin_keys: vec![],
                track_hash: false,
                path: path.into(),
                bytes: Some(content.clone()),
                owned_keys: vec![],
                entries: vec![],
            }],
            skills: vec![],
            resources: input.resources.clone(),
            conflicts: vec![],
            retained_paths: vec![],
        };
        apply(&f.home, &plan).unwrap();
        let lock = read_lock(&input.path, agent).unwrap().unwrap();
        assert!(lock.outputs[0].hash.is_none());
        let output = serde_json::to_value(&lock.outputs[0]).unwrap();
        assert!(output.get("hash").is_none() && output.get("expectedHash").is_none());
        let changed = if agent == "claude" { br#"{"enabledPlugins":{"demo":false},"other":true}"#.to_vec() } else { b"model = 'external'\n[plugins.demo]\nenabled = false\n".to_vec() };
        fs::write(f.root.join(path), &changed).unwrap();
        let request = ProjectClearRequest {
            path: input.path.clone(),
            agent_id: agent.into(),
        };
        assert!(
            inspect_clear(&f.home, &request)
                .unwrap()
                .modified_paths
                .is_empty()
        );
        plan.snapshot = snapshot(&f.home, &input).unwrap();
        plan.writes[0].bytes = Some(changed.clone());
        fs::write(f.root.join(path), &content).unwrap();
        assert!(apply(&f.home, &plan).is_err());
        plan.snapshot = snapshot(&f.home, &input).unwrap();
        apply(&f.home, &plan).unwrap();
        clear(&f.home, &request, ProjectClearMode::DeleteAll).unwrap();
        assert_eq!(fs::read(f.root.join(path)).unwrap(), changed);
        let mut invalid = f.plan(); invalid.writes[0].track_hash = false;
        assert!(apply(&f.home, &invalid).is_err());
    }
}

#[test]
fn initialization_does_not_register_user_plugin_outputs() {
    for agent in ["claude", "codex"] {
        let f = Fixture::new();
        let path = if agent == "claude" { ".claude/settings.json" } else { ".codex/config.toml" };
        let content = if agent == "claude" { br#"{"enabledPlugins":{"demo":true}}"#.to_vec() } else { b"[plugins.demo]\nenabled = true\n".to_vec() };
        fs::create_dir_all(f.home.join(path).parent().unwrap()).unwrap();
        fs::write(f.home.join(path), &content).unwrap();
        let input = AgentConfigurationInput { existing_resources: vec![], plugin_state: None,
            removed_resources: vec![],
            instruction: None, instruction_files: vec![],
            skill_modes: Default::default(),
            agent_id: agent.into(),
            resources: f.input().resources,
        };
        let plan = ProjectPlan {
            snapshot: initial_agent_lock_snapshot(&f.home, &input).unwrap(),
            writes: vec![ProjectWrite {
                plugin_keys: vec![],
                track_hash: false,
                path: path.into(),
                bytes: Some(content.clone()),
                owned_keys: vec![],
                entries: vec![],
            }],
            skills: vec![],
            resources: input.resources,
            conflicts: vec![],
            retained_paths: vec![],
        };
        create_initial_agent_lock(
            &f.home,
            &InitialAgentLockRequest {
                agent_id: agent.into(),
                plans: vec![plan],
            },
        )
        .unwrap();
        let lock = read_agent_lock(&f.home, agent).unwrap().unwrap();
        assert!(lock.outputs.is_empty());
        assert_eq!(fs::read(f.home.join(path)).unwrap(), content);
    }
}

#[test]
fn hash_free_mcp_clear_check_compares_entries_only() {
    let f = Fixture::new();
    let path = ".mcp.json";
    let output = ProjectOutput {
        plugin_keys: vec![],
        mode: None,
        target: None,
        path: path.into(),
        hash: None,
        expected_hash: None,
        owned_keys: vec!["demo".into()],
        entries: vec![ConfigurationEntryBaseline {
            resource_id: "mcp/demo".into(),
            key_path: vec!["mcpServers".into(), "demo".into()],
            value: serde_json::json!({"command":"tool"}),
        }],
    };
    fs::write(
        f.root.join(path),
        br#"{"other":true,"mcpServers":{"demo":{"command":"tool"}}}"#,
    )
    .unwrap();
    assert!(!output_changed(&f.home, &f.root, "claude", &output).unwrap());
    fs::write(f.root.join(path), br#"{"other":true,"mcpServers":{"demo":{"command":"changed"}}}"#).unwrap();
    assert!(output_changed(&f.home, &f.root, "claude", &output).unwrap());
}

#[test]
fn skill_symlink_switches_modes_syncs_content_and_removes_only_link() {
    for agent in ["claude", "codex"] {
        for scope in [WriteScope::Project, WriteScope::User] {
            let f = Fixture::new();
            let mut plan = initial_skill_plan(&f, agent);
            let root = if scope == WriteScope::User { &f.home } else { &f.root };
            plan.snapshot.input.path = root.to_string_lossy().into_owned();
            plan.skills[0].path = format!("{}/demo", scope.skill_prefix(agent).unwrap());
            plan.skills[0].replace = true;
            let target = root.join(&plan.skills[0].path);
            let library = f.home.join(".ageneat/library/skills/demo");
            for mode in [SkillWriteMode::Copy, SkillWriteMode::Symlink, SkillWriteMode::Copy, SkillWriteMode::Symlink] {
                plan.snapshot.input.skill_modes.insert("skill/demo".into(), mode.clone());
                plan.skills[0].mode = mode.clone();
                plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
                assert!(
                    apply_in(&f.home, &plan, scope)
                        .unwrap()
                        .skipped_skills
                        .is_empty()
                );
                assert_eq!(
                    fs::symlink_metadata(&target)
                        .unwrap()
                        .file_type()
                        .is_symlink(),
                    mode == SkillWriteMode::Symlink
                );
                let current = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
                let output = &current.lock.as_ref().unwrap().outputs[0];
                assert_eq!(output.mode, Some(mode.clone()));
                if mode == SkillWriteMode::Symlink {
                    assert_eq!(output.target.as_deref(), Some(".ageneat/library/skills/demo"));
                    assert!(output.hash.is_none());
                    fs::write(library.join("SKILL.md"), "# Updated").unwrap();
                    assert_eq!(fs::read_to_string(target.join("SKILL.md")).unwrap(), "# Updated");
                    assert!(skill_output_matches(&f.home, root, output).unwrap());
                    assert!(inspect_configuration(&f.home, &root.to_string_lossy(), agent, scope).is_ok());
                }
            }
            plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
            plan.skills[0].resource_id = None;
            plan.resources.clear();
            apply_in(&f.home, &plan, scope).unwrap();
            assert!(fs::symlink_metadata(&target).is_err());
            assert!(library.join("SKILL.md").exists());
        }
    }
}

#[test]
#[cfg(unix)]
fn edit_apply_retargets_indirect_library_links_without_changing_content() {
    for (agent, scope) in [("claude", WriteScope::Project), ("codex", WriteScope::Project), ("claude", WriteScope::User), ("codex", WriteScope::User), ("agentsSharedSkills", WriteScope::Shared)] {
        let f = Fixture::new();
        let mut plan = initial_skill_plan(&f, if scope == WriteScope::Shared { "claude" } else { agent });
        let root = if scope == WriteScope::Project { &f.root } else { &f.home };
        plan.snapshot.input.path = root.to_string_lossy().into_owned();
        plan.snapshot.input.agent_id = agent.into();
        plan.skills[0].path = format!("{}/demo", scope.skill_prefix(agent).unwrap());
        plan.skills[0].replace = true;
        plan.skills[0].mode = SkillWriteMode::Symlink;
        plan.snapshot.input.skill_modes.insert("skill/demo".into(), SkillWriteMode::Symlink);
        plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
        apply_in(&f.home, &plan, scope).unwrap();
        let target = root.join(&plan.skills[0].path);
        let library = f.home.join(".ageneat/library/skills/demo");
        let intermediate = f.home.join("intermediate");
        crate::platform::create_directory_symlink(&library, &intermediate).unwrap();
        fs::remove_file(&target).unwrap();
        crate::platform::create_directory_symlink(&intermediate, &target).unwrap();
        let body = fs::read(library.join("SKILL.md")).unwrap();
        plan.skills[0].replace = false;
        plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
        let current = plan.snapshot.files.iter().find(|file| file.path == plan.skills[0].path).unwrap();
        assert_eq!(current.target.as_deref(), Some(".ageneat/library/skills/demo"));
        assert_eq!(current.direct_target.as_deref(), Some(intermediate.to_str().unwrap()));
        apply_in(&f.home, &plan, scope).unwrap();
        assert_eq!(fs::read_link(&target).unwrap(), library);
        assert!(intermediate.is_symlink());
        assert_eq!(fs::read(library.join("SKILL.md")).unwrap(), body);
    }
}

#[test]
fn skill_symlink_preserves_unmanaged_copy_on_keep() {
    let f = Fixture::new();
    let mut plan = initial_skill_plan(&f, "claude");
    plan.snapshot.input.skill_modes.insert("skill/demo".into(), SkillWriteMode::Symlink);
    plan.skills[0].mode = SkillWriteMode::Symlink;
    plan.skills[0].keep_existing = true;
    let target = f.home.join(&plan.skills[0].path);
    fs::write(target.join("SKILL.md"), "custom").unwrap();
    plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, WriteScope::User).unwrap();
    apply_in(&f.home, &plan, WriteScope::User).unwrap();
    assert!(
        !fs::symlink_metadata(&target)
            .unwrap()
            .file_type()
            .is_symlink()
    );
    let lock = read_agent_lock(&f.home, "claude").unwrap().unwrap();
    assert_eq!(lock.outputs[0].mode, Some(SkillWriteMode::Copy));
    assert_ne!(lock.outputs[0].hash, lock.outputs[0].expected_hash);
}

#[test]
fn skill_symlink_recovery_rejects_outside_library_target() {
    let f = Fixture::new();
    let plan = initial_skill_plan(&f, "claude");
    assert!(library_skill_target(&f.home, "../outside").is_err());
    assert!(library_skill_target(&f.home, ".ageneat/library/skills/../../outside").is_err());
    let output = ProjectOutput {
        plugin_keys: vec![],
        mode: Some(SkillWriteMode::Symlink),
        target: Some("/etc".into()),
        path: plan.skills[0].path.clone(),
        hash: None,
        expected_hash: None,
        owned_keys: vec![],
        entries: vec![],
    };
    assert!(skill_output_matches(&f.home, &f.home, &output).is_err());
}

#[test]
fn skill_symlink_resumes_across_directory_swap_and_detects_stale_preview() {
    for scope in [WriteScope::Project, WriteScope::User] {
        for swapped in [false, true] {
            let f = Fixture::new();
            let mut plan = initial_skill_plan(&f, "claude");
            let root = if scope == WriteScope::User { &f.home } else { &f.root };
            plan.snapshot.input.path = root.to_string_lossy().into_owned();
            plan.skills[0].replace = true;
            plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
            apply_in(&f.home, &plan, scope).unwrap();
            plan.snapshot.input.skill_modes.insert("skill/demo".into(), SkillWriteMode::Symlink);
            plan.skills[0].mode = SkillWriteMode::Symlink;
            plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
            let target = &plan.skills[0].path;
            fs::write(root.join(target).join("extra"), "change after preview").unwrap();
            assert_eq!(apply_in(&f.home, &plan, scope).unwrap_err().params["reason"], "previewExpired");
            fs::remove_file(root.join(target).join("extra")).unwrap();
            let (stage_path, backup_path) = stage_skill(&f.home, root, "claude", "skill/demo", target, "test", scope, &SkillWriteMode::Symlink).unwrap();
            let after_hash = skill_node_hash(root, &stage_path).unwrap().unwrap();
            let before_hash = skill_node_hash(root, target).unwrap();
            let mut lock = plan.snapshot.lock.clone().unwrap();
            lock.outputs[0].mode = Some(SkillWriteMode::Symlink);
            lock.outputs[0].hash = None;
            lock.outputs[0].target = Some(".ageneat/library/skills/demo".into());
            let bytes = scope.encode_lock(&lock).unwrap();
            let op = Operation {
            auto_recovery_attempted: false, recovery_error: None,
            linked_removals: vec![],
                schema_version: "1.0".into(), project_id: lock.project_id.clone(), agent_id: "claude".into(),
                path: root.to_string_lossy().into_owned(), created_at: String::new(), files: vec![], retained: vec![],
                skills: vec![OperationSkill { resource_id: "skill/demo".into(), path: target.clone(), stage_path: stage_path.clone(), backup_path: backup_path.clone(), before_hash, after_hash }],
                lock: OperationFile { path: scope.lock_path("claude").unwrap(), before_hash: plan.snapshot.lock_hash.clone(), after_hash: Some(sha256(&bytes)), bytes: Some(bytes) },
            };
            let mut forged = op.clone();
            let mut invalid_lock = lock.clone();
            invalid_lock.outputs[0].target = Some("/outside".into());
            let invalid_bytes = scope.encode_lock(&invalid_lock).unwrap();
            forged.lock.after_hash = Some(sha256(&invalid_bytes));
            forged.lock.bytes = Some(invalid_bytes);
            store(&f.home, &scope.operation_path(&lock.project_id).unwrap(), &encode(&forged).unwrap()).unwrap();
            assert!(resume_in(&f.home, &root.to_string_lossy(), "claude", scope).is_err());
            assert!(
                !fs::symlink_metadata(root.join(target))
                    .unwrap()
                    .file_type()
                    .is_symlink()
            );
            fs::rename(root.join(target), root.join(&backup_path)).unwrap();
            if swapped { fs::rename(root.join(&stage_path), root.join(target)).unwrap(); }
            store(&f.home, &scope.operation_path(&lock.project_id).unwrap(), &encode(&op).unwrap()).unwrap();
            resume_in(&f.home, &root.to_string_lossy(), "claude", scope).unwrap();
            assert!(
                fs::symlink_metadata(root.join(target))
                    .unwrap()
                    .file_type()
                    .is_symlink()
            );
            assert!(fs::symlink_metadata(root.join(backup_path)).is_err());
            fs::rename(f.home.join(".ageneat/library/skills/demo"), f.home.join(".ageneat/library/skills/moved")).unwrap();
            assert!(inspect_configuration(&f.home, &root.to_string_lossy(), "claude", scope).is_err());
        }
    }
}

#[test]
fn kept_skill_link_preserves_target_and_tracks_expected_library_target() {
    let f = Fixture::new();
    let mut plan = initial_skill_plan(&f, "claude");
    let target = f.home.join(&plan.skills[0].path);
    fs::remove_dir_all(&target).unwrap();
    let outside = f.home.join("external-skill");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("SKILL.md"), "keep").unwrap();
    crate::platform::create_directory_symlink(&outside, &target).unwrap();
    plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, WriteScope::User).unwrap();
    plan.skills[0].keep_existing = true;
    apply_in(&f.home, &plan, WriteScope::User).unwrap();
    assert_eq!(fs::canonicalize(fs::read_link(&target).unwrap()).unwrap(), fs::canonicalize(&outside).unwrap());
    let lock = read_agent_lock(&f.home, "claude").unwrap().unwrap();
    assert_eq!(lock.outputs[0].mode, Some(SkillWriteMode::Symlink));
    assert!(!skill_output_matches(&f.home, &f.home, &lock.outputs[0]).unwrap());
    assert_eq!(fs::read_to_string(outside.join("SKILL.md")).unwrap(), "keep");
}

#[test]
fn project_folder_validation_distinguishes_missing_and_invalid() {
    let f = Fixture::new();
    let missing = f.root.join("missing-project");
    let error = validate_project_folder(&f.home, &missing.to_string_lossy()).unwrap_err();
    assert_eq!(error.params.get("reason").and_then(serde_json::Value::as_str), Some("missingFolder"));
    let file = f.root.join("not-a-directory");
    fs::write(&file, "test").unwrap();
    for path in [file.to_str().unwrap(), "relative/path"] {
        let error = validate_project_folder(&f.home, path).unwrap_err();
        assert_eq!(error.params.get("reason").and_then(serde_json::Value::as_str), Some("invalidFolder"));
    }
    #[cfg(unix)] {
        let error = validate_project_folder(&f.home, "/").unwrap_err();
        assert_eq!(error.params.get("reason").and_then(serde_json::Value::as_str), Some("invalidFolder"));
    }
}


#[test]
fn instruction_inspection_reads_native_files_without_any_lock() {
    let f = Fixture::new();
    fs::create_dir_all(f.root.join(".claude")).unwrap();
    fs::write(f.root.join(".claude/CLAUDE.md"), "Original prompt").unwrap();
    let files = inspect_configuration(&f.home, &f.root.to_string_lossy(), "claude", WriteScope::Project).unwrap();
    let file = files.iter().find(|file| file.path == ".claude/CLAUDE.md").unwrap();
    assert_eq!(file.bytes.as_deref(), Some(b"Original prompt".as_slice()));
    assert_eq!(file.hash, Some(sha256(b"Original prompt")));
    assert!(!f.root.join(".ageneat").exists());
}

#[test]
fn project_plugin_inspection_returns_content_with_or_without_lock() {
    for (agent, relative, content) in [
        (
            "claude",
            ".claude/settings.json",
            r#"{"enabledPlugins":{"demo":true,"disabled":false}}"#,
        ),
        (
            "codex",
            ".codex/config.toml",
            "[plugins.demo]\nenabled = true\n[plugins.disabled]\nenabled = false\n",
        ),
    ] {
        let f = Fixture::new();
        let path = f.root.to_string_lossy();
        fs::create_dir_all(f.root.join(relative).parent().unwrap()).unwrap();
        fs::write(f.root.join(relative), content).unwrap();
        for managed in [false, true] {
            if managed {
                let lock = f.root.join(format!(".ageneat/{agent}/project-lock.json"));
                fs::create_dir_all(lock.parent().unwrap()).unwrap();
                fs::write(
                    lock,
                    serde_json::to_vec(&serde_json::json!({
                        "schemaVersion":"1.0", "projectId":"id", "agentId":agent, "updatedAt":"",
                        "resources":[], "outputs":[{"path":relative,"ownedKeys":["demo"]}]
                    }))
                    .unwrap(),
                )
                .unwrap();
            }
            let files = inspect_configuration(&f.home, &path, agent, WriteScope::Project).unwrap();
            let plugin = files.iter().find(|file| file.path == relative).unwrap();
            assert_eq!(plugin.bytes.as_deref(), Some(content.as_bytes()));
            assert_eq!(
                plugin.hash.as_deref(),
                Some(sha256(content.as_bytes()).as_str())
            );
        }
        fs::remove_file(f.root.join(relative)).unwrap();
        let missing = inspect_configuration(&f.home, &path, agent, WriteScope::Project).unwrap();
        assert!(
            missing
                .iter()
                .find(|file| file.path == relative)
                .unwrap()
                .bytes
                .is_none()
        );
    }
}

#[test]
fn user_plugin_batch_only_updates_existing_flags_without_lock_ownership() {
    for (agent, path, before, after) in [
        ("claude", ".claude/settings.json", r#"{"enabledPlugins":{"one":false,"two":true},"other":42}"#, r#"{"enabledPlugins":{"one":true,"two":false},"other":42}"#),
        ("codex", ".codex/config.toml", "model='keep'\n[plugins.one]\nenabled=false\nextra=42\n[plugins.two]\nenabled=true\n[mcp_servers.keep]\ncommand='keep'\n", "model='keep'\n[plugins.one]\nenabled=true\nextra=42\n[plugins.two]\nenabled=false\n[mcp_servers.keep]\ncommand='keep'\n"),
    ] {
        let f = Fixture::new();
        fs::create_dir_all(f.home.join(path).parent().unwrap()).unwrap();
        fs::write(f.home.join(path), before).unwrap();
        let input = AgentConfigurationInput { existing_resources: vec![], plugin_state: Some(PluginStateDraft { path: path.into(), expected_hash: sha256(before.as_bytes()), changes: vec![PluginStateChange { identifier: "one".into(), enabled: true }, PluginStateChange { identifier: "two".into(), enabled: false }] }), instruction: None, instruction_files: vec![], removed_resources: vec![], skill_modes: Default::default(), agent_id: agent.into(), resources: vec![] };
        let plan = ProjectPlan { snapshot: user_snapshot(&f.home, &input).unwrap(), writes: vec![ProjectWrite { path: path.into(), bytes: Some(after.as_bytes().to_vec()), track_hash: false, owned_keys: vec![], plugin_keys: vec![], entries: vec![] }], skills: vec![], resources: vec![], retained_paths: vec![], conflicts: vec![] };
        let mut malicious = plan.clone();
        malicious.writes[0].bytes = Some(after.replace("42", "0").as_bytes().to_vec());
        assert!(apply_in(&f.home, &malicious, WriteScope::User).is_err());
        malicious = plan.clone(); malicious.snapshot.input.plugin_state.as_mut().unwrap().changes[0].identifier = "missing".into();
        assert!(apply_in(&f.home, &malicious, WriteScope::User).is_err());
        malicious = plan.clone(); malicious.snapshot.input.plugin_state = None;
        assert!(apply_in(&f.home, &malicious, WriteScope::User).is_err());
        assert_eq!(fs::read_to_string(f.home.join(path)).unwrap(), before);
        apply_in(&f.home, &plan, WriteScope::User).unwrap();
        assert_eq!(fs::read_to_string(f.home.join(path)).unwrap(), after);
        let lock = read_agent_lock(&f.home, agent).unwrap().unwrap();
        assert!(lock.resources.is_empty() && lock.outputs.is_empty());
        assert!(pending_agent(&f.home, agent).unwrap().is_none());
        assert!(apply_in(&f.home, &plan, WriteScope::User).is_err());
    }
}

#[test]
fn project_existing_plugin_removal_preserves_unrelated_config_without_adoption() {
    for (agent, path, before, after) in [
        ("claude", ".claude/settings.json", r#"{"enabledPlugins":{"one":false,"two":true},"other":42}"#, r#"{"enabledPlugins":{"two":true},"other":42}"#),
        ("codex", ".codex/config.toml", "model='keep'\n[plugins.one]\nenabled=false\n[plugins.two]\nenabled=true\n[mcp_servers.keep]\ncommand='keep'\n", "model='keep'\n[plugins.two]\nenabled=true\n[mcp_servers.keep]\ncommand='keep'\n"),
    ] {
        for managed in [false, true] {
            let f = Fixture::new();
            if managed {
                let mut initial = f.plan();
                initial.snapshot.input.agent_id = agent.into();
                initial.snapshot = snapshot(&f.home, &initial.snapshot.input).unwrap();
                if agent == "codex" { initial.writes[0].path = "AGENTS.md".into(); }
                apply(&f.home, &initial).unwrap();
            }
            fs::create_dir_all(f.root.join(path).parent().unwrap()).unwrap();
            fs::write(f.root.join(path), before).unwrap();
            let mut input = f.input(); input.agent_id = agent.into(); input.resources.clear();
            input.plugin_removal = Some(PluginRemovalDraft { retained_identifiers: vec![], path: path.into(), expected_hash: sha256(before.as_bytes()), identifiers: vec!["one".into()] });
            let mut plan = ProjectPlan { snapshot: snapshot(&f.home, &input).unwrap(), writes: vec![ProjectWrite { path: path.into(), bytes: Some(after.as_bytes().to_vec()), track_hash: false, owned_keys: vec![], plugin_keys: vec![], entries: vec![] }], skills: vec![], resources: vec![], retained_paths: vec![], conflicts: vec![] };
            let mut bad = plan.clone(); bad.writes[0].bytes = Some(after.replace("true", "false").as_bytes().to_vec());
            assert!(apply(&f.home, &bad).is_err());
            bad = plan.clone(); bad.writes[0].bytes = Some(after.replace("42", "0").replace("model='keep'", "model='changed'").as_bytes().to_vec());
            assert!(apply(&f.home, &bad).is_err());
            bad = plan.clone(); bad.snapshot.input.plugin_removal.as_mut().unwrap().expected_hash = "stale".into();
            assert!(apply(&f.home, &bad).is_err());
            apply(&f.home, &plan).unwrap();
            assert_eq!(fs::read_to_string(f.root.join(path)).unwrap(), after);
            let lock = read_lock(&f.root.to_string_lossy(), agent).unwrap().unwrap();
            assert!(lock.resources.is_empty());
            assert!(!lock.outputs.iter().any(|output| output.path == path));
            assert!(pending(&f.home, &f.root.to_string_lossy()).unwrap().is_none());
            plan.snapshot.input.plugin_removal.as_mut().unwrap().identifiers = vec!["two".into()];
            assert!(apply(&f.home, &plan).is_err());
        }
    }
}

#[test]
fn project_existing_plugin_removal_rejects_readonly_plugin() {
    let f = Fixture::new();
    let path = ".codex/config.toml";
    let before = "[plugins.\"browser@openai-bundled\"]\nenabled = true\n";
    fs::create_dir_all(f.root.join(".codex")).unwrap();
    fs::write(f.root.join(path), before).unwrap();
    let mut input = f.input();
    input.agent_id = "codex".into();
    input.resources.clear();
    input.plugin_removal = Some(PluginRemovalDraft { retained_identifiers: vec![], path: path.into(), expected_hash: sha256(before.as_bytes()), identifiers: vec!["browser@openai-bundled".into()] });
    let plan = ProjectPlan { snapshot: snapshot(&f.home, &input).unwrap(), writes: vec![ProjectWrite { path: path.into(), bytes: Some(Vec::new()), track_hash: false, owned_keys: vec![], plugin_keys: vec![], entries: vec![] }], skills: vec![], resources: vec![], retained_paths: vec![], conflicts: vec![] };
    assert!(apply(&f.home, &plan).is_err());
    assert_eq!(fs::read_to_string(f.root.join(path)).unwrap(), before);
}

#[test]
fn existing_mcp_imports_only_on_apply_and_keeps_native_configuration() {
    for (agent, path, key, text) in [("claude", ".mcp.json", "mcpServers", "{\"mcpServers\":{\"demo\":{\"command\":\"demo\"}},\"other\":true}"), ("codex", ".codex/config.toml", "mcp_servers", "model='keep'\n[mcp_servers.demo]\ncommand='demo'\n")] {
        let f = Fixture::new();
        fs::create_dir_all(f.root.join(path).parent().unwrap()).unwrap(); fs::write(f.root.join(path), text).unwrap();
        let mut input = f.input(); input.agent_id = agent.into(); input.resources = vec![PresetResourceReference { resource_id: "mcp/demo".into(), order: None, version: None }];
        input.existing_resources = vec![ExistingResourceDraft { kind: "mcp".into(), name: "demo".into(), path: path.into(), expected_hash: sha256(text.as_bytes()), content_hash: None, resource_id: "mcp/demo".into(), action: "retain".into() }];
        let snapshot = snapshot(&f.home, &input).unwrap();
        assert!(!f.home.join(".ageneat/library/mcp/demo").exists());
        let plan = ProjectPlan { snapshot, resources: input.resources.clone(), writes: vec![ProjectWrite { path: path.into(), bytes: Some(text.as_bytes().to_vec()), track_hash: false, owned_keys: vec!["demo".into()], plugin_keys: vec![], entries: vec![ConfigurationEntryBaseline { resource_id: "mcp/demo".into(), key_path: vec![key.into(), "demo".into()], value: serde_json::json!({"command":"demo"}) }] }], skills: vec![], conflicts: vec![], retained_paths: vec![] };
        apply(&f.home, &plan).unwrap();
        assert!(read_library_at_home(&f.home).unwrap().resources.iter().any(|r| r.id == "mcp/demo"));
        assert_eq!(fs::read_to_string(f.root.join(path)).unwrap(), text);
        assert!(read_lock(&f.root.to_string_lossy(), agent).unwrap().unwrap().resources.iter().any(|r| r.resource_id == "mcp/demo"));
    }
}

#[test]
#[cfg(unix)]
fn existing_external_skill_is_imported_and_linked_without_touching_source() {
    let f = Fixture::new();
    let external = f.home.join("external/demo"); fs::create_dir_all(&external).unwrap(); fs::write(external.join("SKILL.md"), "# Demo\ncontent\n").unwrap();
    fs::create_dir_all(f.root.join(".claude/skills")).unwrap();
    std::os::unix::fs::symlink(&external, f.root.join(".claude/skills/demo")).unwrap();
    let inspection = inspect_existing(&f.home, &f.root.to_string_lossy(), "claude").unwrap();
    assert!(!f.home.join(".ageneat/projects").exists());
    assert!(inspection.library_linked_skills.is_empty());
    let metrics = &inspection.skill_metrics[".claude/skills/demo"];
    assert_eq!(metrics.skill_total_bytes, 15);
    assert_eq!(metrics.preload_bytes, 4);
    let file = inspection.files.iter().find(|f| f.path == ".claude/skills/demo").unwrap();
    let mut input = f.input(); input.resources = vec![PresetResourceReference { resource_id: "skill/demo".into(), order: None, version: None }];
    input.skill_modes.insert("skill/demo".into(), SkillWriteMode::Symlink);
    input.existing_resources = vec![ExistingResourceDraft { kind: "skill".into(), name: "demo".into(), path: file.path.clone(), expected_hash: file.hash.clone().unwrap(), content_hash: file.content_hash.clone(), resource_id: "skill/demo".into(), action: "retain".into() }];
    let snapshot = snapshot(&f.home, &input).unwrap();
    assert!(!f.home.join(".ageneat/library/skills/demo").exists());
    let plan = ProjectPlan { snapshot, resources: input.resources.clone(), writes: vec![], skills: vec![ProjectSkillWrite { resource_id: Some("skill/demo".into()), path: file.path.clone(), replace: true, mode: SkillWriteMode::Symlink, keep_existing: false }], conflicts: vec![], retained_paths: vec![] };
    fs::write(external.join("SKILL.md"), "changed after preview").unwrap();
    assert!(apply(&f.home, &plan).is_err());
    assert!(!f.home.join(".ageneat/library/skills/demo").exists());
    assert_eq!(fs::canonicalize(f.root.join(".claude/skills/demo")).unwrap(), external);
    fs::write(external.join("SKILL.md"), "# Demo\ncontent\n").unwrap();
    let result = apply(&f.home, &plan).unwrap();
    assert!(result.skipped_skills.is_empty());
    assert_eq!(fs::canonicalize(f.root.join(".claude/skills/demo")).unwrap(), f.home.join(".ageneat/library/skills/demo"));
    assert_eq!(fs::read_to_string(external.join("SKILL.md")).unwrap(), "# Demo\ncontent\n");
    let linked = inspect_existing(&f.home, &f.root.to_string_lossy(), "claude").unwrap();
    assert_eq!(linked.library_linked_skills, vec![".claude/skills/demo"]);
    let link = f.root.join(".claude/skills/demo");
    fs::remove_file(&link).unwrap();
    let relative = "../../../.ageneat/library/skills/demo";
    std::os::unix::fs::symlink(relative, &link).unwrap();
    let linked = inspect_existing(&f.home, &f.root.to_string_lossy(), "claude").unwrap();
    assert_eq!(linked.library_linked_skills, vec![".claude/skills/demo"]);

}

#[test]
fn existing_mcp_removal_has_no_ownership_and_preserves_siblings() {
    for (agent, path, before, after) in [("claude", ".mcp.json", "{\"mcpServers\":{\"demo\":{\"command\":\"demo\"},\"keep\":{\"command\":\"keep\"}},\"other\":true}", "{\"mcpServers\":{\"keep\":{\"command\":\"keep\"}},\"other\":true}"), ("codex", ".codex/config.toml", "model='keep'\n[mcp_servers.demo]\ncommand='demo'\n[mcp_servers.keep]\ncommand='keep'\n[plugins.demo]\nenabled=false\n", "model='keep'\n[mcp_servers.keep]\ncommand='keep'\n[plugins.demo]\nenabled=false\n")] {
        let f = Fixture::new(); fs::create_dir_all(f.root.join(path).parent().unwrap()).unwrap(); fs::write(f.root.join(path), before).unwrap();
        let mut input = f.input(); input.agent_id = agent.into(); input.resources.clear();
        input.existing_resources = vec![ExistingResourceDraft { kind: "mcp".into(), name: "demo".into(), path: path.into(), expected_hash: sha256(before.as_bytes()), content_hash: None, resource_id: "mcp/demo".into(), action: "remove".into() }];
        let snapshot = snapshot(&f.home, &input).unwrap();
        let plan = ProjectPlan { snapshot, resources: vec![], writes: vec![ProjectWrite { path: path.into(), bytes: Some(after.as_bytes().to_vec()), track_hash: false, owned_keys: vec![], plugin_keys: vec![], entries: vec![] }], skills: vec![], conflicts: vec![], retained_paths: vec![] };
        let mut bad = plan.clone(); bad.writes[0].bytes = Some(after.replace("keep", "changed").into_bytes());
        assert!(apply(&f.home, &bad).is_err());
        apply(&f.home, &plan).unwrap();
        assert_eq!(fs::read_to_string(f.root.join(path)).unwrap(), after);
        assert!(read_lock(&f.root.to_string_lossy(), agent).unwrap().unwrap().outputs.is_empty());
    }
}

#[test]
fn existing_skill_metrics_use_native_content_before_library_import() {
    let f = Fixture::new();
    let skill = f.root.join(".claude/skills/local-demo");
    fs::create_dir_all(&skill).unwrap();
    let content = "---\nname: Native demo\ndescription: Local description\n---\nBody\n";
    fs::write(skill.join("SKILL.md"), content).unwrap();
    fs::write(skill.join("extra.txt"), "extra").unwrap();
    let inspection = inspect_existing(&f.home, &f.root.to_string_lossy(), "claude").unwrap();
    let metrics = &inspection.skill_metrics[".claude/skills/local-demo"];
    assert_eq!(metrics.skill_total_bytes, content.len() as u64 + 5);
    assert_eq!(metrics.full_load_bytes, content.len() as u64);
    assert_eq!(metrics.preload_bytes, "Native demo\nLocal description".len() as u64);
    assert_eq!(metrics.extra_file_count, 1);
    assert!(!f.home.join(".ageneat/library/skills/local-demo").exists());
}

#[test]
fn existing_plugin_adoption_rejects_missing_library_reference() {
    for (agent, path, before, _after) in [
        ("claude", ".claude/settings.json", r#"{"enabledPlugins":{"demo@market":false,"other":true},"extra":42}"#, r#"{"enabledPlugins":{"other":true},"extra":42}"#),
        ("codex", ".codex/config.toml", "# comment\n[plugins.\"demo@market\"]\nenabled=false\ncustom=42\n[plugins.other]\nenabled=true\n[mcp_servers.keep]\ncommand='keep'\n", "# comment\n[plugins.other]\nenabled=true\n[mcp_servers.keep]\ncommand='keep'\n"),
    ] {
        let f = Fixture::new();
        fs::create_dir_all(f.root.join(path).parent().unwrap()).unwrap();
        fs::write(f.root.join(path), before).unwrap();
        let mut input = f.input(); input.agent_id = agent.into(); input.resources.clear();
        input.plugin_removal = Some(PluginRemovalDraft { path: path.into(), expected_hash: sha256(before.as_bytes()), identifiers: vec![], retained_identifiers: vec!["demo@market".into()] });
        let plan = ProjectPlan { snapshot: snapshot(&f.home, &input).unwrap(), writes: vec![ProjectWrite { path: path.into(), bytes: Some(before.as_bytes().to_vec()), track_hash: false, owned_keys: if agent == "claude" { vec!["demo@market".into()] } else { vec![] }, plugin_keys: if agent == "codex" { vec!["demo@market".into()] } else { vec![] }, entries: vec![] }], skills: vec![], resources: vec![], retained_paths: vec![], conflicts: vec![] };
        let mut bad = plan.clone(); bad.writes[0].bytes = Some(before.replace("false", "true").into_bytes());
        assert!(apply(&f.home, &bad).is_err());
        bad = plan.clone(); bad.writes[0].owned_keys.clear(); bad.writes[0].plugin_keys.clear();
        assert!(apply(&f.home, &bad).is_err());
        assert!(apply(&f.home, &plan).is_err());
        assert!(read_lock(&f.root.to_string_lossy(), agent).unwrap().is_none());
        assert_eq!(fs::read_to_string(f.root.join(path)).unwrap(), before);
    }
}

#[test]
fn existing_plugin_adoption_rejects_readonly_resource() {
    let f = Fixture::new();
    let path = ".codex/config.toml";
    let content = "[plugins.\"browser@openai-bundled\"]\nenabled=true\n";
    fs::create_dir_all(f.root.join(".codex")).unwrap();
    fs::write(f.root.join(path), content).unwrap();
    let mut input = f.input(); input.agent_id = "codex".into(); input.resources.clear();
    input.plugin_removal = Some(PluginRemovalDraft { path: path.into(), expected_hash: sha256(content.as_bytes()), identifiers: vec![], retained_identifiers: vec!["browser@openai-bundled".into()] });
    let plan = ProjectPlan { snapshot: snapshot(&f.home, &input).unwrap(), writes: vec![ProjectWrite { path: path.into(), bytes: Some(content.as_bytes().to_vec()), track_hash: false, owned_keys: vec![], plugin_keys: vec!["browser@openai-bundled".into()], entries: vec![] }], skills: vec![], resources: vec![], retained_paths: vec![], conflicts: vec![] };
    assert!(apply(&f.home, &plan).is_err());
    assert_eq!(fs::read_to_string(f.root.join(path)).unwrap(), content);
}

#[test]
fn auto_import_copies_new_resources_without_project_or_lock_changes() {
    for (agent, skills, config, contents) in [("claude", ".claude/skills", ".mcp.json", "{\"mcpServers\":{\"demo\":{\"command\":\"test\"}}}"), ("codex", ".codex/skills", ".codex/config.toml", "[mcp_servers.demo]\ncommand='test'\n")] {
        let f = Fixture::new();
        let skill = f.root.join(skills).join("demo"); fs::create_dir_all(&skill).unwrap();
        fs::write(skill.join("SKILL.md"), "---\nname: demo\ndescription: test\n---\nContent").unwrap();
        fs::create_dir_all(f.root.join(config).parent().unwrap()).unwrap(); fs::write(f.root.join(config), contents).unwrap();
        for managed in [false, true] {
            if managed { fs::create_dir_all(f.root.join(".ageneat").join(agent)).unwrap(); fs::write(f.root.join(".ageneat").join(agent).join("project-lock.json"), r#"{"schemaVersion":"1.0","projectId":"test","agentId":"AGENT","updatedAt":"","resources":[],"outputs":[]}"#.replace("AGENT", agent)).unwrap(); }
            let request = auto_import::AutoImportRequest { path: f.root.to_string_lossy().into_owned(), agent_id: agent.into(), skill_root: skills.into(), mcp_paths: vec![config.into()] };
            let scan = auto_import::scan(&f.home, &request).unwrap(); assert_eq!(scan.skills.len(), 1); assert!(scan.issues.is_empty());
            if !managed {
                fs::write(f.home.join(".ageneat/setting.json"), r#"{"autoImportIgnoredResources":["skill/demo","mcp/demo"]}"#).unwrap();
                assert!(!auto_import::import_resource(&f.home, &request.path, agent, &scan.skills[0]).unwrap());
                let ignored_mcp = auto_import::AutoImportCandidate { kind: "mcp".into(), name: "demo".into(), path: config.into(), resource_id: "mcp/demo".into(), target: None, error: None };
                assert!(!auto_import::import_resource(&f.home, &request.path, agent, &ignored_mcp).unwrap());
                fs::write(f.home.join(".ageneat/setting.json"), "{}").unwrap();
            }
            assert_eq!(auto_import::import_resource(&f.home, &request.path, agent, &scan.skills[0]).unwrap(), !managed);
            let mcp = auto_import::AutoImportCandidate { kind: "mcp".into(), name: "demo".into(), path: config.into(), resource_id: "mcp/demo".into(), target: None, error: None };
            assert_eq!(auto_import::import_resource(&f.home, &request.path, agent, &mcp).unwrap(), !managed);
            assert_eq!(fs::read_to_string(f.root.join(config)).unwrap(), contents);
            assert!(skill.is_dir()); assert!(!fs::symlink_metadata(&skill).unwrap().file_type().is_symlink());
            if managed { assert_eq!(fs::read_to_string(f.root.join(".ageneat").join(agent).join("project-lock.json")).unwrap(), r#"{"schemaVersion":"1.0","projectId":"test","agentId":"AGENT","updatedAt":"","resources":[],"outputs":[]}"#.replace("AGENT", agent)); }
            else { assert!(!f.root.join(".ageneat").exists()); }
        }
        let catalog = read_library_at_home(&f.home).unwrap();
        assert!(catalog.resources.iter().any(|resource| resource.id == "skill/demo"));
        assert!(catalog.resources.iter().any(|resource| resource.id == "mcp/demo"));
    }
}

#[test]
#[cfg(unix)]
fn auto_import_symlink_target_and_failure_isolation() {
    let f = Fixture::new();
    let external = f.home.join("external/demo"); fs::create_dir_all(&external).unwrap(); fs::write(external.join("SKILL.md"), "# external").unwrap();
    let skills = f.root.join(".claude/skills"); fs::create_dir_all(&skills).unwrap();
    std::os::unix::fs::symlink(&external, skills.join("demo")).unwrap();
    std::os::unix::fs::symlink(f.home.join("missing"), skills.join("broken")).unwrap();
    fs::create_dir(skills.join("not-a-skill")).unwrap();
    let request = auto_import::AutoImportRequest { path: f.root.to_string_lossy().into_owned(), agent_id: "claude".into(), skill_root: ".claude/skills".into(), mcp_paths: vec![".mcp.json".into()] };
    let scan = auto_import::scan(&f.home, &request).unwrap(); assert_eq!(scan.skills.len(), 2);
    assert_eq!(scan.skills.iter().find(|item| item.name == "broken").unwrap().error.as_deref(), Some("sourceMissing"));
    let demo = scan.skills.iter().find(|item| item.name == "demo").unwrap();
    assert_eq!(demo.target.as_deref(), external.to_str());
    assert!(auto_import::import_resource(&f.home, &request.path, "claude", demo).unwrap());
    assert_eq!(fs::read_link(skills.join("demo")).unwrap(), external);
    assert_eq!(fs::read_to_string(external.join("SKILL.md")).unwrap(), "# external");
    assert_eq!(fs::read_to_string(f.home.join(".ageneat/library/skills/demo/SKILL.md")).unwrap(), "# external");
    assert!(!f.root.join(".ageneat").exists());
}

#[test]
fn auto_import_missing_directories_and_invalid_paths_are_distinct() {
    let f = Fixture::new();
    let request = auto_import::AutoImportRequest { path: f.root.to_string_lossy().into_owned(), agent_id: "claude".into(), skill_root: ".claude/skills".into(), mcp_paths: vec![".mcp.json".into()] };
    let empty = auto_import::scan(&f.home, &request).unwrap(); assert!(empty.skills.is_empty()); assert!(empty.issues.is_empty());
    fs::create_dir(f.root.join(".claude")).unwrap(); fs::write(f.root.join(".claude/skills"), "file").unwrap();
    fs::write(f.root.join(".mcp.json"), "invalid json").unwrap();
    let scan = auto_import::scan(&f.home, &request).unwrap(); assert_eq!(scan.issues[0].reason, "notDirectory"); assert_eq!(scan.files.len(), 1);
    let protected = auto_import::AutoImportCandidate { kind: "mcp".into(), name: "node_repl".into(), path: ".codex/config.toml".into(), resource_id: "mcp/node-repl".into(), target: None, error: None };
    assert!(auto_import::import_resource(&f.home, &request.path, "codex", &protected).is_err());
    let invalid = auto_import::AutoImportCandidate { kind: "skill".into(), name: "demo".into(), path: "../demo".into(), resource_id: "skill/demo".into(), target: None, error: None };
    assert!(auto_import::import_resource(&f.home, &request.path, "claude", &invalid).is_err());
}

#[test]
fn auto_import_rejects_occupied_destination_without_overwrite() {
    let f = Fixture::new(); let skill = f.root.join(".claude/skills/demo"); fs::create_dir_all(&skill).unwrap(); fs::write(skill.join("SKILL.md"), "# demo").unwrap();
    let target = f.home.join(".ageneat/library/skills/demo"); fs::create_dir_all(&target).unwrap(); fs::write(target.join("keep"), "original").unwrap();
    let candidate = auto_import::AutoImportCandidate { kind: "skill".into(), name: "demo".into(), path: ".claude/skills/demo".into(), resource_id: "skill/demo".into(), target: None, error: None };
    let error = auto_import::import_resource(&f.home, &f.root.to_string_lossy(), "claude", &candidate).unwrap_err();
    assert_eq!(error.params["reason"], "resourceConflict"); assert_eq!(fs::read_to_string(target.join("keep")).unwrap(), "original");
}

#[test]
fn project_skill_discovery_includes_compatible_roots() {
    for agent in ["claude", "codex"] {
        let f = Fixture::new();
        let native = WriteScope::Project.skill_prefix(agent).unwrap();
        assert!(WriteScope::Project.writable(agent, &format!("{native}/demo/SKILL.md")));
        assert!(!WriteScope::Project.writable(agent, ".agents/skills/demo/SKILL.md"));
        for (path, text) in [(format!("{native}/same"), "# native"), (".agents/skills/same".into(), "# compatible"), (".agents/skills/only-compatible".into(), "# only compatible")] {
            fs::create_dir_all(f.root.join(&path)).unwrap();
            fs::write(f.root.join(&path).join("SKILL.md"), text).unwrap();
        }
        let request = auto_import::AutoImportRequest { path: f.root.to_string_lossy().into_owned(), agent_id: agent.into(), skill_root: native.into(), mcp_paths: vec![] };
        let scan = auto_import::scan(&f.home, &request).unwrap();
        assert_eq!(scan.skills.len(), if agent == "codex" { 3 } else { 1 });
        assert!(scan.skills[0].path.starts_with(native));
        let inspection = existing::inspect(&f.home, &request.path, agent).unwrap();
        assert_eq!(inspection.files.iter().any(|file| file.path == ".agents/skills/only-compatible" && file.hash.is_some()), agent == "codex");
        assert!(!inspection.files.iter().any(|file| file.path == ".agents/skills/same"));
        if agent == "claude" {
            let candidate = auto_import::AutoImportCandidate { kind: "skill".into(), path: ".agents/skills/only-compatible".into(), name: "only-compatible".into(), resource_id: "skill/only-compatible".into(), target: None, error: None };
            assert!(auto_import::import_resource(&f.home, &request.path, agent, &candidate).is_err());
            continue;
        }
        let candidate = scan.skills.iter().find(|skill| skill.name == "only-compatible").unwrap();
        assert!(auto_import::import_resource(&f.home, &request.path, agent, candidate).unwrap());
        assert!(f.root.join(".agents/skills/only-compatible/SKILL.md").exists());
        assert!(!f.root.join(format!("{native}/only-compatible")).exists());
        let invalid = auto_import::AutoImportCandidate { path: ".other/skills/only-compatible".into(), name: "another".into(), resource_id: "skill/another".into(), ..candidate.clone() };
        assert!(auto_import::import_resource(&f.home, &request.path, agent, &invalid).is_err());
    }
}

#[test]
fn resource_preview_reads_native_content_without_writes_and_rejects_other_paths() {
    let f = Fixture::new();
    for agent in ["claude", "codex"] {
        let path = format!("{}/preview", WriteScope::Project.skill_prefix(agent).unwrap());
        fs::create_dir_all(f.root.join(&path)).unwrap();
        fs::write(f.root.join(&path).join("SKILL.md"), "# Actual content").unwrap();
        let mut request = preview::PreviewRequest { scope: "project".into(), agent_id: agent.into(), project_path: f.root.to_string_lossy().into_owned(), path, kind: "skill".into(), resource_id: "skill/preview".into(), name: "preview".into() };
        let result = serde_json::to_value(preview::read(&f.home, &request).unwrap()).unwrap();
        assert_eq!(result["text"], "# Actual content");
        assert!(!f.home.join(".ageneat/library/skills/preview").exists());
        request.path = "../../outside".into();
        assert!(preview::read(&f.home, &request).is_err());
        request.scope = "user".into();
        request.path = format!("{}/preview", WriteScope::User.skill_prefix(agent).unwrap());
        fs::create_dir_all(f.home.join(&request.path)).unwrap();
        fs::write(f.home.join(&request.path).join("SKILL.md"), "# User content").unwrap();
        assert_eq!(serde_json::to_value(preview::read(&f.home, &request).unwrap()).unwrap()["text"], "# User content");
    }
}

#[test]
#[cfg(unix)]
fn resource_preview_reads_skill_link_target_but_rejects_escaping_document() {
    let f = Fixture::new();
    let target = f.root.join("external-skill");
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join("SKILL.md"), "# Linked content").unwrap();
    fs::create_dir_all(f.root.join(".codex/skills")).unwrap();
    std::os::unix::fs::symlink(&target, f.root.join(".codex/skills/demo")).unwrap();
    let request = preview::PreviewRequest { scope: "project".into(), agent_id: "codex".into(), project_path: f.root.to_string_lossy().into_owned(), path: ".codex/skills/demo".into(), kind: "skill".into(), resource_id: "skill/demo".into(), name: "demo".into() };
    let value = serde_json::to_value(preview::read(&f.home, &request).unwrap()).unwrap();
    assert_eq!(value["text"], "# Linked content");
    assert_eq!(value["target"], fs::canonicalize(&target).unwrap().to_string_lossy().as_ref());
    fs::remove_file(target.join("SKILL.md")).unwrap();
    fs::write(f.root.join("outside.md"), "outside").unwrap();
    std::os::unix::fs::symlink(f.root.join("outside.md"), target.join("SKILL.md")).unwrap();
    assert!(preview::read(&f.home, &request).is_err());
}

#[test]
fn existing_skill_publish_preserves_description_metrics_and_draft_identity() {
    for agent in ["claude", "codex"] {
        for (content, name, description) in [
            ("---\nname: manifest-name\ndescription: Compress images without changing the source.\n---\n# Body\n", "manifest-name", "Compress images without changing the source."),
            ("# No frontmatter\nOriginal content\n", "demo", ""),
        ] {
            let f = Fixture::new();
            let path = format!("{}/demo", WriteScope::Project.skill_prefix(agent).unwrap());
            let source = f.root.join(&path);
            fs::create_dir_all(&source).unwrap();
            fs::write(source.join("SKILL.md"), content).unwrap();
            let inspection = inspect_existing(&f.home, &f.root.to_string_lossy(), agent).unwrap();
            let file = inspection.files.iter().find(|file| file.path == path).unwrap();
            let mut input = f.input(); input.agent_id = agent.into();
            input.resources = vec![PresetResourceReference { resource_id: "skill/demo".into(), order: None, version: None }];
            input.skill_modes.insert("skill/demo".into(), SkillWriteMode::Copy);
            input.existing_resources = vec![ExistingResourceDraft { kind: "skill".into(), name: "demo".into(), path: path.clone(), expected_hash: file.hash.clone().unwrap(), content_hash: file.content_hash.clone(), resource_id: "skill/demo".into(), action: "retain".into() }];
            let plan = ProjectPlan { snapshot: snapshot(&f.home, &input).unwrap(), resources: input.resources.clone(), writes: vec![], skills: vec![ProjectSkillWrite { resource_id: Some("skill/demo".into()), path, replace: true, mode: SkillWriteMode::Copy, keep_existing: false }], conflicts: vec![], retained_paths: vec![] };
            apply(&f.home, &plan).unwrap();
            let library = f.home.join(".ageneat/library/skills/demo");
            let meta: serde_json::Value = serde_json::from_slice(&fs::read(library.join("resource-meta.json")).unwrap()).unwrap();
            assert_eq!(meta["description"], description);
            assert_eq!(meta["name"], "demo");
            assert_eq!(meta["resourceId"], "skill/demo");
            let preload = if description.is_empty() { name.to_owned() } else { format!("{name}\n{description}") };
            assert_eq!(meta["metrics"]["preloadBytes"], preload.len());
            assert_eq!(fs::read_to_string(source.join("SKILL.md")).unwrap(), content);
            assert_eq!(fs::read_to_string(library.join("SKILL.md")).unwrap(), content);
            assert!(read_lock(&f.root.to_string_lossy(), agent).unwrap().unwrap().resources.iter().any(|resource| resource.resource_id == "skill/demo"));
        }
    }
}

#[test]
fn user_existing_mcp_imports_only_on_apply_and_keeps_native_configuration() {
    for (agent, path, key, text) in [("claude", ".claude.json", "mcpServers", "{\"mcpServers\":{\"demo\":{\"command\":\"demo\"}},\"other\":true}"), ("codex", ".codex/config.toml", "mcp_servers", "model='keep'\n[mcp_servers.demo]\ncommand='demo'\n")] {
        let f = Fixture::new();
        fs::create_dir_all(f.home.join(path).parent().unwrap()).unwrap(); fs::write(f.home.join(path), text).unwrap();
        let mut input = f.input(); input.path = f.home.to_string_lossy().into_owned(); input.agent_id = agent.into(); input.resources = vec![PresetResourceReference { resource_id: "mcp/demo".into(), order: None, version: None }];
        input.existing_resources = vec![ExistingResourceDraft { kind: "mcp".into(), name: "demo".into(), path: path.into(), expected_hash: sha256(text.as_bytes()), content_hash: None, resource_id: "mcp/demo".into(), action: "retain".into() }];
        let snapshot = user_snapshot(&f.home, &AgentConfigurationInput { existing_resources: input.existing_resources.clone(), plugin_state: None, instruction: None, instruction_files: vec![], removed_resources: vec![], skill_modes: input.skill_modes.clone(), agent_id: input.agent_id.clone(), resources: input.resources.clone() }).unwrap();
        assert!(!f.home.join(".ageneat/library/mcp/demo").exists());
        let plan = ProjectPlan { snapshot, resources: input.resources.clone(), writes: vec![ProjectWrite { path: path.into(), bytes: Some(text.as_bytes().to_vec()), track_hash: false, owned_keys: vec!["demo".into()], plugin_keys: vec![], entries: vec![ConfigurationEntryBaseline { resource_id: "mcp/demo".into(), key_path: vec![key.into(), "demo".into()], value: serde_json::json!({"command":"demo"}) }] }], skills: vec![], conflicts: vec![], retained_paths: vec![] };
        apply_in(&f.home, &plan, WriteScope::User).unwrap();
        assert!(read_library_at_home(&f.home).unwrap().resources.iter().any(|r| r.id == "mcp/demo"));
        assert_eq!(fs::read_to_string(f.home.join(path)).unwrap(), text);
        assert!(read_agent_lock(&f.home, agent).unwrap().unwrap().resources.iter().any(|r| r.resource_id == "mcp/demo"));
    }
}


#[test]
#[cfg(unix)]
fn user_existing_external_skill_is_imported_and_linked_without_touching_source() {
    let f = Fixture::new();
    let external = f.home.join("external/demo"); fs::create_dir_all(&external).unwrap(); fs::write(external.join("SKILL.md"), "# Demo\ncontent\n").unwrap();
    fs::create_dir_all(f.home.join(".claude/skills")).unwrap();
    std::os::unix::fs::symlink(&external, f.home.join(".claude/skills/demo")).unwrap();
    let inspection = inspect_agent_resources(&f.home, "claude").unwrap();
    assert!(!f.home.join(".ageneat/projects").exists());
    assert!(inspection.library_linked_skills.is_empty());
    let metrics = &inspection.skill_metrics[".claude/skills/demo"];
    assert_eq!(metrics.skill_total_bytes, 15);
    assert_eq!(metrics.preload_bytes, 4);
    let file = inspection.files.iter().find(|f| f.path == ".claude/skills/demo").unwrap();
    let mut input = f.input(); input.path = f.home.to_string_lossy().into_owned(); input.resources = vec![PresetResourceReference { resource_id: "skill/demo".into(), order: None, version: None }];
    input.skill_modes.insert("skill/demo".into(), SkillWriteMode::Symlink);
    input.existing_resources = vec![ExistingResourceDraft { kind: "skill".into(), name: "demo".into(), path: file.path.clone(), expected_hash: file.hash.clone().unwrap(), content_hash: file.content_hash.clone(), resource_id: "skill/demo".into(), action: "retain".into() }];
    let snapshot = snapshot_in(&f.home, &input, WriteScope::User).unwrap();
    assert!(!f.home.join(".ageneat/library/skills/demo").exists());
    let plan = ProjectPlan { snapshot, resources: input.resources.clone(), writes: vec![], skills: vec![ProjectSkillWrite { resource_id: Some("skill/demo".into()), path: file.path.clone(), replace: true, mode: SkillWriteMode::Symlink, keep_existing: false }], conflicts: vec![], retained_paths: vec![] };
    fs::write(external.join("SKILL.md"), "changed after preview").unwrap();
    assert!(apply_in(&f.home, &plan, WriteScope::User).is_err());
    assert!(!f.home.join(".ageneat/library/skills/demo").exists());
    assert_eq!(fs::canonicalize(f.home.join(".claude/skills/demo")).unwrap(), external);
    fs::write(external.join("SKILL.md"), "# Demo\ncontent\n").unwrap();
    let result = apply_in(&f.home, &plan, WriteScope::User).unwrap();
    assert!(result.skipped_skills.is_empty());
    assert_eq!(fs::canonicalize(f.home.join(".claude/skills/demo")).unwrap(), f.home.join(".ageneat/library/skills/demo"));
    assert_eq!(fs::read_to_string(external.join("SKILL.md")).unwrap(), "# Demo\ncontent\n");
    let linked = inspect_agent_resources(&f.home, "claude").unwrap();
    assert_eq!(linked.library_linked_skills, vec![".claude/skills/demo"]);
    let link = f.home.join(".claude/skills/demo");
    fs::remove_file(&link).unwrap();
    let relative = "../../.ageneat/library/skills/demo";
    std::os::unix::fs::symlink(relative, &link).unwrap();
    let linked = inspect_agent_resources(&f.home, "claude").unwrap();
    assert_eq!(linked.library_linked_skills, vec![".claude/skills/demo"]);

}


#[test]
fn user_existing_mcp_removal_has_no_ownership_and_preserves_siblings() {
    for (agent, path, before, after) in [("claude", ".claude.json", "{\"mcpServers\":{\"demo\":{\"command\":\"demo\"},\"keep\":{\"command\":\"keep\"}},\"other\":true}", "{\"mcpServers\":{\"keep\":{\"command\":\"keep\"}},\"other\":true}"), ("codex", ".codex/config.toml", "model='keep'\n[mcp_servers.demo]\ncommand='demo'\n[mcp_servers.keep]\ncommand='keep'\n[plugins.demo]\nenabled=false\n", "model='keep'\n[mcp_servers.keep]\ncommand='keep'\n[plugins.demo]\nenabled=false\n")] {
        let f = Fixture::new(); fs::create_dir_all(f.home.join(path).parent().unwrap()).unwrap(); fs::write(f.home.join(path), before).unwrap();
        let mut input = f.input(); input.path = f.home.to_string_lossy().into_owned(); input.agent_id = agent.into(); input.resources.clear();
        input.existing_resources = vec![ExistingResourceDraft { kind: "mcp".into(), name: "demo".into(), path: path.into(), expected_hash: sha256(before.as_bytes()), content_hash: None, resource_id: "mcp/demo".into(), action: "remove".into() }];
        let snapshot = snapshot_in(&f.home, &input, WriteScope::User).unwrap();
        let plan = ProjectPlan { snapshot, resources: vec![], writes: vec![ProjectWrite { path: path.into(), bytes: Some(after.as_bytes().to_vec()), track_hash: false, owned_keys: vec![], plugin_keys: vec![], entries: vec![] }], skills: vec![], conflicts: vec![], retained_paths: vec![] };
        let mut bad = plan.clone(); bad.writes[0].bytes = Some(after.replace("keep", "changed").into_bytes());
        assert!(apply_in(&f.home, &bad, WriteScope::User).is_err());
        apply_in(&f.home, &plan, WriteScope::User).unwrap();
        assert_eq!(fs::read_to_string(f.home.join(path)).unwrap(), after);
        assert!(read_agent_lock(&f.home, agent).unwrap().unwrap().outputs.is_empty());
    }
}

#[test]
fn user_existing_mcp_removal_and_plugin_toggle_share_one_validated_write() {
    let f = Fixture::new();
    let path = ".codex/config.toml";
    let before = "model='keep'\n[mcp_servers.demo]\ncommand='demo'\n[plugins.demo]\nenabled=true\n";
    let after = "model='keep'\n[plugins.demo]\nenabled=false\n";
    fs::create_dir_all(f.home.join(".codex")).unwrap();
    fs::write(f.home.join(path), before).unwrap();
    let input = AgentConfigurationInput {
        agent_id: "codex".into(), resources: vec![], removed_resources: vec![], instruction: None, instruction_files: vec![], skill_modes: Default::default(),
        existing_resources: vec![ExistingResourceDraft { kind: "mcp".into(), name: "demo".into(), resource_id: "mcp/demo".into(), path: path.into(), expected_hash: sha256(before.as_bytes()), content_hash: None, action: "remove".into() }],
        plugin_state: Some(PluginStateDraft { path: path.into(), expected_hash: sha256(before.as_bytes()), changes: vec![PluginStateChange { identifier: "demo".into(), enabled: false }] }),
    };
    let snapshot = user_snapshot(&f.home, &input).unwrap();
    let plan = ProjectPlan { snapshot, resources: vec![], writes: vec![ProjectWrite { path: path.into(), bytes: Some(after.as_bytes().to_vec()), track_hash: false, owned_keys: vec![], plugin_keys: vec![], entries: vec![] }], skills: vec![], conflicts: vec![], retained_paths: vec![] };
    let mut invalid = plan.clone();
    invalid.writes[0].bytes = Some(after.replace("keep", "changed").into_bytes());
    assert!(apply_in(&f.home, &invalid, WriteScope::User).is_err());
    assert_eq!(fs::read_to_string(f.home.join(path)).unwrap(), before);
    apply_in(&f.home, &plan, WriteScope::User).unwrap();
    assert_eq!(fs::read_to_string(f.home.join(path)).unwrap(), after);
    assert!(read_agent_lock(&f.home, "codex").unwrap().unwrap().resources.is_empty());
}

#[test]
fn user_existing_resources_reject_project_paths_and_stale_content() {
    let f = Fixture::new();
    fs::write(f.home.join(".mcp.json"), "{\"mcpServers\":{\"demo\":{\"command\":\"demo\"}}}").unwrap();
    let mut input = AgentConfigurationInput { agent_id: "claude".into(), resources: vec![], removed_resources: vec![], instruction: None, instruction_files: vec![], skill_modes: Default::default(), plugin_state: None,
        existing_resources: vec![ExistingResourceDraft { kind: "mcp".into(), name: "demo".into(), resource_id: "mcp/demo".into(), path: ".mcp.json".into(), expected_hash: "hash".into(), content_hash: None, action: "remove".into() }] };
    assert!(user_snapshot(&f.home, &input).is_err());
    fs::write(f.home.join(".claude.json"), "{\"mcpServers\":{\"demo\":{\"command\":\"demo\"}}}").unwrap();
    input.existing_resources[0].path = ".claude.json".into();
    assert!(user_snapshot(&f.home, &input).is_err());
    assert!(read_agent_lock(&f.home, "claude").unwrap().is_none());
}

#[test]
fn user_auto_import_uses_native_scope_and_never_creates_locks() {
    for (agent, prefix, mcp) in [("claude", ".claude/skills", Some((".claude.json", "{\"mcpServers\":{\"demo\":{\"command\":\"demo\"}},\"other\":42}"))), ("codex", ".codex/skills", Some((".codex/config.toml", "model='keep'\n[mcp_servers.demo]\ncommand='demo'\n"))), ("agentsSharedSkills", ".agents/skills", None)] {
        let f = Fixture::new();
        let skill = f.home.join(prefix).join("auto");
        fs::create_dir_all(&skill).unwrap();
        let content = "---\nname: auto\ndescription: Native description\n---\n# Auto\n";
        fs::write(skill.join("SKILL.md"), content).unwrap();
        if let Some((path, text)) = mcp { fs::write(f.home.join(path), text).unwrap(); }
        let request = auto_import::AutoImportRequest { path: String::new(), agent_id: agent.into(), skill_root: prefix.into(), mcp_paths: mcp.map(|(path, _)| vec![path.into()]).unwrap_or_default() };
        let scan = auto_import::scan_user(&f.home, &request).unwrap();
        assert_eq!(scan.skills.len(), 1);
        assert_eq!(scan.files.len(), usize::from(mcp.is_some()));
        assert!(!f.home.join(".ageneat/library/skills/auto").exists());
        fs::write(f.home.join(".ageneat/setting.json"), r#"{"autoImportIgnoredResources":["skill/auto"]}"#).unwrap();
        assert!(!auto_import::import_user(&f.home, agent, &scan.skills[0]).unwrap());
        assert!(!f.home.join(".ageneat/library/skills/auto").exists());
        fs::write(f.home.join(".ageneat/setting.json"), "{}").unwrap();
        assert!(auto_import::import_user(&f.home, agent, &scan.skills[0]).unwrap());
        assert_eq!(fs::read_to_string(skill.join("SKILL.md")).unwrap(), content);
        assert_eq!(fs::read_to_string(f.home.join(".ageneat/library/skills/auto/SKILL.md")).unwrap(), content);
        fs::write(skill.join("SKILL.md"), "local edit").unwrap();
        assert!(!auto_import::import_user(&f.home, agent, &scan.skills[0]).unwrap());
        assert_eq!(fs::read_to_string(f.home.join(".ageneat/library/skills/auto/SKILL.md")).unwrap(), content);
        if let Some((path, text)) = mcp {
            assert!(auto_import::import_user(&f.home, agent, &auto_import::AutoImportCandidate { kind: "mcp".into(), name: "demo".into(), path: path.into(), resource_id: "mcp/demo".into(), target: None, error: None }).unwrap());
            assert_eq!(fs::read_to_string(f.home.join(path)).unwrap(), text);
        }
        assert!(!f.home.join(".ageneat/agents").exists());
        assert!(!f.home.join(".ageneat/projects").exists());
    }
}

#[test]
#[cfg(unix)]
fn user_auto_import_copies_link_target_without_retargeting() {
    for (agent, prefix) in [("codex", ".codex/skills"), ("agentsSharedSkills", ".agents/skills")] {
        let f = Fixture::new();
        let source = f.home.join("external/demo");
        fs::create_dir_all(&source).unwrap();
        fs::write(source.join("SKILL.md"), "# External").unwrap();
        fs::create_dir_all(f.home.join(prefix)).unwrap();
        let link = f.home.join(prefix).join("demo");
        std::os::unix::fs::symlink(&source, &link).unwrap();
        let candidate = auto_import::AutoImportCandidate { kind: "skill".into(), name: "demo".into(), path: format!("{prefix}/demo"), resource_id: "skill/demo".into(), target: None, error: None };
        assert!(auto_import::import_user(&f.home, agent, &candidate).unwrap());
        assert_eq!(fs::read_link(&link).unwrap(), source);
        assert_eq!(fs::read_to_string(source.join("SKILL.md")).unwrap(), "# External");
        assert!(!f.home.join(".ageneat/agents").exists());
    }
}

#[test]
fn user_auto_import_rejects_other_scope_paths_and_handles_empty_directory() {
    let f = Fixture::new();
    let mut request = auto_import::AutoImportRequest { path: String::new(), agent_id: "claude".into(), skill_root: ".claude/skills".into(), mcp_paths: vec![".claude.json".into()] };
    let scan = auto_import::scan_user(&f.home, &request).unwrap();
    assert!(scan.skills.is_empty() && scan.files.is_empty() && scan.issues.is_empty());
    assert!(!f.home.join(".claude").exists());
    request.mcp_paths = vec![".mcp.json".into()];
    assert!(auto_import::scan_user(&f.home, &request).is_err());
    request.agent_id = "agentsSharedSkills".into(); request.skill_root = ".agents/skills".into();
    assert!(auto_import::scan_user(&f.home, &request).is_err());
    request.mcp_paths.clear(); request.path = f.root.to_string_lossy().into_owned();
    assert!(auto_import::scan_user(&f.home, &request).is_err());
    let candidate = auto_import::AutoImportCandidate { kind: "skill".into(), name: "other".into(), path: ".claude/skills/other".into(), resource_id: "skill/other".into(), target: None, error: None };
    assert!(auto_import::import_user(&f.home, "agentsSharedSkills", &candidate).is_err());
}

#[test]
#[cfg(unix)]
fn overview_and_edit_resolve_final_skill_targets_in_all_scopes() {
    let f = Fixture::new();
    let library = f.home.join(".ageneat/library/skills/final");
    let external = f.home.join("external/final");
    for target in [&library, &external] {
        fs::create_dir_all(target).unwrap();
        fs::write(target.join("SKILL.md"), "# Final").unwrap();
    }
    let intermediate = f.home.join("chain");
    fs::create_dir_all(&intermediate).unwrap();
    std::os::unix::fs::symlink(&library, intermediate.join("library")).unwrap();
    std::os::unix::fs::symlink(&external, intermediate.join("external")).unwrap();
    for (agent, root, skill_root, scope) in [
        ("claude", &f.root, ".claude/skills", WriteScope::Project),
        ("codex", &f.root, ".codex/skills", WriteScope::Project),
        ("claude", &f.home, ".claude/skills", WriteScope::User),
        ("codex", &f.home, ".codex/skills", WriteScope::User),
        ("agentsSharedSkills", &f.home, ".agents/skills", WriteScope::Shared),
    ] {
        fs::create_dir_all(root.join(skill_root)).unwrap();
        for name in ["library", "external"] {
            std::os::unix::fs::symlink(intermediate.join(name), root.join(skill_root).join(name)).unwrap();
        }
        let request = auto_import::AutoImportRequest { path: root.to_string_lossy().into_owned(), agent_id: agent.into(), skill_root: skill_root.into(), mcp_paths: vec![] };
        let overview = auto_import::scan_in(&f.home, &request, scope).unwrap();
        for name in ["library", "external"] {
            let relative = format!("{skill_root}/{name}");
            let edit = skill_file(&f.home, root, &relative).unwrap();
            let row = overview.skills.iter().find(|row| row.name == name).unwrap();
            assert_eq!(row.target, edit.target);
            let expected = if name == "library" { ".ageneat/library/skills/final".to_owned() } else { fs::canonicalize(&external).unwrap().to_string_lossy().into_owned() };
            assert_eq!(row.target.as_deref(), Some(expected.as_str()));
            assert_eq!(fs::read_link(root.join(&relative)).unwrap(), intermediate.join(name));
        }
    }
    let broken = f.home.join("broken-link");
    std::os::unix::fs::symlink(f.home.join("missing"), &broken).unwrap();
    assert!(resolved_skill_target(&f.home, &broken).is_err());
}

#[test]
fn existing_inspection_skips_unmanaged_directories_without_skill_in_all_scopes() {
    for (agent, scope) in [("claude", WriteScope::Project), ("codex", WriteScope::Project), ("claude", WriteScope::User), ("codex", WriteScope::User), ("agentsSharedSkills", WriteScope::Shared)] {
        let f = Fixture::new();
        let root = if scope == WriteScope::Project { &f.root } else { &f.home };
        let prefix = scope.skill_prefix(agent).unwrap();
        let directory = root.join(prefix);
        fs::create_dir_all(directory.join("empty")).unwrap();
        fs::create_dir_all(directory.join("notes")).unwrap();
        fs::write(directory.join("notes/README.md"), "keep me").unwrap();
        fs::create_dir_all(directory.join("valid")).unwrap();
        fs::write(directory.join("valid/SKILL.md"), "# Valid").unwrap();
        crate::platform::create_directory_symlink(&directory.join("notes"), &directory.join("linked-notes")).unwrap();
        let inspection = existing::inspect_in(&f.home, &root.to_string_lossy(), agent, scope).unwrap();
        assert!(inspection.files.iter().any(|file| file.path == format!("{prefix}/valid")));
        for name in ["empty", "notes", "linked-notes"] {
            assert!(!inspection.files.iter().any(|file| file.path == format!("{prefix}/{name}")));
        }
        assert_eq!(fs::read_to_string(directory.join("notes/README.md")).unwrap(), "keep me");
        assert!(fs::symlink_metadata(directory.join("linked-notes")).unwrap().file_type().is_symlink());
        fs::create_dir_all(directory.join("invalid/SKILL.md")).unwrap();
        assert!(existing::inspect_in(&f.home, &root.to_string_lossy(), agent, scope).is_err());
    }
}

#[test]
fn existing_inspection_still_rejects_managed_skill_without_entry_file() {
    let f = Fixture::new();
    let plan = initial_skill_plan(&f, "claude");
    create_initial_agent_lock(&f.home, &InitialAgentLockRequest { agent_id: "claude".into(), plans: vec![plan] }).unwrap();
    fs::remove_file(f.home.join(".claude/skills/demo/SKILL.md")).unwrap();
    assert!(existing::inspect_in(&f.home, &f.home.to_string_lossy(), "claude", WriteScope::User).is_err());
}

fn auto_manage_fixture(agent: &str) -> (Fixture, auto_manage::Request) {
    let f = Fixture::new();
    let mut preferences = super::super::preferences::Preferences::default();
    preferences.auto_manage_project_resources = true;
    super::super::preferences::save(&f.home, &preferences).unwrap();
    let path = format!("{}/demo", WriteScope::Project.skill_prefix(agent).unwrap());
    fs::create_dir_all(f.root.join(&path)).unwrap();
    fs::write(f.root.join(&path).join("SKILL.md"), "---\nname: demo\ndescription: demo\n---\n# Demo").unwrap();
    let candidate = auto_import::AutoImportCandidate { kind: "skill".into(), name: "demo".into(), path: path.clone(), resource_id: "skill/demo".into(), target: None, error: None };
    auto_import::import_resource(&f.home, &f.root.to_string_lossy(), agent, &candidate).unwrap();
    let inspection = existing::inspect(&f.home, &f.root.to_string_lossy(), agent).unwrap();
    let file = inspection.files.iter().find(|file| file.path == path).unwrap();
    let request = auto_manage::Request { path: f.root.to_string_lossy().into_owned(), agent_id: agent.into(), candidates: vec![ExistingResourceDraft {
        kind: "skill".into(), name: "demo".into(), path, resource_id: "skill/demo".into(), expected_hash: file.hash.clone().unwrap(), content_hash: file.content_hash.clone(), action: "retain".into(),
    }] };
    (f, request)
}

#[test]
fn auto_manage_creates_lock_without_native_changes_and_is_idempotent() {
    for agent in ["claude", "codex"] {
        let (f, request) = auto_manage_fixture(agent);
        let native = f.root.join(&request.candidates[0].path).join("SKILL.md");
        let bytes = fs::read(&native).unwrap();
        let modified = fs::metadata(&native).unwrap().modified().unwrap();
        assert_eq!(auto_manage::apply(&f.home, &request).unwrap(), 1);
        let lock = read_lock(&request.path, agent).unwrap().unwrap();
        assert_eq!(lock.resources[0].resource_id, "skill/demo");
        assert_eq!(lock.outputs[0].mode, Some(SkillWriteMode::Copy));
        assert_eq!(fs::read(&native).unwrap(), bytes);
        assert_eq!(fs::metadata(&native).unwrap().modified().unwrap(), modified);
        assert!(!f.root.join(".gitignore").exists());
        let original = fs::read(f.root.join(lock_path(agent).unwrap())).unwrap();
        assert_eq!(auto_manage::apply(&f.home, &request).unwrap(), 0);
        assert_eq!(fs::read(f.root.join(lock_path(agent).unwrap())).unwrap(), original);
    }
}

#[test]
fn auto_manage_disabled_empty_and_stale_resources_do_not_create_lock() {
    let (f, mut request) = auto_manage_fixture("claude");
    let defaults = super::super::preferences::Preferences::default();
    super::super::preferences::save(&f.home, &defaults).unwrap();
    assert_eq!(auto_manage::apply(&f.home, &request).unwrap(), 0);
    assert!(read_lock(&request.path, "claude").unwrap().is_none());
    let mut enabled = defaults; enabled.auto_manage_project_resources = true;
    super::super::preferences::save(&f.home, &enabled).unwrap();
    fs::write(f.root.join(&request.candidates[0].path).join("SKILL.md"), "different").unwrap();
    assert!(auto_manage::apply(&f.home, &request).is_err());
    let inspection = existing::inspect(&f.home, &request.path, "claude").unwrap();
    let file = inspection.files.iter().find(|file| file.path == request.candidates[0].path).unwrap();
    request.candidates[0].expected_hash = file.hash.clone().unwrap();
    request.candidates[0].content_hash = file.content_hash.clone();
    assert_eq!(auto_manage::apply(&f.home, &request).unwrap(), 1);
    let lock = read_lock(&request.path, "claude").unwrap().unwrap();
    assert_eq!(lock.outputs[0].hash, inspection.resources[0].files[0].hash);
    assert_ne!(lock.outputs[0].hash, file.hash);
    request.candidates.clear();
    assert_eq!(auto_manage::apply(&f.home, &request).unwrap(), 0);
    assert!(read_lock(&request.path, "claude").unwrap().is_some());
}

#[test]
fn auto_manage_merges_mcp_preserves_lock_and_backs_up_previous_bytes() {
    for (agent, path, content) in [("claude", ".mcp.json", "{\"mcpServers\":{\"demo\":{\"command\":\"test\"}}}\n"), ("codex", ".codex/config.toml", "# keep formatting\n[mcp_servers.demo]\ncommand='test'\n")] {
        let (f, mut request) = auto_manage_fixture(agent);
        auto_manage::apply(&f.home, &request).unwrap();
        let id = read_lock(&request.path, agent).unwrap().unwrap().project_id;
        fs::create_dir_all(f.root.join(path).parent().unwrap()).unwrap();
        fs::write(f.root.join(path), content).unwrap();
        auto_import::import_resource(&f.home, &request.path, agent, &auto_import::AutoImportCandidate { kind: "mcp".into(), name: "demo".into(), resource_id: "mcp/demo".into(), path: path.into(), target: None, error: None }).unwrap();
        let file = read_file(&f.root, path).unwrap();
        let modified = fs::metadata(f.root.join(path)).unwrap().modified().unwrap();
        request.candidates = vec![ExistingResourceDraft { kind: "mcp".into(), name: "demo".into(), resource_id: "mcp/demo".into(), path: path.into(), action: "retain".into(), expected_hash: file.hash.unwrap(), content_hash: None }];
        assert_eq!(auto_manage::apply(&f.home, &request).unwrap(), 1);
        let lock = read_lock(&request.path, agent).unwrap().unwrap();
        assert_eq!(lock.project_id, id);
        assert_eq!(lock.resources.len(), 2);
        assert_eq!(fs::read_to_string(f.root.join(path)).unwrap(), content);
        assert_eq!(fs::metadata(f.root.join(path)).unwrap().modified().unwrap(), modified);
        assert_eq!(fs::read_dir(f.home.join(".ageneat/tmp/project-auto-manage")).unwrap().count(), 0);
    }
}

#[cfg(unix)]
#[test]
fn auto_manage_accepts_only_library_links_and_rejects_linked_lock() {
    let (f, mut request) = auto_manage_fixture("claude");
    let path = request.candidates[0].path.clone();
    fs::remove_dir_all(f.root.join(&path)).unwrap();
    std::os::unix::fs::symlink(f.home.join(".ageneat/library/skills/demo"), f.root.join(&path)).unwrap();
    let inspection = existing::inspect(&f.home, &request.path, "claude").unwrap();
    let file = inspection.files.iter().find(|file| file.path == path).unwrap();
    request.candidates[0].expected_hash = file.hash.clone().unwrap();
    request.candidates[0].content_hash = file.content_hash.clone();
    assert_eq!(auto_manage::apply(&f.home, &request).unwrap(), 1);
    let lock = read_lock(&request.path, "claude").unwrap().unwrap();
    assert_eq!(lock.outputs[0].mode, Some(SkillWriteMode::Symlink));
    assert_eq!(lock.outputs[0].target.as_deref(), Some(".ageneat/library/skills/demo"));
    let lock_file = f.root.join(lock_path("claude").unwrap());
    let outside = f.home.join("outside-lock.json");
    fs::rename(&lock_file, &outside).unwrap();
    let old = fs::read(&outside).unwrap();
    std::os::unix::fs::symlink(&outside, &lock_file).unwrap();
    assert!(auto_manage::apply(&f.home, &request).is_err());
    assert_eq!(fs::read(outside).unwrap(), old);
}

#[test]
fn auto_manage_rejects_foreign_paths_and_pending_operations_and_pins_current_library() {
    let (f, mut request) = auto_manage_fixture("claude");
    let old = request.candidates[0].path.clone();
    request.candidates[0].path = "../other/demo".into();
    assert!(auto_manage::apply(&f.home, &request).is_err());
    request.candidates[0].path = old;
    fs::write(f.home.join(".ageneat/library/skills/demo/SKILL.md"), "changed library").unwrap();
    assert_eq!(auto_manage::apply(&f.home, &request).unwrap(), 1);
    assert_eq!(read_lock(&request.path, "claude").unwrap().unwrap().outputs[0].hash, skill_source_hash(&f.home, ".ageneat/library/skills/demo").unwrap());
    let (f, request) = auto_manage_fixture("claude");
    let op = f.interrupted();
    store(&f.home, &operation_path(&op.project_id).unwrap(), &encode(&op).unwrap()).unwrap();
    assert!(auto_manage::apply(&f.home, &request).is_err());
}

#[cfg(unix)]
#[test]
fn auto_manage_does_not_adopt_equal_content_external_link() {
    let (f, mut request) = auto_manage_fixture("claude");
    let native = f.root.join(&request.candidates[0].path);
    let outside = f.home.join("outside-skill");
    fs::rename(&native, &outside).unwrap();
    std::os::unix::fs::symlink(&outside, &native).unwrap();
    let inspection = existing::inspect(&f.home, &request.path, "claude").unwrap();
    let file = inspection.files.iter().find(|file| file.path == request.candidates[0].path).unwrap();
    request.candidates[0].expected_hash = file.hash.clone().unwrap();
    request.candidates[0].content_hash = file.content_hash.clone();
    assert!(auto_manage::apply(&f.home, &request).is_err());
    assert!(read_lock(&request.path, "claude").unwrap().is_none());
    assert!(fs::symlink_metadata(native).unwrap().file_type().is_symlink());
}

fn project_clear_fixture(agent: &str) -> (Fixture, ProjectClearRequest, ProjectClearPlan, Vec<(String, Vec<u8>)>) {
    let f = Fixture::new();
    apply(&f.home, &f.plan()).unwrap();
    let root = f.root.to_string_lossy().into_owned();
    let mut lock = read_lock(&root, "claude").unwrap().unwrap();
    if agent != "claude" {
        fs::remove_file(f.root.join(lock_path("claude").unwrap())).unwrap();
        fs::remove_dir(f.root.join(".ageneat/claude")).unwrap();
    }
    lock.agent_id = agent.into();
    let scope = boundary(agent).unwrap();
    let skill = format!("{}/demo", scope.project_skill_root.as_ref().unwrap());
    fs::create_dir_all(f.root.join(&skill)).unwrap();
    fs::write(f.root.join(&skill).join("SKILL.md"), "Keep or delete this skill").unwrap();
    lock.outputs = vec![serde_json::from_value(serde_json::json!({"path":skill,"ownedKeys":[],"mode":"copy"})).unwrap()];
    let cases: Vec<(&str, &str, &str, serde_json::Value)> = if agent == "codex" {
        vec![(".codex/config.toml", "model='keep'\n[plugins.managed]\nenabled=true\n[plugins.other]\nenabled=false\n[mcp_servers.managed]\ncommand='remove'\n[mcp_servers.other]\ncommand='keep'\n", "model='keep'\n[plugins.other]\nenabled=false\n[mcp_servers.other]\ncommand='keep'\n", serde_json::json!({"path":".codex/config.toml","ownedKeys":["managed"],"pluginKeys":["managed"],"entries":[{"resourceId":"mcp/managed","keyPath":["mcp_servers","managed"],"value":{"command":"remove"}}]}))]
    } else {
        vec![
            (".claude/settings.json", r#"{"enabledPlugins":{"managed":true,"other":false},"extra":42}"#, r#"{"enabledPlugins":{"other":false},"extra":42}"#, serde_json::json!({"path":".claude/settings.json","ownedKeys":["managed"]})),
            (".mcp.json", r#"{"mcpServers":{"managed":{"command":"remove"},"other":{"command":"keep"}}}"#, r#"{"mcpServers":{"other":{"command":"keep"}}}"#, serde_json::json!({"path":".mcp.json","ownedKeys":["managed"],"entries":[{"resourceId":"mcp/managed","keyPath":["mcpServers","managed"],"value":{"command":"remove"}}]})),
        ]
    };
    let mut originals = Vec::new();
    let mut writes = Vec::new();
    for (path, before, after, output) in cases {
        fs::create_dir_all(f.root.join(path).parent().unwrap()).unwrap();
        fs::write(f.root.join(path), before).unwrap();
        originals.push((path.to_owned(), before.as_bytes().to_vec()));
        writes.push(ProjectClearWrite { path: path.into(), expected_hash: read_file(&f.root, path).unwrap().hash.unwrap(), bytes: after.as_bytes().to_vec() });
        lock.outputs.push(serde_json::from_value(output).unwrap());
    }
    let relative = lock_path(agent).unwrap();
    fs::create_dir_all(f.root.join(&relative).parent().unwrap()).unwrap();
    fs::write(f.root.join(&relative), encode(&lock).unwrap()).unwrap();
    let plan = ProjectClearPlan { lock_hash: read_file(&f.root, &relative).unwrap().hash.unwrap(), writes };
    (f, ProjectClearRequest { path: root, agent_id: agent.into() }, plan, originals)
}

#[test]
fn records_only_keeps_resources_even_when_configuration_is_invalid() {
    for agent in ["claude", "codex"] {
        let (f, request, _plan, originals) = project_clear_fixture(agent);
        fs::write(f.root.join(&originals[0].0), "invalid config").unwrap();
        assert!(clear_with_plan(&f.home, &request, ProjectClearMode::RecordsOnly, None).unwrap().failed_paths.is_empty());
        assert_eq!(fs::read_to_string(f.root.join(&originals[0].0)).unwrap(), "invalid config");
        assert!(f.root.join(boundary(agent).unwrap().project_skill_root.as_ref().unwrap()).join("demo/SKILL.md").exists());
        assert!(!f.root.join(".ageneat").exists());
        assert!(f.root.join(".claude/CLAUDE.md").exists());
    }
}

#[test]
fn full_clear_removes_owned_entries_and_skills_but_preserves_other_configuration() {
    for agent in ["claude", "codex"] {
        let (f, request, plan, _) = project_clear_fixture(agent);
        let check = inspect_clear(&f.home, &request).unwrap();
        assert_eq!(check.lock_hash, plan.lock_hash);
        assert_eq!(check.files.len(), plan.writes.len());
        assert!(clear_with_plan(&f.home, &request, ProjectClearMode::DeleteAll, Some(&plan)).unwrap().failed_paths.is_empty());
        for write in &plan.writes { assert_eq!(fs::read(f.root.join(&write.path)).unwrap(), write.bytes); }
        assert!(!f.root.join(boundary(agent).unwrap().project_skill_root.as_ref().unwrap()).join("demo").exists());
        assert!(f.root.join(".claude/CLAUDE.md").exists());
        assert!(!f.root.join(".ageneat").exists());
    }
}

#[test]
fn clear_rejects_stale_or_unowned_config_changes_before_removing_resources() {
    let (f, request, mut plan, originals) = project_clear_fixture("claude");
    let correct = plan.clone();
    for variant in 0..4 {
        plan = correct.clone();
        match variant {
            0 => plan.lock_hash = "stale".into(),
            1 => plan.writes[0].expected_hash = "stale".into(),
            2 => plan.writes[0].bytes = br#"{"enabledPlugins":{},"extra":42}"#.to_vec(),
            _ => { plan.writes.pop(); },
        }
        assert!(clear_with_plan(&f.home, &request, ProjectClearMode::DeleteAll, Some(&plan)).is_err());
        for (path, content) in &originals { assert_eq!(fs::read(f.root.join(path)).unwrap(), *content); }
        assert!(f.root.join(".claude/skills/demo/SKILL.md").exists());
        assert!(read_lock(&request.path, "claude").unwrap().is_some());
    }
}

#[test]
fn records_only_preserves_other_agent_lock_and_shared_project_registration() {
    let (f, request, _, _) = project_clear_fixture("claude");
    let mut other = read_lock(&request.path, "claude").unwrap().unwrap();
    other.agent_id = "codex".into();
    other.outputs.clear();
    let path = f.root.join(lock_path("codex").unwrap());
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let bytes = encode(&other).unwrap();
    fs::write(&path, &bytes).unwrap();
    clear_with_plan(&f.home, &request, ProjectClearMode::RecordsOnly, None).unwrap();
    assert_eq!(fs::read(path).unwrap(), bytes);
    assert!(f.home.join(info_path(&other.project_id).unwrap()).exists());
    assert!(!f.root.join(".ageneat/claude").exists());
}

#[test]
fn auto_manage_plugins_preserve_native_state_and_validate_identity() {
    for (agent, path, content) in [("claude", ".claude/settings.json", "{\"enabledPlugins\":{\"demo@market\":false},\"other\":true}\n"), ("codex", ".codex/config.toml", "# keep\n[plugins.\"demo@market\"]\nenabled=false\nextra='keep'\n")] {
        let (f, mut request) = auto_manage_fixture(agent);
        let library = f.home.join(format!(".ageneat/library/plugins/{agent}/demo"));
        fs::create_dir_all(&library).unwrap();
        let id = format!("plugin/{agent}/demo");
        fs::write(library.join("resource-meta.json"), serde_json::to_vec(&serde_json::json!({"resourceId":id,"type":"plugin","name":"Demo","spec":{"identifier":"demo@market","plugin":{"version":"1"}}})).unwrap()).unwrap();
        fs::create_dir_all(f.root.join(path).parent().unwrap()).unwrap();
        fs::write(f.root.join(path), content).unwrap();
        let modified = fs::metadata(f.root.join(path)).unwrap().modified().unwrap();
        let file = read_file(&f.root, path).unwrap();
        request.candidates = vec![ExistingResourceDraft { kind: "plugin".into(), name: "wrong@market".into(), path: path.into(), expected_hash: file.hash.unwrap(), content_hash: None, resource_id: id.clone(), action: "retain".into() }];
        assert!(auto_manage::apply(&f.home, &request).is_err());
        assert!(read_lock(&request.path, agent).unwrap().is_none());
        request.candidates[0].name = "demo@market".into();
        let hash = request.candidates[0].expected_hash.clone();
        request.candidates[0].expected_hash = "stale".into();
        assert!(auto_manage::apply(&f.home, &request).is_err());
        request.candidates[0].expected_hash = hash;
        assert_eq!(auto_manage::apply(&f.home, &request).unwrap(), 1);
        assert_eq!(auto_manage::apply(&f.home, &request).unwrap(), 0);
        let lock = read_lock(&request.path, agent).unwrap().unwrap();
        assert_eq!(lock.resources[0].resource_id, id);
        let output = lock.outputs.iter().find(|output| output.path == path).unwrap();
        let keys = if agent == "codex" { &output.plugin_keys } else { &output.owned_keys };
        assert_eq!(keys, &["demo@market"]);
        assert!(output.hash.is_none());
        assert_eq!(fs::read_to_string(f.root.join(path)).unwrap(), content);
        assert_eq!(fs::metadata(f.root.join(path)).unwrap().modified().unwrap(), modified);
    }
}

#[test]
fn auto_manage_user_and_shared_skills_only_write_their_own_locks() {
    for (agent, scope) in [("claude", WriteScope::User), ("codex", WriteScope::User), ("agentsSharedSkills", WriteScope::Shared)] {
        let (f, _) = auto_manage_fixture("claude");
        let path = format!("{}/demo", scope.skill_prefix(agent).unwrap());
        fs::create_dir_all(f.home.join(&path)).unwrap();
        fs::copy(f.root.join(".claude/skills/demo/SKILL.md"), f.home.join(&path).join("SKILL.md")).unwrap();
        fs::write(f.home.join(&path).join("SKILL.md"), "---\nname: demo\n---\nLocal changes").unwrap();
        let before = fs::read(f.home.join(&path).join("SKILL.md")).unwrap();
        let modified = fs::metadata(f.home.join(&path).join("SKILL.md")).unwrap().modified().unwrap();
        let inspection = existing::inspect_in(&f.home, &f.home.to_string_lossy(), agent, scope).unwrap();
        let file = inspection.files.iter().find(|file| file.path == path).unwrap();
        let request = auto_manage::Request { path: String::new(), agent_id: agent.into(), candidates: vec![ExistingResourceDraft { kind: "skill".into(), name: "demo".into(), path: path.clone(), resource_id: "skill/demo".into(), expected_hash: file.hash.clone().unwrap(), content_hash: file.content_hash.clone(), action: "retain".into() }] };
        assert_eq!(auto_manage::apply_user(&f.home, &request).unwrap(), 1);
        let bytes = read_file(&f.home, &scope.lock_path(agent).unwrap()).unwrap().bytes.unwrap();
        let lock: AgentLock = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(lock.agent_id, agent);
        assert_eq!(lock.resources[0].resource_id, "skill/demo");
        assert_eq!(lock.outputs[0].path, path);
        assert_eq!(lock.outputs[0].hash, inspection.resources.iter().find(|r| r.resource_id == "skill/demo").unwrap().files[0].hash);
        assert_ne!(lock.outputs[0].hash, file.hash);
        assert!(!serde_json::from_slice::<serde_json::Value>(&bytes).unwrap().as_object().unwrap().contains_key("projectId"));
        assert_eq!(auto_manage::apply_user(&f.home, &request).unwrap(), 0);
        assert_eq!(read_file(&f.home, &scope.lock_path(agent).unwrap()).unwrap().bytes.unwrap(), bytes);
        assert_eq!(fs::read(f.home.join(&path).join("SKILL.md")).unwrap(), before);
        assert_eq!(fs::metadata(f.home.join(&path).join("SKILL.md")).unwrap().modified().unwrap(), modified);
        assert!(!f.root.join(".ageneat").exists());
    }
}

#[test]
fn auto_manage_user_mcp_preserves_plugin_settings_and_rejects_plugin_adoption() {
    for (agent, path, content) in [("claude", ".claude.json", "{\"mcpServers\":{\"demo\":{\"command\":\"test\"}},\"other\":true}"), ("codex", ".codex/config.toml", "[mcp_servers.demo]\ncommand='test'\n[plugins.demo]\nenabled=false\n")] {
        let (f, _) = auto_manage_fixture("claude");
        fs::create_dir_all(f.home.join(path).parent().unwrap()).unwrap();
        fs::write(f.home.join(path), content).unwrap();
        let home = f.home.to_string_lossy();
        auto_import::import_in(&f.home, &home, agent, &auto_import::AutoImportCandidate { kind: "mcp".into(), name: "demo".into(), resource_id: "mcp/demo".into(), path: path.into(), target: None, error: None }, WriteScope::User).unwrap();
        let content = content.replace("test", "local-test");
        fs::write(f.home.join(path), &content).unwrap();
        let request = auto_manage::Request { path: String::new(), agent_id: agent.into(), candidates: vec![ExistingResourceDraft { kind: "mcp".into(), name: "demo".into(), resource_id: "mcp/demo".into(), path: path.into(), expected_hash: read_file(&f.home, path).unwrap().hash.unwrap(), content_hash: None, action: "retain".into() }] };
        assert_eq!(auto_manage::apply_user(&f.home, &request).unwrap(), 1);
        let before = read_file(&f.home, &WriteScope::User.lock_path(agent).unwrap()).unwrap().bytes;
        let lock: AgentLock = serde_json::from_slice(before.as_deref().unwrap()).unwrap();
        assert_eq!(lock.outputs[0].entries[0].value, serde_json::json!({"command":"test"}));
        let mut invalid = request;
        invalid.candidates[0].kind = "plugin".into();
        invalid.candidates[0].resource_id = format!("plugin/{agent}/demo");
        assert!(auto_manage::apply_user(&f.home, &invalid).is_err());
        assert_eq!(read_file(&f.home, &WriteScope::User.lock_path(agent).unwrap()).unwrap().bytes, before);
        assert_eq!(fs::read_to_string(f.home.join(path)).unwrap(), content);
    }
}

#[test]
#[cfg(unix)]
fn auto_maintenance_skips_owned_skill_contents_in_all_scopes() {
    for (agent, scope) in [("claude", WriteScope::Project), ("codex", WriteScope::Project), ("claude", WriteScope::User), ("codex", WriteScope::User), ("agentsSharedSkills", WriteScope::Shared)] {
        let (f, _) = auto_manage_fixture("claude");
        let root = if scope == WriteScope::Project { &f.root } else { &f.home };
        let prefix = scope.skill_prefix(agent).unwrap();
        let path = format!("{prefix}/owned");
        fs::create_dir_all(root.join(&path)).unwrap();
        fs::write(root.join(&path).join("SKILL.md"), "---\nname: owned\n---\nOwned").unwrap();
        std::os::unix::fs::symlink("/missing-outside-skill", root.join(&path).join("invalid-link")).unwrap();
        let info = scope.identity(&f.home, root, agent, true).unwrap().unwrap();
        let lock = ProjectLock { api_configuration: None, schema_version: "1.0".into(), project_id: info.project_id, agent_id: agent.into(), updated_at: String::new(), resources: vec![PresetResourceReference { resource_id: "skill/owned".into(), order: None, version: None }], outputs: vec![ProjectOutput { path: path.clone(), hash: Some("baseline".into()), mode: Some(SkillWriteMode::Copy), target: None, expected_hash: None, entries: vec![], owned_keys: vec![], plugin_keys: vec![] }], git_ignore_mode: None, git_ignore_entries: vec![] };
        store(root, &scope.lock_path(agent).unwrap(), &scope.encode_lock(&lock).unwrap()).unwrap();
        let fresh = format!("{prefix}/fresh");
        fs::create_dir_all(root.join(&fresh)).unwrap();
        fs::write(root.join(&fresh).join("SKILL.md"), "---\nname: fresh\n---\nFresh").unwrap();
        let request = auto_import::AutoImportRequest { path: root.to_string_lossy().into_owned(), agent_id: agent.into(), skill_root: prefix.into(), mcp_paths: vec![] };
        let discovery_request = auto_import::AutoImportRequest { path: if scope == WriteScope::Project { request.path.clone() } else { String::new() }, agent_id: agent.into(), skill_root: prefix.into(), mcp_paths: vec![] };
        let discovery = resource_discovery::discover(&f.home, &discovery_request, scope != WriteScope::Project, false).unwrap();
        assert!(discovery.skills.iter().any(|skill| skill.name == "owned"));
        assert!(discovery.skills.iter().any(|skill| skill.name == "fresh"));
        assert!(discovery.issues.is_empty());
        let scan = auto_import::scan_in(&f.home, &request, scope).unwrap();
        assert!(!scan.skills.iter().any(|skill| skill.name == "owned"));
        let fresh = scan.skills.iter().find(|skill| skill.name == "fresh").unwrap();
        assert!(auto_import::import_in(&f.home, &request.path, agent, fresh, scope).unwrap());
        let inspected = auto_manage::inspect(&f.home, if scope == WriteScope::Project { &request.path } else { "" }, agent, scope != WriteScope::Project).unwrap();
        assert!(inspected.skill_metrics.is_empty());
        assert!(!inspected.files.iter().any(|file| file.path == path));
        assert!(!inspected.resources.iter().any(|resource| resource.resource_id == "skill/owned"));
        let file = inspected.files.iter().find(|file| file.path == fresh.path).unwrap();
        assert!(file.hash.is_some());
        assert!(file.content_hash.is_some());
        let manage = auto_manage::Request { path: if scope == WriteScope::Project { request.path.clone() } else { String::new() }, agent_id: agent.into(), candidates: vec![ExistingResourceDraft { kind: "skill".into(), name: "fresh".into(), path: fresh.path.clone(), resource_id: "skill/fresh".into(), expected_hash: file.hash.clone().unwrap(), content_hash: file.content_hash.clone(), action: "retain".into() }] };
        assert_eq!(if scope == WriteScope::Project { auto_manage::apply(&f.home, &manage) } else { auto_manage::apply_user(&f.home, &manage) }.unwrap(), 1);
        assert!(existing::inspect_in(&f.home, &request.path, agent, scope).is_err());
        assert!(inspect_configuration_filtered(&f.home, &request.path, agent, scope, false).unwrap().iter().all(|file| !file.directory));
        let stale = auto_import::AutoImportCandidate { kind: "skill".into(), name: "owned".into(), resource_id: "skill/owned".into(), path, target: None, error: None };
        assert!(!auto_import::import_in(&f.home, &request.path, agent, &stale, scope).unwrap());
    }
}

#[test]
#[cfg(unix)]
fn skill_read_follows_linked_roots_without_relaxing_writes() {
    for parent_link in [false, true] {
        for (agent, prefix) in [("claude", ".claude/skills"), ("codex", ".codex/skills"), ("codex", ".agents/skills")] {
            let f = Fixture::new();
            let external = f.home.join("external-skills");
            fs::create_dir_all(external.join("demo")).unwrap();
            fs::write(external.join("demo/SKILL.md"), "---\nname: demo\ndescription: test\n---\nDemo").unwrap();
            if parent_link {
                let external_parent = f.home.join("external-agent");
                fs::create_dir_all(&external_parent).unwrap();
                std::os::unix::fs::symlink(&external, external_parent.join("skills")).unwrap();
                std::os::unix::fs::symlink(&external_parent, f.root.join(prefix.split('/').next().unwrap())).unwrap();
            } else {
                fs::create_dir_all(f.root.join(prefix).parent().unwrap()).unwrap();
                std::os::unix::fs::symlink(&external, f.root.join(prefix)).unwrap();
            }
            let request = auto_import::AutoImportRequest { path: f.root.to_string_lossy().into_owned(), agent_id: agent.into(), skill_root: WriteScope::Project.skill_prefix(agent).unwrap().into(), mcp_paths: vec![] };
            let scan = auto_import::scan(&f.home, &request).unwrap();
            assert_eq!(scan.skills.len(), 1);
            assert!(scan.issues.is_empty());
            let relative = format!("{prefix}/demo");
            let file = skill_read::inspected(&f.home, &f.root, &relative).unwrap();
            assert!(file.hash.is_some());
            assert!(file.content_hash.is_some());
            assert!(file.target.is_none());
            let inspection = existing::inspect(&f.home, &request.path, agent).unwrap();
            assert!(inspection.files.iter().any(|file| file.path == relative));
            let preview = preview::read(&f.home, &preview::PreviewRequest { scope: "project".into(), agent_id: agent.into(), project_path: request.path.clone(), path: relative.clone(), kind: "skill".into(), resource_id: "skill/demo".into(), name: "demo".into() }).unwrap();
            assert!(serde_json::to_value(preview).unwrap()["text"].as_str().unwrap().contains("Demo"));
            assert!(skill_leaf(&f.root, &relative).is_err());
            assert!(auto_import::import_resource(&f.home, &request.path, agent, &scan.skills[0]).unwrap());
            assert!(remove_skill_node(&f.root, &relative).is_err());
            assert!(external.join("demo/SKILL.md").is_file());
        }
    }
}

#[test]
#[cfg(unix)]
fn skill_read_keeps_leaf_link_identity_and_rejects_traversal() {
    let f = Fixture::new();
    let external = f.home.join("external-skills");
    fs::create_dir_all(external.join("demo")).unwrap();
    fs::write(external.join("demo/SKILL.md"), "Demo").unwrap();
    std::os::unix::fs::symlink("demo", external.join("alias")).unwrap();
    fs::create_dir_all(f.root.join(".claude")).unwrap();
    std::os::unix::fs::symlink(&external, f.root.join(".claude/skills")).unwrap();
    let file = skill_read::inspected(&f.home, &f.root, ".claude/skills/alias").unwrap();
    assert_eq!(file.target, Some(external.join("demo").to_string_lossy().into_owned()));
    assert_eq!(file.hash, Some(sha256(b"symlink:demo")));
    assert!(skill_read::path(&f.root, "../external-skills/demo").is_err());
    assert!(skill_read::path(&f.root, "/tmp/demo").is_err());
    std::os::unix::fs::symlink("loop", external.join("loop")).unwrap();
    assert!(skill_read::inspected(&f.home, &f.root, ".claude/skills/loop").is_err());
}

#[test]
#[cfg(unix)]
fn linked_user_skill_roots_can_be_copied_without_changing_source() {
    for agent in ["claude", "codex", "agentsSharedSkills"] {
        let f = Fixture::new();
        let scope = if agent == "agentsSharedSkills" { WriteScope::Shared } else { WriteScope::User };
        let prefix = scope.skill_prefix(agent).unwrap();
        let external = f.root.join("external-skills");
        fs::create_dir_all(external.join("demo")).unwrap();
        fs::write(external.join("demo/SKILL.md"), "---\nname: demo\n---\nExternal source").unwrap();
        fs::create_dir_all(f.home.join(prefix).parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&external, f.home.join(prefix)).unwrap();
        let request = auto_import::AutoImportRequest { path: String::new(), agent_id: agent.into(), skill_root: prefix.into(), mcp_paths: vec![] };
        let scan = auto_import::scan_user(&f.home, &request).unwrap();
        assert_eq!(scan.skills.len(), 1);
        assert!(auto_import::import_user(&f.home, agent, &scan.skills[0]).unwrap());
        assert_eq!(fs::read(external.join("demo/SKILL.md")).unwrap(), fs::read(f.home.join(".ageneat/library/skills/demo/SKILL.md")).unwrap());
        assert!(fs::symlink_metadata(f.home.join(prefix)).unwrap().file_type().is_symlink());
        assert!(!f.home.join(scope.lock_path(agent).unwrap()).exists());
        assert!(remove_skill_node(&f.home, &format!("{prefix}/demo")).is_err());
    }
}

#[test]
#[cfg(unix)]
fn linked_mcp_source_can_be_read_and_imported_but_not_written() {
    for agent in ["claude", "codex"] {
        let f = Fixture::new();
        let (path, body) = if agent == "claude" { (".mcp.json", "{\"mcpServers\":{\"external\":{\"command\":\"demo\"}}}") } else { (".codex/config.toml", "[mcp_servers.external]\ncommand='demo'\n") };
        let external = f.home.join("external-config");
        fs::write(&external, body).unwrap();
        fs::create_dir_all(f.root.join(path).parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&external, f.root.join(path)).unwrap();
        let candidate = auto_import::AutoImportCandidate { kind: "mcp".into(), name: "external".into(), resource_id: "mcp/external".into(), path: path.into(), target: None, error: None };
        assert!(auto_import::import_resource(&f.home, &f.root.to_string_lossy(), agent, &candidate).unwrap());
        assert!(read_native_file(&f.root, path, agent, WriteScope::Project).unwrap().bytes.is_some());
        assert!(read_file(&f.root, path).is_err());
        assert_eq!(fs::read_to_string(&external).unwrap(), body);
        assert!(!f.root.join(lock_path(agent).unwrap()).exists());
    }
}

#[test]
#[cfg(unix)]
fn lightweight_discovery_skips_broken_links_and_never_reads_skill_packages() {
    let f = Fixture::new();
    let external = f.home.join("light-skills");
    fs::create_dir_all(external.join("demo")).unwrap();
    fs::write(external.join("demo/SKILL.md"), [0xff, 0xfe]).unwrap();
    std::os::unix::fs::symlink("cycle", external.join("cycle")).unwrap();
    std::os::unix::fs::symlink("/missing-skill", external.join("broken")).unwrap();
    std::os::unix::fs::symlink("/missing-attachment", external.join("demo/attachment")).unwrap();
    fs::create_dir_all(f.root.join(".codex")).unwrap();
    fs::create_dir_all(f.root.join(".agents")).unwrap();
    std::os::unix::fs::symlink(&external, f.root.join(".codex/skills")).unwrap();
    std::os::unix::fs::symlink(&external, f.root.join(".agents/skills")).unwrap();
    let request = auto_import::AutoImportRequest { path: f.root.to_string_lossy().into_owned(), agent_id: "codex".into(), skill_root: WriteScope::Project.skill_prefix("codex").unwrap().into(), mcp_paths: vec![] };
    let scan = resource_discovery::discover(&f.home, &request, false, false).unwrap();
    assert_eq!(scan.skills.len(), 1);
    assert_eq!(scan.skills[0].name, "demo");
    assert!(scan.issues.is_empty());
    assert!(scan.files.is_empty());
    assert_eq!(scan.resolved_paths.get(&scan.skills[0].path).unwrap(), &external.join("demo").to_string_lossy());
    let lock_only = resource_discovery::discover(&f.home, &request, false, true).unwrap();
    assert!(lock_only.skills.is_empty());
}

#[test]
#[cfg(unix)]
fn auto_relink_only_identical_leaf_links_in_all_scopes() {
    for (agent, scope) in [("claude", WriteScope::Project), ("codex", WriteScope::Project), ("claude", WriteScope::User), ("codex", WriteScope::User), ("agentsSharedSkills", WriteScope::Shared)] {
        let (f, original) = auto_manage_fixture("claude");
        let external = f.home.join("external-demo");
        fs::rename(f.root.join(&original.candidates[0].path), &external).unwrap();
        let root = if scope == WriteScope::Project { &f.root } else { &f.home };
        let path = format!("{}/demo", scope.skill_prefix(agent).unwrap());
        let leaf = root.join(&path);
        fs::create_dir_all(leaf.parent().unwrap()).unwrap();
        crate::platform::create_directory_symlink(&external, &leaf).unwrap();
        let mut preferences = super::super::preferences::Preferences::default();
        preferences.auto_import_project_resources = false;
        preferences.auto_manage_project_resources = false;
        super::super::preferences::save(&f.home, &preferences).unwrap();
        let mut request = auto_relink::Request { path: if scope == WriteScope::Project { f.root.to_string_lossy().into_owned() } else { String::new() }, agent_id: agent.into(), user_scope: scope != WriteScope::Project, candidates: vec![auto_relink::Candidate { name: "demo".into(), path: path.clone(), expected_target: external.to_string_lossy().into_owned(), expected_link: external.to_string_lossy().into_owned() }] };
        assert!(auto_relink::apply(&f.home, &request).unwrap().is_empty());
        preferences.auto_relink_skills = true;
        super::super::preferences::save(&f.home, &preferences).unwrap();
        let original_body = fs::read(external.join("SKILL.md")).unwrap();
        fs::write(external.join("SKILL.md"), "different").unwrap();
        assert!(auto_relink::apply(&f.home, &request).unwrap().is_empty());
        assert_eq!(fs::read_link(&leaf).unwrap(), external);
        fs::write(external.join("SKILL.md"), &original_body).unwrap();
        let library = f.home.join(".ageneat/library/skills/demo");
        let library_meta = fs::read(library.join("resource-meta.json")).unwrap();
        assert_eq!(auto_relink::apply(&f.home, &request).unwrap().len(), 1);
        assert_eq!(fs::canonicalize(&leaf).unwrap(), library);
        assert_eq!(fs::read(external.join("SKILL.md")).unwrap(), original_body);
        assert_eq!(fs::read(library.join("resource-meta.json")).unwrap(), library_meta);
        assert!(!root.join(scope.lock_path(agent).unwrap()).exists());
        request.candidates[0].expected_link = library.to_string_lossy().into_owned();
        request.candidates[0].expected_target = ".ageneat/library/skills/demo".into();
        assert!(auto_relink::apply(&f.home, &request).unwrap().is_empty());
        assert!(!root.join(Path::new(&scope.lock_path(agent).unwrap()).parent().unwrap().join("auto-relink.json")).exists());
        let intermediate = f.home.join("intermediate-demo");
        crate::platform::create_directory_symlink(&library, &intermediate).unwrap();
        fs::remove_file(&leaf).unwrap();
        crate::platform::create_directory_symlink(&intermediate, &leaf).unwrap();
        request.candidates[0].expected_link = intermediate.to_string_lossy().into_owned();
        let scan_request = auto_import::AutoImportRequest { path: request.path.clone(), agent_id: agent.into(), skill_root: scope.skill_prefix(agent).unwrap().into(), mcp_paths: vec![] };
        let discovered = resource_discovery::discover(&f.home, &scan_request, request.user_scope, false).unwrap();
        assert_eq!(discovered.skills.iter().find(|row| row.path == path).unwrap().target.as_deref(), Some(".ageneat/library/skills/demo"));
        assert_eq!(discovered.link_targets.get(&path).unwrap(), &intermediate.to_string_lossy());
        assert_eq!(discovered.resolved_paths.get(&path).unwrap(), &library.to_string_lossy());
        let doc = preview::read(&f.home, &preview::PreviewRequest { scope: if request.user_scope { "user" } else { "project" }.into(), agent_id: agent.into(), project_path: request.path.clone(), path: path.clone(), kind: "skill".into(), resource_id: "skill/demo".into(), name: "demo".into() }).unwrap();
        assert_eq!(serde_json::to_value(doc).unwrap()["target"], intermediate.to_string_lossy().as_ref());
        assert_eq!(discovered.direct_targets.get(&path).unwrap(), &intermediate.to_string_lossy());
        let changes = auto_relink::apply(&f.home, &request).unwrap();
        assert_eq!(changes.len(), 1);
        assert_eq!(changes[0].direct_target, ".ageneat/library/skills/demo");
        assert_eq!(fs::read_link(&leaf).unwrap(), library);
        preferences.auto_manage_project_resources = true;
        super::super::preferences::save(&f.home, &preferences).unwrap();
        let inspected = auto_manage::inspect(&f.home, &request.path, agent, request.user_scope).unwrap();
        assert!(inspected.library_linked_skills.contains(&path));
        let file = inspected.files.iter().find(|file| file.path == path).unwrap();
        let manage = auto_manage::Request { path: request.path.clone(), agent_id: agent.into(), candidates: vec![ExistingResourceDraft { kind: "skill".into(), name: "demo".into(), path: path.clone(), resource_id: "skill/demo".into(), expected_hash: file.hash.clone().unwrap(), content_hash: file.content_hash.clone(), action: "retain".into() }] };
        assert_eq!(if request.user_scope { auto_manage::apply_user(&f.home, &manage) } else { auto_manage::apply(&f.home, &manage) }.unwrap(), 1);
    }
}

#[test]
#[cfg(unix)]
fn auto_relink_updates_owned_link_lock_and_rejects_stale_or_parent_links() {
    let (f, original) = auto_manage_fixture("claude");
    let path = original.candidates[0].path.clone();
    let external = f.home.join("external-demo");
    fs::rename(f.root.join(&path), &external).unwrap();
    crate::platform::create_directory_symlink(&external, &f.root.join(&path)).unwrap();
    let mut preferences = super::super::preferences::Preferences::default();
    preferences.auto_relink_skills = true;
    super::super::preferences::save(&f.home, &preferences).unwrap();
    let info = WriteScope::Project.identity(&f.home, &f.root, "claude", true).unwrap().unwrap();
    let lock = ProjectLock { api_configuration: None, schema_version: "1.0".into(), project_id: info.project_id, agent_id: "claude".into(), updated_at: "old".into(), resources: vec![PresetResourceReference { resource_id: "skill/demo".into(), order: None, version: None }], outputs: vec![ProjectOutput { path: path.clone(), mode: Some(SkillWriteMode::Symlink), target: Some(external.to_string_lossy().into_owned()), hash: None, expected_hash: None, entries: vec![], owned_keys: vec![], plugin_keys: vec![] }], git_ignore_mode: None, git_ignore_entries: vec![] };
    store(&f.root, &lock_path("claude").unwrap(), &encode(&lock).unwrap()).unwrap();
    let mut request = auto_relink::Request { path: f.root.to_string_lossy().into_owned(), agent_id: "claude".into(), user_scope: false, candidates: vec![auto_relink::Candidate { name: "demo".into(), path: path.clone(), expected_target: external.to_string_lossy().into_owned(), expected_link: "stale".into() }] };
    assert!(auto_relink::apply(&f.home, &request).unwrap().is_empty());
    request.candidates[0].expected_link = external.to_string_lossy().into_owned();
    assert_eq!(auto_relink::apply(&f.home, &request).unwrap().len(), 1);
    assert_eq!(read_lock(&request.path, "claude").unwrap().unwrap().outputs[0].target.as_deref(), Some(".ageneat/library/skills/demo"));
    let relocated = f.home.join("external-root");
    fs::rename(f.root.join(".claude/skills"), &relocated).unwrap();
    crate::platform::create_directory_symlink(&relocated, &f.root.join(".claude/skills")).unwrap();
    crate::platform::remove_directory_symlink(&relocated.join("demo")).unwrap();
    crate::platform::create_directory_symlink(&external, &relocated.join("demo")).unwrap();
    assert!(auto_relink::apply(&f.home, &request).unwrap().is_empty());
    assert_eq!(fs::read_link(relocated.join("demo")).unwrap(), external);
}

#[test]
#[cfg(unix)]
fn skill_display_metrics_cover_scopes_copy_links_and_reject_escape() {
    for (agent, scope) in [("claude", WriteScope::Project), ("claude", WriteScope::User), ("agentsSharedSkills", WriteScope::Shared)] {
        let f = Fixture::new();
        let root = if scope == WriteScope::Project { &f.root } else { &f.home };
        let prefix = scope.skill_prefix(agent).unwrap();
        let directory = root.join(prefix);
        fs::create_dir_all(directory.join("copy")).unwrap();
        let text = "---\nname: Demo\ndescription: Test\n---\nBody";
        fs::write(directory.join("copy/SKILL.md"), text).unwrap();
        fs::write(directory.join("copy/extra.txt"), "12345").unwrap();
        let target = f.home.join("display-target");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("SKILL.md"), text).unwrap();
        // 循环附件不应影响链接 Preload，证明该路径不遍历附件。 / Link preload must not traverse cyclic attachments.
        std::os::unix::fs::symlink(&target, target.join("cycle")).unwrap();
        std::os::unix::fs::symlink(&target, directory.join("link")).unwrap();
        let request = auto_import::AutoImportRequest { path: if scope == WriteScope::Project { f.root.to_string_lossy().into_owned() } else { String::new() }, agent_id: agent.into(), skill_root: prefix.into(), mcp_paths: vec![] };
        let paths = vec![format!("{prefix}/copy"), format!("{prefix}/link"), format!("{prefix}/missing")];
        let metrics = resource_discovery::display_metrics(&f.home, &request, scope != WriteScope::Project, &paths).unwrap();
        assert_eq!(metrics.len(), 2);
        assert_eq!(metrics[&paths[0]].skill_total_bytes, Some(text.len() as u64 + 5));
        assert_eq!(metrics[&paths[1]].skill_total_bytes, None);
        assert_eq!(metrics[&paths[0]].preload_bytes, 9);
        assert_eq!(metrics[&paths[1]].preload_bytes, 9);
        assert!(resource_discovery::display_metrics(&f.home, &request, scope != WriteScope::Project, &[format!("{prefix}/../outside")]).is_err());
    }
}

#[test]
fn user_lock_cleanup_preserves_native_mcp_and_other_baselines() {
    let f = Fixture::new();
    fs::create_dir_all(f.home.join(".codex")).unwrap();
    let native = b"[mcp_servers.node_repl]\ncommand='node'\n[mcp_servers.demo]\ncommand='demo'\n";
    fs::write(f.home.join(".codex/config.toml"), native).unwrap();
    let mut lock = ensure_agent_lock(&f.home, "codex").unwrap();
    lock.resources = vec![PresetResourceReference { resource_id: "mcp/node-repl".into(), order: None, version: None }, PresetResourceReference { resource_id: "mcp/demo".into(), order: None, version: None }];
    lock.outputs = vec![ProjectOutput { path: ".codex/config.toml".into(), mode: None, target: None, hash: None, expected_hash: None, plugin_keys: vec![], owned_keys: vec!["node_repl".into(), "demo".into()], entries: vec![
        ConfigurationEntryBaseline { resource_id: "mcp/node-repl".into(), key_path: vec!["mcp_servers".into(), "node_repl".into()], value: serde_json::json!({"command":"node"}) },
        ConfigurationEntryBaseline { resource_id: "mcp/demo".into(), key_path: vec!["mcp_servers".into(), "demo".into()], value: serde_json::json!({"command":"demo"}) },
    ] }];
    store(&f.home, &WriteScope::User.lock_path("codex").unwrap(), &encode(&lock).unwrap()).unwrap();
    let cleaned = ensure_agent_lock(&f.home, "codex").unwrap();
    assert_eq!(cleaned.resources.len(), 1);
    assert_eq!(cleaned.resources[0].resource_id, "mcp/demo");
    assert_eq!(cleaned.outputs[0].owned_keys, vec!["demo"]);
    assert_eq!(cleaned.outputs[0].entries.len(), 1);
    assert_eq!(fs::read(f.home.join(".codex/config.toml")).unwrap(), native);
    assert_eq!(encode(&ensure_agent_lock(&f.home, "codex").unwrap()).unwrap(), encode(&cleaned).unwrap());
}

#[test]
fn library_link_labels_use_manifest_separators() {
    let home = std::env::temp_dir().join(format!("ageneat-label-{}", uuid::Uuid::new_v4()));
    assert_eq!(super::skill_target_label(&home, &home.join(".ageneat/library/skills/demo")), ".ageneat/library/skills/demo");
    let external = home.join("other/demo");
    assert_eq!(super::skill_target_label(&home, &external), external.to_string_lossy());
}

#[test]
fn resource_apply_preserves_api_binding_and_user_lock_conversion() {
    let f = Fixture::new();
    apply(&f.home, &f.plan()).unwrap();
    let path = f.root.join(".ageneat/claude/project-lock.json");
    let mut lock: ProjectLock = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let binding = crate::models::api_configuration::Binding {
        catalog_models: vec![],
        protocol: "anthropicMessages".into(), resource_id: "apiKey/fixture".into(), service_id: "deepseek-payg".into(), model: "fixture-model".into(),
        roles: Default::default(), target_path: ".claude/settings.local.json".into(), managed_fields: vec![vec!["model".into()]],
    };
    lock.api_configuration = Some(binding.clone());
    fs::write(&path, encode(&lock).unwrap()).unwrap();
    let mut next = f.plan(); next.writes[0].bytes = Some(b"Updated context\n".to_vec());
    apply(&f.home, &next).unwrap();
    let lock: ProjectLock = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(lock.api_configuration, Some(binding.clone()));
    let encoded = WriteScope::User.encode_lock(&lock).unwrap();
    assert_eq!(WriteScope::User.decode_lock(&encoded).unwrap().api_configuration, Some(binding));
}

#[test]
fn failed_edit_recovery_keeps_external_content_and_unblocks_preparation() {
    let f = Fixture::new();
    let op = f.interrupted();
    apply_file(&f.root, &op.files[0]).unwrap();
    fs::write(f.root.join(".claude/CLAUDE.md"), "External").unwrap();
    recover_once(&f.home, &f.input().path, "", WriteScope::Project).unwrap();
    assert!(pending(&f.home, &f.input().path).unwrap().is_none());
    assert_eq!(fs::read_to_string(f.root.join(".claude/CLAUDE.md")).unwrap(), "External");
    assert!(snapshot(&f.home, &f.input()).is_ok());
}
#[test]
fn user_scope_accepts_home_spellings_and_rejects_other_roots() {
    let home = std::env::temp_dir().join(format!("ageneat-home-spelling-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(home.join("other")).unwrap();
    let canonical = fs::canonicalize(&home).unwrap();
    for path in [&home, &canonical] {
        assert_eq!(WriteScope::User.root(&home, &path.to_string_lossy()).unwrap(), canonical);
        let request = resource_discovery::AutoImportRequest { path: String::new(), agent_id: "claude".into(), skill_root: ".claude/skills".into(), mcp_paths: vec![] };
        assert!(resource_discovery::discover(path, &request, true, false).is_ok());
    }
    assert!(WriteScope::User.root(&home, &home.join("other").to_string_lossy()).is_err());
    assert!(WriteScope::User.root(&home, ".").is_err());
    fs::remove_dir_all(home).unwrap();
}

fn managed_copy_for_staging_test(f: &Fixture, scope: WriteScope) -> ProjectPlan {
    let mut plan = initial_skill_plan(f, "claude");
    let root = if scope == WriteScope::User { &f.home } else { &f.root };
    plan.snapshot.input.path = root.to_string_lossy().into_owned();
    plan.skills[0].replace = true;
    plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
    apply_in(&f.home, &plan, scope).unwrap();
    plan.snapshot.input.skill_modes.insert("skill/demo".into(), SkillWriteMode::Symlink);
    plan.skills[0].mode = SkillWriteMode::Symlink;
    plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
    plan
}

#[test]
fn staging_permission_errors_preserve_copy_and_lock_without_journal() {
    for scope in [WriteScope::Project, WriteScope::User] {
        for code in ["symlinkPermissionRequired", "filePermissionDenied", "filesystemReadOnly"] {
            let f = Fixture::new();
            let plan = managed_copy_for_staging_test(&f, scope);
            let root = if scope == WriteScope::User { &f.home } else { &f.root };
            let lock_path = root.join(scope.lock_path("claude").unwrap());
            let before = fs::read(&lock_path).unwrap();
            let error = apply_with_skill_stager(&f.home, &plan, scope, &[], |_, _, _, _, _, _, _, _| {
                Err(AppError { code, params: BTreeMap::from([("operation".into(), "write".into())]), diagnostic: Some("staging fixture".into()) })
            }).unwrap_err();
            assert_eq!(error.code, code);
            assert_eq!(error.params["operation"], "write");
            assert_eq!(error.diagnostic.as_deref(), Some("staging fixture"));
            assert_eq!(fs::read(lock_path).unwrap(), before);
            let target = root.join(&plan.skills[0].path);
            assert!(!fs::symlink_metadata(&target).unwrap().file_type().is_symlink());
            assert_eq!(fs::read_to_string(target.join("SKILL.md")).unwrap(), "# Demo");
            assert!(!f.home.join(scope.operation_path(&plan.snapshot.project_id).unwrap()).exists());
            assert!(snapshot_in(&f.home, &plan.snapshot.input, scope).is_ok());
        }
    }
}

#[test]
fn skipped_managed_skill_retains_valid_output_and_finishes_without_pending_journal() {
    for scope in [WriteScope::Project, WriteScope::User] {
        let f = Fixture::new();
        let plan = managed_copy_for_staging_test(&f, scope);
        let before = encode(&plan.snapshot.lock.as_ref().unwrap().outputs).unwrap();
        let result = apply_with_skill_stager(&f.home, &plan, scope, &[], |_, _, _, _, target, _, _, _| {
            Err(failure("writeFailed", target))
        }).unwrap();
        assert_eq!(result.skipped_skills, vec!["skill/demo"]);
        let after = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
        assert_eq!(encode(&after.lock.as_ref().unwrap().outputs).unwrap(), before);
        assert!(!f.home.join(scope.operation_path(&plan.snapshot.project_id).unwrap()).exists());
        let root = if scope == WriteScope::User { &f.home } else { &f.root };
        assert_eq!(fs::read_to_string(root.join(&plan.skills[0].path).join("SKILL.md")).unwrap(), "# Demo");
    }
}

#[cfg(windows)]
#[test]
fn windows_native_link_capability_preserves_state_when_permission_is_missing() {
    for scope in [WriteScope::Project, WriteScope::User] {
        let f = Fixture::new();
        let plan = managed_copy_for_staging_test(&f, scope);
        let root = if scope == WriteScope::User { &f.home } else { &f.root };
        let target = root.join(&plan.skills[0].path);
        let lock_path = root.join(scope.lock_path("claude").unwrap());
        let before = fs::read(&lock_path).unwrap();
        match apply_in(&f.home, &plan, scope) {
            Ok(result) => {
                assert!(result.skipped_skills.is_empty());
                assert!(fs::symlink_metadata(&target).unwrap().file_type().is_symlink());
            }
            Err(error) => {
                assert_eq!(error.code, "symlinkPermissionRequired");
                assert_eq!(fs::read(lock_path).unwrap(), before);
                assert!(!fs::symlink_metadata(&target).unwrap().file_type().is_symlink());
                assert_eq!(fs::read_dir(target.parent().unwrap()).unwrap().count(), 1);
            }
        }
        assert_eq!(fs::read_to_string(target.join("SKILL.md")).unwrap(), "# Demo");
        assert!(!f.home.join(scope.operation_path(&plan.snapshot.project_id).unwrap()).exists());
    }
}

#[test]
fn new_skill_staging_failure_preserves_partial_skip_behavior() {
    let f = Fixture::new();
    let mut plan = initial_skill_plan(&f, "claude");
    plan.snapshot.input.path = f.root.to_string_lossy().into_owned();
    plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, WriteScope::Project).unwrap();
    let result = apply_with_skill_stager(&f.home, &plan, WriteScope::Project, &[], |_, _, _, _, target, _, _, _| {
        Err(failure("writeFailed", target))
    }).unwrap();
    assert_eq!(result.skipped_skills, vec!["skill/demo"]);
    let after = snapshot_in(&f.home, &plan.snapshot.input, WriteScope::Project).unwrap();
    let lock = after.lock.unwrap();
    assert!(lock.resources.is_empty());
    assert!(lock.outputs.is_empty());
    assert!(!f.root.join(&plan.skills[0].path).exists());
    assert!(!f.home.join(WriteScope::Project.operation_path(&plan.snapshot.project_id).unwrap()).exists());
}

#[test]
fn inspection_skips_unmanaged_directories_without_entry_file_without_link_privilege() {
    for (agent, scope) in [("claude", WriteScope::Project), ("codex", WriteScope::Project), ("claude", WriteScope::User), ("codex", WriteScope::User), ("agentsSharedSkills", WriteScope::Shared)] {
        let f = Fixture::new();
        let root = if scope == WriteScope::Project { &f.root } else { &f.home };
        let prefix = scope.skill_prefix(agent).unwrap();
        fs::create_dir_all(root.join(prefix).join("notes")).unwrap();
        fs::write(root.join(prefix).join("notes/README.md"), "keep").unwrap();
        fs::create_dir_all(root.join(prefix).join("valid")).unwrap();
        fs::write(root.join(prefix).join("valid/SKILL.md"), "skill").unwrap();
        let inspection = existing::inspect_in(&f.home, &root.to_string_lossy(), agent, scope).unwrap();
        assert!(inspection.files.iter().any(|file| file.path == format!("{prefix}/valid")));
        assert!(!inspection.files.iter().any(|file| file.path == format!("{prefix}/notes")));
        assert_eq!(fs::read_to_string(root.join(prefix).join("notes/README.md")).unwrap(), "keep");
    }
}

#[test]
fn instruction_files_move_rename_and_validate_in_both_scopes() {
    for scope in [WriteScope::Project, WriteScope::User] {
        let f = Fixture::new();
        let root = if scope == WriteScope::User { &f.home } else { &f.root };
        fs::create_dir_all(root.join(".claude/rules")).unwrap();
        fs::write(root.join(".claude/CLAUDE.md"), "Original\n").unwrap();
        let mut input = f.input();
        if scope == WriteScope::User { input.path = f.home.to_string_lossy().into_owned(); }
        input.instruction_files = vec![
            InstructionFileDraft { path: ".claude/CLAUDE.md".into(), expected_hash: Some(sha256(b"Original\n")), removed: false, blocks: vec![] },
            InstructionFileDraft { path: ".claude/rules/rules.md".into(), expected_hash: None, removed: false, blocks: vec![
                InstructionBlock::Resource { resource_id: "instruction/context".into() },
                InstructionBlock::Existing { path: ".claude/CLAUDE.md".into(), expected_hash: sha256(b"Original\n") },
            ] },
        ];
        let mut plan = f.plan();
        plan.snapshot = snapshot_in(&f.home, &input, scope).unwrap();
        plan.resources.clear();
        plan.writes = vec![
            ProjectWrite { path: ".claude/CLAUDE.md".into(), bytes: Some(vec![]), owned_keys: vec![], entries: vec![], plugin_keys: vec![], track_hash: true },
            ProjectWrite { path: ".claude/rules/rules.md".into(), bytes: Some(b"Context\n\nOriginal\n".to_vec()), owned_keys: vec![], entries: vec![], plugin_keys: vec![], track_hash: true },
        ];
        let mut tampered = plan.clone();
        tampered.writes[1].bytes = Some(b"Incorrect content".to_vec());
        assert!(apply_in(&f.home, &tampered, scope).is_err());
        apply_in(&f.home, &plan, scope).unwrap();
        assert_eq!(fs::read(root.join(".claude/CLAUDE.md")).unwrap(), b"");
        assert_eq!(fs::read(root.join(".claude/rules/rules.md")).unwrap(), b"Context\n\nOriginal\n");
        let inspected = inspect_configuration(&f.home, &input.path, "claude", scope).unwrap();
        assert!(inspected.iter().any(|file| file.path == ".claude/rules/rules.md" && file.bytes.is_some()));
        let old_hash = sha256(b"Context\n\nOriginal\n");
        input.resources.clear();
        input.instruction_files = vec![
            InstructionFileDraft { path: ".claude/rules/rules.md".into(), expected_hash: Some(old_hash.clone()), removed: true, blocks: vec![] },
            InstructionFileDraft { path: ".claude/rules/renamed.md".into(), expected_hash: None, removed: false, blocks: vec![InstructionBlock::Existing { path: ".claude/rules/rules.md".into(), expected_hash: old_hash }] },
        ];
        plan.snapshot = snapshot_in(&f.home, &input, scope).unwrap();
        plan.writes = vec![
            ProjectWrite { path: ".claude/rules/rules.md".into(), bytes: None, owned_keys: vec![], entries: vec![], plugin_keys: vec![], track_hash: true },
            ProjectWrite { path: ".claude/rules/renamed.md".into(), bytes: Some(b"Context\n\nOriginal\n".to_vec()), owned_keys: vec![], entries: vec![], plugin_keys: vec![], track_hash: true },
        ];
        apply_in(&f.home, &plan, scope).unwrap();
        assert!(!root.join(".claude/rules/rules.md").exists());
        assert_eq!(fs::read(root.join(".claude/rules/renamed.md")).unwrap(), b"Context\n\nOriginal\n");
        assert!((if scope == WriteScope::User { pending_agent(&f.home, "claude") } else { pending(&f.home, &input.path) }).unwrap().is_none());
    }
}

#[test]
fn instruction_files_reject_stale_targets_and_unsafe_paths() {
    let f = Fixture::new();
    fs::create_dir_all(f.root.join(".claude/rules")).unwrap();
    let mut input = f.input();
    input.instruction_files = vec![InstructionFileDraft { path: ".claude/rules/test.md".into(), expected_hash: None, removed: false, blocks: vec![InstructionBlock::Resource { resource_id: "instruction/context".into() }] }];
    let mut plan = f.plan();
    plan.snapshot = snapshot(&f.home, &input).unwrap();
    plan.resources.clear();
    plan.writes = vec![ProjectWrite { path: ".claude/rules/test.md".into(), bytes: Some(b"Context\n".to_vec()), owned_keys: vec![], entries: vec![], plugin_keys: vec![], track_hash: true }];
    fs::write(f.root.join(".claude/rules/test.md"), "External change").unwrap();
    assert!(apply(&f.home, &plan).is_err());
    assert_eq!(fs::read(f.root.join(".claude/rules/test.md")).unwrap(), b"External change");
    input.instruction_files[0].path = ".claude/rules/../settings.json".into();
    assert!(snapshot(&f.home, &input).is_err());
    #[cfg(unix)] {
        fs::create_dir(f.home.join("outside")).unwrap();
        std::os::unix::fs::symlink(f.home.join("outside"), f.root.join(".claude/rules/link")).unwrap();
        input.instruction_files[0].path = ".claude/rules/link/test.md".into();
        assert!(snapshot(&f.home, &input).is_err());
    }
}

#[test]
fn pi_instruction_apply_keeps_scopes_and_auth_is_outside_boundary() {
    for scope in [WriteScope::Project, WriteScope::User] {
        let f = Fixture::new();
        fs::create_dir_all(f.home.join(".pi/agent")).unwrap();
        fs::write(f.home.join(".pi/agent/auth.json"), "untouched").unwrap();
        let path = if scope == WriteScope::User { ".pi/agent/AGENTS.md" } else { "AGENTS.md" };
        let mut plan = if scope == WriteScope::User { user_plan(&f, "pi", path) } else {
            let mut input = f.input();
            input.agent_id = "pi".into();
            let mut plan = f.plan();
            plan.snapshot = snapshot(&f.home, &input).unwrap();
            plan.writes[0].path = path.into();
            plan
        };
        let mut invalid = plan.clone();
        invalid.writes[0].path = ".pi/agent/auth.json".into();
        assert!(apply_in(&f.home, &invalid, scope).is_err());
        apply_in(&f.home, &plan, scope).unwrap();
        let root = if scope == WriteScope::User { &f.home } else { &f.root };
        assert_eq!(fs::read_to_string(root.join(path)).unwrap(), "Context\n");
        assert_eq!(fs::read_to_string(f.home.join(".pi/agent/auth.json")).unwrap(), "untouched");
        plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
        plan.writes[0].bytes = Some(b"Updated\n".to_vec());
        apply_in(&f.home, &plan, scope).unwrap();
        assert_eq!(fs::read_to_string(root.join(path)).unwrap(), "Updated\n");
    }
}

#[test]
fn pi_package_and_extension_clear_preserves_unmanaged_entries() {
    let f = Fixture::new();
    let path = ".pi/settings.json";
    let mut input = f.input(); input.agent_id = "pi".into();
    let bytes = br#"{"packages":["npm:demo","npm:keep"],"extensions":["~/.pi/agent/learning/hello.ts","builtin:mcp"],"theme":"keep"}"#.to_vec();
    let plan = ProjectPlan {
        snapshot: snapshot(&f.home, &input).unwrap(),
        writes: vec![ProjectWrite { path: path.into(), bytes: Some(bytes.clone()), track_hash: false, owned_keys: vec!["npm:demo".into(), "extension:~/.pi/agent/learning/hello.ts".into()], plugin_keys: vec![], entries: vec![] }],
        skills: vec![], resources: input.resources.clone(), conflicts: vec![], retained_paths: vec![],
    };
    apply(&f.home, &plan).unwrap();
    let request = ProjectClearRequest { path: input.path, agent_id: "pi".into() };
    let check = inspect_clear(&f.home, &request).unwrap();
    let after = br#"{"packages":["npm:keep"],"extensions":["builtin:mcp"],"theme":"keep"}"#.to_vec();
    let clear_plan = ProjectClearPlan { lock_hash: check.lock_hash, writes: vec![ProjectClearWrite { path: path.into(), expected_hash: sha256(&bytes), bytes: after.clone() }] };
    assert!(clear_with_plan(&f.home, &request, ProjectClearMode::DeleteAll, Some(&clear_plan)).unwrap().failed_paths.is_empty());
    assert_eq!(fs::read(f.root.join(path)).unwrap(), after);
}

#[test]
fn pi_project_inspection_accepts_library_plugins_without_project_configuration() {
    let f = Fixture::new();
    let library = f.home.join(".ageneat/library/plugins/pi/demo");
    fs::create_dir_all(&library).unwrap();
    fs::write(library.join("resource-meta.json"), serde_json::to_vec(&serde_json::json!({
        "resourceId":"plugin/pi/demo", "type":"plugin", "name":"Demo",
        "spec":{"identifier":"npm:demo","plugin":{"version":"1"}}
    })).unwrap()).unwrap();
    assert_eq!(boundary("pi").unwrap().directory, "pi");
    assert_eq!(lock_path("pi").unwrap(), ".ageneat/pi/project-lock.json");
    assert!(!f.root.join(".pi").exists());
    assert!(existing::inspect(&f.home, &f.root.to_string_lossy(), "pi").is_ok());
    let mut input = f.input();
    input.agent_id = "pi".into();
    input.resources = vec![PresetResourceReference { resource_id: "plugin/pi/demo".into(), order: None, version: None }];
    assert!(snapshot(&f.home, &input).is_ok());
    input.agent_id = "claude".into();
    assert!(snapshot(&f.home, &input).is_err());
}

#[test]
fn discovery_empty_skill_root_skips_skills_and_keeps_path_validation() {
    let f = Fixture::new();
    fs::create_dir_all(f.root.join(".codex/skills/demo")).unwrap();
    fs::write(f.root.join(".codex/skills/demo/SKILL.md"), "demo").unwrap();
    let mut request = auto_import::AutoImportRequest { path: f.root.to_string_lossy().into_owned(), agent_id: "codex".into(), skill_root: String::new(), mcp_paths: vec![] };
    let scan = resource_discovery::discover(&f.home, &request, false, false).unwrap();
    assert!(scan.skills.is_empty());
    assert!(scan.skill_directory.is_empty());
    assert!(!scan.directory_exists);
    request.skill_root = "../outside".into();
    assert!(resource_discovery::discover(&f.home, &request, false, false).is_err());
}
