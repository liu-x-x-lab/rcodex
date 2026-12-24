import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../models/remote_session.dart';
import '../state/session_runtime_config_controller.dart';
import '../../../models/session_token_usage.dart';
import '../../../models/session_summary.dart';
import '../../../models/chat_message.dart';
import '../../../models/input_request.dart';
import '../../../models/gateway_event.dart';
import '../../../widgets/session_detail/session_overview_sheet.dart';
import '../../../widgets/session_detail/session_action_sheet.dart';
import '../../../widgets/session_detail/session_add_sheet.dart';
import '../../../widgets/session_detail/session_memory_mode_sheet.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/session_event_inspector_sheet.dart';
import '../../../widgets/approval_bottom_sheet.dart';
import '../state/session_pending_action_controller.dart';
import './session_detail_status.dart';

void showDetailOverview(
  BuildContext context, {
  required RemoteSessionModel session,
  required SessionDetailStatus status,
  required SessionRuntimeConfigController runtime,
  required SessionPendingActionController pending,
  required List<ChatMessageModel> conversationMessages,
  required String? workspaceBranch,
  required SessionTokenUsageModel? tokenUsage,
  required Future<SessionSummaryModel> summaryFuture,
  required bool forkingSession,
  required VoidCallback changes,
  required VoidCallback copyPromptAndGoBack,
  required VoidCallback forkSession,
}) {
  final assistantCount = conversationMessages
      .where((item) => item.isAssistant)
      .length;
  final commandCount = conversationMessages
      .where((item) => item.isCommand)
      .length;
  final pendingApprovalCount = pending.approvals
      .where((item) => item.isPending)
      .length;
  final pendingInputCount = pending.inputRequests
      .where((item) => item.isPending)
      .length;
  final statusColor = status.statusColor(context);
  showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (context) => SessionOverviewSheet(
      session: session,
      workspaceBranch: workspaceBranch,
      mascotState: status.sessionMascotState,
      statusColor: statusColor,
      stateHint: status.sessionStateHint,
      modelLabel: status.modelLabelText,
      assistantCount: assistantCount,
      commandCount: commandCount,
      pendingApprovalCount: pendingApprovalCount,
      pendingInputCount: pendingInputCount,
      tokenUsage: tokenUsage,
      summaryFuture: summaryFuture,
      forkingSession: forkingSession,
      canForkSession:
          runtime.providerBindingAllowsExecution &&
          runtime.providerCapabilities.actions.canRebuild,
      onOpenChanges: changes,
      onCopyPrompt: copyPromptAndGoBack,
      onForkSession: forkSession,
    ),
  );
}

Future<SessionDetailAction?> chooseDetailAction(
  BuildContext context,
  RemoteSessionModel session,
  SessionRuntimeConfigController runtime,
  bool handoffBranch,
  bool canBranchSession,
  bool forkingSession, {
  bool browser = false,
  String? browserBadge,
}) async {
  FocusScope.of(context).unfocus();
  Future<Object?>? dismissed;
  final action = await showAppModalBottomSheet<SessionDetailAction>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (context) {
      dismissed = ModalRoute.of(context)?.completed;
      return SessionActionSheet(
        browser: browser,
        browserBadge: browserBadge,
        supportsBranch:
            !session.handoffPending &&
            (runtime.providerCapabilities.actions.canFork || handoffBranch),
        canBranch: canBranchSession,
        branching: forkingSession,
        hasBranchSource: session.isBranch,
        canConfigureModel:
            runtime.providerBindingAllowsExecution &&
            runtime.supportsAnyRuntimeConfig &&
            (runtime.providerCapabilities.actions.canUpdateRuntimeConfig ||
                runtime.providerCapabilities.actions.canRebuild) &&
            !runtime.updatingRuntimeConfig &&
            !forkingSession,
        supportsMemory:
            !session.isAssistant &&
            runtime.providerCapabilities.features.memory,
        canConfigureMemory: !runtime.updatingMemoryMode,
        showFileChanges: !session.isAssistant,
      );
    },
  );
  // pop 返回时底窗仍在退场，等遮罩移除再展示顶栏浮层。
  if (action == SessionDetailAction.memoryMode) await dismissed;
  return action;
}

Future<SessionAddAction?> chooseDetailAttachment(
  BuildContext context,
  RemoteSessionModel session,
  int remaining,
  bool canAttach,
) {
  return showAttachmentMenu(
    context,
    remaining: remaining,
    canAttach: canAttach,
    showWorkspaceReference: !session.isAssistant,
  );
}

Future<bool?> chooseDetailMemory(
  BuildContext context,
  RemoteSessionModel session,
  BuildContext? anchor,
) {
  final media = MediaQuery.of(context);
  return showSessionMemoryModeSheet(
    context: anchor ?? context,
    anchorRect: anchor == null
        ? Rect.fromLTWH(
            media.size.width - media.padding.right - 56,
            media.padding.top + 8,
            44,
            44,
          )
        : null,
    enabled: session.memoryMode == 'enabled',
  );
}

void showDetailEvents(BuildContext context, List<GatewayEvent> events) {
  showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (context) {
      return FractionallySizedBox(
        heightFactor: 0.92,
        child: SessionEventInspectorSheet(events: events),
      );
    },
  );
}

Future<InputRequestModel?> showDetailPending(
  BuildContext context,
  SessionPendingActionController pending,
  RemoteSessionModel session,
  ValueChanged<BuildContext> opened,
) {
  return showAppModalBottomSheet<InputRequestModel>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: 0.72,
    builder: (sheetContext) {
      opened(sheetContext);
      return ValueListenableBuilder<int>(
        valueListenable: pending.pendingSheetRevision,
        builder: (sheetContext, _, _) {
          final liveApprovals = pending.approvals
              .where((item) => item.isPending)
              .toList();
          final liveInputs = pending.inputRequests
              .where((item) => item.isPending)
              .toList();
          if (liveApprovals.isEmpty && liveInputs.isEmpty) {
            return const SizedBox.shrink();
          }
          return ApprovalBottomSheet(
            approvals: liveApprovals,
            submitting: pending.submittingDecision,
            providerDisplayName: session.providerLabel,
            errorMessage: pending.pendingSheetError,
            onResolve: pending.resolveApproval,
            inputs: [
              for (final request in liveInputs)
                ListTile(
                  leading: const Icon(Icons.question_answer_outlined),
                  title: Text(
                    request.questions.firstOrNull?.question ?? request.summary,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                  ),
                  subtitle: Text(context.tr('回答问题')),
                  onTap: pending.submittingDecision
                      ? null
                      : () => Navigator.of(sheetContext).pop(request),
                ),
            ],
          );
        },
      );
    },
  );
}

class CompactAppBarIconButton extends StatelessWidget {
  const CompactAppBarIconButton({
    super.key,
    required this.tooltip,
    required this.onPressed,
    required this.icon,
  });

  final String tooltip;
  final VoidCallback onPressed;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return IconButton(
      tooltip: tooltip,
      onPressed: onPressed,
      visualDensity: VisualDensity.standard,
      // 紧凑密度会把约束再缩小 8dp；标准密度才能保留完整 48dp 触控区。
      constraints: const BoxConstraints.tightFor(width: 48, height: 48),
      padding: EdgeInsets.zero,
      icon: Icon(icon),
    );
  }
}
