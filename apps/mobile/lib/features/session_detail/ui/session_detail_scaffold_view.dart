import '../../computer_use/ui/browser_host.dart';
import '../state/session_composer_attachment_controller.dart';
import 'session_detail_action_sheets.dart';
import '../../../widgets/session_window_shell.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/chat_message.dart';
import '../../../models/gateway_event.dart';
import '../../../models/remote_session.dart';
import '../../../models/session_change.dart';
import '../../../models/session_conversation_render_row.dart';
import '../../../models/session_attachment.dart';
import '../../../models/session_plan_snapshot.dart';
import '../../../models/session_subagent_snapshot.dart';
import '../../../models/workspace_file_reference.dart';
import '../../../utils/app_haptics.dart';

import '../../../theme/app_floating_style.dart';
import '../../../theme/app_layout_tokens.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_system_ui.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_ambient_background.dart';
import '../../../widgets/chat_message_region.dart';
import '../../../widgets/app_floating_surface.dart';
import '../../../widgets/pending_action_bar.dart';
import '../../../widgets/running_mascot_indicator.dart';
import '../../../widgets/session_input_bar.dart';
import '../../../widgets/session_subagent_floating_panel.dart';
import '../../../widgets/unified_chat_composer_shell.dart';
import '../../../widgets/session_detail/session_conversation_viewport.dart';
import '../../../widgets/session_detail/session_connection_error_view.dart';

import '../state/session_viewport_coordinator.dart';

part 'session_detail_bars.dart';

const _sessionToolbarHeight = AppFloatingStyle.toolbarHeight;

class SessionDetailScaffold extends StatefulWidget {
  const SessionDetailScaffold({
    super.key,
    required this.showAppBar,
    required this.onOpenSessionList,
    required this.title,
    this.workspaceBranch,
    this.titleAccessory,
    required this.onScrollToTop,
    required this.canInterruptTurn,
    required this.showInterruptProgress,
    required this.onInterruptTurn,
    this.actionsAnchor,
    required this.onOpenActions,
    this.onOpenAddActions,
    this.onOpenAddActionsWithContext,
    this.onSearchMessages,
    this.searchToolbar,
    required this.onOpenPendingActions,
    required this.pendingApprovalCount,
    required this.pendingInputCount,
    required this.inputController,
    required this.canSubmitFollowUp,
    required this.submittingPrompt,
    required this.statusText,
    this.elapsedText,
    this.elapsedClock,
    this.elapsedTextAt,
    required this.runtimeConfigControl,
    required this.permissionControl,
    this.fastModeActive = false,
    this.ultraModeActive = false,
    required this.mascotState,
    required this.inputActionLabel,
    required this.onSubmitFollowUp,
    this.attachments,
    this.turnElapsed,
    this.pendingAttachments = const [],
    this.pendingWorkspaceFileRefs = const [],
    this.pickingAttachment = false,
    required this.onRemoveAttachment,
    required this.onRemoveWorkspaceFileRef,
    required this.loading,
    required this.session,
    required this.errorMessage,
    required this.conversationRows,
    this.images = const [],
    this.onRetryImageHistory,
    this.onRequestImageHistory,
    required this.onToggleStageProcess,
    required this.isTurnFileListExpanded,
    required this.onToggleTurnFileList,
    required this.onOpenTurnFile,
    required this.onReviewAllFiles,
    this.onUndoTurnFiles,
    this.turnFileUndoEnabled = true,
    this.undoneFileTurns = const {},
    required this.onRetry,
    required this.onBack,
    required this.canLoadOlderEvents,
    required this.onTopRefresh,
    required this.positionController,
    this.conversationListKey,
    this.conversationEntryKeys,
    required this.messageListTopPadding,
    required this.loadingOlderEvents,
    this.messageSyncFeedback,
    required this.hasMoreOlderEvents,
    required this.hasLoadedOlderEvents,
    required this.onLoadOlderEvents,
    required this.gatewayConfig,
    required this.namespaceId,
    required this.sessionId,
    required this.planSnapshot,
    required this.subagentSnapshot,
    this.displaySubagentSnapshot,
    this.subagentLiveEvents,
    required this.planPanelCollapsed,
    required this.onTogglePlanCollapsed,
    this.onOpenSession,
    this.canBranchMessage,
    this.onBranchMessage,
    this.onOpenBranchSource,
    this.searchTargetTimestamp,
    this.searchTargetKey,
  });

  final bool showAppBar;
  final VoidCallback? onOpenSessionList;
  final String title;
  final String? workspaceBranch;
  final Widget? titleAccessory;
  final VoidCallback onScrollToTop;
  final bool canInterruptTurn;
  final bool showInterruptProgress;
  final VoidCallback onInterruptTurn;
  final GlobalKey? actionsAnchor;
  final VoidCallback onOpenActions;
  final VoidCallback? onOpenAddActions;
  final ValueChanged<BuildContext>? onOpenAddActionsWithContext;
  final VoidCallback? onSearchMessages;
  final Widget? searchToolbar;
  final VoidCallback onOpenPendingActions;
  final int pendingApprovalCount;
  final int pendingInputCount;
  final TextEditingController inputController;
  final bool canSubmitFollowUp;
  final bool submittingPrompt;
  final String statusText;
  final String? elapsedText;
  final ValueListenable<DateTime>? elapsedClock;
  final String? Function(DateTime now)? elapsedTextAt;
  final Widget? runtimeConfigControl;
  final Widget? permissionControl;
  final bool fastModeActive;
  final bool ultraModeActive;
  final SessionMascotState mascotState;
  final String inputActionLabel;
  final VoidCallback onSubmitFollowUp;
  final List<PendingSessionAttachmentModel> pendingAttachments;
  final List<WorkspaceFileReferenceModel> pendingWorkspaceFileRefs;
  final bool pickingAttachment;
  final SessionComposerAttachmentController? attachments;
  final ValueListenable<Duration?>? turnElapsed;
  final ValueChanged<int> onRemoveAttachment;
  final ValueChanged<int>? onRemoveWorkspaceFileRef;
  final bool loading;
  final RemoteSessionModel session;
  final String? errorMessage;
  final List<SessionConversationRenderRow> conversationRows;
  final List<SessionImageItem> images;
  final VoidCallback? onRetryImageHistory;
  final VoidCallback? onRequestImageHistory;
  final ValueChanged<SessionConversationProcessHeaderRow> onToggleStageProcess;
  final bool Function(String turnId) isTurnFileListExpanded;
  final ValueChanged<String> onToggleTurnFileList;
  final ValueChanged<SessionChangedFileModel> onOpenTurnFile;
  final VoidCallback onReviewAllFiles;
  final ValueChanged<String>? onUndoTurnFiles;
  final bool turnFileUndoEnabled;
  final Set<String> undoneFileTurns;
  final VoidCallback onRetry;
  final VoidCallback onBack;
  final bool canLoadOlderEvents;
  final Future<void> Function() onTopRefresh;
  final SessionConversationPositionController positionController;
  final GlobalKey? conversationListKey;
  final List<Key>? conversationEntryKeys;
  final double messageListTopPadding;
  final bool loadingOlderEvents;
  final ValueListenable<SessionSyncFeedback>? messageSyncFeedback;
  final bool hasMoreOlderEvents;
  final bool hasLoadedOlderEvents;
  final Future<void> Function() onLoadOlderEvents;
  final AuthConfig gatewayConfig;
  final String namespaceId;
  final String sessionId;
  final SessionPlanSnapshotModel? planSnapshot;
  final SessionSubagentSnapshotModel? subagentSnapshot;
  final SessionSubagentSnapshotModel? displaySubagentSnapshot;
  final Stream<GatewayEvent>? subagentLiveEvents;
  final bool planPanelCollapsed;
  final VoidCallback onTogglePlanCollapsed;
  final ValueChanged<String>? onOpenSession;
  final bool Function(ChatMessageModel message, bool completedAnswer)?
  canBranchMessage;
  final ValueChanged<ChatMessageModel>? onBranchMessage;
  final VoidCallback? onOpenBranchSource;
  final String? searchTargetTimestamp;
  final GlobalKey? searchTargetKey;

  @override
  State<SessionDetailScaffold> createState() => _SessionDetailScaffoldState();
}

class _SessionDetailScaffoldState extends State<SessionDetailScaffold> {
  final ValueNotifier<double> _dockHeightNotifier = ValueNotifier<double>(96);
  bool _jumpButtonVisible = false;

  @override
  void dispose() {
    _dockHeightNotifier.dispose();
    super.dispose();
  }

  void _handleDockHeightChanged(double height) {
    if ((_dockHeightNotifier.value - height).abs() > 0.5) {
      _dockHeightNotifier.value = height;
    }
  }

  @override
  Widget build(BuildContext context) {
    final showAppBar = widget.showAppBar;
    final searchToolbar = widget.searchToolbar;
    // 固定错误提示必须完整避开导航栏；此时由 Scaffold 留白，列表和任务面板不再重复补偿。
    final bodyBehindAppBar = showAppBar && widget.errorMessage == null;
    final topNavigationInset = bodyBehindAppBar
        ? MediaQuery.paddingOf(context).top + _sessionToolbarHeight
        : 0.0;
    final displaySnapshot =
        widget.displaySubagentSnapshot ?? widget.subagentSnapshot;
    final waiting = widget.loading && widget.conversationRows.isEmpty;
    Widget? bodyContent;
    Widget? error;
    if (!waiting &&
        widget.errorMessage != null &&
        widget.conversationRows.isEmpty) {
      error = SessionConnectionErrorView(
        key: const ValueKey('session-detail-error'),
        message: widget.errorMessage!,
        onRetry: widget.onRetry,
        onBack: widget.onBack,
      );
    } else if (!waiting) {
      bodyContent = Column(
        key: const ValueKey('session-detail-content'),
        children: [
          if (widget.errorMessage != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
              child: CompactSessionErrorBanner(
                message: widget.errorMessage!,
                onRetry: widget.onRetry,
              ),
            ),
          Expanded(
            child: SessionConversationViewport(
              conversationRows: widget.conversationRows,
              subagentSnapshot: widget.subagentSnapshot,
              displaySubagentSnapshot: displaySnapshot,
              subagentLiveEvents: widget.subagentLiveEvents,
              images: widget.images,
              onRetryImageHistory: widget.onRetryImageHistory,
              onRequestImageHistory: widget.onRequestImageHistory,
              // 键盘可见性改由 ImageRail 局部订阅，避免软键盘动画每帧重建整个会话页。
              suppressImages: searchToolbar != null,
              canLoadOlderEvents: widget.canLoadOlderEvents,
              loadingOlderEvents: widget.loadingOlderEvents,
              messageSyncFeedback: widget.messageSyncFeedback,
              hasMoreOlderEvents: widget.hasMoreOlderEvents,
              hasLoadedOlderEvents: widget.hasLoadedOlderEvents,
              onLoadOlderEvents: widget.onLoadOlderEvents,
              onTopRefresh: widget.onTopRefresh,
              positionController: widget.positionController,
              bottomDockHeightListenable: _dockHeightNotifier,
              includeBottomSafeInset: true,
              showFloatingJumpButton: false,
              elapsedClock: widget.elapsedClock,
              conversationListKey: widget.conversationListKey,
              conversationEntryKeys: widget.conversationEntryKeys,
              messageListTopPadding: widget.messageListTopPadding,
              onToggleStageProcess: widget.onToggleStageProcess,
              isTurnFileListExpanded: widget.isTurnFileListExpanded,
              onToggleTurnFileList: widget.onToggleTurnFileList,
              onOpenTurnFile: widget.onOpenTurnFile,
              onReviewAllFiles: widget.onReviewAllFiles,
              onUndoTurnFiles: widget.onUndoTurnFiles,
              turnFileUndoEnabled: widget.turnFileUndoEnabled,
              undoneFileTurns: widget.undoneFileTurns,
              gatewayConfig: widget.gatewayConfig,
              namespaceId: widget.namespaceId,
              sessionId: widget.sessionId,
              planSnapshot: widget.planSnapshot,
              planPanelCollapsed: widget.planPanelCollapsed,
              onTogglePlanCollapsed: widget.onTogglePlanCollapsed,
              topNavigationInset: topNavigationInset,
              onOpenSession: widget.onOpenSession,
              canBranchMessage: widget.canBranchMessage,
              onBranchMessage: widget.onBranchMessage,
              branchSession: widget.session.isBranch ? widget.session : null,
              onOpenBranchSource: widget.onOpenBranchSource,
              searchTargetTimestamp: widget.searchTargetTimestamp,
              searchTargetKey: widget.searchTargetKey,
            ),
          ),
        ],
      );
    }

    final bottomBarContent = _bottomBar(context, displaySnapshot);
    final showFloatingArea =
        !widget.loading &&
        !(widget.errorMessage != null && widget.conversationRows.isEmpty);

    final scaffold = Scaffold(
      backgroundColor: Colors.transparent,
      extendBodyBehindAppBar: bodyBehindAppBar,
      appBar: showAppBar ? _appBar(context) : null,
      // 键盘弹起时 Scaffold 自动收窄 body 高度，底栏真悬浮于正文叠层上方且不重复叠加 viewInsets。
      // 将 LayoutBuilder 下沉到仅计算 jumpButton 剩余空间，避免键盘动画每帧重建正文与输入栏。
      body: Stack(
        fit: StackFit.expand,
        children: [
          Positioned.fill(
            child: ChatMessageRegion(
              key: ValueKey((widget.namespaceId, widget.sessionId)),
              topPadding: error == null ? topNavigationInset + 8 : 0,
              dockHeight: _dockHeightNotifier,
              error: error,
              child: bodyContent,
            ),
          ),
          Positioned.fill(
            child: FloatingBottomOverlayLayout(
              dock: bottomBarContent,
              jumpButton: showFloatingArea ? _jumpButton(context) : null,
            ),
          ),
        ],
      ),
    );
    return AppKeyboardVisibilityProvider(
      child: Stack(
        fit: StackFit.expand,
        children: [
          // 全屏铺底，键盘弹起/收起时不改变背景尺寸、彻底零重绘。
          AppAmbientBackground(mascotState: widget.mascotState),
          scaffold,
        ],
      ),
    );
  }
}

/// 在 Scaffold 外部读取原始 viewInsets 并压平为布尔态，避免被 Scaffold.body 清零，
/// 同时仅在键盘显隐真正切换时通知局部订阅者（如图片滚轮），不重建整棵会话树。
abstract final class SessionKeyboardVisibilityScope {
  static bool maybeOf(BuildContext context) {
    return AppKeyboardVisibilityScope.maybeVisibleOf(context) ?? false;
  }
}
