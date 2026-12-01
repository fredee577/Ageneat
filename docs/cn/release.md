# 构建、发布与更新

[English](../en/release.md) | 简体中文

## 更新范围

GitHub 私有 Release 单源。支持 macOS Apple Silicon、macOS Intel、Windows x64 NSIS。
下载并验签成功后自动安装、重启。新版本启动后显示更新日志，关闭后不再显示。
点击更新后锁定界面，展示进度、备用下载链接和更新日志。
下载期间可退出更新；安装开始后不可取消。取消或失败后解除锁定。
更新前暂停新写入，等待持有公共写锁的操作结束；等待超过 30 秒则退出本次更新。
不保护未保存的临时编辑。不增加稍后安装、启动自动安装或持久化下载队列。
开发模式允许检查版本，但拒绝安装，避免替换开发进程。

## 文件职责

| 文件 | 职责 |
| --- | --- |
| `src/application/updates/app-updater.ts` | 状态、执行顺序、防重复、失败恢复；依赖接口，可独立测试 |
| `src/app/app-updater.ts` | 组装 Tauri 接口，启动后延迟检查 |
| `src/ui/features/updates/app-update-ui.tsx` | 版本卡片控件、安装遮罩、更新日志；复用 Modal 和 Button |
| `src-tauri/src/commands/app_update.rs` | 私有 Release 查询、鉴权、下载、验签、安装、日志记录和重启 |
| `src-tauri/tauri.conf.json` | 验签公钥、更新产物和 Windows 安装模式 |
| `.github/workflows/release.yml` | 双平台构建、签名，组装草稿 Release |
| `scripts/update-release.mjs` | 收集更新包，用 GitHub 附件 ID 生成清单 |

## 下载与凭证

仓库统一维护在 Rust 的 `REPOSITORY` 常量中，当前为 `fredee577/Ageneat`。
先查询最新正式 Release，再读取其中的 `latest.json`。草稿和预发布不作为更新。
清单中的下载链接使用 GitHub API 附件地址，不使用私有仓库的浏览器下载地址。
后端仅接受同一仓库、同一 Release 中的附件地址，避免凭证发送到其他服务器。
凭证不返回 React，不写入日志，不打包。

凭证读取优先级：

1. 进程环境变量 `AGENEAT_UPDATE_TOKEN`。
2. 当前用户 `~/.ageneat/secrets/update-token` 纯文本文件。

测试 Token 推荐使用 fine-grained PAT，仅授权此仓库的 Contents 读取权限。
macOS 文件权限应为 `600`，父目录为 `700`；Windows 使用当前用户私有目录并限制文件访问权限。
桌面启动不一定继承终端环境变量，安装版测试推荐使用本地凭证文件。
不要提交凭证，不要把 Token 放入 URL。

## 更新日志

后端在验签完成后、安装开始前，将目标版本与更新说明写入 Tauri 应用本地数据目录的 `pending-update.json`。
启动版本与目标版本一致时才显示日志。安装失败或仍运行旧版本时，不误报更新成功。
点击关闭后删除该记录。日志不依赖重启后的网络连接。
Windows 安装器退出旧应用并启动新版；macOS 安装完成后由后端重启。

## 发布准备

更新签名和 Apple 应用签名是两套机制。
本机更新签名私钥保存在 `~/.ageneat-release/updater.key`，不在仓库中。必须独立备份。
公钥已写入 Tauri 配置。私钥丢失会影响已安装客户端的后续更新，不能随意重新生成。

GitHub Actions Secrets：

- `TAURI_SIGNING_PRIVATE_KEY`：上述私钥文件内容，必须配置。
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：若私钥设置密码则配置；当前生成的本地密钥无密码，依赖文件权限保护。
- `APPLE_CERTIFICATE`、`APPLE_CERTIFICATE_PASSWORD`、`APPLE_SIGNING_IDENTITY`：macOS 应用签名。
- `APPLE_ID`、`APPLE_PASSWORD`、`APPLE_TEAM_ID`：Apple 公证凭证。

没有 Apple 证书时使用临时签名，仅用于内部测试，不代表已完成正式分发要求。
Windows 未接入代码签名服务，测试安装包可能出现系统安全提示。

## 发布顺序

1. 同步 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json` 的版本号及锁文件。
2. 准备 `docs/releases/版本号.md`，更新说明英文在前、中文在后。提交后推送 `v版本号` 标签，或手动运行工作流。
3. 工作流先执行 CI 验证，通过后构建三种架构并检查签名，全部成功才创建或更新草稿 Release。
4. 先上传更新包，再生成并上传 `latest.json`。不覆盖已经正式发布的 Release。
5. 在草稿 Release 中核对更新说明和产物，完成测试后手动发布。
6. 如果修改 Release 正文，需要同步修改 `latest.json` 的 `notes`；客户端展示的是清单中的说明。

## 验收

必须使用两个不同版本的真实安装包完成升级。不能用开发模式代替。
分别验证 macOS 两种架构与 Windows；构建通过不等于平台验收通过。
检查 Token 缺失、无权限、无 Release、附件缺失、下载失败、验签失败、安装失败和更新后重启。
确认 Library、Agent 配置和 Lock 不被修改，日志只在实际升级成功后显示。
不包含 R2、增量更新、自动回滚或数据迁移框架。

发布汇总失败时，可手动运行工作流并填写 `artifactsRunId`，复用同版本已成功构建的产物，只重试上传和清单生成。
