use super::*;
use serde_json::json;

static FIXTURE_SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "ageneat-library-{}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos(),
            FIXTURE_SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        fs::create_dir_all(path.join(".ageneat/library")).unwrap();
        Self(path)
    }
    fn write(&self, path: &str, contents: &str) {
        let path = self.0.join(".ageneat/library").join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }
    fn registry(&self, entries: Value) {
        self.write("registry.json", &json!({ "entries": entries }).to_string());
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn discovers_library_resources_without_native_agent_directories() {
    let fixture = Fixture::new();
    fixture.write(
        "instructions/project/example.md",
        "---\nresourceId: instruction/example\ntype: instruction\ntags: [review, project]\n---\n# Hello\n",
    );
    fixture.write("plugins/claude/example/resource-meta.json", &json!({"resourceId":"plugin/claude/example","type":"plugin","description":"Plugin description","tags":["review"],"spec":{"secret":"not exposed"}}).to_string());
    fixture.registry(json!({
        "instruction/example": {"type":"instruction","path":"instructions/project/example.md","status":"active"},
        "plugin/claude/example": {"type":"plugin","path":"plugins/claude/example","status":"active"}
    }));
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert_eq!(catalog.resources.len(), 2);
    assert_eq!(catalog.unavailable_count, 0);
    assert_eq!(catalog.resources[0].tags, ["project", "review"]);
    assert_eq!(
        catalog.resources[0].estimated_tokens,
        estimate_text_tokens(b"# Hello\n")
    );
    assert_eq!(catalog.resources[1].description, "Plugin description");
    assert!(!serde_json::to_string(&catalog)
        .unwrap()
        .contains("not exposed"));
    assert!(!fixture.0.join(".claude").exists());
}

#[test]
fn ignores_missing_and_malformed_obsolete_registry() {
    let fixture = Fixture::new();
    assert!(read_library_at_home(&fixture.0)
        .unwrap()
        .resources
        .is_empty());
    fixture.write("registry.json", "{broken");
    assert!(read_library_at_home(&fixture.0).unwrap().resources.is_empty());
}

#[test]
fn ignores_obsolete_entries_and_rejects_skill_without_entrypoint() {
    let fixture = Fixture::new();
    fixture.registry(json!({
        "instruction/escape": {"type":"instruction","path":"instructions/../../outside.md","status":"active"},
        "instruction/missing": {"type":"instruction","path":"instructions/missing.md","status":"active"},
        "instruction/archived": {"type":"instruction","path":"instructions/archived.md","status":"archived"},
        "skill/mismatch": {"type":"skill","path":"skills/mismatch","status":"active"}
    }));
    fixture.write(
        "skills/mismatch/resource-meta.json",
        "{\"resourceId\":\"skill/other\",\"type\":\"skill\"}",
    );
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert!(catalog.resources.is_empty());
    assert_eq!(catalog.unavailable_count, 1);
}

#[cfg(unix)]
#[test]
fn ignores_obsolete_registry_link_and_rejects_resource_ancestor_links() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new();
    fixture.write("real.json", "{\"entries\":{}}");
    symlink(
        "real.json",
        fixture.0.join(".ageneat/library/registry.json"),
    )
    .unwrap();
    assert!(read_library_at_home(&fixture.0).unwrap().resources.is_empty());
    fs::remove_file(fixture.0.join(".ageneat/library/registry.json")).unwrap();
    fixture.write("actual/example.md", "# Hidden");
    symlink("actual", fixture.0.join(".ageneat/library/instructions")).unwrap();
    fixture.registry(json!({"instruction/example":{"type":"instruction","path":"instructions/example.md","status":"active"}}));
    assert_eq!(read_library_at_home(&fixture.0).unwrap_err().code, "pathOutOfBounds");
}

#[test]
fn supports_block_tags_and_crlf_without_reading_body_as_metadata() {
    let (frontmatter, body) = split_frontmatter(
        "---\r\ntags:\r\n  - review\r\n  - 'design'\r\n---\r\ntags: [ignored]\r\n",
    );
    assert_eq!(frontmatter_tags(frontmatter), ["review", "design"]);
    assert_eq!(body, "tags: [ignored]\r\n");
}

#[test]
fn refuses_oversized_files_and_exhausted_read_budget() {
    let fixture = Fixture::new();
    fixture.write(
        "instructions/oversized.md",
        &"x".repeat(MAX_TEXT_FILE_BYTES as usize + 1),
    );
    assert_eq!(read_library_at_home(&fixture.0).unwrap().unavailable_count, 1);
    fixture.write("small.md", "1234");
    assert!(read_text(&fixture.0.join(".ageneat/library/small.md"), &mut 3).is_err());
}

#[test]
fn reads_skill_tags_and_mcp_metadata_without_returning_connection_details() {
    let fixture = Fixture::new();
    fixture.write(
        "skills/review/resource-meta.json",
        &json!({"resourceId":"skill/review","type":"skill","tags":["review"],"metrics":{"skillTotalBytes":100,"preloadBytes":20,"fullLoadBytes":80,"extraFileCount":2}}).to_string(),
    );
    fixture.write(
        "skills/review/SKILL.md",
        "---\ntags: [review, code]\n---\n# Skill",
    );
    fixture.write("mcp/example/resource-meta.json", &json!({"resourceId":"mcp/example","type":"mcp","description":"Example MCP","spec":{"connection":{"token":"secret-value"}}}).to_string());
    fixture.registry(json!({
        "skill/review":{"type":"skill","path":"skills/review","status":"active"},
        "mcp/example":{"type":"mcp","path":"mcp/example","status":"active"}
    }));
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert_eq!(catalog.resources.len(), 2);
    assert_eq!(
        catalog
            .resources
            .iter()
            .find(|resource| resource.kind == "skill")
            .unwrap()
            .tags,
        ["review"]
    );
    assert_eq!(
        catalog
            .resources
            .iter()
            .find(|resource| resource.kind == "skill")
            .and_then(|resource| resource.skill_metrics.as_ref())
            .expect("Skill 应返回元数据统计")
            .extra_file_count,
        2
    );
    assert!(!serde_json::to_string(&catalog)
        .unwrap()
        .contains("secret-value"));
}

#[test]
fn rejects_instruction_identity_mismatch() {
    let fixture = Fixture::new();
    fixture.write(
        "instructions/example.md",
        "---\nresourceId: instruction/other\ntype: skill\n---\n# Example",
    );
    fixture.registry(json!({"instruction/example":{"type":"instruction","path":"instructions/example.md","status":"active"}}));
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert!(catalog.resources.is_empty());
    assert_eq!(catalog.unavailable_count, 1);
}

#[test]
fn discovers_moved_resources_and_rejects_duplicate_identity_for_writes() {
    let fixture = Fixture::new();
    fixture.write("skills/design/demo/resource-meta.json", r#"{"resourceId":"skill/demo","type":"skill"}"#);
    fixture.write("skills/design/demo/SKILL.md", "# Demo");
    let inventory = discover_library(&fixture.0).unwrap();
    assert_eq!(inventory.path("skill/demo").unwrap(), Some("skills/design/demo"));
    assert_eq!(inventory.catalog.resources.len(), 1);
    assert!(!fixture.0.join(".ageneat/library/registry.json").exists());
    fixture.write("skills/duplicate/resource-meta.json", r#"{"resourceId":"skill/demo","type":"skill"}"#);
    fixture.write("skills/duplicate/SKILL.md", "# Duplicate");
    let inventory = discover_library(&fixture.0).unwrap();
    assert!(inventory.catalog.resources.is_empty());
    assert_eq!(inventory.catalog.unavailable_count, 2);
    assert!(inventory.path("skill/demo").is_err());
}

#[test]
fn skips_staging_and_blocks_identified_invalid_resources() {
    let fixture = Fixture::new();
    fixture.write("skills/.pending/demo/resource-meta.json", r#"{"resourceId":"skill/pending","type":"skill"}"#);
    fixture.write("skills/.pending/demo/SKILL.md", "# Pending");
    fixture.write("skills/broken/resource-meta.json", r#"{"resourceId":"skill/broken","type":"skill"}"#);
    fixture.write("mcp/unpublished/catalog.json", "{}");
    let inventory = discover_library(&fixture.0).unwrap();
    assert!(inventory.catalog.resources.is_empty());
    assert!(inventory.path("skill/pending").unwrap().is_none());
    assert!(inventory.path("mcp/unpublished").unwrap().is_none());
    assert!(inventory.path("skill/broken").is_err());
    assert_eq!(inventory.catalog.unavailable_count, 1);
}

#[cfg(unix)]
#[test]
fn metadata_symlinks_are_not_followed() {
    let fixture = Fixture::new();
    fixture.write("outside.json", r#"{"resourceId":"skill/demo","type":"skill"}"#);
    fixture.write("skills/demo/SKILL.md", "# Demo");
    std::os::unix::fs::symlink("../../outside.json", fixture.0.join(".ageneat/library/skills/demo/resource-meta.json")).unwrap();
    let inventory = discover_library(&fixture.0).unwrap();
    assert!(inventory.catalog.resources.is_empty());
    assert_eq!(inventory.catalog.unavailable_count, 1);
}

#[test]
fn skill_display_reads_native_description_and_text_metrics_without_rewriting_metadata() {
    let fixture = Fixture::new();
    let metadata = json!({"resourceId":"skill/demo","type":"skill","name":"demo","description":"stale","metrics":{"skillTotalBytes":999,"preloadBytes":1,"fullLoadBytes":1,"extraFileCount":2}}).to_string();
    fixture.write("skills/demo/resource-meta.json", &metadata);
    for (text, description, preload) in [
        ("---\nname: native-name\ndescription: Updated description\n---\nBody", "Updated description", "native-name\nUpdated description"),
        ("---\nname: native-name\n---\nBody", "", "native-name"),
        ("# No frontmatter", "", "demo"),
        ("---\nname: native-name\ndescription: |\n  multiline\n---\n", "multiline", "native-name\nmultiline"),
    ] {
        fixture.write("skills/demo/SKILL.md", text);
        let resource = read_resource(&fixture.0, "skill/demo", &json!({"type":"skill","path":"skills/demo"}), &mut (MAX_TEXT_FILE_BYTES * 2)).unwrap();
        assert_eq!(resource.description, description);
        assert_eq!(resource.name, "demo");
        let metrics = resource.skill_metrics.unwrap();
        assert_eq!(metrics.preload_bytes, preload.len() as u64);
        assert_eq!(metrics.full_load_bytes, text.len() as u64);
        assert_eq!(metrics.skill_total_bytes, 999);
        assert_eq!(metrics.extra_file_count, 2);
        assert_eq!(fs::read_to_string(fixture.0.join(".ageneat/library/skills/demo/resource-meta.json")).unwrap(), metadata);
    }
}

#[test]
fn reports_resource_identity_and_safe_reason_for_unknown_preset_field() {
    let fixture = Fixture::new();
    fixture.write("presets/1234.json", &json!({
        "resourceId": "preset/1234", "type": "preset", "name": "General-1",
        "agentId": "all", "resources": [], "description": "private-note-value"
    }).to_string());
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert_eq!(catalog.unavailable_count, 1);
    let issue = &catalog.issues[0];
    assert_eq!(issue.kind, "preset");
    assert_eq!(issue.name, "General-1");
    assert_eq!(issue.path, "~/.ageneat/library/presets/1234.json");
    assert_eq!(issue.reason, "unknownField");
    assert_eq!(issue.field.as_deref(), Some("description"));
    assert!(!serde_json::to_string(issue).unwrap().contains("private-note-value"));
}

#[test]
fn reports_missing_skill_file_without_hiding_other_resources() {
    let fixture = Fixture::new();
    fixture.write("skills/missing/resource-meta.json", &json!({
        "resourceId": "skill/missing", "type": "skill", "name": "Missing skill"
    }).to_string());
    fixture.write("mcp/valid/resource-meta.json", &json!({
        "resourceId": "mcp/valid", "type": "mcp", "name": "Valid MCP"
    }).to_string());
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert_eq!(catalog.resources.len(), 1);
    assert_eq!(catalog.issues[0].reason, "missingFile");
    assert_eq!(catalog.issues[0].name, "Missing skill");
}
