# 远程隔离浏览器虚拟机（Chrome VM）部署指南

> 本文档为脱敏后的通用部署说明，所有地址、账户、密钥路径与镜像地址均使用占位符，请替换为实际环境值。

## 1. 架构概览

```text
Gateway (VncProxyService + RfbInputGate / SshVmAgentTransport)
  │  加固 SSH (-oClearAllForwardings=yes)
  ▼
KVM 宿主机 (<VM_HOST>)
  ├─ 专用受限账号 ForceCommand: /usr/local/libexec/host-bridge
  ├─ --probe -> 校验 agent.sock + 回环 VNC，返回 {"ok":true,"vnc":...,"persistentProfile":true}
  ├─ --stdio -> 转发 Unix Socket (/run/rcodex-chrome/agent.sock)
  └─ --vnc   -> 转发宿主回环 QEMU VNC (127.0.0.1:<HOST_VNC_PORT>，默认 5904)
        │
        ▼
官方黄金镜像 (Debian 13 + lightdm + openbox 1280x900 + virtio-vga/usb-tablet + rcodex-vm-agent)
```

- **人机双通道与硬门控**：人类界面通过 Gateway RFB 门控代理连接 QEMU 原生回环 VNC；AI 通过 `rcodex_browser` MCP 经受限 `--stdio` 执行原子动作与抓图。非人工接管状态时，Gateway 在 RFB 协议层硬拦截键鼠输入，并始终过滤双向剪贴板（`ClientCutText` / `ServerCutText`）。
- **智能体登录态隔离**：智能体任务会话自动隔离保存至来宾目录 `/var/lib/rcodex/browser-profiles/bot-<taskBotId>`（权限 `0700`）；无痕模式或普通会话使用临时目录并在结束后自动销毁。

## 2. 下载与校验黄金镜像

官方黄金镜像为内置 zlib 压缩的 QCOW2 磁盘镜像（`rcodex-chrome-golden-*.qcow2`，兼容 QEMU `qcow2` v1.1），下载并校验 SHA256 后即可直接作为磁盘镜像挂载，**无需额外执行 `zstd -d` 解压**：

```bash
curl -fL "<R2_IMAGE_URL>" -o /var/lib/libvirt/images/rcodex-chrome.qcow2
echo "<SHA256>  /var/lib/libvirt/images/rcodex-chrome.qcow2" | sha256sum -c -
```

## 3. 宿主机（KVM / QEMU）配置

模板文件位于仓库 `services/gateway/scripts/chrome-vm/`：

1. **libvirt 通道、显示设备与回环 VNC**：
   - 将 `channel.xml` 挂载到虚拟机设备清单（Unix Socket `/run/rcodex-chrome/agent.sock` 映射到来宾 `org.rcodex.vm-agent`）。
   - 配置 `virtio-vga` 显卡与 `usb-tablet` 指针设备（保证绝对坐标精准），并将 QEMU 原生 VNC 仅绑定到宿主机本地回环 `127.0.0.1:<HOST_VNC_PORT>`（默认 `5904`，可通过 `RCODEX_VM_VNC_PORT` 环境变量覆盖，严禁绑定 `0.0.0.0`）。
2. **安装受限 SSH 强制命令**：
   - 安装 `services/gateway/scripts/chrome-vm/host-bridge` 至 `/usr/local/libexec/host-bridge`（权限 `0755`）。
   - 在专用非特权账号的 `authorized_keys` 中配置强制命令与最小权限：

```text
command="/usr/local/libexec/host-bridge",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty <GATEWAY_SSH_PUBLIC_KEY>
```

## 4. 来宾虚拟机内组件与定制说明

- **官方黄金镜像已内置环境**：预装 Debian 13、`lightdm` + `openbox`（固定 `1280x900` 桌面）、Google Chrome、`/var/lib/rcodex/browser-profiles`（`0700` 归属 `browser` 用户）、`/usr/local/libexec/rcodex-guest.cjs`、`rcodex-vm-agent`、`rcodex-channel`、`80-rcodex.rules` 与 `rcodex-vm-agent.service`。因采用 QEMU 原生回环 VNC，**黄金镜像内无需再额外安装或启动 `x11vnc`**。
- **升级来宾单文件运行程序**：如需同步更新至最新 Gateway 匹配的来宾程序，将 `dist/vm-agent-runtime/rcodex-guest.cjs` 复制覆盖至来宾 `/usr/local/libexec/rcodex-guest.cjs`（权限 `0755`）并重启 `rcodex-vm-agent.service`。
- **定制无桌面镜像备选模板**：仅当自行从零构建无 `lightdm` 的轻量无头镜像时，才需要启用 `services/gateway/scripts/chrome-vm/` 提供的 `rcodex-xvfb.service`、`rcodex-openbox.service` 与 `rcodex-vnc.service`（`x11vnc` 回环模板）。

## 5. Gateway 环境变量配置

在运行 Gateway 的机器配置受限 SSH 连接与能力开关（私钥权限须为 `0600`，变量名与 `computer-use-config.ts` 保持一致）：

```env
COMPUTER_USE_ENABLED=true
COMPUTER_USE_REMOTE_ENABLED=true
COMPUTER_USE_REMOTE_HOST=<VM_HOST>
COMPUTER_USE_REMOTE_USER=<SSH_USER>
COMPUTER_USE_REMOTE_PORT=22
COMPUTER_USE_REMOTE_VM_ID=rcodex-chrome
COMPUTER_USE_REMOTE_IDENTITY_FILE=<SSH_KEY_PATH>
COMPUTER_USE_REMOTE_KNOWN_HOSTS_FILE=<KNOWN_HOSTS_PATH>
```
