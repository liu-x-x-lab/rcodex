# Third-Party Notices / 第三方组件与资产声明

rCodex is licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** (see [LICENSE](LICENSE)). This document summarizes third-party code, fonts, runtime assets, and prebuilt helper binaries included in or referenced by this repository, along with their respective license terms.

---

## 1. Bundled & Adapted Third-Party Software

### OpenMausBot (Gateway Memory Capture Adaptation)
- **Upstream**: https://github.com/milind-soni/OpenMausBot (revision `c444029f3dc97a65caab20b4c9a9f398f435c2f2`)
- **License**: Apache License, Version 2.0 (one-way compatible with GNU AGPL-3.0)
- **Notices**: [services/gateway/third-party-notices/OpenMausBot/LICENSE](services/gateway/third-party-notices/OpenMausBot/LICENSE) and [services/gateway/third-party-notices/OpenMausBot/NOTICE](services/gateway/third-party-notices/OpenMausBot/NOTICE)

### OpenClaw Control UI Background Assets
- **Files**: `services/gateway/src/console-assets/claw-light.webp`, `claw-dark.webp`
- **License**: MIT License (Copyright © 2026 OpenClaw Foundation)
- **License Text**: [services/gateway/src/console-assets/OpenClaw-background-LICENSE.txt](services/gateway/src/console-assets/OpenClaw-background-LICENSE.txt)

### Gateway Console Runtime Vendor Assets
- **Assets**:
  - `@fontsource-variable/inter` 5.2.8 — SIL Open Font License 1.1 (`OFL-1.1`)
  - `marked` 18.0.11 — MIT License
  - CodeMirror 6 (`@codemirror/*`) — MIT License
- **License Summary & Texts**: [services/gateway/src/console-assets/vendor/THIRD_PARTY_LICENSES.txt](services/gateway/src/console-assets/vendor/THIRD_PARTY_LICENSES.txt)

### Flutter Desktop WebView
- **Packages**: `flutter_inappwebview` 6.1.5 and its macOS/Windows platform implementations — Apache License, Version 2.0
- **Upstream**: [flutter_inappwebview](https://github.com/pichillilorenzo/flutter_inappwebview)
- **macOS transitive Pod**: `OrderedSet` 6.0.3 — MIT License ([upstream](https://github.com/Weebly/OrderedSet))
- **Boundary**: Packages are resolved by `pub`/CocoaPods; no upstream source is copied into this repository.

### Console Component Test DOM
- **Packages**: `@happy-dom/global-registrator` and `happy-dom` (test only; not bundled into the Console runtime)
- **Upstream & License**: [Happy DOM](https://github.com/capricorn86/happy-dom), MIT License

### Gateway Console V2 Core Dependencies (`apps/console`)
- `@novnc/novnc` (`^1.7.0`) — Mozilla Public License 2.0 (`MPL-2.0`)
- `@fontsource-variable/geist` (`^5.3.0`) — SIL Open Font License 1.1 (`OFL-1.1`)
- `shiki` (`^4.6.0`) — MIT License
- `lucide-react` (`^1.85.0`) — ISC License
- **Boundary**: Installed via `pnpm` during build; license texts are retained in upstream npm packages.

### Gateway Legacy Console Bundled Fonts
- **Files**: `services/gateway/src/console-assets/fonts/`
  - Instrument Sans — SIL Open Font License 1.1 (`OFL-1.1`) — [services/gateway/src/console-assets/fonts/instrument-sans-OFL.txt](services/gateway/src/console-assets/fonts/instrument-sans-OFL.txt)
  - JetBrains Mono — SIL Open Font License 1.1 (`OFL-1.1`) — [services/gateway/src/console-assets/fonts/jetbrains-mono-OFL.txt](services/gateway/src/console-assets/fonts/jetbrains-mono-OFL.txt)

### Shared UI Kit Open-Source Fonts (`packages/rcodex_ui_kit`)
- **Files**: `packages/rcodex_ui_kit/assets/fonts/`
  - Geist — SIL Open Font License 1.1 (`OFL-1.1`) — [packages/rcodex_ui_kit/assets/fonts/Geist-OFL.txt](packages/rcodex_ui_kit/assets/fonts/Geist-OFL.txt)
  - JetBrains Mono — SIL Open Font License 1.1 (`OFL-1.1`) — [packages/rcodex_ui_kit/assets/fonts/JetBrainsMono-OFL.txt](packages/rcodex_ui_kit/assets/fonts/JetBrainsMono-OFL.txt)

### Mobile & ESP32 Open-Source Fonts
- **JetBrains Mono** (`apps/mobile/assets/fonts/jetbrains-mono/`, `clients/esp32-board/firmware/fonts/JetBrainsMono-Regular.ttf`): SIL Open Font License 1.1 (`OFL-1.1`) — [apps/mobile/assets/fonts/licenses/JETBRAINS-MONO-OFL.txt](apps/mobile/assets/fonts/licenses/JETBRAINS-MONO-OFL.txt)
- **Source Han Sans CN (思源黑体)** (`clients/esp32-board/firmware/fonts/SourceHanSansCN-Regular.ttf`): SIL Open Font License 1.1 (`OFL-1.1`)

---

## 2. Non-AGPL Font Asset Notice (Alibaba PuHuiTi 2.0 / 阿里巴巴普惠体 2.0)

- **Files**: `apps/mobile/assets/fonts/alibaba-puhuiti-2/AlibabaPuHuiTi-2-*.ttf`
- **Copyright**: Copyright © 2020-2021 Alibaba (China) Co., Ltd. All rights reserved.
- **Notice Files**: [apps/mobile/assets/fonts/licenses/ALIBABA-PUHUITI-2-README.md](apps/mobile/assets/fonts/licenses/ALIBABA-PUHUITI-2-README.md), [ALIBABA-PUHUITI-2-package.json](apps/mobile/assets/fonts/licenses/ALIBABA-PUHUITI-2-package.json)
- **Important Boundary / 重要边界说明**:
  - Alibaba PuHuiTi 2.0 is **not** licensed under `AGPL-3.0-only`. It is governed by Alibaba's free commercial font license terms and is bundled strictly as a UI font asset.
  - 阿里巴巴普惠体 2.0 版权归阿里巴巴（中国）有限公司所有，遵循其独立免费商用字体协议，**不适用 AGPL-3.0 协议**。若您对本项目进行二次分发或修改打包，须单独遵守该字体的原始授权条款，或在 `apps/mobile/pubspec.yaml` 中替换为系统字体或 SIL OFL 开源字体。

---

## 3. Prebuilt Windows Helper Binaries

- **Files**:
  - `services/gateway/runtime/windows-x64/rcodex-windows-launcher.exe`
  - `services/gateway/runtime/windows-arm64/rcodex-windows-launcher.exe`
- **Corresponding Source Code**: [services/gateway/native/windows-launcher/](services/gateway/native/windows-launcher/) (Go source code, licensed under `AGPL-3.0-only`)
- **Reproducible Build / 源码复现编译**:
  ```bash
  cd services/gateway/native/windows-launcher
  GOOS=windows GOARCH=amd64 go build -o ../../runtime/windows-x64/rcodex-windows-launcher.exe .
  GOOS=windows GOARCH=arm64 go build -o ../../runtime/windows-arm64/rcodex-windows-launcher.exe .
  ```

---

## 4. External & Optional Agent Runtimes

External AI CLI/SDK runtimes (such as Codex CLI, Claude Code, PI Agent, and third-party model APIs) and package registry dependencies installed via `npm`, `pub`, or `idf_component.yml` remain governed by their respective upstream licenses and terms of service.

- **`@anthropic-ai/claude-agent-sdk` (`services/gateway/package.json`)**: Declared strictly as a `devDependency` / optional external runtime interface for development and testing. It is **not** bundled into the published `@rcodex-lab/gateway` `dist/` artifact.
- **`@larksuiteoapi/node-sdk` (`plugins/feishu/package.json`)**: MIT License (compatible with `AGPL-3.0-only`).

### Third-Party Provider Brand Marks (Non-AGPL Trademark Notice)
- **Files**:
  - `apps/mobile/assets/icons/providers/` (`openai.svg`, `anthropic.svg`, `google.svg`, `deepseek.svg`, `mistral.svg`, `meta.svg`)
  - `docs/assets/readme-runtimes-matrix-light.svg`, `docs/assets/readme-runtimes-matrix-dark.svg` (embedded third-party brand marks for OpenAI, Anthropic, Google, and DeepSeek)
- **Boundary**: These SVG marks are third-party brand trademarks belonging to their respective owners and are used solely to identify compatible AI model providers. They are **not** relicensed under `AGPL-3.0-only`.

Key cryptographic dependencies added for Relay E2EE (`packages/rcodex_protocol/pubspec.yaml` and `apps/mobile/pubspec.yaml`):
- `cryptography` (`packages/rcodex_protocol/pubspec.yaml`) — Apache License, Version 2.0 (compatible with `AGPL-3.0-only`)
- `pointycastle` — MIT License (compatible with `AGPL-3.0-only`)
- `stream_channel` — BSD-3-Clause License (compatible with `AGPL-3.0-only`)
