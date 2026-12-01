# Overview 轻量资源发现

Project、Agent 用户级和 Shared 共用独立的 resource-discovery 应用服务。发现不依赖 Auto import、Auto manage 或 Modified 开关。

## 读取边界

- Skill 根目录来自 Adapter 的主目录与兼容目录，允许入口、父目录和单个 Skill 为软链接。
- 只读取直接子项，检查可访问的目录和 SKILL.md 文件，不读取正文、遍历附件、计算目录哈希、大小或 token。
- 同一真实根目录和同一真实 Skill 只扫描一次，按 Adapter 根目录顺序保留入口。保留逻辑路径、真实目标和末级链接属性，匹配已有 Lock 的别名路径。
- MCP 读取并解析 Adapter 声明的原生配置条目，不比较内容。
- 失效链接、循环链接、无法读取或不符合入口要求的条目不进入发现结果，不显示错误行。
- Instruction、Plugin 继续使用原生读取入口。
- 写入、删除、恢复仍经过原有独立验证；发现结果不能作为写入授权或内容校验结果。

## 状态与流程

发现 → 按开关执行 Auto import → 按开关调整链接 → 按开关执行 Auto manage → 按开关检测 Modified → 展示。

未纳管资源显示管理红点。身份匹配 Library 时显示 In library，否则显示 Not in library；In library 不代表内容一致，不替代编辑器中的 existing 判断。

自动入库复用轻量扫描结果，并继续排除 Lock 已纳管条目。纳管完成后只重新读取 Lock 和 Library 身份，更新显示状态，不重复扫描 Skill 包。

## 缓存与编辑

按范围、Agent、项目路径缓存本轮目录发现，并合并并发请求。刷新列表、手动刷新和现有应用内保存的失效入口清理缓存；切换回来复用目录结果。外部新增文件在下一次刷新后出现。

Shared 的 Overview 与编辑读取分别提供接口。进入编辑仍读取完整快照，退出编辑重新使用轻量展示结果。Modified 开关只控制 Overview；编辑器保留原有完整检查。

## Overview 展示统计

轻量发现仍不读取正文和附件。Overview 在自动维护完成后，通过独立只读接口获取最终路径的展示指标；三个范围复用同一应用服务，按现有整批加载方式返回。

- Copy：读取原生 SKILL.md 的 name、description，并复用目录文件大小累计函数；不计算内容哈希。
- Link：读取实际目标的 SKILL.md 计算 Preload，不遍历附件，Size 显示 `—`。
- Preload 沿用 name 与 description 拼接后的 UTF-8 字节数估算 token。统计与 Modified 开关独立，Library 同名资源不作为原生统计的替代来源。
- 统计按范围、Agent、项目路径缓存同轮请求，含失败结果；接入现有发现缓存失效入口，列表刷新、相关保存或重连后重新读取。
- 单项读取失败不阻断列表，Size／Preload 保留占位，Mode 不随统计缺失移位。Rust 独立校验 Agent 原生目录边界、请求数量及读取大小限制。
