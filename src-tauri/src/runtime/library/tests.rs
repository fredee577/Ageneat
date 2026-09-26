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
fn reads_registered_library_resources_without_native_agent_directories() {
    let fixture = Fixture::new();
    fixture.write(
        "instructions/project/example.md",
        "---\ntags: [review, project]\n---\n# Hello\n",
    );
    fixture.write("plugins/claude-cli/example/resource-meta.json", &json!({"resourceId":"plugin/claude-cli/example","type":"plugin","description":"Plugin description","tags":["review"],"spec":{"secret":"not exposed"}}).to_string());
    fixture.registry(json!({
        "instruction/example": {"type":"instruction","path":"instructions/project/example.md","status":"active"},
        "plugin/claude-cli/example": {"type":"plugin","path":"plugins/claude-cli/example","status":"active"}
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
fn missing_registry_is_empty_but_malformed_registry_is_an_error() {
    let fixture = Fixture::new();
    assert!(read_library_at_home(&fixture.0)
        .unwrap()
        .resources
        .is_empty());
    fixture.write("registry.json", "{broken");
    assert!(read_library_at_home(&fixture.0).is_err());
}

#[test]
fn invalid_missing_archived_and_out_of_bounds_entries_are_not_selectable() {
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
    assert_eq!(catalog.unavailable_count, 3);
}

#[cfg(unix)]
#[test]
fn rejects_symlinks_in_registry_and_resource_ancestors() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new();
    fixture.write("real.json", "{\"entries\":{}}");
    symlink(
        "real.json",
        fixture.0.join(".ageneat/library/registry.json"),
    )
    .unwrap();
    assert_eq!(
        read_library_at_home(&fixture.0).unwrap_err().code,
        "pathOutOfBounds"
    );
    fs::remove_file(fixture.0.join(".ageneat/library/registry.json")).unwrap();
    fixture.write("actual/example.md", "# Hidden");
    symlink("actual", fixture.0.join(".ageneat/library/instructions")).unwrap();
    fixture.registry(json!({"instruction/example":{"type":"instruction","path":"instructions/example.md","status":"active"}}));
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert_eq!(catalog.unavailable_count, 1);
    assert!(catalog.resources.is_empty());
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
        "registry.json",
        &"x".repeat(MAX_TEXT_FILE_BYTES as usize + 1),
    );
    assert!(read_library_at_home(&fixture.0).is_err());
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
        ["code", "review"]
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
        "---\nresourceId: instruction/other\ntype: instruction\n---\n# Example",
    );
    fixture.registry(json!({"instruction/example":{"type":"instruction","path":"instructions/example.md","status":"active"}}));
    let catalog = read_library_at_home(&fixture.0).unwrap();
    assert!(catalog.resources.is_empty());
    assert_eq!(catalog.unavailable_count, 1);
}
