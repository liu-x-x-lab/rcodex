import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_plan_snapshot.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_position_controller.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/warm_paper_theme.dart';
import 'package:remote_vibecoding_mobile/widgets/running_mascot_indicator.dart';
import 'package:remote_vibecoding_mobile/widgets/pending_action_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/older_events_load_header.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_action_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_add_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_connection_error_view.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_detail_scaffold.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_overview_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_message_region.dart';
import 'package:remote_vibecoding_mobile/widgets/session_subagent_floating_panel.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    AppText.setLocalePreset(AppLocalePreset.zh);
  });

  testWidgets('存在待处理授权时显示底部授权入口，仅待回答问题时不显示', (tester) async {
    var openedPending = false;
    final controller = TextEditingController();
    final positionController = SessionConversationPositionController();
    addTearDown(controller.dispose);
    addTearDown(positionController.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: _buildSessionDetailScaffold(
          controller: controller,
          positionController: positionController,
          onOpenPendingActions: () => openedPending = true,
          pendingApprovalCount: 1,
          pendingInputCount: 1,
        ),
      ),
    );
    // 会话详情包含持续更新的位置控制器，不能用 pumpAndSettle 等待全树稳定。
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.byType(PendingActionBar), findsOneWidget);
    expect(find.text('1 个授权待处理'), findsOneWidget);
    await tester.tap(find.byType(PendingActionBar));
    expect(openedPending, isTrue);

    // 仅存在内联问答、无待处理授权时不展示底部待处理栏。
    await tester.pumpWidget(
      MaterialApp(
        home: _buildSessionDetailScaffold(
          controller: controller,
          positionController: positionController,
          pendingApprovalCount: 0,
          pendingInputCount: 2,
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.byType(PendingActionBar), findsNothing);
  });

  testWidgets('连接错误视图显示消息并触发重试', (tester) async {
    var retried = false;
    await tester.pumpWidget(
      MaterialApp(
        home: SessionConnectionErrorView(
          message: 'connection failed',
          onRetry: () => retried = true,
          onBack: () {},
        ),
      ),
    );

    expect(find.text('connection failed'), findsOneWidget);
    await tester.tap(find.text('重试'));
    expect(retried, isTrue);
  });

  testWidgets('紧凑错误条保留有限高度和重试入口', (tester) async {
    var retried = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: CompactSessionErrorBanner(
            message: 'temporary failure',
            onRetry: () => retried = true,
          ),
        ),
      ),
    );

    expect(find.text('temporary failure'), findsOneWidget);
    await tester.tap(find.text('重试'));
    expect(retried, isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('更早历史加载头支持轻触并提示下拉操作', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var loadCount = 0;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: OlderEventsLoadHeader(
            loading: false,
            hasMore: true,
            hasLoaded: true,
            onLoadOlderEvents: () async {
              loadCount += 1;
            },
          ),
        ),
      ),
    );

    final box = tester.renderObject<RenderBox>(
      find.byType(OlderEventsLoadHeader),
    );
    expect(box.size.height, 44);
    expect(
      find.byKey(const ValueKey('older-events-idle-icon')),
      findsOneWidget,
    );
    expect(find.text('轻触或下拉，回看更早消息'), findsOneWidget);
    final action = find.byKey(const ValueKey('older-events-action'));
    expect(action, findsOneWidget);
    await tester.tap(action);
    await tester.pump();
    expect(loadCount, 1);
    expect(tester.takeException(), isNull);
  });

  testWidgets('更早历史加载头提供英文操作提示', (tester) async {
    AppText.setLocalePreset(AppLocalePreset.en);
    addTearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: OlderEventsLoadHeader(
            loading: false,
            hasMore: true,
            hasLoaded: true,
            onLoadOlderEvents: () async {},
          ),
        ),
      ),
    );

    expect(find.text('Tap or pull to view earlier messages'), findsOneWidget);
  });

  testWidgets('更早历史加载中使用固定顶部圆形状态', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Stack(
            children: [
              OlderEventsLoadHeader(
                loading: true,
                hasMore: true,
                hasLoaded: true,
                onLoadOlderEvents: () async {},
              ),
              const Positioned(top: 46, child: OlderEventsLoadingIndicator()),
            ],
          ),
        ),
      ),
    );

    final header = tester.renderObject<RenderBox>(
      find.byType(OlderEventsLoadHeader),
    );
    final indicator = tester.renderObject<RenderBox>(
      find.byKey(const ValueKey('older-events-loading-spinner')),
    );
    final ring = tester.renderObject<RenderBox>(
      find.byKey(const ValueKey('older-events-loading-ring')),
    );

    expect(header.size.height, 44);
    expect(
      find.byKey(const ValueKey('older-events-loading-placeholder')),
      findsOneWidget,
    );
    expect(indicator.size, const Size(36, 36));
    expect(ring.size, const Size(22, 22));
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    expect(find.byType(LinearProgressIndicator), findsNothing);
    expect(find.text('正在加载更早消息…'), findsOneWidget);
    final loadingLabel = tester.widget<Text>(
      find.byKey(const ValueKey('older-events-loading-label')),
    );
    final colorScheme = Theme.of(
      tester.element(find.byType(OlderEventsLoadingIndicator)),
    ).colorScheme;
    expect(loadingLabel.style?.fontSize, 12);
    expect(loadingLabel.style?.fontWeight, FontWeight.w400);
    expect(
      loadingLabel.style?.color,
      colorScheme.onSurfaceVariant.withValues(alpha: 0.52),
    );
    expect(loadingLabel.style?.color, isNot(colorScheme.primary));
    expect(find.byKey(const ValueKey('older-events-action')), findsNothing);
  });

  testWidgets('更早历史加载失败后不展示异常，仍可从普通历史入口加载', (tester) async {
    var loadCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: OlderEventsLoadHeader(
            loading: false,
            hasMore: true,
            hasLoaded: true,
            onLoadOlderEvents: () async {
              loadCount += 1;
            },
          ),
        ),
      ),
    );

    expect(find.byKey(const ValueKey('older-events-error-icon')), findsNothing);
    expect(find.text('加载失败，轻触重试'), findsNothing);
    expect(find.text('轻触或下拉，回看更早消息'), findsOneWidget);
    final action = find.byKey(const ValueKey('older-events-action'));
    expect(action, findsOneWidget);
    await tester.tap(action);
    await tester.pump();
    expect(loadCount, 1);
  });

  testWidgets('到达最早消息后显示完成提示且不可点击', (tester) async {
    var loadCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: OlderEventsLoadHeader(
            loading: false,
            hasMore: false,
            hasLoaded: true,
            onLoadOlderEvents: () async {
              loadCount += 1;
            },
          ),
        ),
      ),
    );

    expect(find.text('已到最早消息'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('older-events-complete-icon')),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('older-events-action')), findsNothing);
    expect(loadCount, 0);
  });

  testWidgets('底部添加面板只展示引用文件和上传附件', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(body: SessionAddSheet(canAttach: false)),
      ),
    );

    expect(find.text('文件引用'), findsOneWidget);
    expect(find.text('拍照'), findsOneWidget);
    expect(find.text('运行配置'), findsNothing);
    expect(find.text('诊断事件'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('顶部会话管理面板不再展示附件和引用入口', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(body: SessionActionSheet(canConfigureModel: true)),
      ),
    );

    expect(find.text('文件引用'), findsNothing);
    expect(find.text('附件上传'), findsNothing);
    expect(find.text('运行配置'), findsOneWidget);
    expect(find.text('会话概览'), findsOneWidget);
    expect(find.text('诊断事件'), findsOneWidget);
  });

  testWidgets('Codex 会话显示记忆设置而 Claude Code 隐藏', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SessionActionSheet(
            canConfigureModel: true,
            supportsMemory: true,
            canConfigureMemory: true,
          ),
        ),
      ),
    );
    expect(find.text('记忆设置'), findsOneWidget);

    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SessionActionSheet(
            canConfigureModel: true,
            supportsMemory: false,
          ),
        ),
      ),
    );
    expect(find.text('记忆设置'), findsNothing);
  });

  testWidgets('慢加载使用本地化语义，不重复展示会话信息', (tester) async {
    AppText.setLocalePreset(AppLocalePreset.en);
    await tester.pumpWidget(
      const MaterialApp(home: ChatMessageRegion(topPadding: 8)),
    );
    await tester.pump(const Duration(milliseconds: 201));
    expect(find.bySemanticsLabel('Loading messages…'), findsOneWidget);
    expect(find.text('Session title'), findsNothing);
    expect(find.textContaining('/data/project'), findsNothing);
  });

  testWidgets('页面壳区分待处理入口和更多操作入口', (tester) async {
    var openedActions = false;
    var openedAddActions = false;
    var openedPendingActions = false;
    final controller = TextEditingController();
    final positionController = SessionConversationPositionController();
    addTearDown(controller.dispose);
    addTearDown(positionController.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: _buildSessionDetailScaffold(
          controller: controller,
          positionController: positionController,
          onOpenActions: () => openedActions = true,
          onOpenAddActions: () => openedAddActions = true,
          onOpenPendingActions: () => openedPendingActions = true,
          canSubmitFollowUp: true,
        ),
      ),
    );

    expect(find.byType(PendingActionBar), findsOneWidget);
    expect(find.text('1 个授权待处理'), findsOneWidget);

    await tester.tap(find.byType(PendingActionBar));
    expect(openedPendingActions, isTrue);
    expect(openedActions, isFalse);

    await tester.tap(find.byIcon(Icons.more_vert_rounded));
    expect(openedActions, isTrue);
    expect(openedAddActions, isFalse);

    await tester.tap(find.byIcon(Icons.add_rounded));
    expect(openedAddActions, isTrue);
    expect(find.byType(SessionSubagentFloatingPanel), findsOneWidget);
    expect(find.byType(ChatMessageRegion), findsOneWidget);
  });

  testWidgets('首次正文直接就位，不跟随整页淡入位移再次加载', (tester) async {
    await tester.binding.setSurfaceSize(const Size(420, 1000));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final controller = TextEditingController();
    final positionController = SessionConversationPositionController();
    final loading = ValueNotifier(true);
    addTearDown(controller.dispose);
    addTearDown(positionController.dispose);
    addTearDown(loading.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: ValueListenableBuilder<bool>(
          valueListenable: loading,
          builder: (_, value, _) => _buildSessionDetailScaffold(
            controller: controller,
            positionController: positionController,
            loading: value,
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.byType(ChatSkeleton), findsOneWidget);
    loading.value = false;
    await tester.pump();
    final content = find.byKey(const ValueKey('session-detail-content'));
    final firstRect = tester.getRect(content);
    await tester.pump(const Duration(milliseconds: 100));
    expect(tester.getRect(content), firstRect);
    expect(find.byType(ChatSkeleton), findsNothing);
    await tester.pump(const Duration(milliseconds: 300));

    expect(tester.getRect(content), firstRect);
    expect(find.byKey(const ValueKey('chat-skeleton')), findsNothing);
    expect(content, findsOneWidget);
  });

  testWidgets('顶部标题胶囊支持显示当前 Git 分支且保持 48dp 高度', (tester) async {
    final controller = TextEditingController();
    final positionController = SessionConversationPositionController();
    addTearDown(controller.dispose);
    addTearDown(positionController.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: _buildSessionDetailScaffold(
          controller: controller,
          positionController: positionController,
          title: '修复会话详情页布局',
          workspaceBranch: 'feat/session-branch-badge',
        ),
      ),
    );

    final titleSurface = find.byKey(
      const ValueKey('session-floating-title-surface'),
    );
    expect(tester.getSize(titleSurface).height, 48);
    expect(
      find.byKey(const ValueKey('session-app-bar-git-branch')),
      findsOneWidget,
    );
    expect(find.text('feat/session-branch-badge'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('会话概览在工作区下方展示 Git 分支', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionOverviewSheet(
            session: _session,
            workspaceBranch: 'main',
            mascotState: SessionMascotState.idle,
            statusColor: Colors.green,
            stateHint: '运行正常',
            modelLabel: 'GPT-5',
            assistantCount: 1,
            commandCount: 0,
            pendingApprovalCount: 0,
            pendingInputCount: 0,
            tokenUsage: null,
            summaryFuture: Future.error('skip')..ignore(),
            forkingSession: false,
            onOpenChanges: () {},
            onCopyPrompt: () {},
            onForkSession: () {},
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.text('Git 分支'), findsOneWidget);
    expect(find.text('main'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('搜索模式使用标题栏输入并隐藏普通标题操作', (tester) async {
    final controller = TextEditingController();
    final positionController = SessionConversationPositionController();
    addTearDown(controller.dispose);
    addTearDown(positionController.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: _buildSessionDetailScaffold(
          controller: controller,
          positionController: positionController,
          searchToolbar: const TextField(key: ValueKey('inline-search-field')),
          onSearchMessages: () {},
          titleAccessory: const SizedBox(
            key: ValueKey('session-title-accessory'),
          ),
        ),
      ),
    );

    expect(find.byKey(const ValueKey('inline-search-field')), findsOneWidget);
    expect(find.text('Session title'), findsNothing);
    expect(find.byKey(const ValueKey('session-title-accessory')), findsNothing);
    expect(find.byIcon(Icons.search_rounded), findsNothing);
    expect(find.byIcon(Icons.more_vert_rounded), findsNothing);
  });

  testWidgets('会话顶部栏使用悬浮操作组并让正文延伸到渐变层下方', (tester) async {
    final controller = TextEditingController();
    final positionController = SessionConversationPositionController();
    var fadeTapped = 0;
    var relayTapped = 0;
    var searchTapped = 0;
    const longTitle = '这是一个用于验证小屏标题省略和中继云图标布局的很长任务名称';
    addTearDown(controller.dispose);
    addTearDown(positionController.dispose);
    await tester.binding.setSurfaceSize(const Size(320, 700));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    await tester.pumpWidget(
      MaterialApp(
        home: _buildSessionDetailScaffold(
          controller: controller,
          positionController: positionController,
          title: longTitle,
          onOpenSessionList: () {},
          onScrollToTop: () => fadeTapped += 1,
          onSearchMessages: () => searchTapped += 1,
          titleAccessory: IconButton(
            key: const ValueKey('session-title-accessory'),
            tooltip: '中继连接',
            onPressed: () => relayTapped += 1,
            visualDensity: VisualDensity.compact,
            constraints: const BoxConstraints.tightFor(width: 40, height: 40),
            padding: EdgeInsets.zero,
            icon: const Icon(Icons.alt_route_rounded),
          ),
        ),
      ),
    );

    final appBar = find.byType(AppBar);
    final accessory = find.byKey(const ValueKey('session-title-accessory'));
    final search = find.descendant(
      of: appBar,
      matching: find.byIcon(Icons.search_rounded),
    );
    expect(
      find.descendant(of: appBar, matching: find.text(longTitle)),
      findsOneWidget,
    );
    final menuSurface = find.byKey(
      const ValueKey('session-floating-menu-surface'),
    );
    final titleSurface = find.byKey(
      const ValueKey('session-floating-title-surface'),
    );
    final actionsSurface = find.byKey(
      const ValueKey('session-floating-actions-surface'),
    );
    expect(menuSurface, findsOneWidget);
    expect(titleSurface, findsOneWidget);
    expect(accessory, findsOneWidget);
    expect(search, findsOneWidget);
    expect(actionsSurface, findsOneWidget);
    expect(find.byKey(const ValueKey('session-app-bar-fade')), findsOneWidget);
    expect(tester.takeException(), isNull);
    final scaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
    expect(scaffold.extendBodyBehindAppBar, isTrue);
    final accessoryCenter = tester.getCenter(accessory);
    final searchCenter = tester.getCenter(search);
    expect(accessoryCenter.dx, lessThan(searchCenter.dx));
    expect(searchCenter.dx - accessoryCenter.dx, lessThanOrEqualTo(44));
    expect(tester.getSize(menuSurface).height, 48);
    expect(tester.getSize(titleSurface).height, 48);
    expect(tester.getSize(actionsSurface).height, 48);

    await tester.tap(accessory);
    expect(relayTapped, 1);

    await tester.tap(search);
    expect(searchTapped, 1);

    await tester.tap(
      find.byKey(const ValueKey('session-app-bar-scroll-target')),
    );
    expect(fadeTapped, 1);
  });

  testWidgets('任务清单悬浮条位于顶部导航栏下方', (tester) async {
    final controller = TextEditingController();
    final positionController = SessionConversationPositionController();
    addTearDown(controller.dispose);
    addTearDown(positionController.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: _buildSessionDetailScaffold(
          controller: controller,
          positionController: positionController,
          planSnapshot: _planSnapshot,
          messageListTopPadding: 56,
        ),
      ),
    );

    final appBarRect = tester.getRect(find.byType(AppBar));
    final planRect = tester.getRect(
      find.byKey(const ValueKey('session-plan-floating-panel-toggle')),
    );
    expect(planRect.top, greaterThanOrEqualTo(appBarRect.bottom + 8));
  });

  testWidgets('运行中标题紧邻左侧按钮并在右侧留白', (tester) async {
    final controller = TextEditingController();
    final positionController = SessionConversationPositionController();
    addTearDown(controller.dispose);
    addTearDown(positionController.dispose);
    await tester.binding.setSurfaceSize(const Size(400, 800));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    await tester.pumpWidget(
      MaterialApp(
        home: _buildSessionDetailScaffold(
          controller: controller,
          positionController: positionController,
          canInterruptTurn: true,
          onOpenSessionList: () {},
          onSearchMessages: () {},
        ),
      ),
    );

    final appBar = find.byType(AppBar);
    final menuRect = tester.getRect(
      find.byKey(const ValueKey('session-floating-menu-surface')),
    );
    final titleRect = tester.getRect(
      find.byKey(const ValueKey('session-floating-title-surface')),
    );
    final actionsRect = tester.getRect(
      find.byKey(const ValueKey('session-floating-actions-surface')),
    );
    expect(titleRect.left - menuRect.right, closeTo(8, 0.01));
    expect(titleRect.width, greaterThan(160));
    expect(actionsRect.left - titleRect.right, greaterThanOrEqualTo(12));
    expect(
      find.descendant(of: appBar, matching: find.text('Session title')),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: appBar,
        matching: find.byIcon(Icons.stop_circle_outlined),
      ),
      findsNothing,
    );
    expect(
      find.descendant(of: appBar, matching: find.byIcon(Icons.search_rounded)),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: appBar,
        matching: find.byIcon(Icons.more_vert_rounded),
      ),
      findsOneWidget,
    );
  });

  testWidgets('顶部悬浮操作组位于完整可见的半透明渐变导航栏中', (tester) async {
    tester.view.physicalSize = const Size(400, 800);
    tester.view.devicePixelRatio = 1;
    tester.view.padding = const FakeViewPadding(top: 24);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPadding);
    final controller = TextEditingController();
    final positionController = SessionConversationPositionController();
    final repaintBoundaryKey = GlobalKey();
    addTearDown(controller.dispose);
    addTearDown(positionController.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: WarmPaperTheme.apply(ThemeData.light()).copyWith(
          scaffoldBackgroundColor: WarmPaperTheme.tokens.pageBackground,
        ),
        home: RepaintBoundary(
          key: repaintBoundaryKey,
          child: _buildSessionDetailScaffold(
            // 为左侧留出菜单外边距，避免 x=4 采到紧靠左边的标题胶囊。
            onOpenSessionList: () {},
            controller: controller,
            positionController: positionController,
          ),
        ),
      ),
    );

    final fade = tester.widget<DecoratedBox>(
      find.byKey(const ValueKey('session-app-bar-fade')),
    );
    final decoration = fade.decoration as BoxDecoration;
    final gradient = decoration.gradient! as LinearGradient;
    final appBarRect = tester.getRect(find.byType(AppBar));
    final fadeRect = tester.getRect(
      find.byKey(const ValueKey('session-app-bar-fade')),
    );
    expect((fadeRect.width - appBarRect.width).abs(), lessThanOrEqualTo(0.1));
    expect(
      (fadeRect.height - appBarRect.height).abs(),
      lessThanOrEqualTo(0.1),
      reason: '渐变绘制层必须覆盖状态栏与标题所在的整条导航栏',
    );

    final boundary = tester.renderObject<RenderRepaintBoundary>(
      find.byKey(repaintBoundaryKey),
    );
    late Color statusBarPixel;
    late Color toolbarPixel;
    late Color lowerToolbarPixel;
    late Color belowToolbarPixel;
    await tester.runAsync(() async {
      final image = await boundary.toImage(pixelRatio: 1);
      final byteData = await image.toByteData(
        format: ui.ImageByteFormat.rawRgba,
      );
      expect(byteData, isNotNull);
      statusBarPixel = _readRgbaPixel(byteData!, image.width, 4, 8);
      toolbarPixel = _readRgbaPixel(byteData, image.width, 4, 44);
      lowerToolbarPixel = _readRgbaPixel(
        byteData,
        image.width,
        4,
        (fadeRect.height - 12).round(),
      );
      belowToolbarPixel = _readRgbaPixel(
        byteData,
        image.width,
        4,
        (fadeRect.height + 4).round(),
      );
      image.dispose();
    });
    final pageBackground = WarmPaperTheme.tokens.pageBackground;
    expect(
      _colorChannelDistance(statusBarPixel, pageBackground),
      greaterThanOrEqualTo(12),
      reason: '状态栏空白处必须能看到半透明背景，不能与正文底色完全相同',
    );
    expect(
      _colorChannelDistance(toolbarPixel, pageBackground),
      greaterThanOrEqualTo(8),
      reason: '标题所在行的空白处必须保留可见的渐变背景',
    );
    expect(
      _colorChannelDistance(lowerToolbarPixel, belowToolbarPixel),
      lessThanOrEqualTo(4),
      reason: '导航栏下沿上方 12dp 已完全透明，自然融入正文氛围背景',
    );
    final compositedTop = Color.alphaBlend(
      gradient.colors.first,
      pageBackground,
    );
    final compositedToolbar = Color.alphaBlend(
      gradient.colors[1],
      pageBackground,
    );
    expect(
      pageBackground.computeLuminance() - compositedTop.computeLuminance(),
      greaterThanOrEqualTo(0.07),
      reason: '顶部栏需要比页面底色明显更深，不能继续使用白色叠白色',
    );
    expect(
      _contrastRatio(compositedToolbar, pageBackground),
      greaterThanOrEqualTo(1.06),
      reason: '悬浮按钮所在高度也必须保留可见背景',
    );
    expect(gradient.colors.first.a, inInclusiveRange(0.7, 0.82));
    expect(gradient.colors[1].a, inInclusiveRange(0.55, 0.68));
    expect(gradient.stops, const [0, 0.28, 0.84, 1]);
    expect(gradient.colors.last.a, 0);
  });

  testWidgets('状态栏图标亮度与顶部背景保持反差', (tester) async {
    final controller = TextEditingController();
    final positionController = SessionConversationPositionController();
    addTearDown(controller.dispose);
    addTearDown(positionController.dispose);

    Widget app(ThemeData theme) {
      return MaterialApp(
        theme: theme,
        home: _buildSessionDetailScaffold(
          controller: controller,
          positionController: positionController,
        ),
      );
    }

    await tester.pumpWidget(app(ThemeData.light()));
    var appBar = tester.widget<AppBar>(find.byType(AppBar));
    expect(appBar.systemOverlayStyle?.statusBarColor, Colors.transparent);
    expect(appBar.systemOverlayStyle?.statusBarIconBrightness, Brightness.dark);

    await tester.pumpWidget(
      app(
        ThemeData.dark().copyWith(
          extensions: const <ThemeExtension<dynamic>>[
            AppThemeTokens.developerDark,
          ],
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 300));
    appBar = tester.widget<AppBar>(find.byType(AppBar));
    expect(
      appBar.systemOverlayStyle?.statusBarIconBrightness,
      Brightness.light,
    );
  });
}

double _contrastRatio(Color first, Color second) {
  final firstLuminance = first.computeLuminance();
  final secondLuminance = second.computeLuminance();
  final lighter = math.max(firstLuminance, secondLuminance);
  final darker = math.min(firstLuminance, secondLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

Color _readRgbaPixel(ByteData data, int imageWidth, int x, int y) {
  final offset = (y * imageWidth + x) * 4;
  return Color.fromARGB(
    data.getUint8(offset + 3),
    data.getUint8(offset),
    data.getUint8(offset + 1),
    data.getUint8(offset + 2),
  );
}

double _colorChannelDistance(Color first, Color second) {
  return ((first.r - second.r).abs() +
          (first.g - second.g).abs() +
          (first.b - second.b).abs()) *
      255;
}

SessionDetailScaffold _buildSessionDetailScaffold({
  required TextEditingController controller,
  required SessionConversationPositionController positionController,
  VoidCallback? onOpenActions,
  VoidCallback? onOpenAddActions,
  VoidCallback? onOpenPendingActions,
  VoidCallback? onSearchMessages,
  Widget? searchToolbar,
  Widget? titleAccessory,
  VoidCallback? onOpenSessionList,
  VoidCallback? onScrollToTop,
  String title = 'Session title',
  String? workspaceBranch,
  bool canInterruptTurn = false,
  bool canSubmitFollowUp = false,
  bool loading = false,
  double messageListTopPadding = 12,
  int pendingApprovalCount = 1,
  int pendingInputCount = 0,
  SessionPlanSnapshotModel? planSnapshot,
}) {
  return SessionDetailScaffold(
    showAppBar: true,
    onOpenSessionList: onOpenSessionList,
    title: title,
    workspaceBranch: workspaceBranch,
    titleAccessory: titleAccessory,
    onScrollToTop: onScrollToTop ?? () {},
    canInterruptTurn: canInterruptTurn,
    showInterruptProgress: false,
    onInterruptTurn: () {},
    onOpenActions: onOpenActions ?? () {},
    onOpenAddActions: onOpenAddActions ?? () {},
    onSearchMessages: onSearchMessages,
    searchToolbar: searchToolbar,
    onOpenPendingActions: onOpenPendingActions ?? () {},
    pendingApprovalCount: pendingApprovalCount,
    pendingInputCount: pendingInputCount,
    inputController: controller,
    canSubmitFollowUp: canSubmitFollowUp,
    submittingPrompt: false,
    statusText: '待处理',
    runtimeConfigControl: null,
    permissionControl: null,
    mascotState: SessionMascotState.waiting,
    inputActionLabel: '发送',
    onSubmitFollowUp: () {},
    pendingAttachments: const [],
    pendingWorkspaceFileRefs: const [],
    pickingAttachment: false,
    onRemoveAttachment: (_) {},
    onRemoveWorkspaceFileRef: (_) {},
    loading: loading,
    session: _session,
    errorMessage: null,
    conversationRows: const [],
    onToggleStageProcess: (_) {},
    isTurnFileListExpanded: (_) => false,
    onToggleTurnFileList: (_) {},
    onOpenTurnFile: (_) {},
    onReviewAllFiles: () {},
    onRetry: () {},
    onBack: () {},
    canLoadOlderEvents: false,
    onTopRefresh: () async {},
    positionController: positionController,
    messageListTopPadding: messageListTopPadding,
    loadingOlderEvents: false,
    hasMoreOlderEvents: false,
    hasLoadedOlderEvents: false,
    onLoadOlderEvents: () async {},
    gatewayConfig: _config,
    namespaceId: 'space-test',
    sessionId: 'session-1',
    planSnapshot: planSnapshot,
    subagentSnapshot: _subagentSnapshot,
    planPanelCollapsed: true,
    onTogglePlanCollapsed: () {},
  );
}

const _planSnapshot = SessionPlanSnapshotModel(
  sessionId: 'session-1',
  threadId: 'thread-1',
  turnId: 'turn-1',
  updatedAt: '2026-10-10T00:00:00.000Z',
  steps: [
    SessionPlanStepModel(
      step: '修复顶部导航栏布局',
      status: SessionPlanStepModel.inProgress,
    ),
  ],
);

const _subagentSnapshot = SessionSubagentSnapshotModel(
  sessionId: 'session-1',
  threadId: 'thread-1',
  updatedAt: '2026-07-21T10:00:00.000Z',
  agents: [
    SessionSubagentModel(
      id: 'agent-1',
      name: '代码检查',
      status: SessionSubagentModel.running,
      updatedAt: '2026-07-21T10:00:00.000Z',
    ),
  ],
);

const _session = RemoteSessionModel(
  id: 'session-1',
  provider: 'codex',
  title: 'Session title',
  workspacePath: '/data/project',
  status: 'running',
  command: 'codex',
  args: [],
  prompt: 'Do work',
  createdAt: '2026-07-11T00:00:00.000Z',
  lastUpdatedAt: '2026-07-11T00:00:00.000Z',
);

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'user',
  token: 'token',
);
