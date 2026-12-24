import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';
import 'package:remote_vibecoding_mobile/models/workspace_session_group.dart';
import 'package:remote_vibecoding_mobile/screens/taskbots_screen.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_drawer_tile.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_namespace_quick_switch.dart';
import 'package:remote_vibecoding_mobile/widgets/session_drawer_action_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/session_drawer_floating_header.dart';
import 'package:remote_vibecoding_mobile/widgets/session_list_section_header.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_drawer_tile.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_drawer_summary.dart';

TaskBotModel _makeBot(
  String id, {
  bool enabled = true,
  int awaiting = 0,
  int active = 0,
  String? lastMessageAt,
  String? createdAt,
}) {
  return TaskBotModel.fromJson({
    'id': id,
    'name': 'Bot-$id',
    'provider': 'codex',
    'enabled': enabled,
    'lastMessageAt': ?lastMessageAt,
    'createdAt': ?createdAt,
    'stats': {
      'awaitingConfirmation': awaiting,
      'activeTasks': active,
    },
  });
}

BotGroupModel _makeGroup(
  String id, {
  String? lastMessageAt,
  bool pendingAsk = false,
  int pendingApprovalCount = 0,
}) {
  return BotGroupModel.fromJson({
    'id': id,
    'name': 'Group-$id',
    'stats': {
      'lastMessageAt': ?lastMessageAt,
      'pendingAsk': pendingAsk,
      'pendingApprovalCount': pendingApprovalCount,
    },
  });
}

void main() {
  test('智能体默认折叠且按 Console 私聊时间倒序并强保留选中项', () {
    expect(
      shouldCollapseSessionListSection(
        manuallyExpanded: false,
        manuallyCollapsed: false,
        defaultCollapsed: true,
      ),
      isTrue,
    );
    expect(
      shouldCollapseSessionListSection(
        manuallyExpanded: true,
        manuallyCollapsed: false,
        defaultCollapsed: true,
      ),
      isFalse,
    );

    // 兼容从 activitySummary.lastActiveAt 兜底读取活跃时间
    final fromSummary = TaskBotModel.fromJson({
      'id': 'summary-bot',
      'name': 'SummaryBot',
      'activitySummary': {'lastActiveAt': '2026-12-09T11:30:00Z'},
    });
    expect(fromSummary.lastActiveAt, '2026-12-09T11:30:00Z');

    final bots = [
      _makeBot('b1', enabled: false, createdAt: '2026-12-09T01:00:00Z'),
      _makeBot('b2', createdAt: '2026-12-09T03:00:00Z'),
      _makeBot(
        'b3',
        active: 1,
        lastMessageAt: '2026-12-09T10:00:00Z',
        createdAt: '2026-12-09T02:00:00Z',
      ),
      _makeBot(
        'b4',
        awaiting: 2,
        lastMessageAt: '2026-12-09T04:00:00Z',
        createdAt: '2026-12-09T05:00:00Z',
      ),
      _makeBot('b5', lastMessageAt: '2026-12-09T12:00:00Z'),
      _makeBot('b6', createdAt: '2026-12-09T08:00:00Z'),
      _makeBot('b7', enabled: false, createdAt: '2026-12-09T00:30:00Z'),
    ];

    final sortedIds = sortTaskBotsLikeConsole(bots).map((b) => b.id).toList();
    expect(sortedIds, ['b5', 'b3', 'b4', 'b6', 'b2', 'b1', 'b7']);

    final selection = selectDrawerVisibleTaskBots(
      bots,
      selectedBotId: 'b7',
    );
    expect(selection.visibleItems.length, 5);
    expect(selection.remainingCount, 2);
    expect(selection.visibleItems.first.id, 'b5');
    expect(selection.visibleItems[1].id, 'b3');
    expect(selection.visibleItems.any((bot) => bot.id == 'b7'), isTrue);
  });

  testWidgets('TaskBotsScreen 按 Console 规则最新私聊时间倒序展示', (tester) async {
    final bots = [
      _makeBot('old', createdAt: '2026-12-09T02:00:00Z'),
      _makeBot(
        'newest',
        lastMessageAt: '2026-12-09T18:00:00Z',
        createdAt: '2026-12-09T01:00:00Z',
      ),
      _makeBot('mid', createdAt: '2026-12-09T09:00:00Z'),
    ];
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotsScreen(
          config: const AuthConfig(
            baseUrl: 'https://gw.example.com',
            token: 'tok',
            username: 'admin',
          ),
          initialBots: bots,
          fetchBots: () async => bots,
        ),
      ),
    );
    await tester.pumpAndSettle();

    final newestTop = tester
        .getTopLeft(find.byKey(const ValueKey('taskbot-list-card-newest')))
        .dy;
    final midTop = tester
        .getTopLeft(find.byKey(const ValueKey('taskbot-list-card-mid')))
        .dy;
    final oldTop = tester
        .getTopLeft(find.byKey(const ValueKey('taskbot-list-card-old')))
        .dy;
    expect(newestTop, lessThan(midTop));
    expect(midTop, lessThan(oldTop));
  });

  test('协作群默认精选 4 条且强保留当前选中与全部待办群', () {
    final groups = [
      _makeGroup('g1', lastMessageAt: '2026-12-09T10:00:00Z'),
      _makeGroup('g2', lastMessageAt: '2026-12-09T12:00:00Z'),
      _makeGroup('g3', lastMessageAt: '2026-12-09T11:00:00Z'),
      _makeGroup('g4', lastMessageAt: '2026-12-09T09:00:00Z', pendingAsk: true),
      _makeGroup('g5', lastMessageAt: '2026-12-09T08:00:00Z'),
      _makeGroup('g6', lastMessageAt: '2026-12-09T07:00:00Z', pendingApprovalCount: 1),
    ];

    final selection = selectDrawerVisibleBotGroups(
      groups,
      selectedGroupId: 'g5',
    );
    expect(selection.visibleItems.length, 4);
    expect(selection.remainingCount, 2);
    final ids = selection.visibleItems.map((g) => g.id).toList();
    expect(ids, containsAll(<String>['g4', 'g6', 'g5', 'g2']));

    // 超过 4 个待办群时全部强保留不隐藏
    final manyPending = [
      _makeGroup('p1', pendingAsk: true),
      _makeGroup('p2', pendingAsk: true),
      _makeGroup('p3', pendingApprovalCount: 1),
      _makeGroup('p4', pendingApprovalCount: 2),
      _makeGroup('p5', pendingAsk: true),
      _makeGroup('n1'),
    ];
    final pendingSelection = selectDrawerVisibleBotGroups(manyPending);
    expect(pendingSelection.visibleItems.length, 5);
    expect(pendingSelection.remainingCount, 1);
  });

  testWidgets('SessionListSectionHeader 点击新建加号不触发折叠', (tester) async {
    var toggled = 0;
    var added = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: SessionListSectionHeader(
            icon: Icons.groups_outlined,
            title: '协作群',
            count: 8,
            collapsed: false,
            showAttentionDot: true,
            onTap: () => toggled += 1,
            trailingActionIcon: Icons.add_rounded,
            trailingActionTooltip: '新建协作群',
            onTrailingAction: () => added += 1,
          ),
        ),
      ),
    );

    await tester.tap(find.byTooltip('新建协作群'));
    expect(added, 1);
    expect(toggled, 0);

    await tester.tap(find.text('协作群'));
    expect(toggled, 1);
  });

  testWidgets('TokenUsageDrawerSummary 标题旁显示环比胶囊并在大字号下折行不溢出', (tester) async {
    final data = TokenUsageDashboardModel.fromJson({
      'period': 'today',
      'totalTokens': 488000000,
      'comparisonPercent': -12.0,
      'breakdown': <String, dynamic>{},
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: SizedBox(
            width: 300,
            child: TokenUsageDrawerSummary(
              data: data,
              loading: false,
              onTap: () {},
            ),
          ),
        ),
      ),
    );

    expect(find.text('今日用量'), findsOneWidget);
    expect(find.text('488M'), findsOneWidget);
    expect(find.text('-12.0%'), findsOneWidget);
    expect(tester.takeException(), isNull);

    // 大字号 textScale = 1.4 自动折行
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: const TextScaler.linear(1.4),
          ),
          child: child!,
        ),
        home: Scaffold(
          body: SizedBox(
            width: 300,
            child: TokenUsageDrawerSummary(
              data: data,
              loading: false,
              onTap: () {},
            ),
          ),
        ),
      ),
    );

    expect(find.text('488M'), findsOneWidget);
    expect(find.text('-12.0%'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('SessionDrawerFloatingHeader 与 SessionDrawerActionBar 双主题布局无溢出', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: SizedBox(
            width: 320,
            child: Column(
              children: [
                SessionDrawerFloatingHeader(
                  brand: const SizedBox.square(dimension: 26),
                  status: '已连接 · P2P 加密直连',
                  statusTone: DrawerConnectionTone.healthy,
                  onTapStatus: () {},
                  onOpenQuota: (_) {},
                ),
                const Spacer(),
                SessionDrawerActionBar(
                  onCreate: () {},
                  onImport: () {},
                  onSettings: () {},
                ),
              ],
            ),
          ),
        ),
      ),
    );

    final createRect = tester.getRect(
      find.byKey(const ValueKey('session-drawer-create-session')),
    );
    final importRect = tester.getRect(
      find.byKey(const ValueKey('session-drawer-import')),
    );
    expect(importRect.left - createRect.right, closeTo(8, 0.5));
    expect(createRect.width, greaterThan(160));
    expect(tester.takeException(), isNull);
  });

  testWidgets('SessionDrawerFloatingHeader 方案 1：恢复 rCodex + 第 2 行胶囊空间切换且 300px 窄屏无溢出', (
    tester,
  ) async {
    const first = GatewayNamespace(
      id: 'ns-1',
      name: '家里-中继',
      config: AuthConfig(
        baseUrl: 'https://gw.example.com',
        token: 'tok',
        username: 'admin',
      ),
    );
    const second = GatewayNamespace(
      id: 'ns-2',
      name: '办公室生产集群-华东节点',
      config: AuthConfig(
        baseUrl: 'https://gw2.example.com',
        token: 'tok2',
        username: 'admin',
      ),
    );

    for (final theme in [
      AppThemeFactory.warmCharcoal(),
      AppThemeFactory.warmPaper(),
    ]) {
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: Scaffold(
            body: SizedBox(
              width: 300,
              child: SessionDrawerFloatingHeader(
                brand: const SizedBox.square(dimension: 24),
                title: first.name,
                status: '已连接 · 局域网直连',
                statusTone: DrawerConnectionTone.healthy,
                onSwitchNamespace: (anchorContext) =>
                    showGatewayNamespaceQuickSwitchMenu(
                      context: anchorContext,
                      currentNamespace: first,
                      namespaces: const [first, second],
                      onActivate: (_) async => second,
                      onActivationFailed: () {},
                    ),
                onTapStatus: () {},
                onOpenQuota: (_) {},
                onOpenSettings: () {},
              ),
            ),
          ),
        ),
      );

      expect(find.text('rCodex'), findsOneWidget);
      expect(find.text('家里-中继'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('drawer-quota-button')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('session-drawer-settings')),
        findsOneWidget,
      );
      final switchFinder = find.byKey(
        const ValueKey('gateway-namespace-quick-switch'),
      );
      final statusFinder = find.byKey(
        const ValueKey('drawer-status-tap-target'),
      );
      expect(switchFinder, findsOneWidget);
      expect(statusFinder, findsOneWidget);

      final brandRect = tester.getRect(find.text('rCodex'));
      final switchRect = tester.getRect(switchFinder);
      final statusRect = tester.getRect(statusFinder);
      expect(switchRect.top, greaterThan(brandRect.bottom));
      expect(statusRect.left, greaterThanOrEqualTo(switchRect.right));
      expect(tester.takeException(), isNull);
    }

    // 从胶囊唤起空间切换浮层：宽度自动扩至 >= 236 且不缩成竖条
    await tester.tap(
      find.byKey(const ValueKey('gateway-namespace-quick-switch')),
    );
    await tester.pumpAndSettle();
    final menuRect = tester.getRect(
      find.byKey(const ValueKey('gateway-namespace-quick-switch-menu')),
    );
    expect(menuRect.width, greaterThanOrEqualTo(236));
    expect(find.text('切换空间'), findsOneWidget);
    expect(find.text('办公室生产集群-华东节点'), findsOneWidget);
    await tester.tapAt(const Offset(5, 5));
    await tester.pumpAndSettle();

    // 300px 窄抽屉 + 超长空间名 + 超长异常状态 + 1.6x 放大字号无溢出
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(1.6)),
          child: child!,
        ),
        home: Scaffold(
          body: SizedBox(
            width: 300,
            child: SessionDrawerFloatingHeader(
              brand: const SizedBox.square(dimension: 24),
              title: '这是一个非常长的家庭开发服务器空间名称-生产主节点',
              status: '连接异常 · 正在尝试重新建立加密隧道连接',
              statusTone: DrawerConnectionTone.error,
              onSwitchNamespace: (_) {},
              onTapStatus: () {},
              onOpenQuota: (_) {},
              onOpenSettings: () {},
            ),
          ),
        ),
      ),
    );
    expect(find.text('rCodex'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('用量卡跨字号显示长金额，箭头保持在标题右侧', (tester) async {
    for (final scale in [1.0, 1.6, 2.0]) {
      await tester.pumpWidget(MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: MediaQuery(
            data: MediaQueryData(textScaler: TextScaler.linear(scale)),
            child: SizedBox(
              width: 270,
              child: TokenUsageDrawerSummary(
                data: TokenUsageDashboardModel.fromJson({
                  'totalTokens': 129000,
                  'comparisonPercent': 12,
                  'estimatedCost': {'currency': 'USD', 'amount': 1234567.89},
                  'breakdown': <String, dynamic>{},
                }),
                loading: false,
                onTap: () {},
              ),
            ),
          ),
        ),
      ));
      final amount = tester.getRect(find.text(r'$1234567.89'));
      final arrow = tester.getRect(find.byIcon(Icons.chevron_right_rounded));
      expect(arrow.right, closeTo(260, 0.1));
      expect(amount.right, lessThanOrEqualTo(260.1));
      expect(amount.top, greaterThan(arrow.bottom));
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('侧栏空间切换与一级分区箭头垂直共轴，用量卡显示箭头与今日金额', (tester) async {
    final tokenData = TokenUsageDashboardModel.fromJson({
      'period': 'today',
      'totalTokens': 488000000,
      'comparisonPercent': -12.0,
      'estimatedCost': {
        'currency': 'USD',
        'amount': 1.25,
        'cacheSavedAmount': 0.3,
        'pricingSource': 'builtin',
        'matchedTokenPercent': 100.0,
      },
      'breakdown': <String, dynamic>{},
    });
    const namespace = GatewayNamespace(
      id: 'ns-1',
      name: '家里-中继',
      config: AuthConfig(
        baseUrl: 'https://gw.example.com',
        token: 'tok',
        username: 'admin',
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: SizedBox(
            width: 320,
            child: Column(
              children: [
                GatewayNamespaceQuickSwitchButton(
                  namespace: namespace,
                  enabled: true,
                  onPressed: (_) {},
                ),
                TokenUsageDrawerSummary(
                  data: tokenData,
                  loading: false,
                  onTap: () {},
                ),
                SessionListSectionHeader(
                  icon: Icons.smart_toy_outlined,
                  title: '智能体',
                  count: 19,
                  collapsed: true,
                  onTap: () {},
                ),
                SessionListSectionHeader(
                  icon: Icons.groups_outlined,
                  title: '协作群',
                  count: 8,
                  collapsed: false,
                  onTap: () {},
                  trailingActionIcon: Icons.add_rounded,
                  onTrailingAction: () {},
                ),
              ],
            ),
          ),
        ),
      ),
    );

    expect(find.byIcon(Icons.chevron_right_rounded), findsOneWidget);
    expect(find.byKey(const ValueKey('drawer-token-cost')), findsOneWidget);
    expect(find.text('\$1.25'), findsOneWidget);
    final downArrows = find.byIcon(Icons.keyboard_arrow_down_rounded);
    expect(downArrows, findsNWidgets(3));
    final firstArrowCenter = tester.getCenter(downArrows.at(0)).dx;
    for (var i = 1; i < 3; i += 1) {
      final arrowCenter = tester.getCenter(downArrows.at(i)).dx;
      expect(arrowCenter, closeTo(firstArrowCenter, 0.5));
    }

    // 大字号折行模式下 Token 条依然正常显示金额且无溢出报错
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: const TextScaler.linear(1.4),
          ),
          child: child!,
        ),
        home: Scaffold(
          body: SizedBox(
            width: 320,
            child: Column(
              children: [
                TokenUsageDrawerSummary(
                  data: tokenData,
                  loading: false,
                  onTap: () {},
                ),
                SessionListSectionHeader(
                  icon: Icons.smart_toy_outlined,
                  title: '智能体',
                  count: 19,
                  collapsed: true,
                  onTap: () {},
                ),
              ],
            ),
          ),
        ),
      ),
    );
    expect(find.byIcon(Icons.chevron_right_rounded), findsOneWidget);
    expect(find.text('\$1.25'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  test('sortTaskBotsLikeConsole 已停用智能体沉底且 formatBotGroupListClock 完整格式化', () {
    final bots = [
      _makeBot('disabled-new', enabled: false, lastMessageAt: '2026-12-09T20:00:00Z'),
      _makeBot('enabled-old', enabled: true, lastMessageAt: '2026-12-09T09:00:00Z'),
      _makeBot('enabled-new', enabled: true, lastMessageAt: '2026-12-09T18:00:00Z'),
    ];
    final sorted = sortTaskBotsLikeConsole(bots);
    expect(sorted.map((b) => b.id).toList(), [
      'enabled-new',
      'enabled-old',
      'disabled-new',
    ]);

    final ref = DateTime(2026, 12, 9, 20, 30);
    expect(formatBotGroupListClock('2026-12-09T14:05:00', now: ref), '14:05');
    expect(formatBotGroupListClock('2026-12-08T18:00:00', now: ref), '昨天');
    expect(formatBotGroupListClock('2026-11-03T10:00:00', now: ref), '11/03');
    expect(formatBotGroupListClock('2025-12-31T23:59:00', now: ref), '2025/12/31');
    expect(formatBotGroupListClock(null, now: ref), '');
  });

  testWidgets('TaskBotsScreen 标题行右侧展示最后交互时间', (tester) async {
    final todayIso = DateTime.now().toUtc().toIso8601String();
    final bots = [
      _makeBot('bot-recent', lastMessageAt: todayIso),
      TaskBotModel.fromJson({'id':'bot-empty','name':'Bot-bot-empty','lastActiveAt':todayIso}),
    ];
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotsScreen(
          config: const AuthConfig(
            baseUrl: 'https://gw.example.com',
            token: 'tok',
            username: 'admin',
          ),
          initialBots: bots,
          fetchBots: () async => bots,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('taskbot-list-time-bot-recent')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('taskbot-list-time-bot-empty')),
      findsNothing,
    );
  });

  testWidgets('智能体侧栏与列表页展示状态头像角标、互异摘要与用户前缀', (tester) async {
    final bots = [
      TaskBotModel.fromJson({
        'id': 'bot-confirm',
        'name': '确认助手',
        'enabled': true,
        'stats': {'awaitingConfirmation': 2, 'activeTasks': 1},
        'pendingConfirmSummary': '是否允许删除临时分支？',
        'lastActiveAt': '2026-12-09T12:00:00Z',
      }),
      TaskBotModel.fromJson({
        'id': 'bot-running',
        'name': '巡检助手',
        'enabled': true,
        'heartbeatState': {'running': true},
        'activeSummary': '正在巡检 PR #32',
        'lastActiveAt': '2026-12-09T11:30:00Z',
      }),
      TaskBotModel.fromJson({
        'id': 'bot-preview',
        'name': '日志助手',
        'enabled': true,
        'workspacePath': '/repo/remote_vibecoding_app',
        'lastMessagePreview': '**昨天** 跑通了构建',
        'lastMessageRole': 'user',
        'lastActiveAt': '2026-12-09T10:00:00Z',
      }),
      TaskBotModel.fromJson({
        'id': 'bot-off',
        'name': '休眠助手',
        'enabled': false,
        'stats': {'awaitingConfirmation': 1, 'activeTasks': 1},
        'description': '停用时不显活跃角标',
      }),
    ];

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Column(
            children: [
              for (final bot in bots)
                TaskBotDrawerTile(
                  bot: bot,
                  selected: bot.id == 'bot-running',
                  onOpen: () {},
                ),
            ],
          ),
        ),
      ),
    );
    await tester.pump();

    expect(
      find.byKey(const ValueKey('taskbot-avatar-attention-bot-confirm')),
      findsOneWidget,
    );
    expect(find.text('待确认 2'), findsOneWidget);
    expect(find.text('待确认：是否允许删除临时分支？'), findsOneWidget);

    expect(
      find.byKey(const ValueKey('taskbot-avatar-busy-bot-running')),
      findsOneWidget,
    );
    expect(find.text('正在巡检 PR #32'), findsOneWidget);

    expect(find.text('你：昨天 跑通了构建'), findsOneWidget);

    // 已停用：不显待确认/进行中角标，且标题右侧展示「已停用」
    expect(
      find.byKey(const ValueKey('taskbot-avatar-attention-bot-off')),
      findsNothing,
    );
    expect(
      find.byKey(const ValueKey('taskbot-avatar-busy-bot-off')),
      findsNothing,
    );
    expect(find.text('已停用'), findsOneWidget);

    // 列表页同步验证 44dp 状态头像与第三行精简工作区目录尾名
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotsScreen(
          config: const AuthConfig(
            baseUrl: 'https://gw.example.com',
            token: 'tok',
            username: 'admin',
          ),
          initialBots: bots,
          fetchBots: () async => bots,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('taskbot-avatar-attention-bot-confirm')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('taskbot-avatar-busy-bot-running')),
      findsOneWidget,
    );
    expect(find.text('你：昨天 跑通了构建'), findsOneWidget);
    expect(find.textContaining('remote_vibecoding_app'), findsOneWidget);
    expect(find.textContaining('/repo/remote_vibecoding_app'), findsNothing);
  });
}
