# 第三方开源声明

Ageneat 的第三方依赖、模型资料和素材保留各自的版权与许可证；项目自身的 MIT 许可证不替代这些许可证。

## Models.dev 模型资料

- 项目：[Models.dev](https://models.dev)，[源码仓库](https://github.com/anomalyco/models.dev)
- 数据来源：<https://models.dev/api.json?type=all>
- 许可证：MIT
- 版权：Copyright (c) 2025 models.dev
- 许可全文：[Models.dev LICENSE](./src-tauri/resources/models-dev/LICENSE.txt)，随桌面应用一同分发

Ageneat 内置该资料的 Brotli 压缩快照，启动时解压并缓存为 JSON，再转换为应用使用的模型信息。API 返回的字段优先，缺失字段由资料补全。快照的来源、下载时间和校验信息记录在 [manifest.json](./src-tauri/resources/models-dev/manifest.json) 中。压缩和格式转换不改变原始资料的版权与许可。

## 字体与图标素材

- Inter 字体：[许可证与版权声明](./public/fonts/inter/license.txt)
- Provider Logo：[素材许可证与使用说明](./asset/provider-logo/LICENSE)

## 其他依赖

其他第三方依赖遵循各自附带的许可证。依赖清单见 [package.json](./package.json) 和 [Cargo.toml](./src-tauri/Cargo.toml)，确切版本由相应锁文件记录。
