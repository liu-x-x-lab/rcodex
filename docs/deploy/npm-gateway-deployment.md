# Gateway npm 安装部署

Gateway 默认采用 npm CLI 分发，不再要求用户下载平台专属运行包或安装 exe。

## 安装

Linux 和 macOS 普通用户推荐直接执行一键安装。脚本会复用已有 Node.js 22，或把经过 SHA256 校验的官方 Node.js 安装到当前用户目录，然后完成 Gateway 初始化和后台服务启动：

```bash
curl -fsSL https://dl.rcodex.org/rcodex/install.sh | sh
```

没有 curl 时可以使用：

```bash
wget -qO- https://dl.rcodex.org/rcodex/install.sh | sh
```

脚本不使用 sudo，不覆盖已有 `gateway.env`、认证信息、Provider 配置和会话数据；默认用 7 个编号阶段显示环境检查、Node.js、npm、配置、服务安装、启动和状态结果。完成后会显示随机管理员账号和密码，登录 token 与 Provider Key 不会输出，请把安装日志作为敏感信息保管。Linux 服务步骤失败时会同时显示原始错误、systemd 状态和最近日志。系统需要提供常见的 `tar`、`gzip`，以及 curl/wget 之一。Linux 还需要当前用户可使用 `systemctl --user`，自动安装官方 Node.js 要求 glibc 2.28 或更高版本；较旧系统可以先自行准备能正常运行的 Node.js 22，再执行同一脚本。Windows 或需要自行管理 Node.js/npm 前缀的用户继续使用手工安装：

```bash
npm install -g @rcodex-lab/gateway
rcodex-gateway setup
rcodex-gateway service install
rcodex-gateway service start
rcodex-gateway service status
```

`setup` 会在本机创建 `gateway.env` 和数据目录，并生成随机的管理员密码和访问 token。默认配置路径：

- Windows 新安装：`%LOCALAPPDATA%\rCodex\Gateway\gateway.env`
- macOS / Linux：`~/.rcodex/gateway/gateway.env`

Windows 已有安装如果存在 `C:\ProgramData\rCodex\Gateway\gateway.env`，升级后会继续使用原目录，不自动搬迁或覆盖数据。

Gateway 会复用可用的 Codex CLI。未检测到时，可以在 Console 的 Provider 页面安装托管版本。运行时可用不等同于已登录；执行模型任务仍需有效的账号登录态或 Provider 凭据。

新配置默认不写入 `CODEX_COMMAND`。Gateway 优先使用显式指定的非默认命令，然后依次查找托管版、随包提供的版本（如有）和服务 PATH 中的系统版。默认占位值 `codex` 不会禁用自动检测。

## 查看生效配置

需要核对 Gateway 实际采用的监听地址、目录、Codex、Claude Code 或认证状态时，执行：

```bash
rcodex-gateway config
```

该命令会合并当前进程环境、`gateway.env` 和内置默认值后输出最终生效配置，同时显示实际配置文件路径及加载状态。密码、访问 Token、URL 凭据和命令参数中的 API Key 等敏感值只显示配置状态，不输出原文。命令只读取本地小型配置文件，不启动 Gateway、不修改文件，也不访问网络。

## 后台常驻

`rcodex-gateway start` 是前台调试命令，关闭终端后 Gateway 会停止。普通用户建议使用服务命令：

```bash
rcodex-gateway service install
rcodex-gateway service start
rcodex-gateway service status
rcodex-gateway service restart
```

停止或移除服务：

```bash
rcodex-gateway service stop
rcodex-gateway service uninstall
```

各平台实现：

- Windows：当前用户计划任务，登录后无窗口运行，工作目录固定为当前用户目录，能读取当前用户 Codex 登录态；不要求管理员权限或 Windows 账户密码，关闭执行安装命令的终端不会停止服务。
- macOS：LaunchAgent，登录后自动启动。它不会加载交互式 shell 的配置。服务启动时会把自身 Node 可执行文件所在目录补到 PATH 末尾，因此能复用安装在同一 Node 环境下的全局 Codex CLI，无需重复安装。已有 PATH 的查找顺序不变。
- Linux：user-level systemd；如需未登录也自动启动，可额外配置 `loginctl enable-linger <用户名>`。
- OpenHarmony PC：内置「PID 文件 + 分离进程」后台服务，无需 root；`service start` 会等待旧进程退出、拉起新进程并轮询 `/healthz` 就绪后返回，`service status` 未运行时返回非零退出码。服务日志默认在 `~/.rcodex/gateway/data/logs/service.log`，超过 5 MiB 自动轮转为 `.log.1`。

### OpenHarmony PC（鸿蒙 PC）

OpenHarmony PC 没有官方 Node.js 发行版，安装前需先通过系统应用市场或 HNP 安装 Node.js 22 或更高版本；一键安装脚本在检测不到 Node 22+ 时会提示安装来源，不会去 nodejs.org 下载不存在的 OpenHarmony 包。后台服务为内置分离进程管理，系统没有开机自启机制，设备重启后需手动执行 `rcodex-gateway service start`。`service stop` 会先校验 `/proc/<pid>/cmdline` 进程身份再发送信号，避免重启后 PID 复用误杀无关进程。

Windows 的 `service start` 会等待后台进程和 `/healthz` 同时就绪；若任务启动后立即退出，命令会返回失败并显示日志路径。`service status` 会同时显示计划任务、Gateway PID、HTTP 健康状态、配置目录和日志目录。默认日志为：

```text
%LOCALAPPDATA%\rCodex\Gateway\data\logs\service.log
%LOCALAPPDATA%\rCodex\Gateway\data\logs\service-error.log
```

旧 `ProgramData` 安装的日志继续位于原数据目录。单个日志达到 5 MiB 后会轮转并保留一个 `.1` 备份。

## 升级

已安装后台服务的用户直接执行：

```bash
rcodex-gateway service update
```

该命令会更新当前 Gateway 所在的 npm 前缀，然后使用新版 CLI 重新安装服务定义、重启并显示状态。它不会自动使用 sudo；当前 npm 目录不可写时会在停止服务前报错。

需要手工升级时仍可执行：

```bash
npm install -g @rcodex-lab/gateway@latest
rcodex-gateway --version
rcodex-gateway service install
rcodex-gateway service restart
rcodex-gateway service status
```

Windows 从旧计划任务定义升级时，重新执行 `service install` 会覆盖任务定义并移除旧 PowerShell 启动文件，但不会覆盖已有 `gateway.env`、会话数据或 Provider 配置。后台配置只保存 Node、Gateway CLI、工作目录和日志路径，不包含密码、token 或 Provider 凭据。

使用系统版 Codex 时，由原安装工具管理其版本；升级 Gateway 不会替换系统版 Codex。

如果没有安装后台服务，只是用 `rcodex-gateway start` 前台调试，升级后停止旧进程，再重新执行：

```bash
rcodex-gateway start
```

修改 `gateway.env` 后同样执行：

```bash
rcodex-gateway service restart
```

## 发版

Gateway 发版使用：

```bash
pwsh -ExecutionPolicy Bypass -File .\scripts\package_gateway_npm.ps1
```

需要正式发布 npm 时：

```bash
pwsh -ExecutionPolicy Bypass -File .\scripts\package_gateway_npm.ps1 -Publish
```

Linux / Ubuntu 发布机可使用：

```bash
./scripts/package_gateway_npm.sh --publish
```

发布前脚本会重新构建 Gateway、执行 `npm pack`，并扫描 npm 包内容。包内只能包含 `dist/`、`package.json`、`README.md` 等运行必需内容，不得包含源码、测试、`.env`、内部文档或 Git 元数据。

本项目不再维护公开 GitHub 分发仓库；Gateway 发布只走 npm，App 安装包继续按官网/Gateway 稳定下载入口维护。
