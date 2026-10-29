# API key 添加

## 本轮范围

首页和 Library 的 Add API key 打开同一个弹窗。支持 Kimi 按量付费 / Coding Plan 的国内、海外组合，以及 DeepSeek 按量付费。只有多个有效选项时显示套餐或区域。切换服务清空密钥和已获取的模型，避免不同服务凭据混用。

用户可修改自动填写的名称、填写备注、输入密钥；获取模型是独立的可选操作，失败或返回空列表都允许保存。关闭弹窗或更换输入后忽略旧请求结果。模型列表仅用于本次预览，不作为密钥有效性或全部能力可用性的保证，不持久化过时的模型清单。

## 数据和职责

- `src/domain/providers/catalog.json` 是前端和 Rust 共用的编译期服务预设：Provider 身份、服务 ID、套餐、区域、平台网址、协议、请求地址、模型列表地址、Capabilities 和文档来源。
- `capabilities` 属于服务，不代表用户账户已开通所有能力；生图、TTS 等枚举已预留，但首批服务不填写无依据的能力。
- `src/application/api-key-import.ts` 规范化表单、校验服务关联，通过接口保存与获取模型，不依赖 React 或 Tauri。
- React 只处理展示、选择、异步结果和弹窗状态。入口在 app 层组装服务；Gallery 使用模拟服务，不访问真实文件或网络。
- Rust 从同一预设解析请求地址，拒绝任意前端 URL；采用 Bearer 认证，20 秒请求超时，禁止重定向，最多读取 1 MiB 响应。错误仅返回分类，不回传可能含凭据的服务端正文。
- 密钥保存在 `~/.ageneat/secrets/api-registry.json`，目录权限 0700，文件权限 0600，原子写入，拒绝路径上的软链接。当前为明文存储。新增 `serviceId`、`note`，保存请求支持 `displayName`；相同服务与相同密钥重复添加复用记录。添加响应只返回 ID、名称和脱敏值。
- 此次未实现 Agent 写入；后续由 TS Adapter 解释 Agent 的原生配置路径和字段，application 执行计划编排，Rust 负责独立校验与文件执行。

当前 Registry schema 为 1.2。MVP 不迁移缺少 `serviceId` / `note` 的旧手动凭据；若此前使用过旧实验入口，需备份旧密钥并重新生成 Registry，不能静默丢弃旧数据。

## 信息依据

首批预设按 2026-10-29 可访问的官方文档整理；Capabilities 为服务层概括，后续继续逐项核对。请求时使用服务实际返回的模型，不硬编码示例模型名称。

- [Kimi 国内开放平台](https://platform.kimi.com/docs/get-api-key)
- [Kimi 海外开放平台](https://platform.kimi.ai/docs/get-your-api-key)
- [Kimi Code 服务与区域](https://www.kimi.com/code/docs/en/)
- [Kimi 官方 CLI 的 Provider / 模型发现](https://github.com/MoonshotAI/kimi-cli/blob/main/docs/en/configuration/config-files.md)
- [DeepSeek 模型列表](https://api-docs.deepseek.com/api/list-models/)
- [DeepSeek 接入地址与模型能力](https://api-docs.deepseek.com/quick_start/pricing/)

Logo 存放于 `asset/provider-logo/`，本轮素材引用本地 cc-switch 项目中的对应 SVG，保留来源许可证。

Library 详情中的 User note 支持单行编辑：点击编辑图标后保存或按 Enter 提交，取消或 Esc 放弃草稿。保存失败保留输入；更新按 recordId 定位，在写入锁内仅修改备注，复用 Registry 路径校验与原子写入，不返回密钥正文。

Library 详情中的 Name 采用与 User note 相同的编辑交互，仅更新 displayName 并同步列表名称。名称不能为空且最多 128 字节；重名沿用 -01、-02 后缀规则并排除当前记录。recordId、密钥、服务及使用记录保持不变。
