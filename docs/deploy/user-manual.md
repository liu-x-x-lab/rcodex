# rCodex 用户使用手册

这份手册面向普通用户，只保留最简单的使用路径：安装 App，并通过一键脚本或 npm 安装 Gateway。

## 1. 安装 App

Android 最新安装包：

```text
https://dl.rcodex.org/rcodex/rCodex-latest.apk
```

iOS 走 App Store / TestFlight 分发。App Store / TestFlight 签名 IPA 不能直接拖到 iPhone 安装。

## 2. 安装 Gateway

Linux/macOS 推荐使用一键安装：

```bash
curl -fsSL https://dl.rcodex.org/rcodex/install.sh | sh
```

脚本会在当前用户目录准备 Node.js 22、npm、Gateway、配置和后台服务，不使用 sudo，也不会覆盖已有配置。安装过程按 7 个阶段显示当前进度和结果，完成后直接给出随机管理员账号和密码；请勿把安装日志发送给他人。Linux 服务失败时会直接显示 systemd 状态与最近日志。Linux 自动准备 Node.js 时要求 glibc 2.28 或更高版本；旧系统可先自行安装能运行的 Node.js 22。没有 curl 时使用：

```bash
wget -qO- https://dl.rcodex.org/rcodex/install.sh | sh
```

OpenHarmony PC（鸿蒙电脑）需先安装系统 Node.js 22 或更高版本（可从应用市场或 HNP 获取），再使用一键安装或下方 npm 安装。后台服务由 Gateway 内置的分离进程管理，暂无开机自启，设备重启后请手动执行 `rcodex-gateway service start`。

Windows 或手工管理环境时，先准备 Node.js 22+ 与 npm，再执行：

```bash
npm install -g @rcodex-lab/gateway
```

初始化配置：

```bash
rcodex-gateway setup
```

启动 Gateway：

```bash
rcodex-gateway service install
rcodex-gateway service start
```

`rcodex-gateway start` 只适合临时前台调试，关闭终端后 Gateway 会停止。

常用服务命令：

```bash
rcodex-gateway service status
rcodex-gateway service update
rcodex-gateway service restart
rcodex-gateway service stop
rcodex-gateway service uninstall
```

其中 `service install` 只需要执行一次。Windows 会使用当前用户登录计划任务，关闭 CMD 或 PowerShell 后 Gateway 仍会继续运行；macOS 会使用 LaunchAgent，Linux 会使用 user-level systemd。

默认监听地址是：

```text
http://<电脑IP>:8787
```

## 3. 配置文件

`setup` 会自动生成 `gateway.env`，并创建数据目录。

默认配置路径：

- Windows 新安装：`%LOCALAPPDATA%\rCodex\Gateway\gateway.env`
- macOS / Linux：`~/.rcodex/gateway/gateway.env`

已有 Windows 安装如果存在 `C:\ProgramData\rCodex\Gateway\gateway.env`，升级后会继续使用原配置和数据，不需要手工迁移。

需要调整端口、账号、密码、工作区白名单时，修改 `gateway.env` 后重新执行：

```bash
rcodex-gateway service restart
```

常用配置：

```bash
GATEWAY_PORT=8787
GATEWAY_ALLOWED_PATHS=/你的项目目录
GATEWAY_AUTH_USERNAME=admin
GATEWAY_AUTH_PASSWORD=你的强密码
GATEWAY_AUTH_TOKEN=一串很长的随机字符串
```

## 4. App 登录

打开 App 后填写：

- 网关地址：`http://<电脑IP>:8787`
- 账号：`gateway.env` 中的 `GATEWAY_AUTH_USERNAME`
- 密码：`gateway.env` 中的 `GATEWAY_AUTH_PASSWORD`

网关地址只需要填写到端口，不要追加 `/auth/login`。

## 5. 升级

升级 Gateway：

```bash
rcodex-gateway service update
```

如果你没有安装后台服务，而是临时用 `rcodex-gateway start` 前台运行，升级后先停止当前终端里的 Gateway，再重新执行 `rcodex-gateway start`。

升级 App：

```text
https://dl.rcodex.org/rcodex/rCodex-latest.apk
```

## 6. 安全建议

- 不要使用示例密码和示例 token。
- 不要把 Gateway 直接裸露到公网；公网访问建议配合 VPN、内网穿透鉴权或反向代理访问控制。
- `GATEWAY_ALLOWED_PATHS` 只配置需要操作的项目目录，不要配置成系统根目录。
- 定期备份 Gateway 数据目录，它保存会话历史、审批、授权规则和 token 账本。

Docker 仅保留给 NAS、隔离运行、企业镜像和离线容器交付场景，不再作为普通用户默认部署路径。
