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
    assert!(inspect_clear(&f.home, &request).unwrap().modified_paths.is_empty());
    assert!(clear(&f.home, &request, ProjectClearMode::DeleteAll)
        .unwrap()
        .failed_paths
        .is_empty());
    assert!(!f.root.join(".claude/CLAUDE.md").exists());
    assert!(!f.root.join(".ageneat/claude/project-lock.json").exists());
    assert!(!f.home.join(info_path(&result.project_id).unwrap()).exists());
    assert!(!f.home.join(format!(".ageneat/projects/{}", result.project_id)).exists());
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
    assert_eq!(inspect_clear(&f.home, &request).unwrap().modified_paths, vec![".claude/CLAUDE.md"]);
    assert!(clear(&f.home, &request, ProjectClearMode::KeepModified)
        .unwrap()
        .failed_paths
        .is_empty());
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
        ProjectInput {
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
            writes: vec![ProjectWrite { entries: vec![],
                path: ".claude/CLAUDE.md".into(),
                bytes: Some(b"Context\n".to_vec()),
                executable: false,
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
        let lock = ProjectLock {
            schema_version: "1.0".into(),
            project_id: id.clone(),
            agent_id: "claude".into(),
            updated_at: "now".into(),
            resources: self.input().resources,
            outputs: vec![ProjectOutput { expected_hash: None, entries: vec![],
                path: ".claude/CLAUDE.md".into(),
                hash: sha256(b"Context\n"),
                executable: false,
                owned_keys: vec![],
            }],
            git_ignore_mode: None,
            git_ignore_entries: vec![],
        };
        let bytes = encode(&lock).unwrap();
        let op = Operation {
            retained: vec![],
            schema_version: "1.0".into(),
            project_id: id.clone(),
            agent_id: "claude".into(),
            path: self.root.to_string_lossy().into_owned(),
            created_at: "now".into(),
            files: vec![OperationFile {
                path: ".claude/CLAUDE.md".into(),
                before_hash: None,
                before_executable: false,
                bytes: Some(b"Context\n".to_vec()),
                after_hash: Some(sha256(b"Context\n")),
                executable: false,
            }],
            skills: vec![],
            lock: OperationFile {
                path: lock_path("claude").unwrap(),
                before_hash: None,
                before_executable: false,
                after_hash: Some(sha256(&bytes)),
                bytes: Some(bytes),
                executable: false,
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
    assert!(exclude.contains("/.claude/CLAUDE.md\n"));
    assert!(exclude.contains("/.ageneat/claude/project-lock.json\n"));
    assert!(!f
        .home
        .join(operation_path(&result.project_id).unwrap())
        .exists());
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
    assert!(gitignore.contains("/.claude/CLAUDE.md\n"));
    assert!(gitignore.contains("/.ageneat/claude/project-lock.json\n"));
    assert!(!f.root.join(".git").exists());

    fs::create_dir_all(f.root.join(".git/info")).unwrap();
    fs::write(f.root.join(".git/info/exclude"), "keep\n").unwrap();
    assert_eq!(
        apply(&f.home, &f.plan_with_git_ignore(Some(ProjectGitIgnoreMode::GitInfoExclude))).unwrap().project_id,
        first.project_id,
    );
    assert!(!fs::read_to_string(f.root.join(".gitignore")).unwrap().contains("/.claude/CLAUDE.md"));
    let exclude = fs::read_to_string(f.root.join(".git/info/exclude")).unwrap();
    assert!(exclude.contains("keep\n"));
    assert!(exclude.contains("/.claude/CLAUDE.md\n"));

    apply(&f.home, &f.plan_with_git_ignore(None)).unwrap();
    assert!(!fs::read_to_string(f.root.join(".git/info/exclude")).unwrap().contains("/.claude/CLAUDE.md"));
    let lock = read_lock(&f.root.to_string_lossy(), "claude").unwrap().unwrap();
    assert_eq!(lock.git_ignore_mode, None);
    assert!(lock.git_ignore_entries.is_empty());
}

#[test]
fn keeps_matching_gitignore_rules_that_existed_before_ageneat_wrote() {
    let f = Fixture::new();
    fs::write(
        f.root.join(".gitignore"),
        "/.claude/CLAUDE.md\n/.ageneat/claude/project-lock.json\n",
    )
    .unwrap();
    apply(&f.home, &f.plan_with_git_ignore(Some(ProjectGitIgnoreMode::Gitignore))).unwrap();
    let lock = read_lock(&f.root.to_string_lossy(), "claude").unwrap().unwrap();
    assert!(lock.git_ignore_entries.is_empty());

    apply(&f.home, &f.plan_with_git_ignore(None)).unwrap();
    assert_eq!(
        fs::read_to_string(f.root.join(".gitignore")).unwrap(),
        "/.claude/CLAUDE.md\n/.ageneat/claude/project-lock.json\n",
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
            ProjectWrite { entries: vec![],
                path: "AGENTS.md".into(),
                bytes: Some(b"Context\n".to_vec()),
                executable: false,
                owned_keys: vec![],
            },
            ProjectWrite { entries: vec![],
                path: ".codex/config.toml".into(),
                bytes: Some(b"[plugins.\"demo@local\"]\nenabled = true\n".to_vec()),
                executable: false,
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
        "Changed",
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
        resume(&f.home, &f.input().path).unwrap();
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
    assert!(resume(&f.home, &f.input().path).is_err());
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
    assert!(resume(&f.home, &f.input().path).is_err());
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
            skills: vec![ProjectSkillWrite { keep_existing: false,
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
    assert!(executable(
        &fs::metadata(f.root.join(".claude/skills/example/bin/tool")).unwrap()
    ));
    let lock = read_lock(&f.root.to_string_lossy(), "claude")
        .unwrap()
        .unwrap();
    assert!(lock
        .outputs
        .iter()
        .any(|output| output.path == ".claude/skills/example"));
    assert!(!lock
        .outputs
        .iter()
        .any(|output| output.path.ends_with("/SKILL.md")));
    fs::write(f.root.join(".claude/skills/example/keep.txt"), "User file").unwrap();
    let next_snapshot = snapshot(&f.home, &input).unwrap();
    let next = ProjectPlan {
        snapshot: next_snapshot,
        writes: f.plan().writes,
        skills: vec![ProjectSkillWrite { keep_existing: false,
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
            skills: vec![ProjectSkillWrite { keep_existing: false,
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
    assert!(!f
        .home
        .join(operation_path(&result.project_id).unwrap())
        .exists());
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
    lock.outputs[0].hash = "incorrect".into();
    let bytes = encode(&lock).unwrap();
    op.lock.after_hash = Some(sha256(&bytes));
    op.lock.bytes = Some(bytes);
    store(
        &f.home,
        &operation_path(&op.project_id).unwrap(),
        &encode(&op).unwrap(),
    )
    .unwrap();
    assert!(resume(&f.home, &f.input().path).is_err());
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
    let input = AgentConfigurationInput {
        agent_id: agent.into(),
        resources: f.input().resources,
    };
    ProjectPlan {
        snapshot: user_snapshot(&f.home, &input).unwrap(),
        writes: vec![ProjectWrite { entries: vec![],
            path: path.into(),
            bytes: Some(b"Context\n".to_vec()),
            executable: false,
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
        assert_eq!(value["resources"][0]["resourceId"], "instruction/context");
        assert_eq!(
            read_agent_lock(&f.home, agent).unwrap().unwrap().outputs[0].path,
            path
        );
        assert!(pending_agent(&f.home, agent).unwrap().is_none());
    }
}

#[test]
fn user_scope_rejects_stale_snapshots_and_project_instructions_without_committing_lock() {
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
    assert!(user_snapshot(
        &f.home,
        &AgentConfigurationInput {
            agent_id: "claude".into(),
            resources: f.input().resources
        }
    )
    .is_err());
}

#[cfg(unix)]
#[test]
fn user_scope_rejects_symlinked_native_and_lock_directories() {
    let f = Fixture::new();
    std::os::unix::fs::symlink(&f.root, f.home.join(".claude")).unwrap();
    assert!(user_snapshot(
        &f.home,
        &AgentConfigurationInput {
            agent_id: "claude".into(),
            resources: f.input().resources
        }
    )
    .is_err());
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
    plan.skills.push(ProjectSkillWrite { keep_existing: false,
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
    assert!(read_agent_lock(&f.home, "claude").unwrap().unwrap().outputs.iter().any(|output| output.path == ".claude/skills/demo"));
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
        before_executable: false,
        after_hash: Some(sha256(&bytes)),
        bytes: Some(bytes),
        executable: false,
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
fn retained_modified_outputs_preserve_baseline_and_allow_other_writes_in_both_scopes() {
    for scope in [WriteScope::Project, WriteScope::User] {
        for agent in ["claude", "codex"] {
            let f = Fixture::new();
            let instruction = if agent == "claude" { ".claude/CLAUDE.md" } else if scope == WriteScope::User { ".codex/AGENTS.md" } else { "AGENTS.md" };
            let config = if agent == "codex" { ".codex/config.toml" } else { ".claude/settings.json" };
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
            plan.snapshot = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
            let baseline = plan.snapshot.lock.as_ref().unwrap().outputs[0].hash.clone();
            plan.retained_paths = vec![instruction.into()];
            plan.writes = vec![ProjectWrite { entries: vec![], path: config.into(), bytes: Some(if agent == "codex" { b"model = \"example\"\n".to_vec() } else { b"{}\n".to_vec() }), executable: false, owned_keys: vec![] }];
            apply_in(&f.home, &plan, scope).unwrap();
            assert_eq!(fs::read_to_string(root.join(instruction)).unwrap(), "External edit\n");
            assert!(root.join(config).is_file());
            let fresh = snapshot_in(&f.home, &plan.snapshot.input, scope).unwrap();
            assert_eq!(fresh.lock.as_ref().unwrap().outputs.iter().find(|output| output.path == instruction).unwrap().hash, baseline);
            plan.snapshot = fresh;
            plan.writes.clear();
            plan.retained_paths.push(config.into());
            let lock_path = root.join(scope.lock_path(agent).unwrap());
            let old_lock = fs::read(&lock_path).unwrap();
            apply_in(&f.home, &plan, scope).unwrap();
            assert_eq!(fs::read(&lock_path).unwrap(), old_lock);
            fs::write(root.join(instruction), "Changed after preview").unwrap();
            assert!(apply_in(&f.home, &plan, scope).is_err());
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
    assert!(inspected[0].bytes.is_none());
    assert_eq!(fs::read(&lock_path).unwrap(), baseline);
    fs::remove_file(f.root.join(".claude/CLAUDE.md")).unwrap();
    assert!(inspect_configuration(&f.home, &f.root.to_string_lossy(), "claude", WriteScope::Project).unwrap()[0].hash.is_none());
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("/etc/hosts", f.root.join(".claude/CLAUDE.md")).unwrap();
        assert!(inspect_configuration(&f.home, &f.root.to_string_lossy(), "claude", WriteScope::Project).is_err());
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
    let mut lock = read_lock(&f.root.to_string_lossy(), "claude").unwrap().unwrap();
    lock.outputs.push(ProjectOutput { expected_hash: None, entries: vec![], path: skill_path.into(), hash: baseline.clone(), executable: false, owned_keys: vec![] });
    lock.resources.push(PresetResourceReference { resource_id: "skill/retained".into(), order: None, version: None });
    fs::write(f.root.join(lock_path("claude").unwrap()), encode(&lock).unwrap()).unwrap();
    fs::write(f.root.join(skill_path).join("SKILL.md"), "User edit").unwrap();
    let mut plan = f.plan();
    plan.resources = lock.resources;
    plan.retained_paths = vec![skill_path.into()];
    plan.writes[0].bytes = Some(b"New instruction\n".to_vec());
    apply(&f.home, &plan).unwrap();
    assert_eq!(fs::read_to_string(f.root.join(skill_path).join("SKILL.md")).unwrap(), "User edit");
    let saved = read_lock(&f.root.to_string_lossy(), "claude").unwrap().unwrap();
    assert_eq!(saved.outputs.iter().find(|output| output.path == skill_path).unwrap().hash, baseline);
    assert!(saved.resources.iter().any(|resource| resource.resource_id == "skill/retained"));
}

#[test]
fn recovery_checks_retained_targets_again_before_writing() {
    let f = Fixture::new();
    let mut op = f.interrupted();
    fs::create_dir_all(f.root.join(".claude")).unwrap();
    fs::write(f.root.join(".claude/settings.json"), "{}\n").unwrap();
    op.retained.push(ProjectFile { path: ".claude/settings.json".into(), bytes: None, hash: Some(sha256(b"{}\n")), executable: false, directory: false });
    let mut lock: ProjectLock = serde_json::from_slice(op.lock.bytes.as_deref().unwrap()).unwrap();
    lock.outputs.push(ProjectOutput { expected_hash: None, entries: vec![], path: ".claude/settings.json".into(), hash: sha256(b"baseline"), executable: false, owned_keys: vec![] });
    op.lock.bytes = Some(encode(&lock).unwrap());
    op.lock.after_hash = op.lock.bytes.as_deref().map(sha256);
    store(&f.home, &operation_path(&op.project_id).unwrap(), &encode(&op).unwrap()).unwrap();
    fs::write(f.root.join(".claude/settings.json"), "Changed again").unwrap();
    assert!(resume(&f.home, &f.root.to_string_lossy()).is_err());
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
                skills: vec![ProjectSkillWrite { keep_existing: false, resource_id: Some("skill/example".into()), path: target.clone(), replace: true }],
            };
            apply_in(&f.home, &plan, scope).unwrap();
            let fresh = snapshot_in(&f.home, &input, scope).unwrap();
            assert_eq!(fresh.lock.unwrap().outputs[0].hash, imported);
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
fn unified_skill_checksum_keeps_permission_checks_and_execution_symlink_guards() {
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
    assert_ne!(before, after);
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
            assert_eq!(files.len(), 1);
            assert_eq!(files[0].path, target);
            assert_eq!(files[0].hash, Some(sha256(b"User edit")));
        }
        assert_eq!(fs::read(&lock_path).unwrap(), lock_before);
        assert!(inspect_configuration(&f.home, "", agent, WriteScope::Project).is_err());
        #[cfg(unix)]
        {
            fs::remove_file(f.home.join(target)).unwrap();
            std::os::unix::fs::symlink("/etc/hosts", f.home.join(target)).unwrap();
            assert!(inspect_configuration(&f.home, "", agent, WriteScope::User).is_err());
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
    let input = AgentConfigurationInput { agent_id: agent.into(), resources: vec![PresetResourceReference { resource_id: "skill/demo".into(), order: None, version: None }] };
    ProjectPlan { snapshot: initial_agent_lock_snapshot(&f.home, &input).unwrap(), resources: input.resources,
        writes: vec![], skills: vec![ProjectSkillWrite { keep_existing: false, resource_id: Some("skill/demo".into()), path, replace: false }], conflicts: vec![], retained_paths: vec![] }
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
        assert_eq!(lock.outputs[0].hash, source_hash);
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
        if scenario != "stale" { plan.snapshot = initial_agent_lock_snapshot(&f.home, &AgentConfigurationInput { agent_id: "claude".into(), resources: plan.resources.clone() }).unwrap(); }
        assert!(create_initial_agent_lock(&f.home, &InitialAgentLockRequest { agent_id: "claude".into(), plans: vec![plan] }).is_err());
        assert!(read_agent_lock(&f.home, "claude").unwrap().is_none());
    }
    #[cfg(unix)] {
        let f = Fixture::new();
        let plan = initial_skill_plan(&f, "claude");
        let directory = f.home.join(&plan.skills[0].path);
        fs::remove_dir_all(&directory).unwrap();
        std::os::unix::fs::symlink(f.home.join(".ageneat/library/skills/demo"), &directory).unwrap();
        assert!(create_initial_agent_lock(&f.home, &InitialAgentLockRequest { agent_id: "claude".into(), plans: vec![plan] }).is_err());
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
    assert!(create_initial_agent_lock(&f.home, &InitialAgentLockRequest { agent_id: "claude".into(), plans: vec![plan.clone()] }).is_err());
    assert_eq!(fs::read_to_string(f.home.join(".claude/CLAUDE.md")).unwrap(), "Context\n");
    plan.writes[0].bytes = Some(b"Context\n".to_vec());
    create_initial_agent_lock(&f.home, &InitialAgentLockRequest { agent_id: "claude".into(), plans: vec![plan] }).unwrap();
    fs::write(f.home.join(".ageneat/setting.json"), r#"{"initialization":{"status":"done"}}"#).unwrap();
    assert!(create_initial_agent_lock(&f.home, &InitialAgentLockRequest { agent_id: "codex".into(), plans: vec![] }).is_err());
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
            assert_ne!(Some(output.hash.clone()), expected);
            assert_eq!(next.lock.as_ref().unwrap().resources[0].resource_id, "skill/demo");
            if scope == WriteScope::Project {
                assert!(inspect_clear(&f.home, &ProjectClearRequest { path: f.root.to_string_lossy().into_owned(), agent_id: agent.into() }).unwrap().modified_paths.contains(&plan.skills[0].path));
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
                snapshot: snapshot_in(&f.home, &input, scope).unwrap(), resources: input.resources.clone(), skills: vec![], conflicts: vec![], retained_paths: vec![],
                writes: vec![ProjectWrite { path: path.into(), bytes: Some(content("local", "search")), executable: false, owned_keys: vec!["demo".into(), "search".into()], entries: vec![baseline("demo", "demo"), baseline("search", "search")] }],
            };
            let before = fs::metadata(&target).unwrap().modified().unwrap();
            if scope == WriteScope::User {
                assert!(create_initial_agent_lock(&f.home, &InitialAgentLockRequest { agent_id: agent.into(), plans: vec![plan.clone()] }).is_err());
            }
            apply_in(&f.home, &plan, scope).unwrap();
            assert_eq!(fs::metadata(&target).unwrap().modified().unwrap(), before);
            let inspected = inspect_configuration(&f.home, &input.path, agent, scope).unwrap();
            assert!(inspected[0].bytes.is_some());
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
        }
    }
}
