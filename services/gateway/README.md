# rCodex Gateway

Command your AI team, anywhere. Self-hosted rCodex Gateway for orchestrating multi-scenario AI agents and groups (coding, design, content, research, operations) across Web Console, desktop, and mobile clients.

## Features

- **Multi-Runtime Sessions**: Manage Codex, Claude Code, and assistant sessions with live streaming, diffs, approvals, and subagent tracking.
- **Built-in Console & Automation**: Web Console V2, scheduled tasks, memory governance, and notification channels (WeChat iLink, Feishu plugin).
- **Encrypted Remote Access**: Optional outbound Relay with end-to-end encryption (E2EE) and direct UDP P2P tunneling.
- **Local-First Control**: Workspaces, session history, provider credentials, and permissions stay on your own machine.

## Quick Start

Requires **Node.js >= 22.13.0**.

```bash
npm install -g @rcodex-lab/gateway
rcodex-gateway setup
rcodex-gateway start
```

One-command install (Linux / macOS):

```bash
curl -fsSL https://dl.rcodex.org/rcodex/install.sh | sh
```

## Local file access

Bot groups can preview and download files referenced in their own stored messages, provided the files are inside the configured filesystem roots and pass sensitive-path checks. Referenced files are read-only; a copy of up to 50 MiB can be saved to the group's deliverables. The message lookup is bounded, so very old references may need to be posted again.

Gateway-side app launching is on by default. Set `GATEWAY_ALLOW_LOCAL_APP_OPEN=false` to disable it. This fallback accepts authenticated, direct loopback requests only and opens temporary read-only copies. Relay, remote nodes, P2P, and Desktop proxies cannot use it.

## Links

- Homepage: [https://rcodex.org](https://rcodex.org)
- Deployment Guide: [https://dl.rcodex.org/rcodex/deploy.html](https://dl.rcodex.org/rcodex/deploy.html)
- License: AGPL-3.0-only
