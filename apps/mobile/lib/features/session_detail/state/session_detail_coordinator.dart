import '../../computer_use/state/browser_controller.dart';
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../../../di/app_scope.dart';
import '../../../models/approval_request.dart';
import '../../../models/auth_config.dart';
import '../../../models/chat_message.dart';
import '../../../models/gateway_event.dart';
import '../../../models/input_request.dart';
import '../../../models/remote_session.dart';
import '../../../models/session_conversation_entry_key.dart';
import '../../../models/session_subagent_snapshot.dart';
import '../../../services/agent_provider_repository.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_socket.dart';
import '../../../services/session_conversation_position_controller.dart';
import '../../../services/session_conversation_projection.dart';
import '../../../services/session_conversation_render_projection.dart';
import '../../../services/session_conversation_store.dart';
import '../../../services/session_detail_state_reducer.dart';
import '../../../services/session_drawer_branch_controller.dart';
import '../../../services/session_image_gallery_controller.dart';
import '../../../services/session_live_event_batcher.dart';
import '../../../services/session_message_search_service.dart';
import '../../../services/session_subagent_display_projection.dart';
import '../../../services/session_sync_scheduler.dart';
import '../../../utils/app_haptics.dart';

import 'session_composer_attachment_controller.dart';
import 'session_detail_actions_controller.dart';
import 'session_detail_cache_coordinator.dart';
import 'session_detail_data.dart';
import 'session_detail_events.dart';
import 'session_history_reader.dart';
import 'session_live_sync_controller.dart';
import 'session_pending_action_controller.dart';
import 'session_runtime_config_controller.dart';
import 'session_snapshot_sync.dart';
import 'session_socket_events.dart';
import 'session_turn_submission_controller.dart';
import 'session_workspace_branch_controller.dart';

export '../../../services/gateway_api.dart' show GatewayApi;
export '../../../services/gateway_socket.dart' show GatewaySocket;
export '../../../services/agent_provider_repository.dart'
    show AgentProviderRepository;
export '../../../services/session_conversation_store.dart'
    show SessionConversationStore;
part 'session_detail_history.dart';

abstract interface class SessionDetailInput {
  String get namespaceId;
  AuthConfig get config;
  RemoteSessionModel get initialSession;
  VoidCallback? get onSessionInteraction;
  ValueChanged<RemoteSessionModel>? get onSessionChanged;
  GatewayApi? get gatewayApi;
  GatewaySocket? get gatewaySocket;
  AgentProviderRepository? get agentProviderRepository;
  SessionConversationStore? get conversationStore;
}

abstract interface class SessionDetailPresentation {
  String readPrompt();
  void clearPrompt();
  void showError(String message);
  void showAlert(String message);
  bool get routeVisible;
  void closePendingSheet();
  Future<void> replaceSession(RemoteSessionModel session);
}

class SessionDetailCoordinator extends ChangeNotifier {
  SessionDetailCoordinator(
    this._dependencies,
    this.input,
    this._view,
    this._scheduler,
  );
  final SchedulerBinding _scheduler;
  final AppDependencies _dependencies;
  SessionDetailInput input;
  final SessionDetailPresentation _view;
  bool _disposed = false;
  bool get active => !_disposed;
  void _change(VoidCallback action) {
    if (!active) return;
    action();
    notifyListeners();
  }

  late final _foregroundApprovalAlertService =
      _dependencies.foregroundApprovalAlert;
  late final GatewayApi gatewayApi;
  late final GatewaySocket _gatewaySocket;
  late final bool _ownsGatewaySocket;
  late final AgentProviderRepository agentProviderRepository;
  final SessionMessageSearchService messageSearchService =
      const SessionMessageSearchService();
  late final _sessionDetailSettingsService =
      _dependencies.sessionDetailSettings;
  final SessionConversationProjection conversationProjection =
      SessionConversationProjection();
  final SessionConversationRenderProjection conversationRenderProjection =
      const SessionConversationRenderProjection();
  late final SessionImageGalleryController imageGallery;
  late final SessionConversationStore _conversationStore;
  final SessionConversationPositionController positionController =
      SessionConversationPositionController();
  late final _soundCueService = _dependencies.soundCue;
  late final _widgetRefreshService = _dependencies.widgetRefresh;
  late final SessionLiveEventBatcher _liveEventBatcher;
  final StreamController<GatewayEvent> subagentEventController =
      StreamController<GatewayEvent>.broadcast();

  late final SessionDetailData data = SessionDetailData(
    namespaceId: input.namespaceId,
    config: input.config,
    initialSession: input.initialSession,
    gatewayApi: gatewayApi,
    conversationStore: _conversationStore,
    pending: pending,
    runtime: runtime,
    attachments: attachments,
    soundCueService: _soundCueService,
    onChanged: (session) => input.onSessionChanged?.call(session),
    onInteraction: () => input.onSessionInteraction?.call(),
    syncTurnElapsedTimer: _syncTurnElapsedTimer,
    syncWakelockState: _syncWakelockState,
    handleMessageListUpdated: _handleMessageListUpdated,
  )..addListener(_refreshDetail);
  late final _cache = SessionDetailCacheCoordinator(
    data,
    _dependencies.sessionDetailCache,
  );
  late final actions = SessionDetailActionsController()
    ..addListener(_refreshDetail);
  late final SessionLiveSyncController live = SessionLiveSyncController(
    data: data,
    cache: _cache,
    socket: _gatewaySocket,
    ownsSocket: _ownsGatewaySocket,
    foreground: () => _appLifecycleState == AppLifecycleState.resumed,
    keepRefreshing: () => _shouldKeepLiveRefreshing,
    reconciling: () => turn.reconcilingSubmissionSession,
    execute: (request, generation) =>
        _sync.executeSessionSync(request, generation),
    onEvent: (event) {
      browser.receive(event);
      _socketEvents.receive(event);
    },
    loadRaw: _sessionDetailSettingsService.loadShowRawEvents,
    batcher: _liveEventBatcher,
    images: _dependencies.generatedImageCache,
  )..addListener(_refreshDetail);
  late final _sync = SessionSnapshotSync(
    data,
    live,
    _cache,
    readOlder: _readOlderEvents,
    waitForFrame: () => _scheduler.endOfFrame,
    followingLatest: () => positionController.followingLatest,
    loadRaw: _sessionDetailSettingsService.loadShowRawEvents,
    syncInterrupt: (session) => turn.syncInterruptRequestState(session),
    reconcile: _reconcilePendingActionPresentation,
    alerts: _foregroundApprovalAlertService,
    widgetRefresh: _widgetRefreshService,
  );
  late final _socketEvents = SessionSocketEvents(
    data,
    live,
    _cache,
    widgetRefresh: _widgetRefreshService,
    alerts: _foregroundApprovalAlertService,
    subagents: subagentEventController,
    applySnapshot: _sync.applyObservedSessionSnapshot,
    onApproval: _handleForegroundApprovalAlert,
    reconcile: _reconcilePendingActionPresentation,
  );
  late final turn = SessionTurnSubmissionController(
    data,
    live,
    _cache,
    writer: _dependencies.attachmentWriteThrough,
    readPrompt: _view.readPrompt,
    clearPrompt: _view.clearPrompt,
    followSubmitted: (id) => positionController.followSubmittedMessage(
      () => id == null ? null : conversationMessageKeys[id],
    ),
    canSubmit: () => canSubmitFollowUp,
    canInterrupt: () => canInterruptTurn,
    forking: () => forkingSession,
    openSession: _view.replaceSession,
    showError: _view.showError,
  )..addListener(_refreshDetail);
  bool get forkingSession =>
      actions.branchingSession ||
      turn.creatingSessionFromSlash ||
      runtime.rebuilding;
  RemoteSessionModel get _session => data.session;
  final browser = BrowserBridge();
  late final pending = SessionPendingActionController(
    gatewayApi,
    input.config,
    input.initialSession.id,
    browser: browser,
    onError: (error) => data.errorMessage = error,
    onInteraction: () => input.onSessionInteraction?.call(),
    scheduleLiveRefreshNow: () => live.scheduleLiveRefreshNow(),
    closePendingSheetIfOpen: _view.closePendingSheet,
    refreshLiveState: () => live.refreshLiveState(),
  )..addListener(_refreshDetail);
  final _subagentDisplayProjection = SessionSubagentDisplayProjection();

  SessionSubagentSnapshotModel? displaySubagents() =>
      _subagentDisplayProjection.project(
        revision: data.conversationState.revision,
        events: data.events,
        provider: _session.provider,
        sessionId: _session.id,
        latest: data.subagentSnapshot,
      );

  late final runtime = SessionRuntimeConfigController(
    gatewayApi,
    agentProviderRepository,
    () => _session,
    input.namespaceId,
    input.config,
    useRepositoryCache:
        input.gatewayApi == null || input.agentProviderRepository != null,
  )..addListener(_refreshDetail);

  late final branchController = SessionDrawerBranchController(api: gatewayApi);

  late AppLifecycleState _appLifecycleState;

  Future<void>? _messageListTopLoadInFlight;
  final Map<String, HistoryConversationEntryKey> conversationRowKeyRegistry =
      {};
  Map<String, HistoryConversationEntryKey> conversationMessageKeys = const {};
  final attachments = SessionComposerAttachmentController();
  late final workspace = SessionWorkspaceBranchController(
    current: () => _session,
    fetch: (path) => gatewayApi.fetchWorkspaceGitStatus(
      input.config,
      workspacePath: path,
      offset: 0,
      limit: 1,
    ),
    foreground: () => _appLifecycleState == AppLifecycleState.resumed,
  )..addListener(_refreshDetail);
  void _refreshDetail() {
    if (active) notifyListeners();
  }

  Future<void> retry() => _sync.loadInitialData();
  RemoteSessionModel get currentSession => _session;
  void initialize() {
    // 默认使用生产服务；可选依赖用于覆盖网络、内存恢复和滚动时序的测试。
    gatewayApi = input.gatewayApi ?? const GatewayApi();
    _ownsGatewaySocket = input.gatewaySocket == null;
    _gatewaySocket = input.gatewaySocket ?? GatewaySocket();
    _conversationStore = input.conversationStore ?? SessionConversationStore();
    agentProviderRepository =
        input.agentProviderRepository ?? _dependencies.agentProviderRepository;
    _liveEventBatcher = SessionLiveEventBatcher(
      scheduleFlush: (callback) {
        _scheduler.scheduleFrameCallback((_) => callback());
      },
      onFlush: _applyLiveConversationBatch,
    );
    _appLifecycleState = _scheduler.lifecycleState ?? AppLifecycleState.resumed;
    pending.inputRequestController.updateSessionStatus(_session.status);
    _cache.restoreCachedData();
    imageGallery = SessionImageGalleryController(
      config: input.config,
      namespaceId: input.namespaceId,
      session: _session,
      api: gatewayApi,
    )..addListener(_refreshDetail);
    runtime.resetProviderBindingState(_session);
    unawaited(runtime.refreshProviderBindingState());
    if (data.restoredFromCache) {
      positionController.followInitialContent();
    }
    unawaited(_initializeSessionData());
    unawaited(refreshWorkspaceBranch(force: true));
    unawaited(live.bindSocket());
  }

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    live.dispose();
    _cache.dispose(); // 退出时写入最后一份快照，须先于 data.dispose()。
    turn.dispose();
    actions.dispose();
    data.dispose();
    workspace.dispose();
    attachments.dispose();
    runtime.dispose();
    unawaited(WakelockPlus.disable());
    conversationRowKeyRegistry.clear();

    conversationMessageKeys = const {};
    imageGallery.dispose();
    positionController.dispose();
    pending.dispose();
    unawaited(subagentEventController.close());
    super.dispose();
  }

  void didChangeAppLifecycleState(AppLifecycleState state) {
    _appLifecycleState = state;
    imageGallery.setActive(state == AppLifecycleState.resumed);
    _syncWakelockState();
    if (state != AppLifecycleState.resumed) {
      live.cancelTerminalEventReconcile();
      live.syncLiveRefreshState();
      return;
    }

    // 前台恢复优先重建 WebSocket；HTTP 只在宽限期后仍离线时兜底。
    live.socketConnected = false;
    workspace.resume();
    live.syncLiveRefreshState(forceStart: true);
    unawaited(_gatewaySocket.reconnect());
    // 完成态会话也校准最近两页；不回填全部离线区间，也不等待 WS 新消息。
    unawaited(
      live.refreshLiveState(
        force: true,
        eventsOnly: true,
        includeSessionSnapshot: true,
        followLatest: true,
        showFailureFeedback: true,
      ),
    );
    unawaited(_widgetRefreshService.refreshNow());
    unawaited(runtime.refreshProviderBindingState(forceRefresh: true));
    unawaited(refreshWorkspaceBranch());
  }

  bool get canSubmitFollowUp {
    if (data.loading ||
        pending.submittingDecision ||
        turn.submittingPrompt ||
        turn.interruptingTurn ||
        forkingSession ||
        turn.hasPendingInterruptRequest) {
      return false;
    }

    if (!runtime.providerBindingAllowsExecution) {
      return false;
    }

    if (pending.hasBlockingActions) {
      return false;
    }

    if (data.isSessionRunning) {
      return _session.hasActiveTurn &&
          runtime.providerCapabilities.actions.canSteer;
    }

    return _session.isResumable &&
        runtime.providerCapabilities.actions.canContinue;
  }

  bool get canInterruptTurn =>
      !data.loading &&
      !pending.submittingDecision &&
      !turn.submittingPrompt &&
      !turn.interruptingTurn &&
      !turn.hasPendingInterruptRequest &&
      runtime.providerCapabilities.actions.canInterrupt &&
      isRunningLikeStatus(_session.status) &&
      _session.hasActiveTurn;

  bool get _shouldKeepLiveRefreshing {
    if (data.loading || turn.submittingPrompt || pending.submittingDecision) {
      return true;
    }

    if (pending.hasPendingActions) {
      return true;
    }

    return _session.status == 'running' ||
        _session.status == 'starting' ||
        _session.status == 'waiting-approval';
  }

  void _handleForegroundApprovalAlert(
    ApprovalRequestModel approval,
    String timestamp,
  ) {
    final alertMessages = pending.foregroundMessages(
      _foregroundApprovalAlertService,
      approval,
      timestamp,
      _view.routeVisible,
    );
    if (alertMessages.isEmpty) return;
    _conversationStore.appendOptimisticMessages(alertMessages);
    _change(() {});
    _handleMessageListUpdated();

    final alertMessage = _foregroundApprovalAlertService.buildMessage(
      sessionTitle: _session.displayTitle,
      approval: approval,
    );
    _view.showAlert(alertMessage);
  }

  void _reconcilePendingActionPresentation({
    required List<ApprovalRequestModel> approvals,
    required List<InputRequestModel> inputRequests,
  }) {
    if (!pending.shouldDismiss(approvals, inputRequests)) return;
    unawaited(_soundCueService.dismissPendingActionNotifications(_session.id));
    final hasTransientAlert = data.conversationMessages.any(
      (message) => message.eventType == 'foreground/approval-alert',
    );
    if (hasTransientAlert && active) {
      _conversationStore.removeMessagesWhere(
        (message) => message.eventType == 'foreground/approval-alert',
      );
      _change(() {});
      _cache.saveDetailCache();
    }
    _view.closePendingSheet();
  }
}
