use super::*;
use crate::models::{
    api_key_registry::CreateManualApiKeyRequest,
    project::{AgentLock, ProjectLock},
};
struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let path =
            std::env::temp_dir().join(format!("ageneat-api-config-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&path).unwrap();
        Self(fs::canonicalize(path).unwrap())
    }
    fn request(&self, agent: &str, service: &str) -> Request {
        let entry = super::super::api_key_registry::create_manual_api_key_at_home(
            &self.0,
            &CreateManualApiKeyRequest {
                provider_id: if service.starts_with("deepseek") {
                    "deepseek"
                } else {
                    "kimi"
                }
                .into(),
                service_id: service.into(),
                value: "fixture-secret-not-real".into(),
                ..Default::default()
            },
        )
        .unwrap();
        let roles = if agent == "claude" {
            ["opus", "sonnet", "haiku", "fable", "subagent"]
                .into_iter()
                .map(|r| (r.into(), "fixture-model".into()))
                .collect()
        } else {
            BTreeMap::new()
        };
        Request {
            agent_id: agent.into(),
            scope: "user".into(),
            project_path: None,
            resource_id: format!("apiKey/{}", entry.record_id),
            service_id: service.into(),
            protocol: if agent == "claude" { "anthropicMessages" } else { "openaiResponses" }.into(),
            model: "fixture-model".into(),
            roles,
        }
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
#[test]
fn claude_preserves_unrelated_fields_and_locks_without_exposing_secret() {
    let f = Fixture::new();
    let request = f.request("claude", "deepseek-payg");
    let config = f.0.join(".claude/settings.json");
    private_write(&config, r#"{"permissions":{"allow":["Read"]},"env":{"OTHER":"keep","ANTHROPIC_API_KEY":"old","ANTHROPIC_MODEL":"old-model"},"mcpServers":{"demo":{}}}"#).unwrap();
    let preview = prepare(&f.0, &request).unwrap();
    assert!(!encode(&preview).unwrap().contains("fixture-secret"));
    let result = apply(&f.0, &preview).unwrap();
    assert!(result.changed);
    let value: Value = serde_json::from_str(&read(&config).unwrap().unwrap()).unwrap();
    assert_eq!(value["env"]["OTHER"], "keep");
    assert_eq!(value["permissions"]["allow"][0], "Read");
    assert_eq!(
        value["env"]["ANTHROPIC_AUTH_TOKEN"],
        "fixture-secret-not-real"
    );
    assert!(value["env"].get("ANTHROPIC_API_KEY").is_none());
    assert!(value["env"].get("ANTHROPIC_MODEL").is_none());
    assert_eq!(value["model"], request.model);
    assert_eq!(
        value["env"]["ANTHROPIC_BASE_URL"],
        "https://api.deepseek.com/anthropic"
    );
    let lock = read(&f.0.join(".ageneat/agents/claude/agent-lock.json"))
        .unwrap()
        .unwrap();
    assert!(!lock.contains("fixture-secret"));
    let lock: AgentLock = serde_json::from_str(&lock).unwrap();
    assert_eq!(lock.api_configuration.unwrap(), result.binding);
    let next = prepare(&f.0, &request).unwrap();
    assert!(!next.changed);
    assert!(!apply(&f.0, &next).unwrap().changed);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(config).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
}
#[test]
fn codex_toml_preserves_comments_mcp_and_other_providers() {
    let f = Fixture::new();
    let request = f.request("codex", "kimi-payg-china");
    let config = f.0.join(".codex/config.toml");
    private_write(&config, "# personal preferences\napproval_policy = 'on-request'\n[mcp_servers.demo]\ncommand = 'demo'\n[model_providers.other]\nname = 'Other'\n").unwrap();
    apply(&f.0, &prepare(&f.0, &request).unwrap()).unwrap();
    let text = read(&config).unwrap().unwrap();
    assert!(text.contains("# personal preferences"));
    let value: toml::Value = text.parse().unwrap();
    assert_eq!(value["model_provider"].as_str(), Some("ageneat"));
    assert_eq!(
        value["model_providers"]["ageneat"]["wire_api"].as_str(),
        Some("responses")
    );
    assert_eq!(
        value["model_providers"]["ageneat"]["base_url"].as_str(),
        Some("https://api.moonshot.cn/v1")
    );
    assert_eq!(
        value["model_providers"]["other"]["name"].as_str(),
        Some("Other")
    );
    assert_eq!(
        value["mcp_servers"]["demo"]["command"].as_str(),
        Some("demo")
    );
    assert!(!prepare(&f.0, &request).unwrap().changed);
}
#[test]
fn project_local_configuration_creates_reusable_identity_without_touching_user_config() {
    let f = Fixture::new();
    let mut request = f.request("claude", "deepseek-payg");
    let project = f.0.join("workspace");
    fs::create_dir(&project).unwrap();
    request.scope = "project".into();
    request.project_path = Some(project.to_string_lossy().into());
    let preview = prepare(&f.0, &request).unwrap();
    assert!(!project.join(".ageneat").exists());
    apply(&f.0, &preview).unwrap();
    assert!(project.join(".claude/settings.local.json").exists());
    assert!(!f.0.join(".claude/settings.json").exists());
    let lock: ProjectLock = serde_json::from_str(
        &read(&project.join(".ageneat/claude/project-lock.json"))
            .unwrap()
            .unwrap(),
    )
    .unwrap();
    let identity = super::super::project::identity(&f.0, &project, false)
        .unwrap()
        .unwrap();
    assert_eq!(identity.project_id, lock.project_id);
    assert!(!prepare(&f.0, &request).unwrap().changed);
}
#[test]
fn rejects_stale_preview_and_wrong_service_without_writes() {
    let f = Fixture::new();
    let mut request = f.request("claude", "deepseek-payg");
    let preview = prepare(&f.0, &request).unwrap();
    let config = f.0.join(".claude/settings.json");
    private_write(&config, "{\"external\":true}").unwrap();
    assert!(apply(&f.0, &preview).is_err());
    assert_eq!(read(&config).unwrap().unwrap(), "{\"external\":true}");
    request.service_id = "kimi-payg-china".into();
    assert!(prepare(&f.0, &request).is_err());
    request.agent_id = "codex".into();
    request.scope = "project".into();
    request.project_path = Some(f.0.join("workspace").to_string_lossy().into());
    fs::create_dir(f.0.join("workspace")).unwrap();
    assert!(prepare(&f.0, &request).is_err());
    assert!(!f.0.join("workspace/.codex").exists());
}
#[test]
fn recovery_restores_partial_transaction_and_refuses_external_changes() {
    let f = Fixture::new();
    let request = f.request("claude", "deepseek-payg");
    let ctx = context(&f.0, &request.target()).unwrap();
    let built = build(&f.0, &request).unwrap();
    let journal = Journal {
        target: request.target(),
        changes: built.changes,
    };
    private_write(&ctx.journal, &encode(&journal).unwrap()).unwrap();
    private_write(&ctx.root.join(&ctx.path), &journal.changes[0].after).unwrap();
    assert!(prepare(&f.0, &request).is_err());
    private_write(&ctx.root.join(&ctx.path), "{\"external\":true}").unwrap();
    assert!(recover(&f.0, &request.target()).is_err());
    assert!(ctx.journal.exists());
    private_write(&ctx.root.join(&ctx.path), &journal.changes[0].after).unwrap();
    recover(&f.0, &request.target()).unwrap();
    assert!(!ctx.journal.exists());
    assert!(!ctx.root.join(&ctx.path).exists());
}
#[test]
fn binding_updates_and_typed_lock_roundtrip_preserves_resources() {
    let f = Fixture::new();
    let mut request = f.request("claude", "deepseek-payg");
    apply(&f.0, &prepare(&f.0, &request).unwrap()).unwrap();
    let path = f.0.join(".ageneat/agents/claude/agent-lock.json");
    let mut lock: Value = serde_json::from_str(&read(&path).unwrap().unwrap()).unwrap();
    lock["resources"] = json!([{"resourceId":"skill/example"}]);
    private_write(&path, &encode(&lock).unwrap()).unwrap();
    request.model = "another-model".into();
    apply(&f.0, &prepare(&f.0, &request).unwrap()).unwrap();
    let updated: Value = serde_json::from_str(&read(&path).unwrap().unwrap()).unwrap();
    assert_eq!(updated["resources"], lock["resources"]);
    assert_eq!(updated["apiConfiguration"]["model"], "another-model");
}
#[cfg(unix)]
#[test]
fn symlinked_config_parent_is_rejected() {
    let f = Fixture::new();
    let request = f.request("claude", "deepseek-payg");
    let outside = f.0.join("outside");
    fs::create_dir(&outside).unwrap();
    std::os::unix::fs::symlink(&outside, f.0.join(".claude")).unwrap();
    assert!(prepare(&f.0, &request).is_err());
    assert!(!outside.join("settings.json").exists());
}

#[test]
fn codex_accepts_inline_tables_and_retains_other_provider_fields() {
    let f = Fixture::new();
    let request = f.request("codex", "deepseek-payg");
    let path = f.0.join(".codex/config.toml");
    private_write(&path, "model_providers = { ageneat = { name = 'Old', env_key = 'OLD_KEY', request_max_retries = 3 }, other = { name = 'Other' } }\n").unwrap();
    apply(&f.0, &prepare(&f.0, &request).unwrap()).unwrap();
    let value: toml::Value = read(&path).unwrap().unwrap().parse().unwrap();
    assert!(value["model_providers"]["ageneat"].get("env_key").is_none());
    assert_eq!(
        value["model_providers"]["ageneat"]["request_max_retries"].as_integer(),
        Some(3)
    );
    assert_eq!(
        value["model_providers"]["other"]["name"].as_str(),
        Some("Other")
    );
}

#[test]
fn deleted_key_reference_never_attaches_to_replacement() {
    let f = Fixture::new();
    let request = f.request("claude", "deepseek-payg");
    let preview = prepare(&f.0, &request).unwrap();
    super::super::api_key_registry::remove_api_key_at_home(
        &f.0,
        request.resource_id.strip_prefix("apiKey/").unwrap(),
    )
    .unwrap();
    let replacement = f.request("claude", "deepseek-payg");
    assert_ne!(request.resource_id, replacement.resource_id);
    assert!(apply(&f.0, &preview).is_err());
    assert!(!f.0.join(".claude/settings.json").exists());
}

#[test]
fn protocol_priority_and_no_common_protocol() {
    let rules = Integration { agent_id: "test".into(), supported_protocols: vec!["openaiResponses".into(), "openaiChat".into()], services: BTreeMap::new() };
    let service = json!({"endpoints":{"openaiChat":{"baseUrl":"https://example.com"}}});
    assert_eq!(select_model_protocol(&rules, &service, &json!({}), &[]).unwrap(), "openaiChat");
    let service = json!({"endpoints":{"openaiResponses":{"baseUrl":"https://example.com"},"openaiChat":{"baseUrl":"https://example.com"}}});
    assert_eq!(select_model_protocol(&rules, &service, &json!({}), &[]).unwrap(), "openaiResponses");
    assert!(select_model_protocol(&rules, &json!({"endpoints":{}}), &json!({}), &[]).is_err());
}

#[test]
fn rejects_forged_protocol_and_records_selected_protocol() {
    let f = Fixture::new();
    let mut request = f.request("claude", "deepseek-payg");
    request.protocol = "openaiResponses".into();
    assert!(prepare(&f.0, &request).is_err());
    assert!(!f.0.join(".claude/settings.json").exists());
    request.protocol = "anthropicMessages".into();
    let preview = prepare(&f.0, &request).unwrap();
    assert_eq!(preview.request.protocol, "anthropicMessages");
    let result = apply(&f.0, &preview).unwrap();
    assert_eq!(result.binding.protocol, "anthropicMessages");
    let lock: Value = serde_json::from_str(&fs::read_to_string(f.0.join(".ageneat/agents/claude/agent-lock.json")).unwrap()).unwrap();
    assert_eq!(lock["apiConfiguration"]["protocol"], "anthropicMessages");
}


#[test]
fn model_exceptions_are_service_specific_and_include_roles() {
    let rules = Integration { agent_id: "test".into(), supported_protocols: vec!["openaiResponses".into(), "openaiChat".into()], services: BTreeMap::new() };
    let service = json!({"id":"service", "providerId":"provider", "endpoints":{"openaiResponses":{"baseUrl":"https://example.com"},"openaiChat":{"baseUrl":"https://example.com"}}});
    let catalog = json!({"providers":{"provider":{"models":{
        "restricted":{"protocolOverrides":{"service":{"supportedProtocols":["openaiChat"]}}},
        "otherService":{"protocolOverrides":{"other":{"supportedProtocols":[]}}}
    }}}});
    assert_eq!(select_model_protocol(&rules, &service, &catalog, &["unknown"]).unwrap(), "openaiResponses");
    assert_eq!(select_model_protocol(&rules, &service, &catalog, &["otherService"]).unwrap(), "openaiResponses");
    assert_eq!(select_model_protocol(&rules, &service, &catalog, &["unknown", "restricted"]).unwrap(), "openaiChat");
    let responses_only = json!({"id":"service","providerId":"provider","endpoints":{"openaiResponses":{"baseUrl":"https://example.com"}}});
    assert!(select_model_protocol(&rules, &responses_only, &catalog, &["restricted"]).is_err());
}
