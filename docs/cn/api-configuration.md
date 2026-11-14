# API Key 写入基础

本轮提供独立的配置预览、写入与中断恢复服务，暂不接入 Edit 或资源选择器。以最新稳定版 CLI 的默认配置目录为准，不检测或切换官方订阅登录，不修改登录凭据、系统环境变量和 Shell 配置。

## 支持范围

| Agent | 用户级 | 项目级 |
| --- | --- | --- |
| Claude Code | `~/.claude/settings.json` | `<project>/.claude/settings.local.json` |
| Codex CLI | `~/.codex/config.toml` | 不支持；返回 `unsupported`，不回退为用户级写入 |

Provider 为 DeepSeek、Kimi。Kimi 按量付费与 Coding Plan、国内与海外的 endpoint 分开维护；不混用凭据。配置成功只代表文件写入成功，不代表模型权限、余额或网络调用已经验证。外部环境变量、命令行覆盖和非默认配置目录不在本轮处理范围。

Codex 的项目配置不支持覆盖 `model_provider`、`model_providers`，因此不能通过项目配置实现每个项目使用不同 Provider。Claude 项目使用本地设置文件，避免将密钥写入团队共享的 `settings.json`。

## 维护位置

| 文件 | 管理内容 |
| --- | --- |
| `src/domain/providers/catalog.json` | Provider、服务身份与协议 endpoint |
| `src/domain/providers/integrations/claude.json` | 每个服务的默认模型及 Opus、Sonnet、Haiku、Fable、Subagent 映射 |
| `src/domain/providers/integrations/codex.json` | 每个服务的默认模型 |
| `src/adapters/agent-boundaries.json` 的 `apiConfiguration` | Agent 的范围、文件格式、原生字段路径、固定值和需要移除的冲突字段 |
| `src/adapters/{claude,codex}/api-config.ts` | Adapter 解析入口与支持范围 |
| `src/application/api-configuration.ts` | 编排服务，依赖 AdapterRegistry 与 NativeGateway 接口 |
| `src/app/api-configuration.ts` | 组装 Adapter 与 Tauri 实现，不依赖 React |
| `src-tauri/src/runtime/api_configuration.rs` | 根据随程序打包的声明独立校验，读取密钥、合并配置、执行写入与恢复 |

Provider 不负责 Agent 文件字段；Adapter 不包含密钥；Rust 不根据 Agent 名称增加业务分支。新增组合先补服务与映射声明，再补一致性和文件写入测试，不预建通用插件引擎。

## 调用顺序

```ts
const service = createApiConfiguration()
const prepared = await service.prepare({
  agentId: 'claude',
  scope: 'project',
  projectPath: '/absolute/project',
  resourceId: 'apiKey/<registry-record-id>',
  serviceId: 'deepseek-payg',
  // 可选：model 与 roles；省略时使用服务预设。
})
if (prepared.ok) {
  const result = await service.apply(prepared.value)
}
```

1. `prepare` 只读：解析模型映射、验证密钥所属服务、检查原生文件和 lock，返回是否变化、受管字段、之前的绑定及校验值。不会返回密钥或原生配置正文。
2. `apply` 再次读取并计算；原生配置、lock、项目身份或密钥变化时拒绝过期预览。无变化时不写文件。
3. JSON 按字段合并；TOML 保留无关配置与注释，支持普通表和行内表。声明的冲突认证、模型字段会被清理，预览中的 `managedFields` 包括这些字段。
4. 密钥仅由 Rust 从已有 Registry 读取。配置文件与恢复日志使用 `0600`；路径限制与符号链接校验不会因前端校验而省略。
5. 写入前保存临时事务日志，依次更新原生文件和 lock。失败时尝试回滚；进程中断后可调用 `recover(target)`。如果发现额外外部改动，保留日志并拒绝覆盖。成功后删除日志，当前没有“撤销上次成功配置”的入口。

恢复日志位于 `~/.ageneat/api-config-operations/<target-hash>/pending.json`，含恢复需要的旧配置和新配置，属于私密数据，不应上传或展示。未完成事务会阻止该目标再次执行 API 配置。已有资源写入事务未完成时，也不执行 API 写入。

## Lock 记录

用户写入记录到 `agent-lock.json`，项目写入记录到 `project-lock.json` 的独立 `apiConfiguration` 字段：

- `resourceId`：API Key Registry 记录引用。
- `serviceId`：Provider 服务身份，可从 catalog 推导 Provider。
- `model`、`roles`：本次写入的模型和角色映射。
- `targetPath`、`managedFields`：写入文件及受管字段范围。

每个 Agent、每个范围只保留一个当前绑定；再次配置替换绑定。Lock 不保存密钥、配置正文或订阅登录信息，API 不进入 Skill/MCP 的资源状态及 Modified 流程。普通资源 Apply 和 lock 序列化保留此字段。显式清理全部管理记录仍沿用原有语义。

新 API Key 记录使用 UUID，删除后不复用 ID。删除 Library API Key 仍不删除已配置的原生密钥；原有绑定可能引用已不存在的记录，再次写入必须选择有效的 Library 记录。本轮不增加旧数据迁移。

## 文档依据

- [Claude Code 设置范围](https://code.claude.com/docs/en/settings)
- [Claude Code 模型配置](https://code.claude.com/docs/en/model-config)
- [Codex 配置参考](https://developers.openai.com/codex/config-reference)
- [DeepSeek 的 Codex 配置](https://api-docs.deepseek.com/quick_start/agent_integrations/codex/)
- [Kimi 按量付费的 Codex 配置](https://platform.kimi.com/docs/guide/codex-kimi)
- [Kimi 的 Claude Code 配置](https://platform.kimi.com/docs/guide/claude-code-kimi)
- [Kimi Coding 的 Codex 配置](https://www.kimi.com/code/docs/third-party-tools/codex.html)
