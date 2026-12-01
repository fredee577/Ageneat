# API providers, models, and Agent configuration

English | [简体中文](../cn/api-providers-and-models.md)

Services declare endpoints. Models record verified capabilities. Integrations select protocols and defaults. Adapters define native writes.

Quick links: [Layers](#layers) · [Defaults](#default-models-and-protocol-selection) · [Model fetching](#dynamic-model-fetching) · [Applying configuration](#applying-configuration) · [Recovery](#recovery-and-entry-points)

## Layers

```text
Provider
├── Service: plan and region
│   ├── Protocols, endpoints, and model-list endpoint
│   └── API Key: saved service credentials
└── Model: identity, capabilities, parameters, and sources

Agent Integration
└── Authentication support, protocol priority, default models, and role mappings
    ↓
Agent Adapter
└── Native paths, fields, constants, and cleanup rules
    ↓
Apply configuration
└── Selected Key, Service, models, and roles → preview → validate → write
```

| Layer | Meaning | Does not imply |
| --- | --- | --- |
| Provider | Brand | A particular plan or region |
| Service | A specific entry point under a brand | Credentials work across entry points |
| Model | Verified information about a model ID | The account has access |
| API Key | Credentials linked to a Service | Saving or fetching successfully proves inference works |
| Integration | Agent capabilities and defaults | Current login or effective runtime state |
| Saved configuration | Selected models and credential references | Running sessions have switched |
| In use | Managed native fields match the last applied result | Verified balance, login, or environment overrides |

## File responsibilities

| File | Question answered | Contents |
| --- | --- | --- |
| `src/domain/providers/provider-catalog.json` | Which service? Where are requests sent? | Provider brands; Service plans, regions, platform URLs, protocol endpoints, and model-list endpoints |
| `src/domain/providers/model-category-rules.json` | Which capabilities can this category describe? | Allowed inputs, outputs, capabilities, and parameter names |
| `src/domain/providers/model-catalog.json` | What is confirmed for this model? | Capabilities, parameters, sources, and protocol exceptions by Provider and model ID |
| `src/domain/providers/integrations/<agent>.json` | Which authentication, protocols, and models does this Agent support? | Authentication modes, project overrides, protocol priority, and Service defaults and role mappings |
| `src/adapters/agent-boundaries.json` → `apiConfiguration` | Which files and fields are written? | User/project paths, formats, and protocol-specific fields, constants, and cleanup fields |

**Provider identifies the brand. Service identifies a plan and region entry point under that brand.** A Provider can have multiple Services. Model information belongs to the Provider to avoid duplication across Services.

## Authentication and scope

`supportedAuthModes` declares `officialLogin` and `apiKey`.
Official mode neither signs in for the user nor checks subscription validity.

| Agent | User target | Project override |
| --- | --- | --- |
| Claude | `~/.claude/settings.json` | Supported; writes `.claude/settings.local.json` |
| Codex | `~/.codex/config.toml` | Unsupported; inherits user settings |

`project.supportsAuthOverride` means independent project API Key support, not independent official login.
Unsupported project requests return unsupported; they must not fall back to user-level writes.

## Model information

- Store information by Provider and model ID, without repeating it per Service.
- Categories define allowed values. Models specify only confirmed capabilities and parameters.
- Missing values mean unknown, not unsupported, and must not block writes.
- Record input token limits separately from total context. Do not infer capabilities from names, versions, or release dates.
- Parameters are for display, not automatic Agent configuration, except explicitly declared Adapter conversions.
- Do not maintain a complete historical model list, `jsonOutput`, `jsonSchemaOutput`, or `protocolCapabilities`.
- Only the Language category is currently active. Other categories have no connected functionality.

### Reasoning information

Use `capabilityOptions.reasoning` with `capabilities.reasoning`.

| Field | Meaning |
| --- | --- |
| `effortLevels` | Confirmed effort levels |
| `defaultEffort` | Default effort; must be an allowed value |
| `canDisable` | Whether reasoning can be turned off |
| `defaultEnabled` | Whether reasoning is enabled when unspecified |

For always-reasoning models, use `canDisable: false` without repeating `defaultEnabled`.
Enabling reasoning is different from effort. Output limits are different from reasoning budgets. Do not conflate models from different Services.
See `model-catalog.json` for details and official sources.

## Default models and protocol selection

Integrations declare default models, role mappings, and optional model catalogs per Service.
These are Ageneat presets, not promises of equivalent capabilities or account access.
Users can select fetched models or enter a Model ID when no list endpoint exists.

Intersect Service protocols, Agent protocols, and main/role model exceptions, then choose by Agent priority.
`protocolOverrides[serviceId].supportedProtocols` can only narrow the Service's protocols.
Reject Apply if there is no intersection or the Adapter has no write rules. Do not convert protocols.
TypeScript and Rust independently validate the same rules.

## Dynamic model fetching

Request only compile-time-declared URLs and headers. Reject redirects and return classified errors only.
Connection timeout: 8 seconds. Request timeout: 20 seconds.
Limits: 1 MiB per page, 20 pages, and 2,000 models.
Prefer API-returned information; supplement it with local Kimi / DeepSeek data.

### Endpoint declarations and support

- `modelsUrl`: full model-list URL. If absent, do not offer Fetch; use manual Model ID entry in Agent configuration.
- `modelListFormat`: OpenAI `data[]` by default. `anthropic` uses cursors, `google` uses page tokens, and `dashscope` uses `output.models` and page numbers.
- `modelListAuth`: Bearer by default. `apiKey` uses `x-api-key`; `googleKey` uses `x-goog-api-key`.
- `modelListHeaders`: fixed protocol headers declared at compile time. Reject user-supplied URLs and headers.
- `modelDetailsUrl`: optional supplementary endpoint, currently used for xAI. A supplementary failure does not discard the main list.
- `ApiModel.metadata`: normalized API-returned information. Store input limits separately from total context.
- Integration Service `supportsModelCatalog: false`: do not generate a Codex catalog that depends on static capability data; remove the old catalog reference when switching. Select fetched IDs or enter them manually without maintaining full model history.

New services support pay-as-you-go only. Select China/global credentials separately:

| Provider | Model fetching | Claude | Codex |
| --- | --- | --- | --- |
| OpenAI | `/v1/models` | — | Responses |
| Anthropic | `/v1/models`, with pagination and native capabilities | Messages | — |
| Google | Gemini Developer API, with pagination and native parameters | — | — |
| xAI | `/v1/models`, supplemented by `/v1/language-models` | — | Responses |
| Zhipu / Z.ai | No confirmed public list contract; enter IDs manually | Messages | Responses |
| MiniMax | `/v1/models` | Messages | Responses |
| Qwen | `/api/v1/models`, querying only Qwen text-generation models | Messages | Responses |

Google supports saving keys and fetching models, but Apply is blocked when Agent protocols do not intersect. Qwen uses the still-supported shared domain with the native model path and requires no workspace ID; it has not been verified with a real key. Existing Kimi Coding configuration is unchanged.

- Sources, checked 2026-11-29: [OpenAI](https://developers.openai.com/api/reference/resources/models/methods/list), [Anthropic](https://platform.claude.com/docs/en/api/models/list), [Google](https://aistudio.google.com/api-reference/models/list-models), [xAI](https://docs.x.ai/developers/rest-api-reference/inference/models), [Zhipu](https://docs.bigmodel.cn/cn/coding-plan/notice/api-key-management), [Z.ai](https://docs.z.ai/devpack/notice/api-key-management), [MiniMax](https://platform.minimax.cn/docs/api-reference/models/openai/list-models), [Qwen](https://help.aliyun.com/zh/model-studio/list-models).

These rule files never store user keys.

## API Key storage

Each record links to `serviceId` and contains a name, note, and key. Re-adding the same key for the same service reuses the record.
New records use UUIDs, never reused after deletion. See [resource-text.ts](../../src/domain/resource-text.ts) for name and note limits.
Keys are stored as plaintext in Registry. Masking affects display only. See [Storage and safety](storage-and-safety.md) for permissions and logging boundaries.

## Applying configuration

1. prepare reads Service, models, roles, native configuration, and Lock to build a baseline.
2. Preview fields to remove and write. The preview may contain plaintext keys and is used only in the current Modal.
3. After Confirm, recompute and verify credentials, actions, file baselines, and Lock. Reject stale previews.
4. Merge JSON by field. Preserve unrelated TOML fields and comments. Remove only declared conflicting fields.
5. Rust reads the key and executes the transaction. Clean journals on success; recover failures under transaction rules.

Cancel writes nothing. No-change operations write nothing. Success means files were written; it does not verify inference.
Do not change system environment variables, shell configuration, official authentication files, or Keychain. Do not restart Agents automatically.

## Lock records

User writes are recorded in `agent-lock.json`; project writes use a separate `apiConfiguration` field in `project-lock.json`:

- `resourceId`: reference to an API Key Registry record.
- `serviceId`: service identity; Provider can be derived from the catalog.
- `protocol`: the selected native protocol.
- `model`, `roles`: applied model and role mapping.
- `targetPath`, `managedFields`: target file and managed field scope.

Keep one current binding per Agent and scope; applying another replaces it. Lock stores no keys, configuration content, or subscription login data. API configuration does not enter Skill/MCP resource states or Modified handling. Ordinary resource Apply and lock serialization preserve this field. Explicitly clearing all management records retains existing semantics.

New API Key records use UUIDs that are never reused. Deleting a Library API Key does not remove the key already written to native configuration. Existing bindings may reference deleted records; subsequent writes require a valid Library record.

## User-level slots

- Claude and Codex MODEL sections support official mode and up to three API slots. Integration `supportedAuthModes` declares official mode; no subscription or login checks are performed.
- Apply when adding or editing a slot writes native configuration, the API binding, and the slot record together. Settings can replace a slot's Provider/Key without adding a slot.
- Slots live in `~/.ageneat/agents/<agent>/api-configurations.json`. They store resource references, model mappings, display names, and managed-field summaries, never plaintext keys. The current third-party binding remains in agent-lock `apiConfiguration`.
- Read actual configuration once on entering Overview and compare only semantic summaries of managed fields. Do not scan other resources or fetch models. External mismatches clear In use but keep slots. The first read does not infer an active slot.
- In use means user configuration matches the last successful Apply. It does not prove login, balance, or switching of existing sessions. Process environment variables, command-line overrides, and running Agent memory are outside file validation.
- Switching to official mode clears third-party routing and model overrides using the Adapter's `official` field list. Do not touch authentication files, Keychain, or unrelated fields. Do not restart the Agent.
- Confirm scope before removing a slot. Delete only the slot and its Lock binding; preserve native configuration and the Library API resource. Active slots can also be removed, clearing In use. Management-record cleanup uses shared transaction recovery.
- Fetch models runs only on user request, using the existing service. Results populate options for the current Key only. Preserve the current selection if fetching fails or the configured model is absent.
- Adapter `displayNameFields` declares permitted role display-name paths. Rust validates independently; do not infer fields for other Agents.
- Application ports call `read_agent_api_settings`, `prepare_agent_api_settings`, and `change_agent_api_settings`. Pages never write configuration directly. Changes extend the existing API journal into a recoverable three-file transaction.

### Claude context suffix

- `modelContextSuffix` in `agent-boundaries.json` declares native suffix rules.
- Claude writes only role mappings, not top-level `model`. Apply removes that old field and lists it in preview. For each role, read the Provider/model's `parameters.contextWindow` from `model-catalog.json`. At 1,000,000 tokens or more, append `[1m]` unless already present.
- Library, slot requests, and Lock bindings retain raw model IDs. Preview and execution use the same conversion.
- Unlisted models or those below 1M remain unchanged. Codex adds no suffix.
- Claude's `CLAUDE_CODE_MAX_CONTEXT_TOKENS` can declare other window sizes. It is process-wide, cannot describe multiple role models separately, and is not written automatically.

## Project-level slots

- Integration `project.supportsAuthOverride` controls visibility. Currently only Claude supports it.
- Projects reuse the user configuration Modal, model presets, change preview, and write transaction. Each project has one slot and no official-subscription switch.
- Store the slot in `<project>/.ageneat/<agent>/api-configurations.json` and its binding in the adjacent `project-lock.json`. Management records contain no keys.
- The Adapter declares the native target. Claude writes project `.claude/settings.local.json`, leaving user configuration unchanged.
- Write after each Apply confirmation. Removing a slot clears management records only, preserving native configuration and the Library Key.
- Allow one slot per project and Agent. Replacement keeps the slot ID. Projects and user scope remain isolated.
- Validate managed fields on entering Overview; external changes clear In use. This indicates a file match, not verified runtime precedence.
- Project writes and management-record removal use the same transaction recovery. Never blindly roll back external changes.

### In use validation exceptions

Codex Adapter `inUseIgnoredPaths` excludes top-level `model` and `model_reasoning_effort`. Switching models or reasoning effort in the native client does not clear In use. Provider, endpoint, key, and model catalog are still checked. This exception does not affect writes, previews, or pre-execution validation.

## Codex model catalog

Generate a native catalog only for Services declaring support.
With `supportsModelCatalog: false`, switching removes the old catalog reference instead of generating a catalog without reliable information.

- Path: `~/.ageneat/agents/codex/forcodex-<apiKeyId>-models.json`. No keys are stored in it.
- The Adapter declares templates and field mappings. Integration supplies candidates; model information supplies capabilities.
- Catalog, native configuration, Lock, and slot records share one transaction. Write the catalog before configuration.
- Services with static candidates can use presets before Fetch or after a failed Fetch. After successful Fetch, the default model must be selected.
- Write declared `desktopConstants` only when Desktop is detected, not for CLI-only installations.
- Switching to official mode restores Desktop fields from before the first takeover. Remove only the catalog reference and keep the catalog file.
- Removing slots also keeps catalogs to avoid breaking native configuration that still references them.
- External catalog changes or deletion clear In use.

## Recovery and entry points

Journals live in `~/.ageneat/tmp/api-config-operations/<target-hash>/pending.json`.
They may contain old and new configuration and must be protected as private data. Pending transactions block further writes to the same target.
Attempt rollback on failure. Stop and retain records if external changes are found. Successful operations have no undo-last-configuration action.

| Entry | Responsibility |
| --- | --- |
| `application/api-key-import.ts` | Form and model-fetch flow |
| `application/api-configuration.ts` | Preparation, application, and recovery |
| `adapters/api-configuration.ts` | Models, protocols, and native plans |
| `runtime/api_provider.rs` | Model requests, authentication, and response limits |
| `runtime/api_configuration.rs` | Independent native validation, writes, and recovery |

## Native configuration references

- [Claude Code settings scopes](https://code.claude.com/docs/en/settings)
- [Claude Code model configuration](https://code.claude.com/docs/en/model-config)
- [Codex configuration reference](https://developers.openai.com/codex/config-reference)
- [DeepSeek with Codex](https://api-docs.deepseek.com/quick_start/agent_integrations/codex/)
- [Kimi pay-as-you-go with Codex](https://platform.kimi.com/docs/guide/codex-kimi)
- [Kimi with Claude Code](https://platform.kimi.com/docs/guide/claude-code-kimi)
- [Kimi Coding with Codex](https://www.kimi.com/code/docs/third-party-tools/codex.html)
