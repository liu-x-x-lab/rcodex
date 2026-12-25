<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-hero-banner-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-hero-banner-light.svg" />
  <img src="docs/assets/readme-hero-banner-light.svg" width="100%" alt="rCodex — Self-Hosted Multi-Agent Workspace" />
</picture>

<h3>Command your AI team, anywhere.</h3>

<p>
  <a href="README.md">简体中文</a> &nbsp;·&nbsp; <strong>English</strong>
</p>

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL%20v3-141413?style=for-the-badge" alt="License: AGPL-3.0" /></a>
  <a href="https://www.npmjs.com/package/@rcodex-lab/gateway"><img src="https://img.shields.io/npm/v/@rcodex-lab/gateway?style=for-the-badge&color=D94E2A&label=gateway" alt="npm version" /></a>
  <a href="https://github.com/liu-x-x-lab/rcodex/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/liu-x-x-lab/rcodex/ci.yml?style=for-the-badge&label=CI" alt="CI Status" /></a>
  <img src="https://img.shields.io/badge/Node.js-22%2B-339933?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js 22+" />
</p>

<p>
  <a href="https://rcodex.org/"><strong>Website</strong></a> &nbsp;•&nbsp;
  <a href="#supported-ai-agent-runtimes"><strong>7 Runtimes</strong></a> &nbsp;•&nbsp;
  <a href="#local-first-architecture-and-anti-risk-controls"><strong>Architecture</strong></a> &nbsp;•&nbsp;
  <a href="#at-a-glance"><strong>Capabilities</strong></a> &nbsp;•&nbsp;
  <a href="#quick-start"><strong>Quick Start</strong></a> &nbsp;•&nbsp;
  <a href="#downloads"><strong>Downloads</strong></a>
</p>

<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/v2-hero-multi-device-dark.webp" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/v2-hero-multi-device-light.webp" />
  <img src="docs/assets/v2-hero-multi-device-dark.webp" width="100%" alt="rCodex multi-device workspace: Web Console V2 multi-agent BotGroup alongside mobile live approvals and steering" />
</picture>

<sub>Open-source, self-hosted multi-agent workspace · Browser Console ready out of the box, steer &amp; approve from mobile</sub>

</div>

<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-divider-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-divider-light.svg" />
  <img src="docs/assets/readme-divider-light.svg" width="100%" alt="" />
</picture>

## Supported AI Agent Runtimes

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-runtimes-matrix-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-runtimes-matrix-light.svg" />
  <img src="docs/assets/readme-runtimes-matrix-light.svg" width="100%" alt="rCodex supported AI Agent runtimes matrix with Official CLI & ACP direct integration: Codex, Claude Code, Antigravity, DevEco Code, PI Agent, DeepSeek Harness, and OpenAI-Compatible APIs" />
</picture>

<p align="center"><sub>Switch accounts in one place with live 5-hour &amp; weekly quotas · <a href="services/gateway/README.md">Provider &amp; runtime docs</a></sub></p>

<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-divider-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-divider-light.svg" />
  <img src="docs/assets/readme-divider-light.svg" width="100%" alt="" />
</picture>

## Local-First Architecture and Anti-Risk Controls

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-architecture-flow-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-architecture-flow-light.svg" />
  <img src="docs/assets/readme-architecture-flow-light.svg" width="100%" alt="rCodex local-first E2EE architecture: multi-device clients connect via rcodex-e2ee-v1 to local Gateway with official CLI direct auth, isolated account slots, and smart anti-risk cooldowns" />
</picture>

<br/>

<table>
  <tr>
    <td width="33.3%" valign="top">
      <strong>Official CLI Direct · No Proxy</strong><br/>
      <sub>Authenticates and executes locally via official CLIs and native ACP — no cloud reverse proxies, no header spoofing, and no shared account pools.</sub>
    </td>
    <td width="33.3%" valign="top">
      <strong>Isolated Account Slots</strong><br/>
      <sub>Each account runs in its own profile directory and env sandbox (isolated <code>HOME</code> / <code>XDG_RUNTIME_DIR</code>, shielding host keyrings &amp; D-Bus) to prevent credential bleed.</sub>
    </td>
    <td width="33.3%" valign="top">
      <strong>Smart Cooldown &amp; Failover</strong><br/>
      <sub>Distinguishes 5-hour vs. weekly quota windows; uses on-demand 0-token single-flight <code>/quota</code> checks (120s cache, no polling spam); cools down until upstream reset and fails over smoothly.</sub>
    </td>
  </tr>
</table>

- **Local disk &amp; end-to-end encryption**: Sessions and memory stay on your Gateway host (`GATEWAY_ALLOWED_PATHS` locks workspace roots; model inference calls your configured providers). Optional Relay is disabled by default; when enabled, all Relay traffic uses **`rcodex-e2ee-v1`** (ECDH P-256 + ECDSA + AES-256-GCM with Safety Number pinning), unreadable by relay servers.
- **Zero-code anonymous telemetry**: Reports minimal version/platform metadata at most once daily — **never source code, prompts, chats, paths, or credentials**. Disable anytime via `GATEWAY_USAGE_REPORT=off` or settings.

<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-divider-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-divider-light.svg" />
  <img src="docs/assets/readme-divider-light.svg" width="100%" alt="" />
</picture>

## At a Glance

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/assets/v2-botgroup-git-diff.webp" width="100%" alt="Read-only Git changes and branch diff drawer inside a BotGroup" />
      <br/>
      <strong>Multi-Agent Groups &amp; Read-Only Git Diff</strong><br/>
      <sub>PM, engineering, QA, and ops roles relay work via <code>@mention</code> across isolated Git Worktrees while a live side drawer shows read-only code diffs.</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/assets/v2-taskbots.webp" width="100%" alt="Agent roster, work digests, and scheduled inspection toggles" />
      <br/>
      <strong>Persistent Agents &amp; Schedules</strong><br/>
      <sub>Dedicated agents with custom personas, skills, and models run Cron jobs and periodic Heartbeat checks on autopilot, delivering daily digests.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/assets/v2-memory-center.webp" width="100%" alt="OpenViking Memory Center showing recall metrics, promotion queue, and four memory scopes" />
      <br/>
      <strong>OpenViking 4-Tier Memory &amp; RepoMap</strong><br/>
      <sub>Isolates project rules, group context, agent memory, and user preferences with on-demand L0/L1 recall, auto-staleness checks, review promotions, and RepoMap indexing.</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/assets/v2-providers-quota.webp" width="100%" alt="7 AI runtimes and live quota monitoring popover" />
      <br/>
      <strong>Unified Runtime Control &amp; Live Quotas</strong><br/>
      <sub>Manage all 7 runtimes and custom OpenAI-compatible endpoints in one view, monitor 5-hour and weekly quota windows, and switch accounts effortlessly.</sub>
    </td>
  </tr>
</table>

<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-divider-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-divider-light.svg" />
  <img src="docs/assets/readme-divider-light.svg" width="100%" alt="" />
</picture>

## Quick Start

Start **Gateway** on your computer or server first and open Console in your browser. Mobile and Desktop clients are optional add-ons.

**Option 1: Paste into Claude Code / Codex / Cursor (Recommended)**

```text
Install and start rCodex on this machine (install required Gateway first, then ask before installing optional Desktop):
1. Check OS and Node.js 22+. On macOS/Linux run curl -fsSL https://dl.rcodex.org/rcodex/install.sh | sh; on Windows run npm install -g @rcodex-lab/gateway, then rcodex-gateway setup, service install, and service start.
2. Verify http://localhost:8787/console is reachable and share the login URL and initial setup notes.
3. Only after Gateway works, ask if I want the optional Desktop client from dl.rcodex.org/rcodex/desktop/.
```

**Option 2: Manual Setup (Node.js 22+)**

```bash
npm install -g @rcodex-lab/gateway
rcodex-gateway setup
rcodex-gateway service install && rcodex-gateway service start
```

Open **`http://localhost:8787/console`** and sign in with the credentials printed by `setup`.

<details>
<summary><strong>Config paths, shell installer, OpenHarmony PC &amp; remote access</strong></summary>

<br/>

- **Linux / macOS one-line installer**: `curl -fsSL https://dl.rcodex.org/rcodex/install.sh | sh` ([Deployment guide](docs/deploy/npm-gateway-deployment.md))
- **Default config paths**: `%LOCALAPPDATA%\rCodex\Gateway\gateway.env` (Windows) · `~/.rcodex/gateway/gateway.env` (macOS / Linux). Run `rcodex-gateway config` to confirm; sign in with `GATEWAY_AUTH_USERNAME` / `GATEWAY_AUTH_PASSWORD`.
- **CLI &amp; background services**: Reuses existing local Codex CLI (macOS LaunchAgent checks the same Node bin directory). Uses Scheduled Task on Windows, LaunchAgent on macOS, and user systemd on Linux. Prebuilt clients need no Flutter or Android SDK.
- **OpenHarmony PC**: Install Node.js 22+ and the community Codex CLI ([OpenHarmony guide](docs/deploy/harmonyos-pc.md)). **Keep Terminal open** (minimizing is fine); closing the last window stops Gateway. Reopen and run `rcodex-gateway service start` to resume.
- **Remote devices**: Connect using a reachable Gateway IP or domain instead of `localhost`.

</details>

---

## Downloads

| Platform | Download | Notes |
| --- | --- | --- |
| **Web Console** | `http://<Gateway>/console` | Ready as soon as Gateway starts |
| **Android** | [Latest APK](https://dl.rcodex.org/rcodex/rCodex-latest.apk) | `arm64-v8a` devices only |
| **iOS** | [TestFlight](https://testflight.apple.com/join/K5SMwqa4) | [IPA archive](https://dl.rcodex.org/rcodex/rCodex-latest.ipa) also available |
| **Windows** | [Installer (.exe)](https://dl.rcodex.org/rcodex/desktop/rCodex-windows-x64-setup.exe) | Win 10/11 x64 · [Guide](docs/deploy/windows-desktop-client.md) |
| **macOS** | [DMG (.dmg)](https://dl.rcodex.org/rcodex/desktop/rCodex-macos-arm64.dmg) | Apple Silicon · [Guide](docs/deploy/macos-desktop-client.md) |

> Mobile and Desktop apps connect to an existing Gateway (no bundled backend). See latest updates in [Release Notes](https://dl.rcodex.org/rcodex/releases/latest.html).

---

<details>
<summary><strong>CLI management, build from source &amp; full docs</strong></summary>

<br/>

**Updates &amp; CLI**

```bash
rcodex-gateway service update    # Update Gateway and restart (preserves config & history)
rcodex-gateway service status    # Check service status
rcodex-gateway config            # Inspect active config (secrets hidden)
rcodex-gateway service restart   # Restart service
rcodex-gateway service stop      # Stop service
```

**Build from source (from repo root)**

- **Gateway**: `cd services/gateway && npm ci && npm run build && npm test` (run from source: `node dist/cli.js setup` / `start`)
- **Mobile (Flutter · Dart 3.12+)**: `cd apps/mobile && flutter pub get && flutter analyze && flutter test`
- **Desktop (Electron)**: `cd apps/desktop && npm ci && npm run check && npm start` ([Docs](apps/desktop/README.md))

**Repository &amp; Documentation** (detailed guides are maintained in Chinese)

| Path / Guide | Description |
| --- | --- |
| `apps/console` · `apps/mobile` · `apps/desktop` | Web Console V2, Flutter Mobile, Electron Desktop |
| `services/gateway` · `plugins/feishu` · `clients/esp32-board` | Gateway core, Feishu plugin, ESP32-P4 display |
| [Gateway deployment](docs/deploy/npm-gateway-deployment.md) · [Capabilities](services/gateway/README.md) | Installation, services, upgrades &amp; runtimes |
| [Dev guidelines](agents-dev.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) | Engineering rules, PR guide &amp; private disclosure |
| [Feishu plugin](plugins/feishu/README.md) · [ESP32 display](clients/esp32-board/README.md) · [Upgrade guide](https://dl.rcodex.org/rcodex/deploy.html) | Optional channels, hardware display &amp; changelog |

</details>

---

## Support

- **Magpie plugin (community)**: [magpie-agent-rcodex](https://github.com/roMummy/magpie-agent-rcodex) — pick models on Magpie's **Agents** page and sync them to your local rCodex Gateway, with multi-model switching and reversible restore.
- **Issues &amp; feedback**: [GitHub Issues](https://github.com/liu-x-x-lab/rcodex/issues).

## License &amp; Enterprise

- **Open Source**: Licensed under **GNU AGPL-3.0 (`AGPL-3.0-only`)** ([LICENSE](LICENSE)) — free for personal and AGPL-compliant use. Network deployments of modified versions must disclose source per AGPL-3.0. Third-party and bundled font notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **Commercial &amp; Enterprise**: Need a commercial license without AGPL-3.0 obligations, enterprise governance (RBAC, SSO/directory sync, audit logs, shared quota pools), or managed high-availability Relay (community edition keeps protocol compatibility only)? Contact us via the [website](https://rcodex.org/) or **`business@rcodex.org`**.
- **Community**: PRs &amp; issues welcome ([Code of Conduct](CODE_OF_CONDUCT.md); report vulnerabilities privately via [SECURITY.md](SECURITY.md)) · Community link: [LINUX DO](https://linux.do/)

<br/>

<div align="center">
  <a href="https://github.com/liu-x-x-lab/rcodex">
    <img src="https://api.star-history.com/svg?repos=liu-x-x-lab/rcodex&type=Date" width="560" alt="Star History Chart" />
  </a>
</div>
