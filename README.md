<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-hero-banner-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-hero-banner-light.svg" />
  <img src="docs/assets/readme-hero-banner-light.svg" width="100%" alt="rCodex — Self-Hosted Multi-Agent Workspace" />
</picture>

<h3>随时随地，指挥你的 AI 团队。</h3>

<p>
  <strong>简体中文</strong> &nbsp;·&nbsp; <a href="README.en.md">English</a>
</p>

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL%20v3-141413?style=for-the-badge" alt="License: AGPL-3.0" /></a>
  <a href="https://www.npmjs.com/package/@rcodex-lab/gateway"><img src="https://img.shields.io/npm/v/@rcodex-lab/gateway?style=for-the-badge&color=D94E2A&label=gateway" alt="npm version" /></a>
  <a href="https://github.com/liu-x-x-lab/rcodex/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/liu-x-x-lab/rcodex/ci.yml?style=for-the-badge&label=CI" alt="CI Status" /></a>
  <img src="https://img.shields.io/badge/Node.js-22%2B-339933?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js 22+" />
</p>

<p>
  <a href="https://rcodex.org/"><strong>官网</strong></a> &nbsp;•&nbsp;
  <a href="#支持的-ai-agent-运行时"><strong>7 大运行时</strong></a> &nbsp;•&nbsp;
  <a href="#自托管架构与账号防风控"><strong>非反代架构</strong></a> &nbsp;•&nbsp;
  <a href="#核心场景"><strong>核心场景</strong></a> &nbsp;•&nbsp;
  <a href="#快速开始"><strong>快速开始</strong></a> &nbsp;•&nbsp;
  <a href="#下载客户端"><strong>下载客户端</strong></a>
</p>

<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/v2-hero-multi-device-dark.webp" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/v2-hero-multi-device-light.webp" />
  <img src="docs/assets/v2-hero-multi-device-dark.webp" width="100%" alt="rCodex 多端协同实景：Web Console V2 多智能体协作群与手机端实时审批追问同框" />
</picture>

<sub>开源自托管多智能体工作台 · Web Console 装完即用，手机随时插话、审批与拍板</sub>

</div>

<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-divider-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-divider-light.svg" />
  <img src="docs/assets/readme-divider-light.svg" width="100%" alt="" />
</picture>

## 支持的 AI Agent 运行时

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-runtimes-matrix-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-runtimes-matrix-light.svg" />
  <img src="docs/assets/readme-runtimes-matrix-light.svg" width="100%" alt="rCodex 支持的 7 大 AI Agent 运行时与官方 CLI 直连生态矩阵：Codex、Claude Code、Antigravity、DevEco Code、PI Agent、DeepSeek Harness 与 OpenAI 兼容服务" />
</picture>

<p align="center"><sub>多账号一屏切号、实时监控 5 小时与周额度 · 详见 <a href="services/gateway/README.md">运行时与能力配置</a></sub></p>

<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-divider-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-divider-light.svg" />
  <img src="docs/assets/readme-divider-light.svg" width="100%" alt="" />
</picture>

## 自托管架构与账号防风控

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-architecture-flow-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-architecture-flow-light.svg" />
  <img src="docs/assets/readme-architecture-flow-light.svg" width="100%" alt="rCodex 本地优先架构：多端经 rcodex-e2ee-v1 加密直连本地 Gateway，原生官方 CLI 直连非反代、多账号物理隔离与智能防风控冷却" />
</picture>

<br/>

<table>
  <tr>
    <td width="33.3%" valign="top">
      <strong>官方 CLI 直连 · 拒绝反代</strong><br/>
      <sub>通过官方 CLI 与原生 ACP 协议在本机认证执行，不做云端反代、不劫持协议、不共享号池，从根源避开中转连坐封号风险。</sub>
    </td>
    <td width="33.3%" valign="top">
      <strong>多账号物理隔离槽位</strong><br/>
      <sub>每个账号运行在独立配置目录与环境变量沙盒（隔离 <code>HOME</code> / <code>XDG_RUNTIME_DIR</code>，屏蔽宿主机密钥环与 D-Bus），严防凭据串号。</sub>
    </td>
    <td width="33.3%" valign="top">
      <strong>防风控冷却与平滑切号</strong><br/>
      <sub>精准区分 5 小时滑窗与 7 天周限；按需走内置 <code>/quota</code> 0-Token 单飞探测（120s 缓存，拒绝高频轮询）；撞限流按真实重置时间冷却并切备号。</sub>
    </td>
  </tr>
</table>

- **本地目录与端到端加密**：会话与记忆留在你的 Gateway 主机（`GATEWAY_ALLOWED_PATHS` 锁定目录边界，模型推理发往你配置的 Provider）；可选 Relay 默认关闭，开启即默认走 **`rcodex-e2ee-v1`**（ECDH P-256 + ECDSA + AES-256-GCM，支持安全码核对与公钥变更拦截），中继无法读取内容。
- **零代码匿名统计**：默认每日最多上报一次脱敏版本/平台元数据，**绝不上报代码、提示词、对话、路径或凭据**；设 `GATEWAY_USAGE_REPORT=off` 或在设置中随时关闭。

<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-divider-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-divider-light.svg" />
  <img src="docs/assets/readme-divider-light.svg" width="100%" alt="" />
</picture>

## 核心场景

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/assets/v2-botgroup-git-diff.webp" width="100%" alt="协作群右侧只读 Git 变更与分支对比抽屉" />
      <br/>
      <strong>多角色协作群 &amp; 只读 Git Diff</strong><br/>
      <sub>PM / 研发 / QA / 运维按角色 <code>@提及</code> 自动接力，独立 Git Worktree 互不踩踏，右侧实时审阅只读代码 Diff，随时插话纠偏。</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/assets/v2-taskbots.webp" width="100%" alt="智能体花名册、工作日报与定时巡检配置" />
      <br/>
      <strong>常驻智能体 &amp; 定时巡检</strong><br/>
      <sub>每个数字员工拥有独立人设、技能包与指定模型；支持 Cron 定时任务与 Heartbeat 周期值守，夜间巡检、日报汇总自动交付。</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/assets/v2-memory-center.webp" width="100%" alt="OpenViking 记忆共治中心：检索统计、待审晋升队列与四层作用域记忆库" />
      <br/>
      <strong>OpenViking 四层记忆 &amp; RepoMap</strong><br/>
      <sub>项目规范、群上下文、个体经验与用户偏好四层隔离；L0/L1 按需召回、代码变动自动标过期、人工队列审核晋升，内置符号索引省 Token。</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/assets/v2-providers-quota.webp" width="100%" alt="7 大 AI 运行时管理与实时额度监控弹窗" />
      <br/>
      <strong>统一模型控制面 &amp; 实时配额</strong><br/>
      <sub>集中管理 7 大运行时与自定义 API 端点，实时查看 5 小时滑窗与周额度余量，跨设备无缝切换账号与推理档位。</sub>
    </td>
  </tr>
</table>

<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-divider-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-divider-light.svg" />
  <img src="docs/assets/readme-divider-light.svg" width="100%" alt="" />
</picture>

## 快速开始

先在电脑或服务器启动 **Gateway**，打开浏览器即可使用全部功能；手机 App 与桌面端按需选装。

**方式一：发给 Claude Code / Codex / Cursor，让 AI 帮我装（推荐）**

```text
帮我在这台电脑安装并启动 rCodex（先装必装核心 Gateway，验证后再按需装 Desktop）：
1. 检查系统与 Node.js 22+；macOS/Linux 执行 curl -fsSL https://dl.rcodex.org/rcodex/install.sh | sh，Windows 用 npm install -g @rcodex-lab/gateway 并完成 rcodex-gateway setup 与后台服务启动。
2. 确认 http://localhost:8787/console 可访问，把登录地址和初始信息告诉我。
3. Gateway 跑通后先问我是否需要可选 Desktop 体验端，需要再按系统下载 dl.rcodex.org/rcodex/desktop/ 官方安装包。
```

**方式二：手动安装（Node.js 22+）**

```bash
npm install -g @rcodex-lab/gateway
rcodex-gateway setup
rcodex-gateway service install && rcodex-gateway service start
```

打开 **`http://localhost:8787/console`**，用 `setup` 生成的账号密码登录即可开工。

<details>
<summary><strong>配置路径、一键脚本、鸿蒙 PC 说明与多设备连接</strong></summary>

<br/>

- **Linux / macOS 一键脚本**：`curl -fsSL https://dl.rcodex.org/rcodex/install.sh | sh`（[详细部署指南](docs/deploy/npm-gateway-deployment.md)）
- **默认配置路径**：Windows 为 `%LOCALAPPDATA%\rCodex\Gateway\gateway.env`，macOS / Linux 为 `~/.rcodex/gateway/gateway.env`（以 `rcodex-gateway config` 输出为准；登录使用其中的 `GATEWAY_AUTH_USERNAME` / `GATEWAY_AUTH_PASSWORD`）。
- **CLI 与后台服务**：Gateway 可复用本机已安装的 Codex CLI（macOS 后台服务自动探测同 Node 目录）；后台服务分别采用 Windows 计划任务、macOS LaunchAgent、Linux 用户级 systemd。使用预构建客户端无需 Flutter 或 Android SDK。
- **OpenHarmony PC**：安装系统 Node.js 22+ 与社区版 Codex（[鸿蒙 PC 指南](docs/deploy/harmonyos-pc.md)）。**请保留终端窗口（可最小化）**，关闭最后一个终端会停止 Gateway；重开终端执行 `rcodex-gateway service start` 即可恢复。
- **跨设备访问**：手机或其他电脑请填可访问的 Gateway IP / 域名（勿填 `localhost`）。

</details>

---

## 下载客户端

| 平台 | 入口 | 说明 |
| --- | --- | --- |
| **Web Console** | `http://<Gateway>/console` | 装完 Gateway 即用，零客户端安装 |
| **Android** | [下载 APK](https://dl.rcodex.org/rcodex/rCodex-latest.apk) | 仅支持 `arm64-v8a` |
| **iOS** | [TestFlight 安装](https://testflight.apple.com/join/K5SMwqa4) | 另提供 [IPA 留档](https://dl.rcodex.org/rcodex/rCodex-latest.ipa) |
| **Windows** | [下载 .exe](https://dl.rcodex.org/rcodex/desktop/rCodex-windows-x64-setup.exe) | Win 10/11 x64 · [说明](docs/deploy/windows-desktop-client.md) |
| **macOS** | [下载 .dmg](https://dl.rcodex.org/rcodex/desktop/rCodex-macos-arm64.dmg) | Apple Silicon · [说明](docs/deploy/macos-desktop-client.md) |

> 手机与桌面客户端均连接已有 Gateway（不含本地后端）。查看最新版本变动：[更新日志](https://dl.rcodex.org/rcodex/releases/latest.html)。

---

<details>
<summary><strong>运维命令、源码开发与完整文档导航</strong></summary>

<br/>

**升级与日常管理**

```bash
rcodex-gateway service update    # 更新 Gateway 并重启（保留配置与会话）
rcodex-gateway service status    # 查看运行状态
rcodex-gateway config            # 查看生效配置（凭据脱敏）
rcodex-gateway service restart   # 重启后台服务
rcodex-gateway service stop      # 停止后台服务
```

**源码构建（仓库根目录起）**

- **Gateway**：`cd services/gateway && npm ci && npm run build && npm test`（源码启动：`node dist/cli.js setup` / `start`）
- **移动端（Flutter · Dart 3.12+）**：`cd apps/mobile && flutter pub get && flutter analyze && flutter test`
- **桌面端（Electron）**：`cd apps/desktop && npm ci && npm run check && npm start`（[文档](apps/desktop/README.md)）

**仓库与文档索引**

| 目录 / 文档 | 说明 |
| --- | --- |
| `apps/console` · `apps/mobile` · `apps/desktop` | Web 控制台、Flutter 移动端、Electron 桌面端 |
| `services/gateway` · `plugins/feishu` · `clients/esp32-board` | Gateway 核心、飞书插件、ESP32-P4 状态看板 |
| [Gateway 部署](docs/deploy/npm-gateway-deployment.md) · [能力与配置](services/gateway/README.md) | 安装、后台服务、升级与多运行时配置 |
| [协作者研发约定](agents-dev.md) · [贡献指南](CONTRIBUTING.md) · [安全政策](SECURITY.md) | 工程规范、PR 流程与私密漏洞上报 |
| [飞书插件](plugins/feishu/README.md) · [ESP32 看板](clients/esp32-board/README.md) · [升级说明](https://dl.rcodex.org/rcodex/deploy.html) | 扩展渠道、硬件看板与版本日志 |

</details>

---

## 支持

- **Magpie 插件（社区）**：[magpie-agent-rcodex](https://github.com/roMummy/magpie-agent-rcodex) —— 在 Magpie 的 **Agents** 页面选择模型，自动同步到本机 rCodex Gateway，支持多模型切换与可逆恢复。
- **问题与建议**：欢迎通过 [GitHub Issues](https://github.com/liu-x-x-lab/rcodex/issues) 反馈。

## 许可证与商业授权

- **开源社区版**：遵循 **GNU AGPL-3.0 (`AGPL-3.0-only`)** 协议（[LICENSE](LICENSE)），面向个人与遵守 AGPL-3.0 条款的开源场景永久免费；修改并对外提供网络服务须按协议公开对应修改源码。第三方组件与字体授权见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- **商业授权与企业版**：如需免除 AGPL-3.0 传染义务的商业私有化授权、企业级治理（RBAC、SSO/组织同步、审计日志、团队配额池）或官方托管高速 Relay（社区版仅保留协议对接），欢迎通过 [官网](https://rcodex.org/) 或 **`business@rcodex.org`** 联系。
- **参与贡献 & 友链**：欢迎提 Issue / PR（请遵循 [行为准则](CODE_OF_CONDUCT.md)，安全漏洞请勿公开披露并走 [SECURITY.md](SECURITY.md)）· 友情链接：[LINUX DO 社区](https://linux.do/)

<br/>

<div align="center">
  <a href="https://github.com/liu-x-x-lab/rcodex">
    <img src="https://api.star-history.com/svg?repos=liu-x-x-lab/rcodex&type=Date" width="560" alt="Star History Chart" />
  </a>
</div>
