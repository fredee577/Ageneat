# devtool 开发工具

代码内统一称为 `devtool`；右上角入口实时显示窗口尺寸，点击展开工具菜单。工具默认只在开发构建启用。

## 关闭

启动开发服务前设置 `VITE_DEVTOOL=false`（也可写入本机 `.env.local`，修改后重启开发服务）。关闭时不加载工具面板和组件预览，也不注册它们的监听或执行操作。生产构建始终关闭。

## 边界

- `src/app/devtool.tsx`：唯一入口、类型契约及构建开关，延迟加载工具实现。
- `src/app/devtool-panel.tsx`：开发操作组装、恢复状态、窗口重置和组件预览状态。
- `src/ui/features/debug/development-tools.tsx`：菜单展示及点击回调。
- `AppShell` 仅提供当前备份 ID、窗口尺寸，以及进入日常界面、重置初始化页面、恢复完成的显式回调。工具主动调用既有应用服务；业务服务不依赖工具。
- 正常窗口尺寸持久化、初始化恢复及错误诊断不依赖 devtool 的开关。
- 组件预览作为独立覆盖层挂载，不卸载正常业务页面。Gallery 自身仅使用演示数据。

工具无法在保留“切换页面、恢复备份”能力的同时完全不接触业务；隔离边界是上述显式回调和既有 application 接口，不复制业务实现。

## 移除

删除 `AppShell` 中的 `Devtool` 导入、`developmentTools` 声明及渲染位置，然后删除两个 `src/app/devtool*.tsx` 实现文件和菜单组件。初始化重置回调 `returnToInitializationStep`、专用重扫计数 `discoveryRunVersion` 可随入口一并移除；正常扫描、恢复和窗口保存逻辑需保留。

`component-gallery.tsx` 是项目规定的通用组件验证入口，按需保留其文件；删除 devtool 不要求删除 Gallery、通用组件或独立的错误诊断开关。

## API Key 清理

菜单“Clear Ageneat API Key data”先弹出确认框。确认后仅删除 `~/.ageneat/secrets/api-registry.json`；文件不存在视为成功。不读取或改写 Agent 原生配置。

操作复用 application 所依赖的原生存储能力，通过独立 `commands/devtool.rs` 命令加写锁调用现有清理流程；发布构建在原生侧拒绝执行。移除工具时一并删除该命令文件、`commands/mod.rs` 声明及 `lib.rs` 注册即可，不删除业务共用的清理函数。

API Key 以 `entries[].value` 明文保存于该文件，`maskedValue` 仅用于界面展示；保留格式校验、按值去重和原子写入。不使用系统凭据存储，不迁移旧数据。旧注册表需清空后在 Library 手工重新录入；清理成功后重新进入 Library 刷新展示。
