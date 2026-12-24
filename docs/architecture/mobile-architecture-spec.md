# rCodex 移动端（Flutter App）架构规约与防腐化门禁契约

> **文档状态**：正式规约（配套门禁见第 8 节）
> **适用范围**：`apps/mobile/` 及被其依赖的 `packages/rcodex_protocol/`、`packages/rcodex_core/`、`packages/rcodex_ui_kit/`
> **配套基准**：[agents-dev.md](../../agents-dev.md)、[analysis_options.yaml](../../apps/mobile/analysis_options.yaml)、`rcodex-uiux` 视觉交互规范
> **基线快照日期**：2026-12-19（基于 `apps/mobile/lib` 586 文件 / 174,032 行 Dart、385 测试文件实测）

---

## 0. 治理原则（三条不可动摇的底线）

1. **原生轻量优先，禁止重型框架绑架**：继续坚持 Flutter 原生状态原语（`ChangeNotifier` / `ValueNotifier` + `ListenableBuilder` / `ValueListenableBuilder`）与 `InheritedWidget` 依赖传递，**不引入** Riverpod / BLoC / GetX 做全量迁徙，最大限度复用现有 385 份测试资产。
2. **新老划断，拒绝一刀切大搬家**：新功能、新模块立即执行本规约；存量旧目录与超标大文件采用“随改随迁、增量绞杀（Strangler Fig）”，禁止为了“目录好看”发起无业务价值的纯文件挪移 PR。
3. **棘轮防腐（Ratchet），工具兜底而非靠人记**：每条关键红线均绑定静态检查脚本 `scripts/check_mobile_architecture.mjs` 与基线快照 JSON——**新代码严格过线，存量债务只减不增，基线只允许单向收紧**。

---

## 1. 包边界与目录分层规约

### 1.1 Workspace 包职责边界

| 包 / 目录 | 定位与职责 | 允许依赖 | 严禁依赖 |
| --- | --- | --- | --- |
| `packages/rcodex_protocol` | 跨端协议 DTO、消息序列化、加密抽象、协议级 API 契约 | 纯 Dart + 基础协议包 | Flutter UI、业务页面、平台插件 |
| `packages/rcodex_core` | 跨应用共享核心控制器、端点抽象、纯领域服务 | `rcodex_protocol` | `apps/mobile`、具体页面 UI |
| `packages/rcodex_ui_kit` | 纯展示型通用基础组件与样式原语（无业务状态） | Flutter SDK、主题 Token | `services/`、网络/存储、业务 Model |
| `apps/mobile` | Android / iOS 移动端业务应用 | 上述三包 + 移动端插件 | `packages/rcodex_desktop_host`、任何 `windows/macos/linux` 桌面代码 |

> **边界约束**：`apps/mobile` 严禁引用任何桌面端宿主或桌面插件代码（如 `packages/rcodex_desktop_host`、`apps/desktop_flutter`）。

### 1.2 `apps/mobile/lib/` 目标目录拓扑（新功能 Feature-first）

新需求与重构后的模块统一按业务域纵向组织，位于 `apps/mobile/lib/features/<domain>/`：

```text
apps/mobile/lib/
├── app.dart                     # 应用根壳：仅装配 AppScope、主题、本地化与 AppRouter
├── mobile_bootstrap.dart        # 启动初始化（加密引擎、Edge-to-Edge、全局异常钩子）
├── di/
│   └── app_scope.dart           # 轻量 InheritedWidget 依赖容器（按应用与 namespace 托管生命周期）
├── routing/
│   └── app_router.dart          # 统一路由表与深链解析（推送 / 灵动岛 / 小组件 / 双栏联动）
├── theme/                       # 暖纸浅色 / 暖炭深色主题 Token、布局 Token、样式原语（零业务依赖）
├── l10n/
│   ├── app_text.dart            # 【已冻结】4,968 行，只减不增
│   └── domains/                 # 新增文案按域拆分的纯键值映射文件（*_translations.dart）
├── shared/                      # 跨 2 个及以上 feature 复用的无状态 UI 组件与纯工具
└── features/
    ├── sessions/                # 研发会话域（会话列表、详情、流式时间线）
    │   ├── data/                # Repository / 缓存 / API 适配（不导入 Flutter Material）
    │   ├── state/               # ChangeNotifier / ValueNotifier Controller + 不可变状态快照
    │   └── ui/                  # Screen 壳、分区 Widget、Sheet（严禁直调底层网络/存储）
    ├── taskbots/                # 智能体域（data / state / ui）
    ├── botgroups/               # 协作群域（data / state / ui）
    ├── schedules/               # 定时任务与主动巡检域
    ├── settings/                # 设置、外观、Provider 配置域
    └── auth/                    # 登录、扫码配对、空间（namespace）切换域
```

存量目录（`screens/`、`widgets/`、`services/`、`models/`）保留兼容，但不再作为新功能默认落点；`models/` 下现有的 61 个单行 `export 'package:rcodex_protocol/...'` 垫片严禁新增，新代码直接 `import 'package:rcodex_protocol/...'`。

### 1.3 单向依赖矩阵（硬红线）

依赖流向严格单向：**`ui → state → data → rcodex_core / rcodex_protocol`**，横向通用层为 `theme` / `l10n` / `shared`。

| 当前层 | 允许 `import` | 严禁 `import`（脚本直接阻断） |
| --- | --- | --- |
| `theme/`、`constants/`、`utils/` | Flutter 基础库、Dart SDK、同层 | `screens/`、`features/*/ui`、`features/*/state`、`services/`、`data/` |
| `models/`（纯数据模型） | `rcodex_protocol`、同层、纯工具 | `screens/`、`widgets/`、`services/`、`features/*/ui` |
| `features/<A>/data/` | `rcodex_protocol`、`rcodex_core`、本域模型、基础网络/存储服务 | `flutter/material.dart`、`flutter/cupertino.dart`、任意 `ui/`、`screens/`、`widgets/` |
| `features/<A>/state/` | 本域 `data/`、跨域只读契约、`flutter/foundation.dart` | 任意 `ui/`、`screens/`、`widgets/`（禁止持有 `BuildContext`） |
| `features/<A>/ui/` | 本域 `state/`、`shared/`、`theme/`、`l10n/`、`routing/` | **其他 feature 的 `state/` 或 `data/`**、底层 `http` / `WebSocket` / `SharedPreferences` / `services/` |

**本仓真实反例（需在后续整改中消除）**：
- ❌ `apps/mobile/lib/theme/app_floating_style.dart`、`theme/app_modal_style.dart` 直接 `import '../services/chat_background_settings_service.dart'`（主题层反向耦合业务设置服务）。
- ❌ `apps/mobile/lib/models/chat_image.dart` 直接 `import '../services/gateway_endpoint.dart'` 与 `relay_e2ee_crypto.dart`（数据模型混入传输解密实现）。
- ❌ `apps/mobile/lib/screens/sessions_screen.dart` 直接导入 105 个文件，跨层耦合 15+ Service、WebSocket 与持久化存储。

**正例写法**：
- ✅ 主题样式只接收纯参数（如 `bool hasCustomWallpaper` / `Brightness`），由外层容器从状态读取后传入，不反向 import Service。
- ✅ `features/botgroups/ui/botgroup_editor_sheet.dart` 只依赖 `BotGroupEditorController`（`state/`）与主题 Token，不直接 import `GatewayApi` 或 `LocalStorageService`。

---

## 2. 文件与组件体积红线

> `agents-dev.md` 对全仓源码要求软 500 / 硬 800 行；鉴于 Flutter Widget 树与 `State` 极易膨胀，**移动端（`apps/mobile/lib/`）执行更严格的专项红线**。

### 2.1 行数与粒度上限表

| 对象 | 软红线（提醒拆分） | 硬红线（CI 阻断） | 说明 |
| --- | --- | --- | --- |
| 新增业务源码（`.dart`） | `<= 400 行` | `<= 500 行` | 含 `Screen`、`Controller`、`Widget`、`Repository` |
| 单个 `build()` 方法 | `<= 80 行` | `<= 120 行` | 超过立即抽取独立 `StatelessWidget` 类（优先用类而非 `_buildXxx()` 方法，利用 Flutter Element 复用与 `const`） |
| 单个非 `build` 方法/函数 | `<= 50 行` | `<= 80 行` | 含多层分支或混合解析/IO/状态变更时拆分纯函数 |
| 测试文件（`*_test.dart`） | `<= 800 行` | `<= 1,200 行` | 与被测子模块 1:1 对应 |

### 2.2 豁免清单

以下路径不计入 500 行硬上限（但严禁夹带业务逻辑）：
- `apps/mobile/lib/l10n/app_localizations*.dart`（Flutter gen-l10n 自动生成）
- `apps/mobile/lib/l10n/domains/*_translations.dart`（纯 `const Map<String, String>` 词表，且单域词表建议 `<= 600 行`）
- `apps/mobile/lib/services/demo/demo_seed_data.dart`（纯离线演示静态固件数据）

### 2.3 存量超标文件棘轮规则（只减不增）

- 当前基线共有 **91 个文件 > 500 行**、**30 个文件 > 1,000 行**（含四大巨屏：`sessions_screen.dart` 5,129 行、`session_detail_screen.dart` 4,521 行、`taskbot_detail_screen.dart` 2,984 行、`botgroup_detail_screen.dart` 2,922 行）。
- **刚性约束**：
  1. 严禁再向四大巨屏或任意 `> 500` 行历史文件追加新业务功能模块；
  2. 在历史超标文件中修 Bug 时，允许单次净变动 `<= 0` 行（或通过抽离相邻逻辑抵消）；若确需新增超过 **30 行** 逻辑，**必须同步抽出独立子模块**，确保改动后原文件总行数严格 `<= 基线行数`；
  3. 每次重构拆小后，通过 `--update-baseline` 立即锁定更低的新基线。

---

## 3. 状态管理与局部重绘规约

### 3.1 分层职责表

| 层级 | 载体 | 允许做的事 | 禁止做的事 |
| --- | --- | --- | --- |
| **Screen（页面壳）** | `StatelessWidget` 或薄 `StatefulWidget` | 组织布局骨架、挂载 `ListenableBuilder`、派发用户意图给 Controller、处理纯局部 UI 瞬态 | 发 HTTP 请求、订阅 WS/SSE、操作 `SharedPreferences`、写业务状态机 |
| **Controller（状态层）** | `ChangeNotifier` / 组合多个 `ValueNotifier<T>` | 编排异步加载、并发防重（`SingleFlightGate`）、订阅流式事件、维护不可变 UI 状态、在 `dispose()` 释放全部资源 | `import 'package:flutter/material.dart'`、持有 `BuildContext`、直接弹 Dialog/SnackBar |
| **Repository / Service（数据层）** | 纯 Dart 类 | HTTP/WS/E2EE 通信、ETag 缓存、本地读写、协议模型转换 | 感知 UI 态、持有全局隐式可变界面状态 |

### 3.2 `setState` 使用边界

- **允许**：仅限单个小组件内部、不跨组件共享的纯 UI 瞬态（如输入框展开/收起、Tab 选中高亮、局部 Hover/Focus、本地临时文本草稿）。
- **禁止**：在 `Screen` 级 `State` 中通过 `setState` 驱动列表数据、连接状态、流式增量消息、审批计数或跨模块联动状态。
- **棘轮管控**：四大巨屏合计 **252 处 `setState`**（`sessions_screen` 83、`session_detail` 79、`taskbot_detail` 45、`botgroup_detail` 45）纳入基线**只减不增**；新建 `*_screen.dart` 中 `setState` 上限为 **`<= 3` 处**（仅限生命周期壳瞬态）。

### 3.3 高频流式输出与局部重绘规范

- 会话流式 delta、协作群实时动态、滚动吸底状态必须拆分为独立粒度的 `ValueNotifier<T>`（例如 `streamingDraftNotifier`、`connectionStateNotifier`、`unreadCountNotifier`），仅包裹最小变化区块的 `ValueListenableBuilder`。
- 高频流式事件进入 UI 前须在 Controller/Store 层做帧合并或节流（与渲染帧对齐，严禁每个 token 触发整页 `notifyListeners()`）。
- 凡在 Controller 创建的 `Timer`、`StreamSubscription`、`TextEditingController`、`ScrollController`，必须在 `dispose()` 集中取消，且异步回调恢复前必须检查 `_disposed` 标志。

### 3.4 正反代码示例

```dart
// ❌ 反例（类似当前 apps/mobile/lib/screens/sessions_screen.dart）：
// Screen 直接持有 15+ Service、订阅 WS 并全页 setState
class _SessionsScreenState extends State<SessionsScreen> {
  final GatewayApi _api = GatewayApi();
  final GatewaySocket _socket = GatewaySocket();
  List<RemoteSession> _sessions = const [];

  Future<void> _reload() async {
    final list = await _api.fetchSessions(widget.config);
    if (mounted) setState(() => _sessions = list); // 触发 5000 行整页重建
  }
}

// ✅ 正例（目标架构：features/sessions/state/ + ui/）：
class SessionListController extends ChangeNotifier {
  SessionListController({required SessionRepository repository})
      : _repository = repository;

  final SessionRepository _repository;
  final ValueNotifier<List<RemoteSession>> sessions = ValueNotifier(const []);
  final ValueNotifier<bool> loading = ValueNotifier(false);
  bool _disposed = false;

  Future<void> refresh() async {
    loading.value = true;
    try {
      final data = await _repository.fetchSessions();
      if (!_disposed) sessions.value = data;
    } finally {
      if (!_disposed) loading.value = false;
    }
  }

  @override
  void dispose() {
    _disposed = true;
    sessions.dispose();
    loading.dispose();
    super.dispose();
  }
}

// Screen 仅订阅最小变化节点
ValueListenableBuilder<List<RemoteSession>>(
  valueListenable: controller.sessions,
  builder: (context, items, _) => SessionListView(items: items),
);
```

---

## 4. 依赖管理与单例收敛规约

### 4.1 统一使用根部 `AppScope`（对齐现有 `AppWindowLayoutScope` 风格）

- 在 `apps/mobile/lib/di/app_scope.dart` 建立轻量 `AppScope extends InheritedWidget`，在 `RemoteVibeCodingApp`（[app.dart](../../apps/mobile/lib/app.dart)）根部挂载：
  - **应用级容器（`AppDependencies`）**：托管 `AppAppearanceSettingsService`、`ChatBackgroundSettingsService`、`GatewayNamespaceRepository`、`RelayE2eeSessionManager`、`AppRouter` 等跨空间单例服务。
  - **空间级容器（`NamespaceScope`）**：按当前 `namespaceId` 创建与销毁 `GatewayApi`、`GatewaySocket`、推送同步器与会话缓存；切换空间时整棵 `NamespaceScope` 统一 `dispose()`，从根源消除跨空间串态与残留回调。
- Controller 与 Repository 一律通过**构造函数显式注入依赖**（`required GatewayApi api`），禁止在类内部悄悄抓取全局单例，确保单测可直接传 Fake/Stub。

### 4.2 `.instance` 静态单例收敛红线

- **禁止新增**：严禁在 `apps/mobile/lib/` 新增任何 `static final ... instance = ...` / `static ... get instance` 单例定义，严禁在新建代码或重构文件中直接写 `XxxService.instance`。
- **允许豁免点（白名单）**：仅限应用装配入口（`app.dart`、`mobile_bootstrap.dart`、`di/app_scope.dart`）及与原生平台 `MethodChannel` 1:1 绑定的桥接类内部；业务层一律经 `AppScope.of(context)` 或构造注入获取。
- **存量棘轮**：当前基线 **102 文件 / 287 处 `.instance` 引用**纳入基线，只减不增。

```dart
// ❌ 反例（隐式全局依赖，难 Mock 且易跨空间污染）：
final tracker = GatewayConnectionPathTracker.instance;
final sound = SoundCueService.instance;

// ✅ 正例（由 AppScope 装配，通过构造函数注入到 Controller）：
final deps = AppScope.of(context);
final controller = BotGroupListController(
  api: deps.gatewayApi,
  soundCue: deps.soundCue,
);
```

---

## 5. 导航与深链路由规约

### 5.1 集中路由中枢（`AppRouter`）

- 在 `apps/mobile/lib/routing/app_router.dart` 收口所有页面跳转与深链分发，定义强类型目标模型 `AppRouteTarget`（覆盖 `session`、`taskbot`、`botgroup`、`settings`、`login` 等）：
  - **外部深链唯一入口**：Android 实时通知 / 灵动岛 `openTargetIntent`、iOS APNs / Live Activity 点击、桌面小组件点击全部先解析为 `AppRouteTarget`，统一交由 `AppRouter.openTarget(target)` 路由（自动适配手机单栏 push 与平板/折叠屏双栏选中）。
  - **模态交互规范**：BottomSheet 与 Dialog 统一通过项目封装的 `AppModalBottomSheet` / `AppDialog` 调起，避免各业务页裸写路由配置。

### 5.2 散落 `Navigator.push` 红线

- **禁止新增**：`features/*/ui/` 与新增业务代码严禁直接构造 `MaterialPageRoute` / `CupertinoPageRoute` 或裸调用 `Navigator.push*` / `Navigator.of(context).push*`，必须调用 `AppRouter` 命名方法（如 `AppRouter.of(context).openSession(id)`）。
- **存量棘轮**：当前基线 **80 处 `*PageRoute` 构造**与 **24 文件 / 32 处直接 `Navigator.push*`** 纳入基线，随页面重构逐步迁移至 `AppRouter`。

```dart
// ❌ 反例（散落构造路由，深链与折叠屏双栏无法复用）：
Navigator.of(context).push(
  MaterialPageRoute(builder: (_) => BotGroupDetailScreen(group: group)),
);

// ✅ 正例（集中路由入口，自动适配双栏与深链去重）：
AppRouter.of(context).openBotGroup(group.id, initialGroup: group);
```

---

## 6. 国际化与资源规约

### 6.1 冻结 `app_text.dart`（4,968 行）

- [app_text.dart](../../apps/mobile/lib/l10n/app_text.dart) 当前已达 **4,968 行 / 264 KB**，极易在多人协作时产生合并冲突并拖慢上下文检索。
- **硬性冻结**：`app_text.dart` 总行数以 **4,968 行** 为绝对天花板，**只减不增**；仅允许在文件中注册新的域映射表导入或删除已迁出词条。

### 6.2 新文案演进路径（双轨平滑过渡，不中断现有 `context.tr()`）

1. **近期推荐路径（零改造成本，复用现有机制）**：
   - 参考现有 `schedule_translations.dart`、`pi_model_translations.dart`，所有新增文案按业务域放入 `apps/mobile/lib/l10n/domains/<domain>_translations.dart`（纯 `const Map<String, String>`，单文件 `<= 600` 行），在 `AppText.translate` 中按域挂载；
   - 保持现有 `context.tr('中文原文')` 调用零破坏，同时要求中英文映射**同 PR 补齐**，严禁只写中文漏英文。
2. **远期标准路径（新独立域 / 带复数与参数插值文案）**：
   - 涉及复杂复数、语序差异或全新独立模块时，优先写入标准 `app_zh.arb` / `app_en.arb`，由 `flutter gen-l10n` 生成强类型 `AppLocalizations` 访问器。
3. **文案红线**：严格遵守 `AGENTS.md` 与产品文案铁律——界面只写用户需要理解和操作的产品信息，严禁出现研发过程、版本号迭代说明或内部模块术语。

---

## 7. 测试最低标准与合入审查 Checklist

### 7.1 最低单测要求

| 改动类型 | 必配测试要求 |
| --- | --- |
| 新增 / 重构 `Controller`（`state/`） | 必须有对应纯 Dart/Flutter 单元测试：覆盖初始态、成功态、错误态、并发防重与 `dispose()` 后异步回调安全 |
| 新增 / 修改 `Repository` / `Service`（`data/`） | 必须覆盖协议解析、异常边界、缓存失效/重试与空数据兜底 |
| 关键 UI 交互 / 弹窗 / 路由跳转 | 至少 1 个 `testWidgets` 验证核心操作路径与关键空态/错态 |
| Android 原生通知 / 后台守候改动 | 必须补充并跑通 `apps/mobile/android/app/src/test/kotlin/` 对应 JUnit 单测 |

### 7.2 研发自查与 QA 审查 10 项 Checklist

提交代码与 QA 增量审查（`git diff`）时逐项核对：

- [ ] **自动门禁通过**：`node scripts/check_mobile_architecture.mjs --check` 退出码为 `0`；
- [ ] **静态分析零告警**：`cd apps/mobile && flutter analyze` 零新增 warning/error；
- [ ] **单文件未超红线**：新增业务文件 `<= 500` 行；历史超标文件净行数 `<= 0`（无反弹）；
- [ ] **依赖方向合规**：无 UI 导入底层 Service、无 `theme`/`models` 反向导入业务层、无跨 feature 互引内部实现；
- [ ] **无新增全局单例**：未新增 `.instance` 静态单例定义或业务层直调；
- [ ] **无新增散落路由**：未在业务页新增裸 `MaterialPageRoute` / `Navigator.push*`；
- [ ] **无整页高频重绘**：流式输出/轮询状态已下沉 `Controller` 并用局部 `ValueListenableBuilder`/`ListenableBuilder` 订阅；
- [ ] **资源必释放**：所有 `StreamSubscription`、`Timer`、`Controller`、`FocusNode` 均在 `dispose()` 释放；
- [ ] **文案合规同步**：`app_text.dart` 未净增行数；新增中文文案已在域词表或 ARB 补齐英文且无研发过程废话；
- [ ] **单测覆盖完整**：改动模块对应 `flutter test`（及必要时的 Android Kotlin 单测）全部通过。

---

## 8. 配套契约：自动化防腐化检查脚本（棘轮基线机制）

为确保上述规约不是“贴在墙上的口号”，采用轻量、零第三方依赖的 Node.js ESM 检查脚本（与现有 [audit_opensource_readiness.mjs](../../scripts/audit_opensource_readiness.mjs) 风格一致）。

### 8.1 配套文件

- **检查脚本**：`scripts/check_mobile_architecture.mjs`（Node.js `>= 22.13.0`，零外部 npm 依赖）
- **棘轮基线快照**：`scripts/mobile_architecture_baseline.json`（入 Git 版本受控）
- **脚本单测**：`scripts/check_mobile_architecture.test.mjs`（使用 `node --test` 执行）

### 8.2 六大静态检查规则契约

| 规则 ID | 检查对象 | 精准判定口径 | 阻断条件（`--check`） |
| --- | --- | --- | --- |
| `max-file-lines` | `apps/mobile/lib/**/*.dart`（排除豁免列表） | 统计非空/总物理行数（统一以总物理行 `\n` 计数，与 `wc -l` 一致） | 新文件 `> 500` 行立即失败；基线已有文件当前行数 `> baseline.oversizedFiles[path]` 立即失败 |
| `layer-import` | `theme/`、`models/`、`features/*/data/`、`features/*/state/`、`features/*/ui/`、`widgets/`、`screens/` | 解析所有 `import '...'` 相对/包路径，对照第 1.3 节依赖矩阵 | 新出现任何违规 `import` 立即失败；存量白名单（如旧 `screens/`、`widgets/` 及 3 处 `theme/models` 违规）按 `(file, importPath)` 记录在基线，只减不增 |
| `no-singleton-instance` | `apps/mobile/lib/**/*.dart`（排除 `app.dart`、`mobile_bootstrap.dart`、`di/`） | 词法剥离注释/字符串后匹配 `\.instance\b` 引用与 `static .*instance` 定义 | 非基线文件出现 `> 0` 次立即失败；基线文件出现次数 `> baseline.singletonRefs[path]` 立即失败 |
| `no-raw-page-route` | `apps/mobile/lib/**/*.dart`（排除 `routing/`） | 匹配 `MaterialPageRoute` / `CupertinoPageRoute` 构造及 `Navigator\.(?:of\([^)]*\)\.)?push\w*\(` | 非基线文件出现 `> 0` 次立即失败；基线文件出现次数 `> baseline.rawRouteRefs[path]` 立即失败 |
| `god-screen-setstate` | `apps/mobile/lib/screens/*_screen.dart` 与 `features/*/ui/*_screen.dart` | 剥离注释后统计 `\bsetState\s*\(` 次数 | 新建 `*_screen.dart` 超过 `3` 次立即失败；基线中已登记巨屏出现次数 `> baseline.screenSetState[path]` 立即失败 |
| `freeze-app-text` | `apps/mobile/lib/l10n/app_text.dart` | 物理总行数 | 当前行数 `> baseline.frozenFiles["apps/mobile/lib/l10n/app_text.dart"]`（初始 `4968`）立即失败 |

> **受控局部豁免语法**：极特殊场景允许在违规行上一行添加 `// arch-ignore: <rule-id> (<简短原因>)`（必须带非空括号原因，且每次 `--report` 都会集中列出所有 `arch-ignore` 清单供 QA 审计，防止滥用）。

脚本按以下口径生成可复核的报告。

- 旧 `screens/`、`widgets/` 按 UI 层检查直接服务、网络和存储依赖。对 `dart:io` 采用整库检查。平台桥接需要在调用处注明豁免原因。
- 物理行规则仅允许对第一行超限做单行豁免。调用计数只豁免紧邻的下一行。无效指令会阻断检查与更新。
- P0 包含新增回归与超过千行的非豁免文件，P1 包含其余超限文件、违规导入和超限页面刷新，P2 跟踪存量单例、裸路由和冻结词表。页面构造与直接 push 分别计数。仅新增回归或无效豁免阻断检查。
- 第一次在无基线的仓库执行 `--update-baseline` 会记录当前扫描值。此后特批放宽以 `--allow-regression-reason "原因"` 记录在基线的 `audit` 中。第 8.4 节数字仅为结构示例，实际数据见 [当前基线](../../scripts/mobile_architecture_baseline.json)。

### 8.3 CLI 运行模式契约

```bash
# 1. 门禁校验模式（提交前 / CI 必跑）：有新增违规或存量反弹返回退出码 1，清晰打印文件路径、行号、基线值 vs 当前值及修复指引
node scripts/check_mobile_architecture.mjs --check

# 2. 全仓架构体检模式（只读，退出码恒为 0）：输出 6 大维度总览、健康度变化与按严重度排序的 P0/P1/P2 Top 整改清单
node scripts/check_mobile_architecture.mjs --report
node scripts/check_mobile_architecture.mjs --report --format json
node scripts/check_mobile_architecture.mjs --report --format md --out <path>

# 3. 棘轮单向收紧模式：仅当所有指标 <= 原基线（至少 1 项严格减少或文件删除）时才允许写回更新基线 JSON；
#    若存在任何指标变差，默认拒绝更新并报错（必须显式传 --allow-regression-reason "<原因>" 才能在架构评审特批下放宽，并记录审计日志）
node scripts/check_mobile_architecture.mjs --update-baseline
```

### 8.4 基线 JSON 结构示例（`scripts/mobile_architecture_baseline.json`）

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-12-19T21:15:00+08:00",
  "thresholds": {
    "maxFileLines": 500,
    "softFileLines": 400,
    "maxNewScreenSetState": 3
  },
  "summary": {
    "totalFiles": 586,
    "oversizedFileCount": 91,
    "singletonRefCount": 287,
    "rawRouteRefCount": 80,
    "layerViolationCount": 158
  },
  "frozenFiles": {
    "apps/mobile/lib/l10n/app_text.dart": 4968
  },
  "oversizedFiles": {
    "apps/mobile/lib/screens/sessions_screen.dart": 5129,
    "apps/mobile/lib/screens/session_detail_screen.dart": 4521
  },
  "screenSetState": {
    "apps/mobile/lib/screens/sessions_screen.dart": 83,
    "apps/mobile/lib/screens/session_detail_screen.dart": 79
  },
  "singletonRefs": {
    "apps/mobile/lib/screens/sessions_screen.dart": 11
  },
  "rawRouteRefs": {
    "apps/mobile/lib/screens/sessions_screen.dart": 9
  },
  "layerViolations": {
    "apps/mobile/lib/theme/app_floating_style.dart": [
      "../services/chat_background_settings_service.dart"
    ]
  }
}
```

### 8.5 脚本自测要求（`scripts/check_mobile_architecture.test.mjs`）

- 必须使用临时目录夹具测试 6 类规则的正反案例（新增 501 行拦截、存量文件减行通过、存量文件增行拦截、`arch-ignore` 无理由拦截/带理由放行、`--update-baseline` 拒绝倒退但允许收紧、`--report` 稳定输出 P0/P1/P2 排序清单）。
- 性能上限：扫描 600+ Dart 文件全量 `--check` 耗时控制在 **`< 500ms`**，保证开发者与 AI 助手本地高频执行零痛感。

---

## 9. 仓库落位与增量演进方式

### 9.1 正式落位说明

| 产物 | 仓库路径 | 说明 |
| --- | --- | --- |
| 架构规约正文 | `docs/architecture/mobile-architecture-spec.md` | 长期维护的移动端架构规约 |
| 协作者总入口索引 | `agents-dev.md`（第 5.2 节） | 提供移动端规约链接与 `--check` 校验命令 |
| 自动化防腐脚本 | `scripts/check_mobile_architecture.mjs` + `scripts/check_mobile_architecture.test.mjs` | 与既有 `scripts/audit_opensource_readiness.mjs` 并列，统一走根目录 `node` 命令执行 |
| 棘轮基线快照 | `scripts/mobile_architecture_baseline.json` | 与脚本同目录受 Git 版本控制，PR diff 可直观看到债务增减 |

### 9.2 增量治理原则

1. **新代码即刻过线**：新增与重构模块遵循本规约与自动化门禁检查，不引入新的超限文件或跨层依赖。
2. **存量债务只减不增**：通过 `--report` 定位 P0/P1/P2 问题项，优先完善 `AppScope` 与 `AppRouter` 骨架，再按业务域对超限页面实施增量拆分。
3. **单向收紧基线**：每完成一次拆分收口后执行 `--update-baseline` 锁定收益，防止债务回退。
