# rCodex 协作者研发约定（Development Guidelines）

> L1 通用工程规约：开发对应模块或提交前按需查阅，无需每次会话启动预读。

本文档面向 rCodex 的开源协作者与 AI 编程助手，统一约定各端架构红线、代码规范、性能边界与本地校验要求。

> 参与协作前，请一并阅读 [CONTRIBUTING.md](CONTRIBUTING.md)、[SECURITY.md](SECURITY.md) 与开源协议 [LICENSE](LICENSE)（`AGPL-3.0-only`）。

---

## 1. 基本协作原则

1. **先同步后开发**：修改代码前先执行 `git pull` 获取最新主分支代码。
2. **聚焦单一问题**：每次改动聚焦一个明确目标，不夹带无关重构或顺手格式化；保持单文件体积可控，按职责拆分模块。
3. **保护工作区与历史**：不回退他人的已有改动；遇到无关的本地未跟踪文件保持不动。
4. **严禁提交私密与本地产物**：
   - 不提交任何 API Key、Token、密码、签名证书、`.env` / `*.local.env`、内网 IP 或本机绝对路径。
   - 不将个人/团队开发日志、临时计划草稿或本机调试证据提交到公开仓库。
5. **注释与文档同步**：
   - 为非显而易见的状态机、并发保护、协议兼容与安全边界补充清晰的中文注释（说明“为什么”，而非重复“做什么”）。
   - 改动安装步骤、命令行入口、环境变量或支持平台时，同步更新 [README.md](README.md) 与 [README.en.md](README.en.md)。

---

## 2. 产品文案与多语言约定

- **只写产品信息**：界面与提示文案只呈现用户需要理解和操作的信息；禁止把研发过程、方案迭代、实现细节、调试说明或“这是第几版/怎么改的”等过程性描述写进 UI。
- **保持中英文同步**：
  - 移动端：所有用户可见中文文案统一通过国际化入口调用，并在 `apps/mobile/lib/l10n/app_text.dart` 提供完整英文映射。
  - Gateway Console：新增静态或动态 UI 文案须同步补齐英文词条（受 `services/gateway/src/console-assets.test.ts` 校验）。

---

## 3. 性能与数据规模边界（必做）

任何功能开发与缺陷修复都必须先明确性能与容量边界，并在 PR 说明中记录验证依据：

1. **明确上限**：对列表渲染、分页拉取、文件读取、内存缓存、队列长度与并发任务设置明确上界，避免无界增长。
2. **关键路径开销**：不在高频渲染、滚动、流式增量推送或心跳回调中执行全量扫描、深拷贝、重计算或多余网络请求。
3. **流式与资源释放**：大文件上传/下载采用流式读写；定时器、监听器、WebSocket、子进程与动画句柄必须在退出、失焦或页面销毁时同步清理。
4. **隐私与日志边界**：认证凭据、请求/响应敏感载荷与第三方密钥严禁明文写入磁盘日志或接口返回体。

---

## 4. 单文件体积与模块化拆分约束（AI 与人类协作红线）

为了控制代码认知负荷、提升人类评审与 AI 辅助改动的上下文命中率（避免单文件过大导致阅读截断、跨区误伤与样式/状态冲突），所有新增与重构代码须遵循以下单文件行数与职责拆分约束：

### 4.1 单文件行数上限

| 文件类型 | 推荐上限（软红线） | 硬上限 | 说明 |
| --- | --- | --- | --- |
| 业务源码（`.ts` / `.js` / `.mjs` / `.dart`） | `<= 500 行` | `<= 800 行` | 新建业务模块严禁超过 800 行；单一职责清晰，便于单次完整阅读与精确修改 |
| 样式与模板（`.css` / `.html`） | `<= 600 行` | `<= 1,000 行` | 按页面/组件域拆分为独立文件，使用明确的类名前缀隔离作用域，禁止往总表无节制追加 |
| 测试文件（`*.test.ts` / `*_test.dart`） | `<= 800 行` | `<= 1,200 行` | 按被测子模块一对一拆测，避免将多域回归断言堆叠在单一巨型测试文件中 |

> **豁免范围**：自动生成的锁文件（`package-lock.json`、`pubspec.lock`）、第三方 `vendor/` 静态产物、测试数据固件（`test-fixtures/`）不受上述行数上限约束；大型多语言词典（如 `app_text.dart`、`console-i18n.js`）若超过上限，优先按功能域拆分或保持纯静态键值映射、不夹带业务逻辑。

### 4.2 历史超标文件治理（棘轮原则：只减不增）

- 对仓库中已超过硬上限的历史大文件，**严禁继续追加新功能模块、新 HTTP 路由或新页面逻辑**。
- 在历史大文件中修复缺陷时，允许局部微调；凡需新增超过 **80 行** 逻辑的改动，**必须先抽出独立子模块**（将新增能力或相邻旧职责迁出），保证改动后原文件净行数不增反减。

### 4.3 职责分层与拆分准则

1. **入口与路由薄层化**：服务入口文件（如 `services/gateway/src/index.ts`）仅负责配置组装、依赖注入、生命周期启停与路由挂载；HTTP 路由按业务域拆至 `routes/`，单个路由模块只做参数解析、鉴权校验与调用对应 Service。
2. **核心管理器去耦合**：核心编排器仅保留统一状态机与调度协调；纯辅助计算、持久化读写、事件投影与不同 Agent 运行时适配分别下沉到独立子模块。新增外部 Agent 运行时或通知渠道必须以独立适配器文件接入，禁止在中心类持续堆叠 `if/else` 分支。
3. **函数粒度控制**：单个函数尽量控制在 **80 行以内**；若单函数内包含多层分支或同时承担数据解析、IO 与状态变更，应拆分为命名清晰的纯函数或私有步骤函数。
4. **前端原生模块隔离**：Console 前端优先复用原生 ES Modules（`import/export`）按视图域拆分脚本与样式，不把新功能堆回单一大脚本或全局样式表。

---

## 5. 各模块工程红线

### 5.1 Gateway & Web Console (`services/gateway`)

- **运行环境与分发格式**：基于 Node.js `>= 22.13.0` 与 TypeScript ESM；`@rcodex-lab/gateway` npm 包仅允许分发 `dist/`、`package.json`、`README.md`、`LICENSE`，**严禁**包含 `src/`、`*.ts`、测试文件、`.env` 或 `.git`。
- **Console 静态资源本地化**：Web Console 必须离线自洽，**禁止**回源加载外部 CDN 字体、样式或脚本。
- **动效与动画协议边界**：Console 动效仅使用原生 Web Animations API，且只动画化合成层属性（`transform`、`opacity`），禁止动画化 `width`/`height`/`top`/`left` 等触发布局重排的属性；遵守 `prefers-reduced-motion: reduce`。禁止引入非自由或与 `AGPL-3.0-only` 冲突的前端库。
- **目录与认证边界**：通过 `GATEWAY_ALLOWED_PATHS` 严格限制工作区访问，不绕过认证或暴露内部调试接口到未授权路由。

### 5.2 Mobile App (`apps/mobile`)

- 必读 [移动端架构规约与防腐化门禁](docs/architecture/mobile-architecture-spec.md)，提交前在根目录运行 `node scripts/check_mobile_architecture.mjs --check`。

- **目标平台边界**：Flutter `3.44` / Dart `^3.12.0`，仅面向 **Android** 与 **iOS** 移动端；不要生成或恢复 `windows/`、`macos/`、`linux/` 或 `lib/desktop/` 桌面端代码。
- **Android 架构与构建**：
  - 正式发布包仅支持 `arm64-v8a`，不再打包或恢复 `armeabi-v7a`、`x86`、`x86_64`。
  - 保持 `apps/mobile/android/gradle.properties` 中的 `org.gradle.vfs.watch=false` 规避 Gradle watcher 冲突。
  - Android 正式签名通过本地未跟踪的 `apps/mobile/android/key.properties` 注入（未提供时 release 构建自动回退 debug 签名以便本地验证）。
- **iOS 签名分离**：
  - 本地手动签名请复制 `apps/mobile/ios/Flutter/LocalSigning.xcconfig.example` 为 `LocalSigning.xcconfig`（已 gitignore）；严禁将个人 `DEVELOPMENT_TEAM` 或签名描述文件硬编码进 `project.pbxproj`。
  - 保持原有 Bundle ID / Application ID 不变，避免破坏既有用户覆盖升级与通知权限。

### 5.3 Desktop Client (`apps/desktop`)

- **纯宿主定位**：基于 Electron 44（面向 Windows x64 与 macOS arm64），仅连接已有 Gateway 并加载远程 `/console`，不内置 Gateway、不建立第二套本地业务数据库或后台轮询。
- **安全隔离红线**（由 `npm run check` 自动强制校验）：
  - 本地标题栏、菜单与空间模态层：`nodeIntegration: false`、`contextIsolation: true`、`sandbox: true`，严格 CSP。
  - 远程 Console 视图：`webSecurity: true`、`nodeIntegration: false`、`contextIsolation: true`、`sandbox: true`，始终拒绝无效 HTTPS 证书错误（严禁提供忽略证书开关），限制同源导航。

### 5.4 Relay 远程穿透协议边界（托管/企业级能力）

- 托管 Relay 服务端不属于社区版开源仓库；社区版 Gateway、Web Console 与 Mobile 客户端保留 `rcodex-e2ee-v1` 端到端加密协议兼容（默认启用 ECDH P-256 + ECDSA P-256 + AES-256-GCM，拒绝明文业务请求 `426` / `4426`）。
- 修改客户端/Gateway 侧 E2EE 协议时需同步维护 Gateway、Web Console 与 Mobile 互通及测试向量。

### 5.5 Feishu Plugin (`plugins/feishu`)

- **飞书渠道插件**：不向通用响应透传原始 SDK 敏感对象，保持独立打包边界与最小权限原则。

### 5.6 ESP32 Board (`clients/esp32-board`)

- 硬件目标为 Waveshare `ESP32-P4-WIFI6-Touch-LCD-4B`。
- 日常调试烧录默认仅更新 bootloader、partition table 与 app 分区；除非首次烧录、修改了 `clients/esp32-board/firmware/fonts/` 下的字体文件或字体分区损坏，否则不要每次重刷 `0x810000 fonts.bin` 分区以减少耗时与擦写损耗。

---

## 6. 开源协议与第三方依赖红线

- 本项目整体以 **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** 开源，修改并对外提供网络交互服务须遵循 AGPL-3.0 提供对应完整源码。
- 引入任何新 npm / pub / ESP-IDF 依赖、字体或静态素材前，必须确认其许可证与 `AGPL-3.0-only` 兼容（避免 GPL-only 冲突或非自由商用限制条款），并同步更新 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## 7. 提交前本地检查清单

修改哪个模块，至少完整跑通对应模块校验，并在提交前执行全局开源审计：

```bash
# Gateway（Node.js 22+）
cd services/gateway && npm run typecheck && npm run build && npm test

# Desktop (Electron)
cd apps/desktop && npm run check

# Feishu Plugin
cd plugins/feishu && npm run build && npm test

# Mobile (Flutter 3.44 / Dart 3.12+)
node --test scripts/check_mobile_architecture.test.mjs
node scripts/check_mobile_architecture.mjs --check
cd apps/mobile && flutter analyze && flutter test

# 开源合规、脱敏与密钥防泄漏审计（根目录执行）
node --test scripts/audit_opensource_readiness.test.mjs
node scripts/audit_opensource_readiness.mjs --mode repo
```
