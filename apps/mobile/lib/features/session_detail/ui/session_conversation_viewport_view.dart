import '../../../di/app_scope.dart';
import 'dart:async';
import 'dart:math' as math;

import '../../../models/gateway_event.dart';
import '../../../models/session_subagent_snapshot.dart';
import '../../../utils/app_haptics.dart';

import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/app_toast.dart';
import '../../../widgets/session_agent_relationship_panel.dart';
import '../../../widgets/session_subagent_detail_sheet.dart';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../theme/app_layout_tokens.dart';
import '../../../theme/app_motion.dart';
import '../../../widgets/app_floating_surface.dart';
import '../../../models/auth_config.dart';
import '../../../models/chat_message.dart';
import '../../../models/remote_session.dart';
import '../../../models/session_change.dart';
import '../../../models/session_conversation_render_row.dart';
import '../../../models/session_plan_snapshot.dart';

import '../../../widgets/session_detail/session_image_rail.dart';
import '../../../widgets/session_plan_floating_panel.dart';
import '../../../widgets/session_detail/older_events_load_header.dart';
import '../../../widgets/session_detail/session_conversation_scroll_view.dart';
import '../../../widgets/session_detail/session_thinking_process.dart';
import '../../../widgets/session_detail/session_branch_origin.dart';
import '../../../widgets/session_detail/session_detail_scaffold.dart';
import '../../../widgets/session_detail/session_turn_file_list.dart';
import '../../../widgets/session_detail/session_message_load_feedback.dart';

import '../state/session_viewport_coordinator.dart';

part 'session_conversation_rows.dart';

class SessionConversationViewport extends StatefulWidget
    implements SessionViewportSource {
  const SessionConversationViewport({
    super.key,
    required this.conversationRows,
    required this.canLoadOlderEvents,
    required this.loadingOlderEvents,
    this.messageSyncFeedback,
    required this.hasMoreOlderEvents,
    required this.hasLoadedOlderEvents,
    required this.onLoadOlderEvents,
    required this.onTopRefresh,
    required this.positionController,
    this.conversationListKey,
    this.conversationEntryKeys,
    required this.messageListTopPadding,
    required this.onToggleStageProcess,
    required this.isTurnFileListExpanded,
    required this.onToggleTurnFileList,
    required this.onOpenTurnFile,
    required this.onReviewAllFiles,
    this.onUndoTurnFiles,
    this.turnFileUndoEnabled = true,
    this.undoneFileTurns = const {},
    required this.gatewayConfig,
    required this.namespaceId,
    required this.sessionId,
    required this.planSnapshot,
    required this.planPanelCollapsed,
    required this.onTogglePlanCollapsed,
    this.topNavigationInset = 0,
    this.searchTargetTimestamp,
    this.searchTargetKey,
    this.onOpenSession,
    this.canBranchMessage,
    this.onBranchMessage,
    this.branchSession,
    this.onOpenBranchSource,
    this.elapsedClock,
    this.images = const [],
    this.onRetryImageHistory,
    this.onRequestImageHistory,
    this.suppressImages = false,
    this.subagentSnapshot,
    this.displaySubagentSnapshot,
    this.subagentLiveEvents,
    this.subagentStopController,
    this.gatewayApi = const ViewportApi(),
    this.bottomDockHeightListenable,
    this.includeBottomSafeInset = false,
    this.showFloatingJumpButton = true,
  });

  final ValueListenable<double>? bottomDockHeightListenable;
  final bool includeBottomSafeInset;
  final bool showFloatingJumpButton;

  @override
  final SessionSubagentSnapshotModel? subagentSnapshot;
  @override
  final SessionSubagentSnapshotModel? displaySubagentSnapshot;
  final Stream<GatewayEvent>? subagentLiveEvents;
  @override
  final SessionSubagentStopController? subagentStopController;
  @override
  final ViewportApi gatewayApi;
  @override
  final List<SessionConversationRenderRow> conversationRows;
  final List<SessionImageItem> images;
  final VoidCallback? onRetryImageHistory;
  final VoidCallback? onRequestImageHistory;
  final bool suppressImages;
  final bool canLoadOlderEvents;
  @override
  final bool loadingOlderEvents;
  final ValueListenable<SessionSyncFeedback>? messageSyncFeedback;
  final bool hasMoreOlderEvents;
  final bool hasLoadedOlderEvents;
  final Future<void> Function() onLoadOlderEvents;
  final Future<void> Function() onTopRefresh;
  @override
  final SessionConversationPositionController positionController;
  final GlobalKey? conversationListKey;
  @override
  final List<Key>? conversationEntryKeys;
  final double messageListTopPadding;
  final ValueChanged<SessionConversationProcessHeaderRow> onToggleStageProcess;
  final bool Function(String turnId) isTurnFileListExpanded;
  final ValueChanged<String> onToggleTurnFileList;
  final ValueChanged<SessionChangedFileModel> onOpenTurnFile;
  final VoidCallback onReviewAllFiles;
  final ValueChanged<String>? onUndoTurnFiles;
  final bool turnFileUndoEnabled;
  final Set<String> undoneFileTurns;
  @override
  final AuthConfig gatewayConfig;
  final String namespaceId;
  @override
  final String sessionId;
  final SessionPlanSnapshotModel? planSnapshot;
  final bool planPanelCollapsed;
  final VoidCallback onTogglePlanCollapsed;
  final double topNavigationInset;
  final String? searchTargetTimestamp;
  final GlobalKey? searchTargetKey;
  final ValueChanged<String>? onOpenSession;
  final bool Function(ChatMessageModel message, bool completedAnswer)?
  canBranchMessage;
  final ValueChanged<ChatMessageModel>? onBranchMessage;
  final RemoteSessionModel? branchSession;
  final VoidCallback? onOpenBranchSource;
  final ValueListenable<DateTime>? elapsedClock;

  @override
  State<SessionConversationViewport> createState() =>
      _SessionConversationViewportState();
}

class _SessionConversationViewportState
    extends State<SessionConversationViewport>
    with WidgetsBindingObserver {
  late final WidgetsBinding _binding;
  late final SessionViewportCoordinator _coordinator;
  void _update(VoidCallback fn) => setState(fn);
  bool _jumpButtonVisible = false;
  static final ValueNotifier<double> _fallbackDockHeight = ValueNotifier(12);

  ValueListenable<double> get _dockHeightListenable =>
      widget.bottomDockHeightListenable ?? _fallbackDockHeight;

  @override
  void initState() {
    super.initState();
    _binding = AppScope.read(context).binding;
    _binding.addObserver(this);

    _coordinator = SessionViewportCoordinator(
      _binding,
      widget,
      _update,
      _openAgentDetail,
    );
  }

  @override
  void didUpdateWidget(SessionConversationViewport oldWidget) {
    super.didUpdateWidget(oldWidget);

    _coordinator.rebind(widget);
    _updateAgentVisibility();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _updateAgentVisibility();
  }

  void _updateAgentVisibility() {
    final state = _binding.lifecycleState;
    _coordinator.subagentStop.setVisible(
      TickerMode.valuesOf(context).enabled &&
          (state == null || state == AppLifecycleState.resumed),
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _updateAgentVisibility();
  }

  final _planPanelKey = GlobalKey();
  double? _planPanelHeight;
  bool _planMeasurementScheduled = false;

  void _measurePlanPanel() {
    if (_planMeasurementScheduled || !_showPlanPanel || widget.images.isEmpty) {
      return;
    }
    _planMeasurementScheduled = true;
    _binding.addPostFrameCallback((_) {
      _planMeasurementScheduled = false;
      if (!mounted) return;
      final box = _planPanelKey.currentContext?.findRenderObject();
      if (box is RenderBox &&
          box.hasSize &&
          box.size.height != _planPanelHeight) {
        // 大字号、长任务会撑高面板；只调整浮图空间，流水原有间距保持不变。
        setState(() => _planPanelHeight = box.size.height);
      }
    });
  }

  @override
  void dispose() {
    _binding.removeObserver(this);
    _coordinator.dispose();
    super.dispose();
  }

  bool get _showPlanPanel {
    final plan = widget.planSnapshot;
    return plan != null && !plan.isEmpty && !plan.isCompleted;
  }

  @override
  Widget build(BuildContext context) {
    _measurePlanPanel();
    final branch = widget.branchSession;
    final branchTurnId = branch?.forkedFromTurnId;
    final branchRowIndex = branchTurnId == null
        ? -1
        : widget.conversationRows.lastIndexWhere(
            (row) =>
                row.id.startsWith('turn:$branchTurnId:') ||
                (row is SessionConversationMessageRow &&
                    row.message.turnId == branchTurnId),
          );
    // 导航栏悬浮在正文上方，历史入口也需保留安全区和工具栏留白，避免点击被截获。
    final effectiveMessageListTopPadding =
        widget.messageListTopPadding + widget.topNavigationInset;
    final entryKeys = _coordinator.project();
    final Widget conversationContent;
    if (_coordinator.agentEntries.isEmpty && !widget.canLoadOlderEvents) {
      conversationContent = const SizedBox.expand(
        key: ValueKey('session-conversation-empty'),
      );
    } else {
      conversationContent = NotificationListener<ScrollNotification>(
        key: const ValueKey('session-conversation-list'),
        onNotification: _coordinator.handleScrollNotification,
        child: RefreshIndicator.noSpinner(
          onRefresh: () {
            AppHaptics.tick();
            return widget.onTopRefresh();
          },
          child: NotificationListener<ScrollMetricsNotification>(
            onNotification: (notification) {
              widget.positionController.handleMetricsNotification(notification);
              return false;
            },
            child: SessionConversationScrollView(
              scrollViewKey: widget.conversationListKey,
              positionController: widget.positionController,
              entryKeys: entryKeys,
              topPadding: effectiveMessageListTopPadding,
              bottomDockHeightListenable: widget.bottomDockHeightListenable,
              includeBottomSafeInset: widget.includeBottomSafeInset,
              header: OlderEventsLoadHeader(
                loading: widget.loadingOlderEvents,
                hasMore: widget.hasMoreOlderEvents,
                hasLoaded: widget.hasLoadedOlderEvents,
                onLoadOlderEvents: widget.onLoadOlderEvents,
              ),

              itemBuilder: (context, index) =>
                  _row(context, index, entryKeys, branch, branchRowIndex),
            ),
          ),
        ),
      );
    }

    return NotificationListener<SizeChangedLayoutNotification>(
      onNotification: _coordinator.handleViewportSizeChanged,
      child: SizeChangedLayoutNotifier(
        child: Stack(
          children: [
            Positioned.fill(
              // 隔离消息列表绘制层，键盘和浮件变化时减少整页重绘开销。
              child: RepaintBoundary(child: conversationContent),
            ),
            if (_showPlanPanel)
              Positioned(
                // 正文可以延伸到透明导航栏下方，但任务清单必须留在导航栏之后。
                top: widget.topNavigationInset + 10,
                left: 0,
                right: 0,
                child: Align(
                  alignment: Alignment.topCenter,
                  child: NotificationListener<SizeChangedLayoutNotification>(
                    onNotification: (_) {
                      _measurePlanPanel();
                      // 面板换行只影响浮图避让，不触发流水的视口同步。
                      return true;
                    },
                    child: SizeChangedLayoutNotifier(
                      child: SessionPlanFloatingPanel(
                        key: _planPanelKey,
                        snapshot: widget.planSnapshot!,
                        collapsed: widget.planPanelCollapsed,
                        onToggleCollapsed: widget.onTogglePlanCollapsed,
                      ),
                    ),
                  ),
                ),
              ),
            Positioned(
              top: effectiveMessageListTopPadding + 2,
              left: 20,
              right: 20,
              child: Align(
                alignment: Alignment.topCenter,
                child: SessionMessageLoadFeedback(
                  loadingOlder: widget.loadingOlderEvents,
                  syncFeedback: widget.messageSyncFeedback,
                ),
              ),
            ),
            if (widget.images.isNotEmpty || widget.onRetryImageHistory != null)
              Positioned.fill(
                // 仅图片滚轮依赖容器高度，将 LayoutBuilder 下沉，避免键盘变化重建正文。
                child: LayoutBuilder(
                  builder: (context, constraints) => Stack(
                    children: [
                      _buildImageRail(
                        constraints,
                        effectiveMessageListTopPadding,
                      ),
                    ],
                  ),
                ),
              ),
            // 独立使用 SessionConversationViewport 时在视口内渲染右下角“回到最新”按钮；
            // 由 SessionDetailScaffold 托管时改由外层 FloatingBottomOverlayLayout 同帧定位。
            if (widget.showFloatingJumpButton) _jumpButton(context),
          ],
        ),
      ),
    );
  }
}
