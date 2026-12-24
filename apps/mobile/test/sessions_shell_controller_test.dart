import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/sessions_drawer_catalog_controller.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/sessions_shell_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/drawer_category_tab.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/models/last_active_main_target.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/routing/app_router.dart';
import 'package:remote_vibecoding_mobile/screens/sessions_screen.dart';
import 'package:remote_vibecoding_mobile/services/botgroup_detail_cache_service.dart';
import 'package:remote_vibecoding_mobile/services/demo/demo_mode_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_path_tracker.dart';
import 'package:remote_vibecoding_mobile/services/p2p_tunnel_service.dart';
import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _View extends Fake implements SessionsPresentation {
  int resets = 0, closes = 0;
  final missing = <AppRouteKind>[];
  final loadFailed = <AppRouteKind>[];
  @override
  void unavailable(AppRouteKind kind) => missing.add(kind);
  @override
  void catalogLoadFailed(AppRouteKind kind) => loadFailed.add(kind);
  @override
  void resetDrawer() {
    resets++;
  }

  @override
  void closeDrawer() {
    closes++;
  }

  @override
  bool get split => false;
  @override
  int get pinRevision => 0;
  @override
  void syncPins(List<TaskBotModel> bots, int revision) {}
  @override
  void dismissRelay() {}
}

void main() {
  testWidgets('空间代次隔离旧请求，同空间深链只消费一次，销毁后不再派发', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final storage = LocalStorageService();
    final repo = GatewayNamespaceRepository(localStorageService: storage);
    final view = _View();
    SessionsScreen input(String id, int request) => SessionsScreen(
      namespace: GatewayNamespace(
        id: id,
        name: id,
        config: DemoModeConfig.createDemoAuthConfig(),
      ),
      namespaceRepository: repo,
      storageService: storage,
      onNamespaceChanged: (_) {},
      requestedSessionId: 'missing-id',
      requestedSessionRequestId: request,
    );
    final initial = input('one', 0);
    final shell = SessionsShellController(
      AppDependencies.live(),
      initial,
      view,
      tester.binding,
    );
    addTearDown(() {
      shell.dispose();
      DemoModeConfig.setDemoActive(false);
    });
    shell.initialize();
    final old = shell.home;
    shell.selectTab(DrawerCategoryTab.botgroups);
    final row = RemoteSessionModel.fromJson({
      'id': 'old',
      'hiddenAt': '2026-01-01',
      'status': 'completed',
    });
    old.sessions = [row];
    shell.hidden.enter(row);
    final confirm = Completer<bool>();
    var prompted = false;
    final deletion = shell.deleteSelectedHiddenSessions(
      confirm: (count) {
        prompted = true;
        return confirm.future;
      },
      completed: (_, _) => fail('旧空间删除结果不应刷新当前页'),
      failed: (_) => fail('旧空间错误不应触发当前页弹窗'),
    );
    expect(prompted, isTrue);
    shell.update(input('two', 0));
    confirm.completeError(StateError('旧确认页已关闭'));
    await deletion;
    expect(shell.hidden.ids, isEmpty);
    expect(old.active, isFalse);
    expect(shell.isCurrentNamespace(0, 'one'), isFalse);
    expect(shell.isCurrentNamespace(1, 'two'), isTrue);
    expect(view.resets, 1);
    expect(shell.activeDrawerTab, DrawerCategoryTab.sessions);
    await tester.pump();
    for (var i = 0; i < 30 && shell.home.loading; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(shell.home.loading, isFalse);
    shell.update(input('two', 1));
    tester.binding.scheduleFrame();
    await tester.pump();
    shell.update(input('two', 1));
    tester.binding.scheduleFrame();
    await tester.pump();
    expect(view.missing, [AppRouteKind.session]);
    expect(view.resets, 1);
    shell.update(input('two', 2));
    tester.binding.scheduleFrame();
    shell.dispose();
    await tester.pump(const Duration(seconds: 10));
    expect(view.missing, hasLength(1));
    expect(view.loadFailed, isEmpty);
    expect(shell.isCurrentNamespace(1, 'two'), isFalse);
  });

  test('findGroupResult 区分瞬时网络失败与群已被移除', () async {
    var shouldThrow = true;
    var groups = const <BotGroupModel>[];
    final catalog = SessionsDrawerCatalogController(
      namespaceId: 'ns',
      fetchBots: () async => const [],
      fetchGroups: () async {
        if (shouldThrow) throw Exception('lan timeout');
        return groups;
      },
      fetchUsage: (_) async => throw UnimplementedError(),
    );
    addTearDown(catalog.dispose);

    final failed = await catalog.findGroupResult('g-1');
    expect(failed.item, isNull);
    expect(failed.loadFailed, isTrue);

    shouldThrow = false;
    groups = const [];
    final deleted = await catalog.findGroupResult('g-1');
    expect(deleted.item, isNull);
    expect(deleted.loadFailed, isFalse);

    groups = [BotGroupModel.fromJson({'id': 'g-1', 'name': '设计群'})];
    final found = await catalog.findGroupResult('g-1');
    expect(found.item?.id, 'g-1');
    expect(found.loadFailed, isFalse);
  });

  testWidgets('显式打开协作群深链时不闪出缓存会话，命中本地同目标群缓存时首帧直达', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final storage = LocalStorageService();
    final repo = GatewayNamespaceRepository(localStorageService: storage);
    final view = _View();
    final cachedGroup = BotGroupModel.fromJson({'id': 'g-target', 'name': '目标群'});
    final cachedSnapshot = CachedSessionListSnapshot(
      sessions: [
        RemoteSessionModel.fromJson({
          'id': 's-old',
          'title': '旧会话',
          'status': 'completed',
        }),
      ],
      selectedSessionId: 's-old',
      lastInteractionAt: DateTime.now(),
    );

    final screenMismatch = SessionsScreen(
      namespace: GatewayNamespace(
        id: 'ns-mismatch',
        name: 'mismatch',
        config: DemoModeConfig.createDemoAuthConfig(),
      ),
      namespaceRepository: repo,
      storageService: storage,
      onNamespaceChanged: (_) {},
      requestedSessionId: 'g-target',
      requestedTargetKind: 'botgroup',
      requestedSessionRequestId: 1,
      initialMainTarget: LastActiveMainTarget.session('s-old'),
      initialCachedSessionList: cachedSnapshot,
    );
    final shellMismatch = SessionsShellController(
      AppDependencies.live(),
      screenMismatch,
      view,
      tester.binding,
    );
    addTearDown(() {
      shellMismatch.dispose();
      DemoModeConfig.setDemoActive(false);
    });
    shellMismatch.initialize();
    expect(shellMismatch.home.selectedSessionId, isNull);
    expect(shellMismatch.home.selectedBotGroup, isNull);
    expect(shellMismatch.hasPendingExplicitOpenRequest, isTrue);

    final screenMatch = SessionsScreen(
      namespace: GatewayNamespace(
        id: 'ns-match',
        name: 'match',
        config: DemoModeConfig.createDemoAuthConfig(),
      ),
      namespaceRepository: repo,
      storageService: storage,
      onNamespaceChanged: (_) {},
      requestedSessionId: 'g-target',
      requestedTargetKind: 'botgroup',
      requestedSessionRequestId: 1,
      initialMainTarget: LastActiveMainTarget.botgroup(cachedGroup),
      initialCachedSessionList: cachedSnapshot,
    );
    final shellMatch = SessionsShellController(
      AppDependencies.live(),
      screenMatch,
      view,
      tester.binding,
    );
    addTearDown(shellMatch.dispose);
    shellMatch.initialize();
    expect(shellMatch.home.selectedSessionId, isNull);
    expect(shellMatch.home.selectedBotGroup?.id, 'g-target');
    expect(shellMatch.isAlreadyShowingExplicitTarget, isTrue);

    // 后台已停留在同一目标群时，重复深链请求仅静默保活，不触发重载占位或清空视图。
    var notifications = 0;
    shellMatch.addListener(() => notifications++);
    final repeatScreen = SessionsScreen(
      namespace: GatewayNamespace(
        id: 'ns-match',
        name: 'match',
        config: DemoModeConfig.createDemoAuthConfig(),
      ),
      namespaceRepository: repo,
      storageService: storage,
      onNamespaceChanged: (_) {},
      requestedSessionId: 'g-target',
      requestedTargetKind: 'botgroup',
      requestedSessionRequestId: 2,
      initialMainTarget: LastActiveMainTarget.botgroup(cachedGroup),
      initialCachedSessionList: cachedSnapshot,
    );
    shellMatch.update(repeatScreen);
    tester.binding.scheduleFrame();
    await tester.pump();
    expect(shellMatch.home.selectedBotGroup?.id, 'g-target');
    expect(shellMatch.isOpeningCatalogTarget, isFalse);
    expect(shellMatch.isAlreadyShowingExplicitTarget, isTrue);
    expect(notifications, 0);

    await tester.pump(const Duration(seconds: 2));
  });

  testWidgets('内存目录已命中目标群时，从群 A 深链切群 B 零骨架态、零 selectedBotGroup 置空', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({});
    final storage = LocalStorageService();
    final repo = GatewayNamespaceRepository(localStorageService: storage);
    final view = _View();
    final groupA = BotGroupModel.fromJson({'id': 'g-a', 'name': '群 A'});
    final groupB = BotGroupModel.fromJson({'id': 'g-b', 'name': '群 B'});

    SessionsScreen makeScreen(String targetId, int reqId) => SessionsScreen(
      namespace: GatewayNamespace(
        id: 'ns-switch-cached',
        name: 'switch',
        config: DemoModeConfig.createDemoAuthConfig(),
      ),
      namespaceRepository: repo,
      storageService: storage,
      onNamespaceChanged: (_) {},
      requestedSessionId: targetId,
      requestedTargetKind: 'botgroup',
      requestedSessionRequestId: reqId,
      initialMainTarget: LastActiveMainTarget.botgroup(groupA),
    );

    final shell = SessionsShellController(
      AppDependencies.live(),
      makeScreen('g-a', 1),
      view,
      tester.binding,
    );
    addTearDown(() {
      shell.dispose();
      DemoModeConfig.setDemoActive(false);
    });
    shell.initialize();
    await tester.pump();
    // 预置内存目录缓存含群 A 与群 B
    shell.catalog = SessionsDrawerCatalogController(
      namespaceId: 'ns-switch-cached',
      fetchBots: () async => const [],
      fetchGroups: () async => [groupA, groupB],
      fetchUsage: (_) async => throw UnimplementedError(),
    );
    await shell.catalog.loadGroups();
    expect(shell.catalog.groups.map((g) => g.id), ['g-a', 'g-b']);

    // 记录切换全过程的中间状态：绝不允许出现 selectedBotGroup == null 或骨架态
    final observedGroupIds = <String?>[];
    var sawOpeningSkeleton = false;
    void record() {
      observedGroupIds.add(shell.home.selectedBotGroup?.id);
      if (shell.isOpeningCatalogTarget) {
        sawOpeningSkeleton = true;
      }
    }

    shell.addListener(record);
    shell.home.addListener(record);

    shell.update(makeScreen('g-b', 2));
    tester.binding.scheduleFrame();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(shell.home.selectedBotGroup?.id, 'g-b');
    expect(sawOpeningSkeleton, isFalse);
    expect(observedGroupIds, isNotEmpty);
    expect(observedGroupIds.contains(null), isFalse);
  });

  testWidgets('目录未加载但详情热缓存命中时，异群深链切换零骨架态、零 selectedBotGroup 置空', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({});
    final storage = LocalStorageService();
    final repo = GatewayNamespaceRepository(localStorageService: storage);
    final view = _View();
    final groupA = BotGroupModel.fromJson({'id': 'g-a', 'name': '群 A'});
    final groupB = BotGroupModel.fromJson({'id': 'g-b', 'name': '群 B'});
    final config = DemoModeConfig.createDemoAuthConfig();
    final detailCache = BotGroupDetailCacheService();
    detailCache.put(
      config.baseUrl,
      'ns-detail-cache',
      'g-b',
      BotGroupDetailCacheEntry(
        group: groupB,
        messages: const [],
        latestSeq: 1,
        hasMore: false,
        liveActivities: const [],
      ),
    );

    SessionsScreen makeScreen(String targetId, int reqId) => SessionsScreen(
      namespace: GatewayNamespace(
        id: 'ns-detail-cache',
        name: 'detail-cache',
        config: config,
      ),
      namespaceRepository: repo,
      storageService: storage,
      onNamespaceChanged: (_) {},
      requestedSessionId: targetId,
      requestedTargetKind: 'botgroup',
      requestedSessionRequestId: reqId,
      initialMainTarget: LastActiveMainTarget.botgroup(groupA),
    );

    final shell = SessionsShellController(
      AppDependencies(botGroupDetailCache: detailCache),
      makeScreen('g-a', 1),
      view,
      tester.binding,
    );
    addTearDown(() {
      shell.dispose();
      DemoModeConfig.setDemoActive(false);
    });
    shell.initialize();
    await tester.pump();
    // 替换为空目录控制器，模拟尚未打开抽屉/未拉取列表但详情热缓存已命中目标群 g-b
    shell.catalog = SessionsDrawerCatalogController(
      namespaceId: 'ns-detail-cache',
      fetchBots: () async => const [],
      fetchGroups: () async => [groupA, groupB],
      fetchUsage: (_) async => throw UnimplementedError(),
    );
    expect(shell.catalog.groups, isEmpty);

    final observedGroupIds = <String?>[];
    var sawOpeningSkeleton = false;
    void record() {
      observedGroupIds.add(shell.home.selectedBotGroup?.id);
      if (shell.isOpeningCatalogTarget) {
        sawOpeningSkeleton = true;
      }
    }

    shell.addListener(record);
    shell.home.addListener(record);

    shell.update(makeScreen('g-b', 2));
    tester.binding.scheduleFrame();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(shell.home.selectedBotGroup?.id, 'g-b');
    expect(sawOpeningSkeleton, isFalse);
    expect(observedGroupIds, isNotEmpty);
    expect(observedGroupIds.contains(null), isFalse);
    await tester.pump(const Duration(seconds: 2));
  });

  testWidgets('unknown 连接态启动与前后台恢复不抢跑自动 P2P 打洞，仅确认走 Relay 后触发', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final storage = LocalStorageService();
    final repo = GatewayNamespaceRepository(localStorageService: storage);
    final view = _View();
    final spyTunnel = _SpyP2pTunnelService();
    final tracker = GatewayConnectionPathTracker();
    final relayConfig = const AuthConfig(
      baseUrl: 'https://relay.rcodex.org/gw-0123456789abcdef',
      lanBaseUrl: 'http://192.168.1.20:8787',
      connectionMode: GatewayConnectionMode.autoLan,
      username: 'tester',
      token: 'tok',
    );
    final screen = SessionsScreen(
      namespace: GatewayNamespace(
        id: 'ns-relay-race',
        name: 'relay',
        config: relayConfig,
      ),
      namespaceRepository: repo,
      storageService: storage,
      onNamespaceChanged: (_) {},
    );
    final shell = SessionsShellController(
      AppDependencies(p2pTunnel: spyTunnel, connectionPathTracker: tracker),
      screen,
      view,
      tester.binding,
    );
    addTearDown(() async {
      shell.dispose();
      await spyTunnel.dispose();
      tracker.dispose();
    });

    shell.initialize();
    await tester.pump();
    // 初始为 unknown 态，严禁抢跑打洞或触发前后台恢复打洞。
    expect(shell.connectionPath.kind, GatewayConnectionPathKind.unknown);
    expect(spyTunnel.ensureCalls, 0);
    shell.didChangeAppLifecycleState(AppLifecycleState.paused);
    shell.didChangeAppLifecycleState(AppLifecycleState.resumed);
    expect(spyTunnel.pauseCalls, 0);
    expect(spyTunnel.resumeCalls, 0);

    // 确认走 Relay 后立即触发后台自动打洞，且前后台生命周期正常跟踪。
    tracker.reportSuccess(
      original: relayConfig,
      effective: relayConfig,
    );
    await tester.pump();
    expect(shell.connectionPath.kind, GatewayConnectionPathKind.relay);
    expect(spyTunnel.ensureCalls, 1);
    shell.didChangeAppLifecycleState(AppLifecycleState.paused);
    shell.didChangeAppLifecycleState(AppLifecycleState.resumed);
    expect(spyTunnel.pauseCalls, 1);
    expect(spyTunnel.resumeCalls, 1);
    shell.dispose();
    await tester.pump(const Duration(seconds: 5));
  });
}

class _SpyP2pTunnelService extends P2pTunnelService {
  int ensureCalls = 0;
  int pauseCalls = 0;
  int resumeCalls = 0;

  @override
  Future<void> ensureConnected(AuthConfig config) async {
    ensureCalls += 1;
  }

  @override
  void handleAppPaused() {
    pauseCalls += 1;
  }

  @override
  Future<bool> handleAppResumed(AuthConfig config) async {
    resumeCalls += 1;
    return false;
  }

  @override
  Future<void> stopIfConfigMatches(AuthConfig config) async {}
}
