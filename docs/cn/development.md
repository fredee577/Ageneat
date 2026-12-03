# 开发与界面规范

[English](../en/development.md) | 简体中文

## 本地运行

需要 Node.js、Rust 及当前平台的 Tauri 构建依赖。
Node 版本以 [package.json](../../package.json) 为准。

```sh
npm ci
npm start
```

`npm run dev` 只启动 Vite。涉及原生读写的功能应使用 Tauri 开发应用。

## 验证入口

```sh
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

按修改范围执行相关测试。流程、Adapter 或执行契约变化时补回归。
真实桌面、安装与升级需另行验证，构建通过不代表实机验收通过。
不在文档中维护某次运行的测试数量或耗时。

## devtool

开发构建默认启用，生产构建始终关闭。设置 `VITE_DEVTOOL=false` 后重启默认隐藏。开发模式下按 `Command + Shift + T` 切换显示与隐藏。
入口为 [devtool.tsx](../../src/app/devtool.tsx)，面板按需加载。

- 通过显式回调调用现有业务服务，不复制流程。
- 首次显示时加载面板与 Gallery；隐藏时卸载面板，保留开发模式快捷键监听。
- 窗口尺寸持久化、正常恢复和错误诊断独立运行。
- API Key 清理需确认，仅删除 Registry，不改原生配置。发布构建在原生侧拒绝该命令。
- 移除 devtool 时保留业务回调所依赖的正常流程；Gallery 可独立保留。

## 通用组件

[Component Gallery](../../src/ui/features/debug/component-gallery.tsx) 是唯一展示与交互验证入口。
示例使用真实组件和本地数据，覆盖默认、选中、禁用及必要交互，不执行真实写入。
公共样式维护于 [components.css](../../src/styles/components.css)，复用视觉 Token。

### 弹窗层级

- `.modal`：遮罩之外的基础容器、标题、正文、底部操作区。
- `.modal--standard`：普通弹窗布局，也是 `ActionDialog` 的默认样式。
- `.modal--notice`：保留原提示类弹窗的紧凑字号及布局，供恢复确认和操作错误提示共用。
- `.modal-delete`：放在 `ActionDialog.className`，统一删除标题颜色、列表间距和默认宽度。
- `.modal-<业务名称>`：页面专用覆盖，仅维护必要尺寸和内容布局。

基础样式统一放在 `components.css`。页面 CSS 不重新定义公共弹窗字号、按钮尺寸和基础间距。

`ActionDialog.className` 位于外层；`modalClassName` 位于内部 `.modal` 容器。两者不能混用。

### 弹窗复用

- 删除按钮使用 `Button variant="danger"`，取消按钮使用 `secondary`。
- Project、Library、Plugin scan 和 API 槽位移除使用 `.modal-delete`。
- `.modal-api-form` 是 Add API key 和 API key config 的共用布局，不代表某个页面。
- `.modal-import-*` 是导入与扫描的共用控件；`.resource-delete-*` 是资源删除清单样式。
- 普通弹窗不再使用旧的 `.modal-preset`，错误提示不再借用初始化页面样式。
- 组件预览与交互验证统一在 Component Gallery；演示不执行真实删除。

使用 Modal 组织结构。需要确认操作、焦点管理和 Escape 关闭时使用 ActionDialog。
关闭统一走业务回调。忙碌时禁止关闭，未保存草稿由调用方确认。

## UI 规则接入

1. 在 [agentUiControls](../../src/contracts/agent-config.ts) 登记页面和稳定业务控件 ID。
2. 在 `agent-config.json` 的 `agents.<agentId>.ui.<page>.<controlId>` 中配置规则。
3. 页面调用 `useAgentUI(agentId, page, installation).get(controlId)`，用 `visible` 决定渲染、`disabled` 决定禁用、`reason` 展示原因。

`when: "desktopInstalled"` 依据调用方传入的当前 Agent `installation.desktop === true` 判断，不依据产品支持哪些 editions。Hook 不通过 DOM ID 或 CSS class 自动定位控件。

**只写 JSON 不会自动控制页面。** 控件需要显式接入；`resourcePicker.<类别>.load` 已接入用户级和项目级资源选择器，默认 `true`；`false` 只过滤候选，不影响概览、Lock、Preset 套用或写入权限。UI 状态也不能替代业务权限和原生安全校验。

详细字段参见 [agent-config.jsonc](agent-config.jsonc)，发现规则参见 [初始化发现](initialization.md)。

## Settings

分为通用、界面、自动处理。修改后即时保存，失败保留原值并提示。
语言保存于顶层 `locale`，其他偏好保存在 `preferences`。
字段、默认值见 [preferences.ts](../../src/contracts/preferences.ts)。

## 页面恢复

日常主界面记住最后访问的一级页面：Home、Projects、Agents、Library 或 Settings。同一本机自然日重启时恢复；跨日启动进入首页。持续运行跨午夜时不主动跳页。记录保存在 WebView 本地存储，不保存编辑草稿或临时弹窗；记录缺失、损坏或存储不可用时进入首页。

## 平台行为

- 资源库链接目标使用正斜杠记录，兼容 Windows 规范化路径前缀。
- 整理、删除和恢复使用平台链接删除能力；复制失效链接时保留目录类型。
- MCP 根据子进程的 PATH/PATHEXT 查找命令；保留显式命令路径。
- 检测、MCP 和 Git/npx 导入统一后台进程配置与取消清理。
- 项目历史支持 UNC 路径；Windows 路径去重统一分隔符和盘符，保留目录大小写。
- 技能导入及资源复制拒绝 Windows 保留名称。
- 软链接权限不足时提示开启开发者模式或选择复制模式；不自动改变用户选择。
- `npm start` 在 Windows 直接启动 Tauri，macOS 保留原启动脚本。

## 验证边界

Mac 可运行规则、应用流程和 Rust 回归测试；不代表 Windows 系统调用已通过验证。Windows 验证应覆盖 `.cmd` 参数、目录链接与失效链接、取消后的进程及文件占用、UNC 路径、普通权限与开发者模式。

Windows 私有文件在创建时设置仅当前用户可访问的受保护 DACL，原子替换保留该权限；私有目录设置可向子项继承的当前用户权限。Unix 继续使用原有 `0600` / `0700`。权限提示针对真实链接创建失败，不是独立的启动前权限检测。

## 路径与备份

- 用户范围按规范化后的真实目录校验，普通路径与 `\\?\` 路径均可使用，其他目录仍拒绝。
- 原生资源预览和 Instruction 编辑使用统一的相对路径转换；Windows 盘符与 UNC 前缀在平台层处理，不跳过链接和越界检查。
- API 操作日志、配置备份和共享技能移除备份使用 `sha256-<摘要>` 文件名；内容校验值仍为 `sha256:<摘要>`。
- 开发阶段不迁移旧名称。存在待恢复操作时先完成恢复，不直接删除日志。无需清空原生 Agent 配置或整个资源库。

## 链接失败处理

- 技能暂存阶段遇到链接权限、访问权限或只读文件系统错误时，保留原错误并在写入操作日志前返回。原有允许部分跳过的其他错误继续跳过；已纳管技能同时登记保留记录，保证旧输出通过执行与恢复校验。
- Windows `read_link` 可能移除 `\\?\` 前缀，导致节点哈希与恢复校验不一致。统一前缀后再计算链接目标哈希；不解析目标、不合并相对链接，继续检测改指向。Unix 保持原哈希行为。

## 平台职责

- `src/domain/project-path.ts` 统一项目路径识别、末尾分隔符处理、标识和定位拼接。POSIX 文件名中的反斜杠保留；Windows 普通路径、扩展盘符路径和扩展 UNC 路径使用等价标识，不统一目录大小写，不解析链接或折叠 `..`。
- Claude 项目发现、Claude/Codex 会话解析和资源预览定位复用上述规则。标识只用于匹配；绝对路径定位仍传递原始参数，Rust 独立执行安全校验。UI 的 `formatPath` 只用于显示。
- `src-tauri/src/platform/filesystem.rs` 集中暂存文件创建、私有权限、文件/目录链接创建、链接类型识别、复制权限和父目录同步。Windows 使用 ACL 与链接类型，Unix 保留 mode 与目录同步语义。平台层返回 I/O 错误，runtime 保留边界校验、事务、备份、恢复和业务错误映射。
