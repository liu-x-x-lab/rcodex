import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart';

import '../../../di/app_scope.dart';
import '../../../l10n/app_text.dart';
import '../../../models/approval_request.dart';
import '../../../models/auth_config.dart';
import '../../../models/botgroup.dart';
import '../../../models/drawer_category_tab.dart';
import '../../../models/gateway_event.dart';
import '../../../models/gateway_namespace.dart';
import '../../../models/importable_thread.dart';
import '../../../models/last_active_main_target.dart';
import '../../../models/remote_session.dart';
import '../../../models/session_import_job.dart';
import '../../../models/taskbot.dart';
import '../../../models/token_usage_dashboard.dart';
import '../../../routing/app_router.dart';
import '../../../services/agent_provider_repository.dart';
import '../../../services/apns_push_service.dart';
import '../../../services/demo/demo_mode_config.dart';
import '../../../services/foreground_approval_alert_service.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_connection_path_tracker.dart';
import '../../../services/gateway_namespace_repository.dart';
import '../../../services/gateway_socket.dart';
import '../../../services/local_storage_service.dart';
import '../../../services/p2p_tunnel_service.dart';
import '../../../services/session_drawer_branch_controller.dart';
import '../../../services/session_drawer_refresh_policy.dart';
import '../../../services/sound_cue_service.dart';
import '../../../services/token_usage_dashboard_service.dart';
import '../../../services/widget_refresh_service.dart';
import '../../../utils/app_haptics.dart';

import 'hidden_session_selection_controller.dart';
import 'relay_notice_policy.dart';
import 'session_creation_controller.dart';
import 'session_home_feed.dart';
import 'session_mutation_controller.dart';
import 'session_preferences_controller.dart';
import 'sessions_drawer_catalog_controller.dart';

export '../../../services/gateway_namespace_repository.dart'
    show GatewayNamespaceRepository;
export '../../../services/local_storage_service.dart'
    show LocalStorageService, CachedSessionListSnapshot;
export '../../../services/gateway_connection_path_tracker.dart'
    show GatewayConnectionPathKind;
export '../../../services/hidden_session_batch_deleter.dart'
    show canBatchDeleteHiddenSession;
export '../../../services/session_drawer_branch_controller.dart'
    show canBranchDrawerSession, drawerBranchOptions;
export '../../../services/p2p_tunnel_service.dart' show P2pTunnelState;
part 'sessions_navigation_actions.dart';
part 'sessions_connection.dart';
part 'sessions_mutations.dart';

abstract interface class SessionsInput {
  GatewayNamespace get namespace;
  GatewayNamespaceRepository get namespaceRepository;
  LocalStorageService get storageService;
  ValueChanged<GatewayNamespace?> get onNamespaceChanged;
  String? get requestedSessionId;
  String get requestedTargetKind;
  int get requestedSessionRequestId;
  LastActiveMainTarget? get initialMainTarget;
  CachedSessionListSnapshot? get initialCachedSessionList;

  AuthConfig get config;
  String get namespaceId;
}

abstract interface class SessionsPresentation {
  int get pinRevision;
  void syncPins(List<TaskBotModel> bots, int revision);
  void resetDrawer();
  bool get split;
  void closeDrawer();
  void showRelay();
  void dismissRelay();
  void showUpdate();
  void unavailable(AppRouteKind kind);
  void catalogLoadFailed(AppRouteKind kind);
  bool get routeVisible;
  void locateApproval(String sessionId, String approvalId);
  void showApproval(String message, VoidCallback open);
  void sessionMissing();
}

class SessionsShellController extends ChangeNotifier {
  SessionsShellController(
    this._dependencies,
    this.input,
    this._view,
    this._scheduler,
  );
  final SchedulerBinding _scheduler;
  final AppDependencies _dependencies;
  SessionsInput input;
  final SessionsPresentation _view;
  bool _disposed = false;
  bool get active => !_disposed;
  void _change(VoidCallback action) {
    if (!active) return;
    action();
    notifyListeners();
  }

  bool get supportsAutoTunnel =>
      P2pTunnelService.supportsAutoTunnel(input.config);
  bool get demoActive => DemoModeConfig.isDemoActive;
  late final ForegroundApprovalAlertService _foregroundApprovalAlertService =
      _dependencies.foregroundApprovalAlert;
  final GatewayApi gatewayApi = GatewayApi();
  late final GatewayConnectionPathTracker _connectionPathTracker =
      _dependencies.connectionPathTracker;
  late final AgentProviderRepository agentProviderRepository =
      _dependencies.agentProviderRepository;
  final GatewaySocket _gatewaySocket = GatewaySocket();
  final GatewaySocket detailGatewaySocket = GatewaySocket();
  late final SoundCueService _soundCueService = _dependencies.soundCue;
  late final WidgetRefreshService _widgetRefreshService =
      _dependencies.widgetRefresh;
  final TokenUsageDashboardService tokenUsageService =
      TokenUsageDashboardService();
  HiddenSessionSelectionController hidden = HiddenSessionSelectionController();
  StreamSubscription<GatewayEvent>? _eventSubscription;
  StreamSubscription<bool>? _socketStateSubscription;
  bool _socketConnected = false;
  late final drawerBranchController = SessionDrawerBranchController(
    api: gatewayApi,
  );

  DateTime? _lastDrawerRefreshAt;
  bool _drawerOpened = false;
  late SessionsDrawerCatalogController catalog = _createCatalog();
  DrawerCategoryTab activeDrawerTab = DrawerCategoryTab.sessions;
  int namespaceGeneration = 0;
  int _handledSessionOpenRequestId = 0;
  int? _openingCatalogRequestId;
  bool get isOpeningCatalogTarget => _openingCatalogRequestId != null;
  bool get hasPendingExplicitOpenRequest => _hasPendingExplicitOpenRequest();
  bool get isAlreadyShowingExplicitTarget {
    final targetId = input.requestedSessionId?.trim() ?? '';
    if (targetId.isEmpty) return false;
    final route = AppRouter.sessionTarget(
      input.namespaceId,
      input.requestedTargetKind,
      targetId,
    );
    return switch (route.kind) {
      AppRouteKind.botgroup =>
        home.selectedBotGroup?.id == targetId && home.selectedTaskBot == null,
      AppRouteKind.taskbot =>
        home.selectedTaskBot?.id == targetId && home.selectedBotGroup == null,
      AppRouteKind.session =>
        home.selectedSessionId == targetId &&
            home.selectedTaskBot == null &&
            home.selectedBotGroup == null &&
            !home.sessionCreateDraftOpen,
      _ => false,
    };
  }
  DateTime? _lastRelayNoticeAt;
  Timer? _relayNoticeGraceTimer;
  static const Duration _relayNoticeGraceDuration = Duration(
    milliseconds: 2200,
  );
  GatewayConnectionPathSnapshot connectionPath =
      const GatewayConnectionPathSnapshot.unknown();
  late final P2pTunnelService p2pTunnel = _dependencies.p2pTunnel;
  P2pTunnelState _lastP2pTunnelState = P2pTunnelState.disconnected;

  late SessionHomeFeed home;
  late SessionCreationController creation;
  late SessionPreferencesController prefs;
  late SessionMutationController mutation;
  void _bindSessionState() {
    final generation = namespaceGeneration;
    bool current() => active && generation == namespaceGeneration;
    creation = SessionCreationController(
      api: gatewayApi,
      config: input.config,
      namespaceId: input.namespaceId,
      storageService: input.storageService,
      agentProviderRepository: agentProviderRepository,
      isCurrent: current,
    );
    mutation = SessionMutationController(gatewayApi, input.config, current);
    prefs = SessionPreferencesController(
      namespaceId: input.namespaceId,
      storageService: input.storageService,
      edge: _dependencies.sessionEdgeSettings,
      seen: _dependencies.sessionResultSeenStore,
      isCurrent: current,
      sessions: () => home.sessions,
      selectedId: () => home.selectedSessionId,
    );

    home = SessionHomeFeed(
      api: gatewayApi,
      namespace: input.namespace,
      storage: input.storageService,
      liveService: _dependencies.apnsPush,
      prefs: prefs,
      creation: creation,
      catalog: catalog,
      hidden: hidden,
      isCurrent: current,
      scheduleOpen: _scheduleRequestedSessionOpen,
      hasExplicitRequest: _hasPendingExplicitOpenRequest,
      matchesExplicitTarget: _matchesExplicitOpenTarget,
      refreshProfile: () =>
          unawaited(_dependencies.accountProfile.refreshIfStale(input.config)),
      refreshWidget: () => unawaited(_widgetRefreshService.refreshNow()),
    );
    unawaited(creation.loadSessionCreationPreferences(fetchRemote: false));
    unawaited(prefs.loadWorkspaceGroupExpansionPreferences());
    unawaited(prefs.loadSessionEdgePlacement());
    unawaited(prefs.loadSessionEdgeSetting());
  }

  void _disposeSessionState() {
    home.dispose();
    creation.dispose();
    mutation.dispose();
    prefs.dispose();
  }

  void initialize() {
    if (input.config.isDemo) {
      DemoModeConfig.setDemoActive(true);
    }
    connectionPath = _matchingConnectionPath();
    _connectionPathTracker.addListener(_handleConnectionPathChanged);
    _lastP2pTunnelState = p2pTunnel.snapshot.state;
    p2pTunnel.addListener(_handleP2pTunnelChanged);
    _syncP2pTunnelLifecycle();
    _bindSessionState();
    home.initialize(input.initialMainTarget, input.initialCachedSessionList);
    unawaited(_dependencies.botAvatarCache.loadBotAvatars(input.config));
    unawaited(_dependencies.accountProfile.ensureLoaded(input.config));
    _bindWidgetSnapshotSource();
    home.loadSessions();
    // 非首屏的抽屉/新建面板数据（用量、小助手、研发群、目录、协议能力）延后到打开对应入口时懒加载，降低开屏突发流量。
    if (!input.config.isDemo) {
      // 匿名使用统计：每天最多交给 Gateway 一次，失败静默。
      unawaited(_dependencies.usageReport.reportIfDue(input.config));
      unawaited(_checkAppUpdateOnStartup());
    }
    _bindSocket();
  }

  Future<void> _checkAppUpdateOnStartup() async {
    final generation = namespaceGeneration;
    await _dependencies.appUpdate.checkOnStartup(
      input.config,
      namespaceId: input.namespace.id,
    );
    if (!active ||
        generation != namespaceGeneration ||
        !_dependencies.appUpdate.shouldShowAutoDialog) {
      return;
    }
    _scheduler.addPostFrameCallback((_) {
      if (!active ||
          generation != namespaceGeneration ||
          !_dependencies.appUpdate.shouldShowAutoDialog) {
        return;
      }

      _view.showUpdate();
    });
  }

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    _relayNoticeGraceTimer?.cancel();
    _relayNoticeGraceTimer = null;
    _view.dismissRelay();
    _widgetRefreshService.clearSnapshotSource(namespaceId: input.namespaceId);
    _connectionPathTracker.removeListener(_handleConnectionPathChanged);
    p2pTunnel.removeListener(_handleP2pTunnelChanged);
    unawaited(p2pTunnel.stopIfConfigMatches(input.config));
    _eventSubscription?.cancel();
    _socketStateSubscription?.cancel();
    unawaited(_gatewaySocket.dispose());
    unawaited(detailGatewaySocket.dispose());
    _disposeSessionState();
    catalog.dispose();
    hidden.dispose();
    super.dispose();
  }

  void update(SessionsInput next) {
    if (!active) return;
    final previous = input;
    input = next;
    final sessionOpenRequestChanged =
        previous.requestedSessionRequestId != input.requestedSessionRequestId ||
        previous.requestedSessionId != input.requestedSessionId ||
        previous.requestedTargetKind != input.requestedTargetKind;
    if (previous.namespaceId == input.namespaceId &&
        _isSameGatewayConfig(previous.config, input.config)) {
      if (sessionOpenRequestChanged) {
        _scheduleRequestedSessionOpen();
      }
      return;
    }

    // 先让旧空间的网络回调失效，再拆除依赖并绑定新的数据源。
    namespaceGeneration += 1;
    _openingCatalogRequestId = null;
    _disposeSessionState();
    catalog.dispose();
    catalog = _createCatalog();
    hidden.dispose();
    hidden = HiddenSessionSelectionController();
    _bindSessionState();
    _eventSubscription?.cancel();
    _socketStateSubscription?.cancel();
    _socketConnected = false;
    unawaited(_gatewaySocket.disconnect());
    // namespace 或 Gateway 变化时不能沿用上一账号的详情订阅。
    unawaited(detailGatewaySocket.disconnect());
    unawaited(p2pTunnel.stopIfConfigMatches(previous.config));
    _lastP2pTunnelState = p2pTunnel.snapshot.state;
    _relayNoticeGraceTimer?.cancel();
    _relayNoticeGraceTimer = null;
    _view.dismissRelay();
    _lastRelayNoticeAt = null;
    _lastDrawerRefreshAt = null;

    _view.resetDrawer();
    activeDrawerTab = DrawerCategoryTab.sessions;
    connectionPath = _matchingConnectionPath();
    if (input.config.isDemo) {
      DemoModeConfig.setDemoActive(true);
    }
    home.initialize(input.initialMainTarget, input.initialCachedSessionList);
    unawaited(_dependencies.botAvatarCache.loadBotAvatars(input.config));
    unawaited(_dependencies.accountProfile.ensureLoaded(input.config));
    _bindWidgetSnapshotSource();
    home.loadSessions();
    if (!input.config.isDemo) {
      // 匿名使用统计：每天最多交给 Gateway 一次，失败静默。
      unawaited(_dependencies.usageReport.reportIfDue(input.config));
    }
    _bindSocket();
    _syncP2pTunnelLifecycle();
    final generation = namespaceGeneration;
    _scheduler.addPostFrameCallback((_) {
      if (active && generation == namespaceGeneration && _view.split) {
        ensureRailData();
      }
    });
    if (sessionOpenRequestChanged) {
      _scheduleRequestedSessionOpen();
    }
  }

  void _bindWidgetSnapshotSource() {
    _widgetRefreshService.configureSnapshotSource(
      config: input.config,
      namespaceId: input.namespaceId,
      fetcher: gatewayApi.fetchWidgetSummaryRaw,
    );
    unawaited(_widgetRefreshService.refreshNow());
  }

  SessionsDrawerCatalogController _createCatalog() {
    final namespaceId = input.namespaceId;
    final config = input.config;
    return SessionsDrawerCatalogController(
      namespaceId: namespaceId,
      fetchBots: () => gatewayApi.fetchTaskBots(config),
      fetchGroups: () => gatewayApi.fetchBotGroups(config),
      peekUsage: () =>
          tokenUsageService.peek(namespaceId, config, TokenUsagePeriod.today),
      fetchUsage: (force) => tokenUsageService.load(
        namespaceId,
        config,
        TokenUsagePeriod.today,
        forceRefresh: force,
      ),
      pinRevision: () => _view.pinRevision,
      syncPins: (bots, revision) => _view.syncPins(bots, revision),
      onBots: (items) => home.botsUpdated(items),
      onGroups: (items) => home.groupsUpdated(items),
      onBotsUnavailable: () => home.restoreFailed(
        LastActiveMainTargetKind.taskbot,
        home.selectedTaskBot,
      ),
      onGroupsUnavailable: () => home.restoreFailed(
        LastActiveMainTargetKind.botgroup,
        home.selectedBotGroup,
      ),
    );
  }

  bool _hasPendingExplicitOpenRequest() {
    if (_openingCatalogRequestId != null) {
      return true;
    }
    final targetId = input.requestedSessionId?.trim() ?? '';
    return input.requestedSessionRequestId > _handledSessionOpenRequestId &&
        targetId.isNotEmpty;
  }

  bool _matchesExplicitOpenTarget(LastActiveMainTarget target) {
    final targetId = input.requestedSessionId?.trim() ?? '';
    if (targetId.isEmpty || target.targetId != targetId) {
      return false;
    }
    final route = AppRouter.sessionTarget(
      input.namespaceId,
      input.requestedTargetKind,
      targetId,
    );
    return switch (target.kind) {
      LastActiveMainTargetKind.botgroup => route.kind == AppRouteKind.botgroup,
      LastActiveMainTargetKind.taskbot => route.kind == AppRouteKind.taskbot,
      LastActiveMainTargetKind.session => route.kind == AppRouteKind.session,
    };
  }

  bool _isSameGatewayConfig(AuthConfig left, AuthConfig right) {
    return left.baseUrl == right.baseUrl &&
        left.lanBaseUrl == right.lanBaseUrl &&
        left.connectionMode == right.connectionMode &&
        left.username == right.username &&
        left.token == right.token;
  }

  bool isCurrentNamespace(int generation, String namespaceId) {
    return active &&
        generation == namespaceGeneration &&
        namespaceId == input.namespaceId;
  }
}
