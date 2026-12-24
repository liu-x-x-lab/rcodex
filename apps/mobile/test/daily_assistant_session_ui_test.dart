import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_attachment.dart';
import 'package:remote_vibecoding_mobile/models/session_summary.dart';
import 'package:remote_vibecoding_mobile/models/session_type.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_action_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_add_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_message_region.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_overview_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_list_section_header.dart';
import 'package:remote_vibecoding_mobile/widgets/session_overview_widgets.dart';
import 'package:remote_vibecoding_mobile/widgets/session_type_selector.dart';
import 'package:remote_vibecoding_mobile/widgets/running_mascot_indicator.dart';
import 'package:remote_vibecoding_mobile/widgets/session_drawer_action_bar.dart';
import 'session_screen_sources.dart';

void main() {
  final controls = File(
    'lib/features/session_detail/ui/session_detail_fork_sheet.dart',
  ).readAsStringSync();
  final actions = File(
    'lib/features/session_detail/ui/session_detail_action_sheets.dart',
  ).readAsStringSync();
  test('首页侧栏彻底移除状态概览卡与拟人状态文案，中继诊断并入顶栏状态入口', () {
    final source = sessionsSourceCode();

    expect(source, isNot(contains('_buildActiveOverview(')));
    expect(source, isNot(contains('_homeMascotState')));
    expect(source, isNot(contains('_homeMascotTitle')));
    expect(source, isNot(contains('_homeMascotDescription')));
    expect(source, isNot(contains('空闲中，可以开始新任务')));
    expect(source, contains('GatewayConnectionPathKind.relay'));
  });

  testWidgets('新建会话类型可以切换且不支持助手时禁用入口', (tester) async {
    var selected = SessionType.development;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionTypeSelector(
            selected: selected,
            assistantSupported: false,
            assistantUnavailableReason: '当前 Gateway 暂不支持日常助手。',
            enabled: true,
            onChanged: (value) => selected = value,
          ),
        ),
      ),
    );

    expect(find.text('研发会话'), findsOneWidget);
    expect(find.text('日常助手'), findsOneWidget);
    expect(find.byTooltip('当前 Gateway 暂不支持日常助手。'), findsOneWidget);

    await tester.tap(find.text('日常助手'));
    expect(selected, SessionType.development);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionTypeSelector(
            selected: selected,
            assistantSupported: true,
            enabled: true,
            onChanged: (value) => selected = value,
          ),
        ),
      ),
    );
    await tester.tap(find.text('日常助手'));
    expect(selected, SessionType.assistant);
  });

  testWidgets('日常助手添加面板允许文件和图片，隐藏工作区引用', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SessionAddSheet(
            canAttach: true,
            showWorkspaceReference: false,
          ),
        ),
      ),
    );

    expect(find.text('文件引用'), findsNothing);
    expect(find.text('相册'), findsOneWidget);
    expect(find.text('拍照'), findsOneWidget);
    expect(find.text('文件'), findsOneWidget);
  });

  testWidgets('日常助手更多操作隐藏记忆设置和文件改动', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SessionActionSheet(
            canConfigureModel: true,
            supportsMemory: false,
            showFileChanges: false,
          ),
        ),
      ),
    );

    expect(find.text('运行配置'), findsOneWidget);
    expect(find.text('会话概览'), findsOneWidget);
    expect(find.text('诊断事件'), findsOneWidget);
    expect(find.text('记忆设置'), findsNothing);
    expect(find.text('文件改动'), findsNothing);
  });

  testWidgets('日常助手加载页不显示工作区', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(home: ChatMessageRegion(topPadding: 8)),
    );

    await tester.pump(const Duration(milliseconds: 201));
    expect(find.byType(ChatSkeleton), findsOneWidget);
    expect(find.text('Assistant session'), findsNothing);
    expect(find.textContaining('Workspace:'), findsNothing);
  });

  testWidgets('日常助手概览隐藏工作区和研发进展指标', (tester) async {
    tester.view.physicalSize = const Size(430, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionOverviewSheet(
            session: _assistantSession,
            mascotState: SessionMascotState.idle,
            statusColor: Colors.green,
            stateHint: '可以继续对话',
            modelLabel: 'GPT-5.6 Sol',
            assistantCount: 2,
            commandCount: 3,
            pendingApprovalCount: 0,
            pendingInputCount: 0,
            tokenUsage: null,
            summaryFuture: Future.value(_summary),
            forkingSession: false,
            onOpenChanges: () {},
            onCopyPrompt: () {},
            onForkSession: () {},
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.text('工作区'), findsNothing);
    expect(find.text('命令/变更'), findsNothing);
    expect(find.text('改动文件'), findsNothing);
    expect(find.text('查看改动文件'), findsNothing);
    expect(find.text('助手回复'), findsOneWidget);
    expect(find.text('模型'), findsOneWidget);
  });

  testWidgets('研发会话概览显示完整工作区路径复制入口', (tester) async {
    MethodCall? clipboardCall;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, (call) async {
          if (call.method == 'Clipboard.setData') {
            clipboardCall = call;
          }
          return null;
        });
    addTearDown(
      () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, null),
    );
    tester.view.physicalSize = const Size(430, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionOverviewSheet(
            session: _developmentSession,
            mascotState: SessionMascotState.idle,
            statusColor: Colors.green,
            stateHint: '任务已完成',
            modelLabel: 'GPT-5.6 Sol',
            assistantCount: 2,
            commandCount: 3,
            pendingApprovalCount: 0,
            pendingInputCount: 0,
            tokenUsage: null,
            summaryFuture: Future.value(_summary),
            forkingSession: false,
            onOpenChanges: () {},
            onCopyPrompt: () {},
            onForkSession: () {},
          ),
        ),
      ),
    );
    await tester.pump();

    final row = tester.widget<SessionMetaRow>(
      find.byWidgetPredicate(
        (widget) => widget is SessionMetaRow && widget.label == '工作区',
      ),
    );
    expect(row.value, _developmentSession.workspacePath);
    expect(row.maxLines, isNull);
    expect(row.selectable, isTrue);
    expect(row.trailing, isNotNull);
    expect(find.byTooltip('复制完整路径'), findsOneWidget);

    await tester.ensureVisible(find.byTooltip('复制完整路径'));
    await tester.pump();
    await tester.tap(find.byTooltip('复制完整路径'));
    await tester.pump(const Duration(milliseconds: 50));
    expect(clipboardCall?.arguments, {
      'text': _developmentSession.workspacePath,
    });
    expect(find.text('路径已复制'), findsOneWidget);
    await tester.pump(const Duration(seconds: 3));
  });

  testWidgets('DeepSeek Harness 会话概览显示只读 Agent 模式', (tester) async {
    tester.view.physicalSize = const Size(430, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionOverviewSheet(
            session: _deepSeekHarnessSession,
            mascotState: SessionMascotState.idle,
            statusColor: Colors.green,
            stateHint: '任务已完成',
            modelLabel: 'deepseek-chat',
            assistantCount: 1,
            commandCount: 2,
            pendingApprovalCount: 0,
            pendingInputCount: 0,
            tokenUsage: null,
            summaryFuture: Future.value(_summary),
            forkingSession: false,
            onOpenChanges: () {},
            onCopyPrompt: () {},
            onForkSession: () {},
          ),
        ),
      ),
    );
    await tester.pump();

    final row = tester.widget<SessionMetaRow>(
      find.byWidgetPredicate(
        (widget) => widget is SessionMetaRow && widget.label == 'Agent 模式',
      ),
    );
    expect(row.value, '创造模式');
  });

  test('日常助手图片白名单与 Gateway 保持一致', () {
    for (final name in ['a.png', 'a.jpg', 'a.jpeg', 'a.gif', 'a.webp']) {
      expect(isSupportedSessionImageAttachment(name), isTrue, reason: name);
    }
    for (final name in ['a.svg', 'a.pdf', 'a.txt', 'a.heic', 'a']) {
      expect(isSupportedSessionImageAttachment(name), isFalse, reason: name);
    }
  });

  testWidgets('会话一级分区标题显示类型图标且不增加水平缩进', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Column(
            children: [
              SessionListSectionHeader(
                icon: Icons.chat_bubble_outline_rounded,
                title: '对话',
                count: 2,
                collapsed: false,
                onTap: () {},
              ),
              SessionListSectionHeader(
                icon: Icons.code_rounded,
                title: '研发',
                count: 3,
                collapsed: false,
                onTap: () {},
              ),
            ],
          ),
        ),
      ),
    );

    expect(find.byIcon(Icons.chat_bubble_outline_rounded), findsOneWidget);
    expect(find.byIcon(Icons.code_rounded), findsOneWidget);
    final conversationIcon = tester.getTopLeft(
      find.byIcon(Icons.chat_bubble_outline_rounded),
    );
    final developmentIcon = tester.getTopLeft(find.byIcon(Icons.code_rounded));
    expect(conversationIcon.dx, developmentIcon.dx);
    expect(conversationIcon.dx, lessThanOrEqualTo(4));
  });

  test('页面集成按助手类型关闭研发入口并保留会话类型请求', () {
    final sessionsSource = sessionsSourceCode();
    final creation = File(
      'lib/features/sessions/state/session_creation_controller.dart',
    ).readAsStringSync();
    final settings = File(
      'lib/features/sessions/state/session_creation_settings.dart',
    ).readAsStringSync();
    final composer = File(
      'lib/features/sessions/ui/session_inline_composer.dart',
    ).readAsStringSync();
    final detailSource = sessionDetailSourceCode();

    expect(creation, contains('sessionType: selectedSessionType'));
    expect(sessionsSource, contains('SessionProviderSelector('));
    expect(sessionsSource, contains('SessionAgentPresetSelector('));
    expect(composer, contains('SessionCreationRuntimeSelector('));
    expect(creation, contains('providerConfigId: selectedProviderConfigId'));
    expect(creation, contains('agentPreset: creatingAssistantSession'));
    expect(
      settings,
      contains('selectedProviderCapabilities = selection.capabilities'),
    );
    expect(
      sessionsSource,
      contains('sessionType: _shell.creation.selectedSessionType.wireValue'),
    );
    final tab = File(
      'lib/features/sessions/ui/session_drawer_sessions_tab.dart',
    ).readAsStringSync();
    final list = File(
      'lib/features/sessions/ui/session_drawer_list_widgets.dart',
    ).readAsStringSync();
    expect(tab, contains('buildSessionListSections(groups)'));
    expect(
      list,
      matches(RegExp(r'WorkspacePathText\(\s*path: group.workspacePath')),
    );
    expect(
      tab,
      matches(
        RegExp(r'_buildVisibleSessionItemBuilders\(\s*context,\s*sections,'),
      ),
    );
    expect(tab, contains('LazySessionSliverList('));
    expect(tab, contains('HiddenSessionTypeHeader'));
    expect(
      detailSource,
      contains('runtime.providerCapabilities.actions.canSteer'),
    );
    expect(
      controls,
      contains(
        '_runtime.providerCapabilities.runtimeConfig.permissionModes.isEmpty',
      ),
    );
    expect(
      controls,
      contains('_runtime.providerCapabilities.features.contextUsage'),
    );
    expect(actions, contains('showWorkspaceReference: !session.isAssistant'));
    expect(detailSource, contains('showPlanPanel ='));
    expect(detailSource, contains('!_detail.currentSession.isAssistant'));
  });

  test('会话 Drawer 紧凑化：移除中部状态概览，Token 摘要紧接会话列表', () {
    final source = sessionsSourceCode();
    final drawerStart = source.indexOf('Widget _buildSessionDrawer(');
    final drawerEnd = source.indexOf(
      'Widget _buildDrawerHeader(',
      drawerStart + 1,
    );
    final drawerSource =
        source.substring(drawerStart, drawerEnd) +
        File(
          'lib/features/sessions/ui/session_drawer_sessions_tab.dart',
        ).readAsStringSync();

    final sectionsIndex = drawerSource.indexOf(
      'visibleItemBuilders[index](context)',
    );
    final hiddenIndex = drawerSource.indexOf('HiddenSessionSectionHeader(');
    final tokenIndex = drawerSource.indexOf('TokenUsageDrawerSummary(');

    expect(tokenIndex, greaterThanOrEqualTo(0));
    expect(drawerSource, isNot(contains('_buildActiveOverview(')));
    expect(drawerSource, isNot(contains('GatewayConnectionPathBadge(')));
    expect(drawerSource, isNot(contains('_buildFilterBar(')));
    expect(source, isNot(contains('class _SummaryChip')));
    expect(sectionsIndex, greaterThan(tokenIndex));
    expect(hiddenIndex, greaterThan(sectionsIndex));
  });

  test('会话 Drawer 使用 Console 状态像素', () {
    final tileSource = File(
      'lib/widgets/session_drawer_session_tile.dart',
    ).readAsStringSync();
    expect(tileSource, contains('SessionConsolePixelStatusIndicator('));
    expect(tileSource, contains('sessionConsolePixelKind(session.status)'));
    expect(tileSource, contains('SessionConsolePixelKind.completed'));
    expect(tileSource, contains('seed: session.id'));
    expect(tileSource, isNot(contains('SessionPixelSeedAvatar(')));
    expect(tileSource, isNot(contains('SessionMascotIndicator(')));
  });

  test('会话 Drawer 使用 Sliver 按视口构建全量会话且不渲染分页按钮', () {
    final source = sessionsSourceCode();
    final drawerStart = source.indexOf('Widget _buildSessionDrawer(');
    final drawerEnd = source.indexOf(
      'Widget _buildDrawerHeader(',
      drawerStart + 1,
    );
    final drawerSource =
        source.substring(drawerStart, drawerEnd) +
        File(
          'lib/features/sessions/ui/session_drawer_sessions_tab.dart',
        ).readAsStringSync();

    expect(drawerSource, contains('CustomScrollView('));
    expect(drawerSource, contains('LazySessionSliverList('));
    expect(drawerSource, isNot(contains('active-session-page-trigger')));
    expect(drawerSource, isNot(contains('hidden-session-page-trigger')));
    expect(drawerSource, isNot(contains('child: ListView(')));
  });

  testWidgets('窄侧栏大字号下新会话靠左且忙碌时禁用', (tester) async {
    var created = 0;
    Future<void> pump({required bool busy}) => tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(2)),
          child: child!,
        ),
        home: Scaffold(
          body: Align(
            alignment: Alignment.topLeft,
            child: SizedBox(
              width: 254,
              child: SessionDrawerActionBar(
                creating: busy,
                onCreate: () => created++,
                onImport: () {},
                onSettings: () {},
              ),
            ),
          ),
        ),
      ),
    );
    await pump(busy: false);
    final create = find.byKey(const ValueKey('session-drawer-create-session'));
    final createRect = tester.getRect(create);
    expect(createRect.height, greaterThanOrEqualTo(48));
    expect(createRect.left, closeTo(16, .1));
    expect(createRect.right, lessThan(254 - 16));
    expect(
      createRect.right,
      lessThan(tester.getRect(find.byTooltip('导入已有会话')).left),
    );
    await tester.tap(create);
    expect(created, 1);
    expect(tester.takeException(), isNull);

    await pump(busy: true);
    await tester.tap(create);
    expect(created, 1);
    expect(tester.takeException(), isNull);
  });

  test('主动打开会话 Drawer 会节流刷新会话和今日 Token', () {
    final source = sessionsSourceCode();
    final handlerStart = source.indexOf(
      'void handleSessionDrawerChanged(bool isOpened)',
    );
    final handlerEnd = source.indexOf(
      'Widget _buildSessionDrawer(',
      handlerStart + 1,
    );
    final handlerSource = source.substring(handlerStart, handlerEnd);

    expect(
      source,
      contains('onDrawerChanged: _shell.handleSessionDrawerChanged'),
    );
    expect(handlerSource, contains('shouldRefreshSessionDrawer('));
    expect(handlerSource, contains('_lastDrawerRefreshAt = now'));
    expect(handlerSource, contains('unawaited(home.loadSessions())'));
    expect(
      handlerSource,
      contains('unawaited(catalog.loadUsage(forceRefresh: true))'),
    );
    expect(handlerSource, contains('hidden.exit()'));
    expect(source, contains('_lastDrawerRefreshAt = null'));
  });
}

const _assistantSession = RemoteSessionModel(
  id: 'assistant-session',
  provider: 'codex',
  sessionType: SessionType.assistant,
  title: 'Assistant session',
  workspacePath: '',
  status: 'completed',
  command: 'codex',
  args: [],
  prompt: '聊聊今天的新闻',
  createdAt: '2026-08-19T08:00:00.000Z',
  lastUpdatedAt: '2026-08-19T08:01:00.000Z',
  modelLabel: 'GPT-5.6 Sol',
  reasoningEffort: 'high',
  serviceTier: 'fast',
  canResume: true,
);

const _developmentSession = RemoteSessionModel(
  id: 'development-session',
  provider: 'codex',
  sessionType: SessionType.development,
  title: 'Development session',
  workspacePath: r'C:\Users\developer\projects\remote_vibecoding_app',
  status: 'completed',
  command: 'codex',
  args: [],
  prompt: '优化工作区路径显示',
  createdAt: '2026-09-01T08:00:00.000Z',
  lastUpdatedAt: '2026-09-01T08:01:00.000Z',
  modelLabel: 'GPT-5.6 Sol',
  reasoningEffort: 'high',
  serviceTier: 'fast',
  canResume: true,
);

const _deepSeekHarnessSession = RemoteSessionModel(
  id: 'dsh-session',
  provider: 'deepseek-harness',
  providerConfigId: 'provider-dsh',
  agentPreset: 'cordis',
  agentPresetName: '创造模式',
  sessionType: SessionType.development,
  title: 'DeepSeek Harness session',
  workspacePath: '/data/project',
  status: 'completed',
  command: 'dsh',
  args: [],
  prompt: '实现创造模式',
  createdAt: '2026-09-11T08:00:00.000Z',
  lastUpdatedAt: '2026-09-11T08:01:00.000Z',
  modelLabel: 'deepseek-chat',
  permissionMode: 'full',
  canResume: true,
);

const _summary = SessionSummaryModel(
  sessionId: 'assistant-session',
  status: 'completed',
  statusLabel: '已完成',
  nextAction: '继续对话',
  changedFilesCount: 2,
  insertions: 10,
  deletions: 3,
  pendingApprovalCount: 0,
  pendingInputCount: 0,
  progressItems: [],
  hasLargeDiff: false,
  updatedAt: null,
);
