# 在鸿蒙 PC 上运行 Gateway

## 1. 使用方式

在鸿蒙 PC 上安装 Gateway 后，可以直接用浏览器打开 Console，也可以从同一局域网的手机或平板访问。项目文件、命令行工具和模型授权都留在运行 Gateway 的电脑上。

## 2. 在鸿蒙 PC 上运行 Gateway

### 2.1 准备 Node.js

鸿蒙 PC 没有官方 Node.js 发行版，需要先通过系统应用市场、HarmonyBrew 或 HNP 安装 **Node.js 22.13.0 或更高版本**及 npm，并确认终端里能执行：

```bash
node --version
npm --version
```

一键安装脚本在检测不到可用的系统 Node.js 时会直接提示，不会尝试下载不存在的 OpenHarmony 官方包。

### 2.2 安装并启动

> [!IMPORTANT]
> **鸿蒙 PC 请保留终端窗口。** 启动后可以最小化。关闭最后一个终端窗口或在多任务中清理终端应用会停止 Gateway。误关后，重新打开终端并执行 `rcodex-gateway service start`。

以日常使用的系统用户（不要用 root）在终端执行：

```bash
npm install -g @rcodex-lab/gateway@latest
rcodex-gateway setup
rcodex-gateway service install
rcodex-gateway service start
rcodex-gateway service status
```

也可以使用一键安装，脚本会识别 HarmonyOS / OpenHarmony 并走同一套流程：

```bash
curl -fsSL https://dl.rcodex.org/rcodex/install.sh | sh
```

`setup` 会生成 `~/.rcodex/gateway/gateway.env`，其中包含管理员密码和访问 Token。`service start` 会等待旧进程退出、拉起新进程并轮询 `/healthz`，就绪后才返回。

> [!NOTE]
> 官方 `@openai/codex` 未提供 OpenHarmony 原生二进制，Gateway 在鸿蒙平台上已禁用在线托管安装并自动回退探测 `~/opt/bin`、`~/.harmonybrew/bin` 等用户目录中的鸿蒙社区适配版 `codex`。

### 2.3 后台服务的行为

鸿蒙 PC 没有 systemd、launchd 或计划任务，Gateway 使用**分离后台进程 + PID 文件**管理：

- 可以关闭单个标签页，但请保留至少一个终端窗口。即使 Gateway 已在后台运行，系统清理终端应用时也会一并结束它启动的进程。
- **没有开机自启**。设备重启或后台进程退出后，执行 `rcodex-gateway service start` 恢复。
- `service stop` 会先通过 `/proc/<pid>/cmdline` 确认进程身份再发送信号，避免设备重启后 PID 被复用而误杀无关进程。
- `service status` 同时检查进程与 HTTP 健康状态，未运行时返回非零退出码。
- 日志默认在 `~/.rcodex/gateway/data/logs/service.log`，超过 5 MiB 自动轮转为 `service.log.1`。

### 2.4 升级

```bash
npm install -g @rcodex-lab/gateway@latest
rcodex-gateway service install
rcodex-gateway service restart
```

升级后先执行 `service install` 刷新服务定义，再 `service restart`。

## 3. 连接与使用

### 3.1 本机浏览器

Gateway 启动后，在鸿蒙 PC 浏览器打开：

```text
http://127.0.0.1:8787/console
```

使用 `setup` 生成的管理员账号登录，即可查看、创建和继续会话。可在 Console 的 Provider 页面选择 Codex、DevEco Code、Antigravity 等运行方式，具体可用性取决于设备上的运行时与授权。

### 3.2 从其他设备的浏览器连接

确认 Gateway 监听的地址允许局域网访问，然后在同一可信网络的设备上打开 `http://<鸿蒙 PC 的局域网 IP>:8787/console`。用 `setup` 提供的登录信息验证身份。端口以实际配置为准。不要将未加密的 HTTP 服务直接暴露到公网。

## 4. 排查连接中断

先保存状态和日志，再重启服务：

```bash
rcodex-gateway --version
rcodex-gateway service status
curl --max-time 5 http://127.0.0.1:8787/healthz
tail -n 150 ~/.rcodex/gateway/data/logs/service.log
rcodex-gateway service restart
```

- 自定义数据目录或端口时，请相应调整命令。
- 反馈问题时附上以上输出、故障发生时间，以及是否发生在关闭终端、锁屏或休眠之后，并隐去日志中的凭据和私人项目内容。

## 5. 在鸿蒙 PC 上从源码构建 Console

通过 npm 安装 Gateway 的用户可以跳过这一步。开发者在 `apps/console` 安装项目依赖后，如果本机缺少 Lightning CSS 原生模块，请执行以下命令。构建脚本仅在 OpenHarmony 上加载 WASM 实现。

```bash
npm install --no-save --package-lock=false lightningcss-wasm
npm run build
```
