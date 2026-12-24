import 'dart:async';
import 'package:flutter/foundation.dart';
import 'dart:convert';
import 'package:crypto/crypto.dart';
import 'session_detail_data.dart';
import 'session_detail_cache_coordinator.dart';
import 'session_runtime_config_controller.dart';
import 'session_detail_events.dart';
import 'package:rcodex_protocol/models/gateway_event.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import '../../../models/generated_chat_image.dart';
import '../../../services/gateway_socket.dart';
import '../../../services/session_live_sync_policy.dart';
import '../../../services/session_live_event_batcher.dart';
import '../../../services/session_sync_scheduler.dart';
import '../../../services/generated_image_cache_service.dart';

class SessionLiveSyncController extends ChangeNotifier {
  SessionLiveSyncController({
    required this.data,
    required this.cache,
    required GatewaySocket socket,
    required this.ownsSocket,
    required this.foreground,
    required this.keepRefreshing,
    required this.reconciling,
    required this.execute,
    required this.onEvent,
    required this.loadRaw,
    required this.batcher,
    required this.images,
  }) : _gatewaySocket = socket;
  final SessionDetailData data;
  final SessionDetailCacheCoordinator cache;
  final GatewaySocket _gatewaySocket;
  final bool ownsSocket;
  final bool Function() foreground, keepRefreshing, reconciling;
  final SessionSyncExecutor execute;
  final ValueChanged<GatewayEvent> onEvent;
  final Future<bool> Function() loadRaw;
  final SessionLiveEventBatcher batcher;
  final GeneratedImageCacheService images;
  bool _disposed = false;
  bool get mounted => !_disposed && data.active;
  bool _bound = false;
  @override
  void dispose() {
    _disposed = true;
    _eventSubscription?.cancel();
    _socketStateSubscription?.cancel();
    _liveRefreshTimer?.cancel();
    cancelTerminalEventReconcile();
    batcher.dispose();
    sessionSyncScheduler.dispose();
    if (ownsSocket) {
      unawaited(_gatewaySocket.dispose());
    } else {
      unawaited(_gatewaySocket.disconnectSession(data.initialSession.id));
    }
    super.dispose();
  }

  static const Duration _terminalEventReconcileDelay = Duration(
    milliseconds: 600,
  );

  final SessionSyncScheduler sessionSyncScheduler = SessionSyncScheduler();
  StreamSubscription<GatewayEvent>? _eventSubscription;
  StreamSubscription<bool>? _socketStateSubscription;
  Timer? _liveRefreshTimer;
  Timer? _terminalEventReconcileTimer;
  bool _refreshingLiveState = false;
  String? _completeFinalEventTurnId;
  String? _terminalEventReconcileTurnId;
  Future<void>? activeSessionSyncFuture;
  int _httpFallbackAttempt = 0;
  bool socketConnected = false;
  Future<void> scheduleSessionSync(
    SessionSyncRequest request, {
    bool force = false,
  }) {
    if (!mounted || reconciling()) {
      return Future<void>.value();
    }
    if (!foreground() && !force) {
      return Future<void>.value();
    }

    _liveRefreshTimer?.cancel();
    _liveRefreshTimer = null;
    _refreshingLiveState = true;
    final future = sessionSyncScheduler.schedule(request, execute);
    activeSessionSyncFuture = future;
    unawaited(
      future.whenComplete(() {
        if (!mounted || !identical(activeSessionSyncFuture, future)) {
          return;
        }
        activeSessionSyncFuture = null;
        _refreshingLiveState = false;
        syncLiveRefreshState();
      }),
    );
    return future;
  }

  Future<void> bindSocket() async {
    if (!mounted || _bound) return;
    _bound = true;
    bool showRawEvents = false;
    try {
      showRawEvents = await loadRaw();
    } catch (_) {
      /* 读取偏好失败时仍需连接。 */
    }
    if (!mounted) {
      return;
    }
    data.showRawEvents = showRawEvents;
    final stream = _gatewaySocket.connect(
      data.config,
      sessionId: data.initialSession.id,
      includeRaw: showRawEvents,
    );
    _socketStateSubscription = _gatewaySocket.connectionState.listen((online) {
      if (!mounted) {
        return;
      }
      final wasConnected = socketConnected;
      socketConnected = online;
      if (online) {
        _httpFallbackAttempt = 0;
        syncLiveRefreshState();
        if (data.runtime.providerBindingState ==
            SessionProviderBindingState.unavailable) {
          // unavailable 只代表上一次查询瞬时失败；连接恢复后复用同一仓库强制复核。
          unawaited(
            data.runtime.refreshProviderBindingState(forceRefresh: true),
          );
        }
        // WebSocket 不重放断线期间的 session-status；建连后补一次轻量
        // session 快照，同时继续恢复事件和 Timeline，不请求其他控制面数据。
        unawaited(
          refreshLiveState(eventsOnly: true, includeSessionSnapshot: true),
        );
        return;
      }
      syncLiveRefreshState(forceStart: wasConnected);
    });
    socketConnected = _gatewaySocket.isConnected;
    syncLiveRefreshState();
    _eventSubscription = stream.listen(
      (event) {
        if (mounted) onEvent(event);
      },
      onError: (error) {
        if (!mounted) return;
        debugPrint('[session-sync] socket_failed type=${error.runtimeType}');
        socketConnected = false;
        syncLiveRefreshState();
        unawaited(data.syncWakelockState());
      },
      onDone: () {
        if (!mounted) return;
        socketConnected = false;
        syncLiveRefreshState();
        unawaited(data.syncWakelockState());
      },
    );
  }

  Future<void> cacheGeneratedImageEvent(GatewayEvent event) async {
    if (!mounted) return;
    final payload = event.payload;
    if (payload == null) {
      return;
    }
    final image = GeneratedChatImageModel.fromPayload(payload);
    final encoded = image.base64?.trim();
    if (encoded == null ||
        encoded.isEmpty ||
        image.sha256.trim().isEmpty ||
        image.byteSize > 25 * 1024 * 1024) {
      return;
    }

    try {
      final bytes = base64Decode(encoded);
      if (bytes.length > 25 * 1024 * 1024 ||
          sha256.convert(bytes).toString() != image.sha256.toLowerCase()) {
        return;
      }
      await images.putBytes(
        namespaceId: data.namespaceId,
        sessionId: data.session.id,
        sha256Value: image.sha256,
        mimeType: image.mimeType,
        bytes: bytes,
      );
      if (!mounted) {
        return;
      }
      // 图片事件可能仍在本帧合批队列里；先提交消息，再原子清理消息和事件中的 Base64。
      batcher.flushNow();
      if (data.conversationStore.markGeneratedImageCached(image.sha256)) {
        notifyListeners();
        cache.saveDetailCache();
      }
    } catch (_) {
      // 缓存失败时保留当前消息里的实时 Base64，确保本次会话仍能显示图片。
    }
  }

  void scheduleLiveRefreshNow() {
    // HTTP ACK 与 WS 互不保证顺序；提交后只校准两页，不等待新输出才确认插话。
    unawaited(refreshLiveState(force: true));
  }

  void syncLiveRefreshState({bool forceStart = false}) {
    if (!mounted) {
      return;
    }

    if (!foreground() || data.loading || socketConnected || !keepRefreshing()) {
      _liveRefreshTimer?.cancel();
      _liveRefreshTimer = null;
      if (socketConnected) {
        _httpFallbackAttempt = 0;
      }
      return;
    }

    if (forceStart) {
      _liveRefreshTimer?.cancel();
      _liveRefreshTimer = null;
      _httpFallbackAttempt = 0;
    }

    // 对账尚未完成时不安排下一轮，完成后的 finally 会按最新连接状态续排。
    // 即使前台再次恢复，也不能让计时器与在途请求重叠。
    if (_refreshingLiveState) {
      return;
    }
    if (_liveRefreshTimer != null) {
      return;
    }

    final delay = sessionHttpFallbackDelay(_httpFallbackAttempt);
    _liveRefreshTimer = Timer(delay, () {
      _liveRefreshTimer = null;
      if (!mounted || !foreground() || socketConnected || !keepRefreshing()) {
        return;
      }
      if (_httpFallbackAttempt < sessionHttpFallbackDelays.length - 1) {
        _httpFallbackAttempt += 1;
      }
      unawaited(refreshLiveState());
    });
  }

  void observeCompleteFinalAgentMessage(GatewayEvent event) {
    if (!mounted) return;
    final turnId = completeFinalAgentMessageTurnId(event);
    if (turnId == null) {
      return;
    }
    _completeFinalEventTurnId = turnId;
    if (_terminalEventReconcileTurnId == turnId) {
      cancelTerminalEventReconcile();
    }
  }

  void scheduleTerminalEventReconcile(
    RemoteSessionModel previousSession,
    RemoteSessionModel nextSession,
  ) {
    if (!mounted) return;
    if (!isTerminalStatus(nextSession.status)) {
      cancelTerminalEventReconcile();
      return;
    }
    if (isTerminalStatus(previousSession.status)) {
      return;
    }
    // 终态会折叠当前处理过程；本地视口纠偏不能被生命周期门禁跳过。
    data.handleMessageListUpdated();
    if (!foreground()) {
      return;
    }
    final turnId = previousSession.activeTurnId?.trim();
    if (turnId != null &&
        turnId.isNotEmpty &&
        _completeFinalEventTurnId == turnId) {
      cancelTerminalEventReconcile();
      return;
    }

    _terminalEventReconcileTimer?.cancel();
    _terminalEventReconcileTurnId = turnId;
    _terminalEventReconcileTimer = Timer(_terminalEventReconcileDelay, () {
      _terminalEventReconcileTimer = null;
      unawaited(_reconcileTerminalEvents());
    });
  }

  void cancelTerminalEventReconcile() {
    _terminalEventReconcileTimer?.cancel();
    _terminalEventReconcileTimer = null;
    _terminalEventReconcileTurnId = null;
  }

  Future<void> _reconcileTerminalEvents() async {
    if (!mounted || !foreground()) {
      return;
    }
    // 终态校准复用唯一调度器，只读取最近两页，不产生历史续批。
    await refreshLiveState(force: true, eventsOnly: true);
  }

  Future<void> refreshLiveState({
    bool force = false,
    bool eventsOnly = false,
    bool includeSessionSnapshot = false,
    bool followLatest = false,
    bool showFailureFeedback = false,
  }) async {
    await scheduleSessionSync(
      SessionSyncRequest(
        session: includeSessionSnapshot || !eventsOnly,
        approvals: !eventsOnly,
        inputRequests: !eventsOnly,
        scheduleDrafts: !eventsOnly,
        events: true,
        timeline: true,
        followLatest: followLatest,
        showFailureFeedback: showFailureFeedback,
      ),
      force: force,
    );
  }
}
