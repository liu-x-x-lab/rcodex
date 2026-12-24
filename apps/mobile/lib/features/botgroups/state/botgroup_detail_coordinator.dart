import '../../../di/app_scope.dart';
import '../../../features/botgroups/state/botgroup_conversation.dart';
import '../../../features/botgroups/state/botgroup_ask_action_controller.dart';
import '../../../features/botgroups/state/botgroup_outbound_controller.dart';
import '../../../features/botgroups/state/botgroup_callback_trace_controller.dart';
import '../../../services/attachment_write_through_service.dart';
import 'dart:async';
import 'botgroup_todos.dart';
import 'package:flutter/material.dart';
import '../../../models/auth_config.dart';
import '../../../models/botgroup.dart';
import '../../../models/gateway_event.dart';
import '../../../models/input_request.dart';
import '../../../models/session_attachment.dart';
import '../../../models/taskbot.dart';
import '../../../utils/app_haptics.dart';
import '../../../services/botgroup_detail_cache_service.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_socket.dart';
import 'botgroup_snapshot.dart';
import '../../../models/live_sheet_notifier.dart';
import '../../../services/app_media_picker_service.dart';
import 'botgroup_ask_user_state.dart';
import 'botgroup_live_trace_parser.dart';
export '../../../services/botgroup_detail_cache_service.dart';
export '../../../services/gateway_api.dart';
export '../../../services/gateway_socket.dart';
part 'botgroup_detail_cache.dart';
part 'botgroup_detail_controllers.dart';
part 'botgroup_detail_sync.dart';

const int botGroupPageLimit = 15;
const int _botGroupDeltaLimit = 50;

abstract interface class BotGroupDetailTarget {
  AuthConfig get config;
  int? get initialMessageSeq;
  BotGroupModel get initialGroup;
  String get namespaceId;
  List<TaskBotModel> get availableBots;
  GatewayApi get gatewayApi;
  GatewaySocket? get gatewaySocket;
  BotGroupDetailCacheService? get detailCache;
  Future<BotGroupTimelineResponse> Function({int? beforeSeq, int? afterSeq})?
  get fetchTimeline;
  Future<List<GatewayEvent>> Function(String sessionId)?
  get fetchLiveSessionEvents;
  Future<BotGroupSendResult> Function({
    required String content,
    List<String>? mentions,
    List<SessionAttachmentModel>? attachments,
    bool preferQueue,
  })?
  get sendMessage;
}

abstract interface class BotGroupDetailEffects {
  WidgetsBinding get binding;
  AppDependencies get dependencies;
  Future<List<PickedFileItem>> pick(int limit, SessionAddAction action);
  void error(String text);
  void notice(String text);
  void limit(int slots);
  void onScroll();
  void scroll({bool immediate = false});
  Set<String> get seen;
  void clearKeys();
  void clearDraft();
  void restore(String text);
  Future<void> locate(int seq);
  bool validApproval(String session, String key);
  bool validInput(InputRequestModel req);
  ({String content, List<String> handles, bool composing, bool canSteer})
  readDraft();
}

class BotGroupDetailCoordinator<T extends BotGroupDetailTarget>
    extends ChangeNotifier
    with WidgetsBindingObserver {
  // 同对象更新也替换回调，切换目标时再递增代次并重建订阅。
  late T widget;
  late BotGroupDetailEffects effects;
  bool _closed = false, _started = false;
  bool get mounted => _started && !_closed;
  void mutate(VoidCallback action) {
    if (!mounted) return;
    action();
    notifyListeners();
  }

  final scrollController = ScrollController();
  late BotGroupConversation detailChat;
  late BotGroupOutboundController detailOutbound;
  late BotGroupAskActionController detailAsk;
  late BotGroupCallbackTraceController detailTrace;

  bool _located = false;

  List<BotGroupLiveActivityModel> liveActivities = const [];
  final Set<String> _hapticNotifiedApprovalIds = <String>{};
  final Set<String> _hapticNotifiedInputIds = <String>{};

  final Map<String, BotGroupMemoryCaptureModel> memoryCapturesByTurnId =
      <String, BotGroupMemoryCaptureModel>{};

  late LiveSheetNotifier<BotGroupLiveSheetSnapshot> liveSheetNotifier =
      LiveSheetNotifier(
        BotGroupLiveSheetSnapshot(
          activities: const [],
          members: widget.initialGroup.members,
          tracesBySession: const {},
        ),
      );

  bool hasMore = false;
  bool detailLoading = true;
  bool loadingOlder = false;
  bool isLiveSheetOpen = false;
  String? liveSheetFocusSessionId;
  int? highlightedMessageSeq;

  // 仅通过 ValueNotifier 局部刷新右下角“回到底部”按钮、未拍板悬浮条与底栏避让，避免滚动引起整页 rebuild。
  final ValueNotifier<({bool autoFollow, int unread, bool showJump})>
  scrollAnchorNotifier = ValueNotifier((
    autoFollow: true,
    unread: 0,
    showJump: false,
  ));
  final ValueNotifier<double> dockHeightNotifier = ValueNotifier<double>(80);
  final ValueNotifier<bool> mentionPopupVisibleNotifier = ValueNotifier<bool>(
    false,
  );

  bool get _autoFollowBottom => scrollAnchorNotifier.value.autoFollow;
  int get _unreadNewCount => scrollAnchorNotifier.value.unread;

  String? detailError;
  Timer? _pollTimer;
  Timer? highlightTimer;
  Timer? detailCacheSaveTimer;
  GatewaySocket? _gatewaySocket;
  bool _ownsGatewaySocket = false;
  StreamSubscription<GatewayEvent>? _socketEventSubscription;
  StreamSubscription<bool>? _socketStateSubscription;
  bool _socketConnected = false;
  bool _isPaused = false;
  bool _syncInFlight = false;
  bool _syncQueued = false;
  bool _awaitingFirstReplyHaptic = false;
  bool _hasLoadedOnce = false;
  bool deleted = false;
  late GroupTodos todos;
  int activeGroupEpoch = 0;

  Future<void> _warmAvatars() async {
    final target = widget;
    final epoch = activeGroupEpoch;
    final cache = effects.dependencies.botAvatarCache;
    // 串行预热，避免磁盘读取覆盖刚写入的成员头像。
    await cache.loadBotAvatars(target.config);
    if (!mounted || epoch != activeGroupEpoch) {
      return;
    }
    if (target.availableBots.isNotEmpty) {
      await cache.saveBotAvatarsFromBots(target.config, target.availableBots);
    }
    if (!mounted || epoch != activeGroupEpoch) {
      return;
    }
    await cache.saveBotAvatarsFromGroup(target.config, target.initialGroup);
    if (mounted && epoch == activeGroupEpoch) {
      notifyListeners();
    }
  }

  void initialize(T target, BotGroupDetailEffects callbacks) {
    if (_closed || _started) return;
    widget = target;
    effects = callbacks;
    _started = true;
    scrollController.addListener(effects.onScroll);
    _bindControllers();
    effects.binding.addObserver(this);

    effects.dependencies.accountProfile.addListener(
      _handleAccountProfileChanged,
    );
    // 进入研发群详情页时向网关校验一次账号资料，确保网页端改头像/昵称后气泡立即同步。
    unawaited(
      effects.dependencies.accountProfile.ensureLoaded(
        widget.config,
        forceRefresh: true,
      ),
    );
    unawaited(_warmAvatars());
    if (widget.initialMessageSeq == null && _restoreCachedData()) {
      detailTrace.refreshCallbacks();
      unawaited(syncIncremental());
    } else {
      unawaited(loadFull());
    }
    _bindSocket();
    _syncPolling();
  }

  void update(T target) {
    if (!mounted) return;
    final oldWidget = widget;
    widget = target;
    final targetChanged =
        oldWidget.initialGroup.id != widget.initialGroup.id ||
        oldWidget.config != widget.config ||
        oldWidget.namespaceId != widget.namespaceId;
    if (!targetChanged) {
      if (oldWidget.initialGroup != widget.initialGroup) {
        detailChat.group = widget.initialGroup;
        final current = liveSheetNotifier.value;
        liveSheetNotifier.value = BotGroupLiveSheetSnapshot(
          activities: current.activities,
          members: detailChat.group.members,
          tracesBySession: current.tracesBySession,
        );
      }
      return;
    }

    detailCacheSaveTimer?.cancel();
    detailCacheSaveTimer = null;
    _writeDetailCacheFor(oldWidget.config.baseUrl, oldWidget.namespaceId);

    activeGroupEpoch += 1;
    _disposeControllers();
    _bindControllers();
    _pollTimer?.cancel();
    _pollTimer = null;
    highlightTimer?.cancel();
    highlightTimer = null;
    _socketEventSubscription?.cancel();
    _socketEventSubscription = null;
    _socketStateSubscription?.cancel();
    _socketStateSubscription = null;
    if (_ownsGatewaySocket) {
      unawaited(_gatewaySocket?.dispose());
      _gatewaySocket = null;
      _ownsGatewaySocket = false;
    }
    _socketConnected = false;
    _syncInFlight = false;
    _syncQueued = false;
    _hasLoadedOnce = false;
    deleted = false;
    _located = false;
    liveActivities = const [];
    _hapticNotifiedApprovalIds.clear();
    _hapticNotifiedInputIds.clear();
    memoryCapturesByTurnId.clear();
    _awaitingFirstReplyHaptic = false;
    effects.clearKeys();
    effects.seen.clear();
    hasMore = false;
    detailLoading = true;
    loadingOlder = false;
    isLiveSheetOpen = false;
    liveSheetFocusSessionId = null;
    highlightedMessageSeq = null;
    detailError = null;
    effects.clearDraft();
    updateScrollAnchor(autoFollow: true, unread: 0);
    final oldSheet = liveSheetNotifier;
    liveSheetNotifier = LiveSheetNotifier(
      BotGroupLiveSheetSnapshot(
        activities: const [],
        members: widget.initialGroup.members,
        tracesBySession: const {},
      ),
    );
    effects.binding.addPostFrameCallback((_) {
      oldSheet.retire(
        BotGroupLiveSheetSnapshot(
          activities: const [],
          members: oldWidget.initialGroup.members,
          tracesBySession: const {},
        ),
      );
    });
    unawaited(_warmAvatars());
    if (widget.initialMessageSeq == null && _restoreCachedData()) {
      detailTrace.refreshCallbacks();
      unawaited(syncIncremental());
    } else {
      unawaited(loadFull());
    }
    unawaited(
      effects.dependencies.accountProfile.ensureLoaded(
        widget.config,
        forceRefresh: true,
      ),
    );
    _bindSocket();
    _syncPolling();
  }

  @override
  void dispose() {
    if (_closed) return;
    _closed = true;
    if (_started) {
      _disposeControllers();
      detailCacheSaveTimer?.cancel();
      detailCacheSaveTimer = null;
      _writeDetailCacheFor(widget.config.baseUrl, widget.namespaceId);
      effects.binding.removeObserver(this);
      _pollTimer?.cancel();
      highlightTimer?.cancel();
      _socketEventSubscription?.cancel();
      _socketStateSubscription?.cancel();
      if (_ownsGatewaySocket) {
        unawaited(_gatewaySocket?.dispose());
      }

      effects.dependencies.accountProfile.removeListener(
        _handleAccountProfileChanged,
      );
      liveSheetNotifier.dispose();
    }
    scrollAnchorNotifier.dispose();
    dockHeightNotifier.dispose();
    mentionPopupVisibleNotifier.dispose();

    scrollController.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // 移动端切回前台后立刻按 afterSeq 游标补齐遗漏消息；切后台同时停掉详情轮询与主轮询省电。
    if (state == AppLifecycleState.resumed) {
      _isPaused = false;
      unawaited(_gatewaySocket?.reconnect());
      unawaited(
        effects.dependencies.accountProfile.refreshIfStale(widget.config),
      );
      unawaited(syncIncremental());
      _syncPolling();
      detailTrace.syncLiveTraceTimer();
    } else if (state == AppLifecycleState.paused) {
      _isPaused = true;
      _pollTimer?.cancel();
      _pollTimer = null;
      detailTrace.stopPolling();
    }
  }

  void _handleAccountProfileChanged() {
    if (!mounted) return;
    mutate(() {});
  }

  void updateScrollAnchor({bool? autoFollow, int? unread, bool? showJump}) {
    final cur = scrollAnchorNotifier.value;
    final nextAuto = autoFollow ?? cur.autoFollow;
    final nextUnread = unread ?? cur.unread;
    final nextShowJump =
        showJump ??
        ((nextAuto && nextUnread <= 0)
            ? false
            : (nextUnread > 0 ? true : cur.showJump));
    if (cur.autoFollow == nextAuto &&
        cur.unread == nextUnread &&
        cur.showJump == nextShowJump) {
      return;
    }
    scrollAnchorNotifier.value = (
      autoFollow: nextAuto,
      unread: nextUnread,
      showJump: nextShowJump,
    );
  }
}
