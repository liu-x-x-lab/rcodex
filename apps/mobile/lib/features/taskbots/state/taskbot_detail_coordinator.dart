import '../../computer_use/state/browser_controller.dart';
import '../../../di/app_scope.dart';
import '../../../features/taskbots/state/taskbot_action_controller.dart';
import '../../../features/taskbots/state/taskbot_model_config_controller.dart';
import '../../../features/taskbots/state/taskbot_outbound_controller.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import '../../../models/auth_config.dart';
import '../../../models/gateway_event.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../models/session_attachment.dart';
import '../../../models/taskbot.dart';
import '../../../models/taskbot_process.dart';
import '../../../services/agent_provider_repository.dart';
import '../../../utils/app_haptics.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_socket.dart';
import 'taskbot_snapshot.dart';
import '../../../models/live_sheet_notifier.dart';
import '../../../services/app_media_picker_service.dart';
import 'taskbot_approval_requests.dart';
import 'taskbot_avatar_state_resolver.dart';
import 'taskbot_center_stage_controller.dart';
export 'taskbot_avatar_state_resolver.dart';
export 'taskbot_center_stage_controller.dart';
export '../../../services/agent_provider_repository.dart';
export '../../../services/gateway_api.dart';
export '../../../services/gateway_socket.dart';
part 'taskbot_detail_controllers.dart';
part 'taskbot_detail_sync.dart';

const int taskBotChatPageLimit = 15;

abstract interface class TaskBotDetailTarget {
  Listenable? get pins;
  AuthConfig get config;
  TaskBotModel get bot;

  String get namespaceId;
  GatewayApi get gatewayApi;
  GatewaySocket? get gatewaySocket;
  AgentProviderRepository? get providerRepository;
  Future<TaskBotPrimaryChatView> Function(String botId)? get fetchChat;
  Future<RuntimeModelCatalogModel> Function({bool forceRefresh})?
  get loadModelCatalog;
  Future<TaskBotModel> Function({
    required String provider,
    String? providerConfigId,
    String? model,
    String? reasoningEffort,
  })?
  get updateRuntime;

  ValueChanged<DateTime>? get onBotInteracted;
  ValueChanged<TaskBotInteractionSnapshot>? get onBotUpdated;
}

abstract interface class TaskBotDetailEffects {
  WidgetsBinding get binding;
  AppDependencies get dependencies;
  Future<List<PickedFileItem>> pick(int limit, SessionAddAction action);
  void error(String text);
  void notice(String text);
  void limit(int slots);
  void onScroll();
  void scroll({bool immediate = false});
  void extracted(int value);
  Future<bool> confirmClear(Future<void> Function() confirm);
  Listenable get localPins;
}

class TaskBotDetailCoordinator<T extends TaskBotDetailTarget>
    extends ChangeNotifier
    with WidgetsBindingObserver {
  // 同对象更新也替换回调，切换目标时再递增代次并重建订阅。
  final browser = BrowserBridge();
  late T widget;
  late TaskBotDetailEffects effects;
  bool _closed = false, _started = false;
  bool get mounted => _started && !_closed;
  void mutate(VoidCallback action) {
    if (!mounted) return;
    action();
    notifyListeners();
  }

  final TextEditingController inputController = TextEditingController();
  final ScrollController scrollController = ScrollController();

  void _pinChanged() {
    if (mounted) mutate(() {});
  }

  late TaskBotModel detailBot = widget.bot;
  TaskBotPrimaryChatView? detailView;
  ValueNotifier<int>? approvalSheet;
  bool approvalBusy = false;
  String? approvalFailure;
  final handledApprovals = <String>{};
  late TaskBotProcessBook detailProcesses;
  TaskBotProcessBook _newProcessBook() {
    final target = widget;
    return TaskBotProcessBook(
      (turn, after) => target.gatewayApi.fetchTaskBotProcess(
        target.config,
        target.bot.id,
        turn,
        after,
      ),
    );
  }

  List<TaskBotChatMessage> detailMessages = const [];
  bool hasMoreMessages = false;
  String? _nextBeforeMessageId;
  bool loadingOlder = false;
  bool olderFailed = false;
  bool loadedOlder = false;
  int appendedCount = 0;
  // 仅用 ValueNotifier 驱动右下角“回到底部”按钮与底栏实测避让，避免滚动或尺寸变动触发整页 rebuild。
  final ValueNotifier<({bool autoFollow, int unread, bool showJump})>
  scrollAnchorNotifier = ValueNotifier((
    autoFollow: true,
    unread: 0,
    showJump: false,
  ));
  final ValueNotifier<double> dockHeightNotifier = ValueNotifier<double>(96);
  // 居中悬浮头像四阶形态控制器与 9 态防抖通知源（离散状态，零整页 rebuild）。
  final TaskBotCenterStageController centerStage =
      TaskBotCenterStageController();
  final TaskBotAvatarStateDebouncer _avatarStateDebouncer =
      TaskBotAvatarStateDebouncer();
  final ValueNotifier<String> avatarStateNotifier = ValueNotifier<String>(
    'idle',
  );
  DateTime? _justSentAt;
  DateTime? _lastCompletedAt;
  DateTime? _lastInteractionAt;
  Timer? _avatarStateExpiryTimer;
  bool get autoFollowBottom => scrollAnchorNotifier.value.autoFollow;
  int get _unreadNewCount => scrollAnchorNotifier.value.unread;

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

  void handleDockHeightChanged(double height) {
    if ((dockHeightNotifier.value - height).abs() > 0.5) {
      dockHeightNotifier.value = height;
    }
  }

  bool detailLoading = true;
  bool _awaitingFirstReplyHaptic = false;
  int _firstReplyBaselineAssistantCount = 0;

  ({String messageId, TaskBotDeliveryReceipt receipt})? queueDetail;
  String? detailError;
  Timer? _pollTimer;
  GatewaySocket? _gatewaySocket;
  bool _ownsGatewaySocket = false;
  StreamSubscription<GatewayEvent>? _socketEventSubscription;
  StreamSubscription<bool>? _socketStateSubscription;
  bool _socketConnected = false;
  bool _isPaused = false;
  bool _chatSyncInFlight = false;
  bool _chatSyncQueued = false;
  DateTime? liveStartedAt;
  late var liveSheetNotifier = LiveSheetNotifier(
    TaskBotLiveSheetSnapshot(bot: widget.bot, activity: null),
  );
  final MenuController modelMenuController = MenuController();
  int targetEpoch = 0;
  int _chatRequest = 0;

  bool current(int epoch) => mounted && epoch == targetEpoch;

  AgentProviderRepository get _providerRepository =>
      widget.providerRepository ?? effects.dependencies.agentProviderRepository;

  late TaskBotActionController detailActions;
  late TaskBotOutboundController detailOutbound;
  late TaskBotModelConfigController detailModels;

  void _disposeControllers() {
    detailActions.dispose();
    detailOutbound.dispose();
    detailModels.dispose();
  }

  void initialize(T target, TaskBotDetailEffects callbacks) {
    if (_closed || _started) return;
    widget = target;
    effects = callbacks;
    _started = true;
    scrollController.addListener(effects.onScroll);
    (widget.pins ?? effects.localPins).addListener(_pinChanged);
    detailProcesses = _newProcessBook();
    _bindControllers();
    detailModels.seedProviderCatalogFromCache();
    effects.binding.addObserver(this);

    _bindSocket();
    unawaited(loadChat(scrollToBottom: true));
    unawaited(detailModels.warmProviderModelCatalog());
  }

  (String, String?, String?, String?) _runtime(TaskBotModel bot) =>
      (bot.provider, bot.providerConfigId, bot.model, bot.reasoningEffort);

  void update(T target) {
    if (!mounted) return;
    final oldWidget = widget;
    widget = target;
    if (oldWidget.pins != widget.pins) {
      (oldWidget.pins ?? effects.localPins).removeListener(_pinChanged);
      (widget.pins ?? effects.localPins).addListener(_pinChanged);
    }
    final targetChanged =
        oldWidget.bot.id != widget.bot.id || oldWidget.config != widget.config;
    if (!targetChanged) {
      if (oldWidget.bot != widget.bot && !detailModels.savingModel) {
        // 父页随消息刷新统计时可能仍携带保存前的配置。
        final next = widget.bot;
        final incoming = DateTime.tryParse(next.updatedAt ?? '');
        final saved = DateTime.tryParse(detailBot.updatedAt ?? '');
        if (_runtime(next) == _runtime(detailBot)) {
          detailBot = next;
        } else if (_runtime(oldWidget.bot) != _runtime(next) &&
            (saved == null ||
                (incoming != null && !incoming.isBefore(saved)))) {
          detailBot = next;
          detailModels.seedProviderCatalogFromCache();
          unawaited(detailModels.warmProviderModelCatalog());
        }
      }
      return;
    }
    if (modelMenuController.isOpen) {
      modelMenuController.close();
    }
    _disposeControllers();
    targetEpoch++;
    approvalBusy = false;
    approvalFailure = null;
    handledApprovals.clear();
    effects.binding.addPostFrameCallback((_) {
      if (mounted) refreshApprovalSheet();
    });
    detailProcesses.dispose();
    detailProcesses = _newProcessBook();
    _chatRequest++;
    queueDetail = null;
    _awaitingFirstReplyHaptic = false;
    liveStartedAt = null;
    // 切换智能体时单独结束旧详情订阅，避免新进度闪入仍在退出的弹层。
    final oldLiveSheet = liveSheetNotifier;
    liveSheetNotifier = LiveSheetNotifier(
      TaskBotLiveSheetSnapshot(bot: widget.bot, activity: null),
    );
    effects.binding.addPostFrameCallback((_) {
      oldLiveSheet.retire(
        TaskBotLiveSheetSnapshot(bot: oldWidget.bot, activity: null),
      );
    });
    _pollTimer?.cancel();
    _pollTimer = null;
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
    _chatSyncInFlight = false;
    _chatSyncQueued = false;
    detailBot = widget.bot;

    detailView = null;
    detailMessages = const [];
    hasMoreMessages = false;
    _nextBeforeMessageId = null;
    loadingOlder = false;
    olderFailed = false;
    loadedOlder = false;
    appendedCount = 0;
    detailLoading = true;
    detailError = null;
    _justSentAt = null;
    _lastCompletedAt = null;
    _lastInteractionAt = null;
    _avatarStateExpiryTimer?.cancel();
    _avatarStateExpiryTimer = null;
    _avatarStateDebouncer.reset();
    avatarStateNotifier.value = 'idle';
    centerStage.resetForTarget();
    _bindControllers();
    inputController.clear();
    updateScrollAnchor(autoFollow: true, unread: 0);
    detailModels.seedProviderCatalogFromCache();
    _bindSocket();
    unawaited(loadChat(scrollToBottom: true, resetHistory: true));
    unawaited(detailModels.warmProviderModelCatalog());
  }

  void _bindSocket() {
    final epoch = targetEpoch;
    if (widget.gatewaySocket == null && widget.fetchChat != null) {
      return;
    }
    _ownsGatewaySocket = widget.gatewaySocket == null;
    final socket = widget.gatewaySocket ?? GatewaySocket();
    _gatewaySocket = socket;
    _socketStateSubscription = socket.connectionState.listen((online) {
      if (!current(epoch)) return;
      final wasConnected = _socketConnected;
      _socketConnected = online;
      _syncPolling();
      if (online && !wasConnected) {
        detailProcesses.retryFailed();
        unawaited(loadChat(silent: true));
      }
    });
    final stream = socket.connect(widget.config, summaryOnly: true);
    _socketEventSubscription = stream.listen((event) {
      if (!current(epoch)) return;
      browser.receive(event);
      if (event.type != 'taskbot-update') return;
      final targetBotId = event.payload?['botId']?.toString().trim();
      if (targetBotId != null &&
          targetBotId.isNotEmpty &&
          targetBotId != detailBot.id) {
        return;
      }
      unawaited(loadChat(silent: true));
    });
  }

  @override
  void dispose() {
    if (_closed) return;
    _closed = true;
    if (_started) {
      (widget.pins ?? effects.localPins).removeListener(_pinChanged);

      effects.binding.removeObserver(this);
      detailProcesses.dispose();
      _pollTimer?.cancel();
      _disposeControllers();
      _socketEventSubscription?.cancel();
      _socketStateSubscription?.cancel();
      if (_ownsGatewaySocket) {
        unawaited(_gatewaySocket?.dispose());
      }
      scrollController.removeListener(effects.onScroll);
      liveSheetNotifier.dispose();
    }
    scrollAnchorNotifier.dispose();
    dockHeightNotifier.dispose();
    _avatarStateExpiryTimer?.cancel();
    _avatarStateExpiryTimer = null;
    _avatarStateDebouncer.dispose();
    avatarStateNotifier.dispose();
    centerStage.dispose();

    inputController.dispose();
    scrollController.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _isPaused = false;
      detailProcesses.retryFailed();
      unawaited(_gatewaySocket?.reconnect());
      unawaited(loadChat(silent: true));
      _syncPolling();
    } else if (state == AppLifecycleState.paused) {
      _isPaused = true;
      _pollTimer?.cancel();
      _pollTimer = null;
    }
  }

  void _syncPolling() {
    _pollTimer?.cancel();
    _pollTimer = null;
    if (!mounted ||
        _isPaused ||
        _socketConnected ||
        detailView == null ||
        (!detailView!.shouldPoll && detailView!.liveActivity == null)) {
      return;
    }
    _pollTimer = Timer.periodic(const Duration(milliseconds: 2500), (_) {
      if (!mounted) return;
      unawaited(loadChat(silent: true));
    });
  }

  void refreshApprovalSheet() {
    final notifier = approvalSheet;
    if (notifier != null) notifier.value++;
  }

  /// 重新计算并防抖更新 9 态头像键（紧急态 0ms，普通态最短停留 1500ms）。
  void refreshAvatarState({DateTime? now}) {
    if (!mounted) return;
    final view = detailView;
    final isBusy = view?.thread.isBusy ?? false;
    final pendingInputCount = view == null
        ? 0
        : detailActions
              .collectPendingInputs(view)
              .where(
                (req) =>
                    detailActions.inputRequestController.current(req).isPending,
              )
              .length;
    final candidate = resolveTaskBotAvatarStateKey(
      view: view,
      fallbackHeartbeatState: detailBot.heartbeatState,
      fallbackScheduleSummary: detailBot.scheduleSummary,
      isBusy: isBusy,
      pendingInputCount: pendingInputCount,
      justSentAt: _justSentAt,
      lastCompletedAt: _lastCompletedAt,
      lastInteractionAt: _lastInteractionAt,
      now: now,
    );
    final appliedImmediately = _avatarStateDebouncer.update(
      candidate,
      onDelayedChange: (applied) {
        if (mounted && avatarStateNotifier.value != applied) {
          avatarStateNotifier.value = applied;
        }
      },
      now: now,
    );
    if (appliedImmediately && avatarStateNotifier.value != candidate) {
      avatarStateNotifier.value = candidate;
    }
  }

  void _scheduleAvatarStateExpiry(Duration delay) {
    _avatarStateExpiryTimer?.cancel();
    _avatarStateExpiryTimer = Timer(delay, () {
      _avatarStateExpiryTimer = null;
      if (mounted) refreshAvatarState();
    });
  }
}
