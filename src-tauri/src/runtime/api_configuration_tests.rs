use super::*;

#[test]
fn journal_path_is_a_portable_directory_and_supports_round_trip() {
    let f = Fixture::new();
    let target = Target { agent_id: "claude".into(), scope: "user".into(), project_path: None };
    let context = context(&f.0, &target).unwrap();
    let parent = context.journal.parent().unwrap();
    assert!(!parent.file_name().unwrap().to_string_lossy().contains(':'));
    fs::create_dir_all(parent).unwrap();
    private_write(&context.journal, "{}").unwrap();
    assert_eq!(fs::read(&context.journal).unwrap(), b"{}");
}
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
                provider_id: super::super::api_provider::service(service).unwrap().provider_id,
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
            model: if agent == "codex" { if service.starts_with("kimi") { "kimi-k3.1-pro" } else { "deepseek-flash" } } else { "fixture-model" }.into(),
            catalog_models: None,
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
    assert!(value.get("model").is_none());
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
fn codex_direct_key_removes_stale_route_options_and_preserves_login() {
    let f = Fixture::new();
    let request = f.request("codex", "deepseek-payg");
    let config = f.0.join(".codex/config.toml");
    let auth = f.0.join(".codex/auth.json");
    let login = r#"{"auth_mode":"chatgpt","tokens":{"access_token":"fixture-login"}}"#;
    private_write(&auth, login).unwrap();
    private_write(&config, "[model_providers.ageneat]\nquery_params = { api_key = 'old-key' }\nmodel_catalog_url = 'https://old.example/models'\nenv_key = 'OLD_KEY'\nrequires_openai_auth = true\n").unwrap();
    apply(&f.0, &prepare(&f.0, &request).unwrap()).unwrap();
    let value: toml::Value = read(&config).unwrap().unwrap().parse().unwrap();
    let provider = &value["model_providers"]["ageneat"];
    assert_eq!(provider["wire_api"].as_str(), Some("responses"));
    assert_eq!(provider["requires_openai_auth"].as_bool(), Some(false));
    assert_eq!(provider["experimental_bearer_token"].as_str(), Some("fixture-secret-not-real"));
    for key in ["query_params", "model_catalog_url", "env_key"] {
        assert!(provider.get(key).is_none());
    }
    assert_eq!(read(&auth).unwrap().as_deref(), Some(login));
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
    let rules = Integration { project: ProjectApiSupport { supports_auth_override: false }, agent_id: "test".into(), supported_auth_modes: vec![], supported_protocols: vec!["openaiResponses".into(), "openaiChat".into()], services: BTreeMap::new() };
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
    let rules = Integration { project: ProjectApiSupport { supports_auth_override: false }, agent_id: "test".into(), supported_auth_modes: vec![], supported_protocols: vec!["openaiResponses".into(), "openaiChat".into()], services: BTreeMap::new() };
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

#[test]
fn context_suffix_only_changes_native_models_and_preserves_raw_bindings() {
    let f = Fixture::new();
    let mut request = f.request("claude", "deepseek-payg");
    request.model = "deepseek-flash".into();
    request.roles.insert("opus".into(), "deepseek-v4-pro".into());
    request.roles.insert("sonnet".into(), "deepseek-flash".into());
    let preview = prepare(&f.0, &request).unwrap();
    assert_eq!(preview.request.model, "deepseek-flash");
    let result = apply(&f.0, &preview).unwrap();
    assert_eq!(result.binding.model, "deepseek-flash");
    let value: Value = serde_json::from_str(&read(&f.0.join(".claude/settings.json")).unwrap().unwrap()).unwrap();
    assert!(value.get("model").is_none());
    assert_eq!(value["env"]["ANTHROPIC_DEFAULT_OPUS_MODEL"], "deepseek-v4-pro[1m]");
    assert_eq!(value["env"]["ANTHROPIC_DEFAULT_SONNET_MODEL"], "deepseek-flash[1m]");
    assert_eq!(value["env"]["ANTHROPIC_DEFAULT_HAIKU_MODEL"], "fixture-model");
    assert!(!prepare(&f.0, &request).unwrap().changed);

    let catalog: Value = serde_json::from_str(include_str!("../../../src/domain/providers/model-catalog.json")).unwrap();
    let rule = ModelContextSuffix { min_tokens: 1_000_000, suffix: "[1m]".into() };
    assert_eq!(native_model_id("kimi-k2.6", "kimi", &catalog, Some(&rule)), "kimi-k2.6");
    assert_eq!(native_model_id("deepseek-flash[1m]", "deepseek", &catalog, Some(&rule)), "deepseek-flash[1m]");
    assert_eq!(native_model_id("deepseek-flash", "deepseek", &catalog, None), "deepseek-flash");
    assert_eq!(native_model_id("unknown", "deepseek", &catalog, Some(&rule)), "unknown");
}

#[test]
fn model_catalog_contains_only_selected_models_and_binds_preview_to_existing_file() {
    let f = Fixture::new();
    let mut request = f.request("codex", "deepseek-payg");
    request.catalog_models = Some(vec!["deepseek-flash".into()]);
    let preview = prepare(&f.0, &request).unwrap();
    assert!(!f.0.join(".codex/config.toml").exists());
    apply(&f.0, &preview).unwrap();
    let native: toml::Value = read(&f.0.join(".codex/config.toml")).unwrap().unwrap().parse().unwrap();
    let path = PathBuf::from(native["model_catalog_json"].as_str().unwrap());
    assert!(path.starts_with(f.0.join(".ageneat/agents/codex")));
    assert!(path.file_name().unwrap().to_str().unwrap().starts_with("forcodex-"));
    let catalog: Value = serde_json::from_str(&read(&path).unwrap().unwrap()).unwrap();
    assert_eq!(catalog["models"].as_array().unwrap().len(), 1);
    assert_eq!(catalog["models"][0]["slug"], "deepseek-flash");
    assert_eq!(catalog["models"][0]["context_window"], 1048576);
    assert_eq!(catalog["models"][0]["supported_reasoning_levels"][2]["effort"], "max");
    assert!(!read(&path).unwrap().unwrap().contains("fixture-secret"));
    let stale = prepare(&f.0, &request).unwrap();
    private_write(&path, "{}").unwrap();
    assert!(apply(&f.0, &stale).is_err());
    request.catalog_models = Some(vec!["deepseek-v4-pro".into()]);
    assert!(prepare(&f.0, &request).is_err());
    request.catalog_models = Some(vec!["deepseek-flash".into(), "unknown".into()]);
    assert!(prepare(&f.0, &request).is_err());
}

#[cfg(unix)]
#[test]
fn model_catalog_rejects_symlinks_without_writing_native_config() {
    let f = Fixture::new();
    let request = f.request("codex", "deepseek-payg");
    let ctx = context(&f.0, &request.target()).unwrap();
    let path = f.0.join(catalog_path("codex", request.resource_id.strip_prefix("apiKey/").unwrap(), ctx.rules.model_catalog.as_ref().unwrap()).unwrap());
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let outside = f.0.join("outside.json");
    private_write(&outside, "keep").unwrap();
    std::os::unix::fs::symlink(&outside, &path).unwrap();
    assert!(prepare(&f.0, &request).is_err());
    assert!(!f.0.join(".codex/config.toml").exists());
    assert_eq!(fs::read_to_string(outside).unwrap(), "keep");
}

#[test]
fn fetched_provider_models_write_without_fabricated_catalog() {
    let catalog: Value = serde_json::from_str(include_str!("../../../src/domain/providers/provider-catalog.json")).unwrap();
    for service in catalog["services"].as_array().unwrap().iter().filter(|s| !["kimi", "deepseek"].contains(&s["providerId"].as_str().unwrap())) {
      for (agent, protocol) in [("codex", "openaiResponses"), ("claude", "anthropicMessages")] {
        let Some(endpoint) = service["endpoints"][protocol]["baseUrl"].as_str() else { continue; };
        let f = Fixture::new();
        let mut request = f.request(agent, service["id"].as_str().unwrap());
        request.model = "fetched-or-entered-model".into();
        let preview = prepare(&f.0, &request).unwrap();
        apply(&f.0, &preview).unwrap();
        let path = if agent == "codex" { ".codex/config.toml" } else { ".claude/settings.json" };
        let text = read(&f.0.join(path)).unwrap().unwrap();
        assert!(text.contains(endpoint));
        assert!(!text.contains("model_catalog_json"));
        assert!(text.contains("fixture-secret-not-real"));
        assert!(!prepare(&f.0, &request).unwrap().changed);
    }
    }
    let f = Fixture::new();
    assert!(prepare(&f.0, &f.request("codex", "google-payg")).is_err());
    assert!(prepare(&f.0, &f.request("claude", "openai-payg")).is_err());
}
