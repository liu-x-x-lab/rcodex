# Security Policy / 安全政策

## Reporting a Vulnerability / 报告安全漏洞

**请勿在公开 Issue 或 Pull Request 中披露未修复的安全漏洞。**

**Please do NOT report security vulnerabilities through public GitHub issues or pull requests.**

如果你发现了认证绕过、越权文件读写、远程代码执行、凭据泄露或 XSS/CSP 绕过等安全问题，请优先使用以下私密渠道提交：

1. **GitHub Security Advisories**（推荐）：在仓库页面进入 `Security` -> `Advisories` -> `Report a vulnerability` 提交详情。
2. 若当前仓库未开启 Private Vulnerability Reporting，请通过项目官网联系入口说明“需要私密提交安全问题”，获取安全响应通道后再发送复现细节。

请尽量在报告中包含：
- 受影响模块与版本号（Gateway / Mobile / Desktop / Relay / Feishu Plugin）
- 问题类型与影响范围
- 最小复现步骤或 PoC（请勿包含他人真实凭据或生产数据）

我们会在收到报告后尽快确认受理、评估风险等级并推进修复；修复发布前请协助保持保密。

---

## Security Architecture & Known Boundaries / 安全边界说明

1. **Self-Hosted Execution Model / 自托管执行模型**:
   - rCodex Gateway 默认在宿主机的当前系统用户权限下托管并运行 Agent 运行时。请通过 `GATEWAY_ALLOWED_PATHS` 严格限制可访问的工作区根目录，仅向可信设备开放访问。
2. **Transport Security / 传输安全**:
   - 局域网外访问 Gateway **必须**通过 HTTPS/WSS 反向代理暴露，切勿直接将明文 HTTP 端口暴露到公网。
3. **Relay Service (`services/relay`) / 中继服务边界**:
   - Relay 流量默认启用 **`rcodex-e2ee-v1` 端到端加密（E2EE）**（ECDH P-256 + ECDSA P-256 长期身份签名 + HKDF-SHA256 + AES-256-GCM）与双侧 `426`/`4426` 防降级策略；Relay 节点无法读取业务请求路径、`Authorization` Token、提示词、代码 Diff、文件内容或 WebSocket 实时流。
   - 信任锚定支持扫码带外 `e2eePk`、局域网直连自动 Pin 和首次手工核对 6 组安全码（Safety Number），公钥突变将触发硬拦截。
   - 已知边界：通过公网 Relay 加载 Web Console 时，静态前端壳资源本身仍经 Relay 下发。
4. **Desktop Client (`apps/desktop`) / 桌面客户端**:
   - Desktop 默认拒绝无效 HTTPS 证书，对本地标题栏与远程 Console 启用 `contextIsolation: true`、`sandbox: true` 与 `nodeIntegration: false`。
5. **Credentials / 凭据安全**:
   - `rcodex-gateway setup` 生成的随机账号密码与 Token 仅存于本机配置文件中，请确保配置目录权限仅当前用户可读。
