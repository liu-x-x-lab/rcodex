import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:rcodex_protocol/models/gateway_event.dart';
import 'package:rcodex_protocol/models/schedule_draft.dart';
import 'package:rcodex_protocol/models/session_token_usage.dart';
import 'package:rcodex_protocol/models/session_plan_snapshot.dart';
import 'package:rcodex_protocol/models/session_subagent_snapshot.dart';
import '../../../models/chat_message.dart';
import 'package:rcodex_protocol/models/agent_timeline_item.dart';
import 'package:rcodex_protocol/models/session_attachment.dart';
import 'package:rcodex_protocol/models/workspace_file_reference.dart';
import '../../../services/gateway_api.dart';
import '../../../services/session_conversation_store.dart';
import '../../../services/sound_cue_service.dart';
import '../../../services/session_detail_state_coordinator.dart';
import '../../../services/session_optimistic_input.dart';
import '../../../l10n/app_text.dart';
import '../../../l10n/domains/session_text.dart';
import 'session_pending_action_controller.dart';
import 'session_runtime_config_controller.dart';
import 'session_composer_attachment_controller.dart';

/// 每个详情实例独享，HTTP、实时事件与发送回执共用同一个会话快照及消息 Store。
class SessionDetailData extends ChangeNotifier {
  SessionDetailData({
    required this.namespaceId,
    required this.config,
    required this.initialSession,
    required this.gatewayApi,
    required this.conversationStore,
    required this.pending,
    required this.runtime,
    required this.attachments,
    required this.soundCueService,
    required this.onChanged,
    required this.onInteraction,
    required this.syncTurnElapsedTimer,
    required this.syncWakelockState,
    required this.handleMessageListUpdated,
  }) : session = initialSession;
  final String namespaceId;
  final AuthConfig config;
  final RemoteSessionModel initialSession;
  final GatewayApi gatewayApi;
  final SessionConversationStore conversationStore;
  final SessionPendingActionController pending;
  final SessionRuntimeConfigController runtime;
  final SessionComposerAttachmentController attachments;
  final SoundCueService soundCueService;
  final ValueChanged<RemoteSessionModel> onChanged;
  final VoidCallback onInteraction, syncTurnElapsedTimer;
  final Future<void> Function() syncWakelockState;
  final void Function({bool forceScrollToBottom}) handleMessageListUpdated;
  bool _disposed = false;
  bool get active => !_disposed;
  void change(VoidCallback update) {
    if (!active) return;
    update();
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  RemoteSessionModel session;
  final SessionDetailStateCoordinator stateCoordinator =
      SessionDetailStateCoordinator();
  List<ScheduleDraftModel> pendingScheduleDrafts = const [];
  SessionTokenUsageModel? tokenUsage;
  SessionPlanSnapshotModel? planSnapshot;
  SessionSubagentSnapshotModel? subagentSnapshot;
  bool loading = true;
  bool awaitingFirstReplyHaptic = false;
  int firstReplyBaselineAssistantCount = 0;
  bool showRawEvents = false;
  bool restoredFromCache = false;
  String? errorMessage;
  String? pendingPromptMessageId;
  String? pendingPromptText;
  String? pendingWorkingMessageId;
  DateTime? pendingSubmissionEventWatermark;
  SessionConversationStoreState get conversationState =>
      conversationStore.state;
  List<GatewayEvent> get events => conversationState.projectionEvents;
  List<ChatMessageModel> get conversationMessages => conversationState.messages;
  AgentTimelinePage get conversationTimeline => conversationState.timeline;
  bool get loadingOlderEvents => conversationState.loadingOlder;
  bool get hasMoreOlderEvents => conversationState.hasMoreOlderEvents;
  bool get hasLoadedOlderEvents => conversationState.hasLoadedOlder;
  String? get nextEventsBefore => conversationState.nextEventsBefore;

  bool isNewSubmissionEvent(GatewayEvent event) {
    final timestamp = DateTime.tryParse(event.timestamp);
    final watermark = pendingSubmissionEventWatermark;
    return timestamp != null &&
        (watermark == null || timestamp.isAfter(watermark));
  }

  bool confirmsPendingPrompt(GatewayEvent event) =>
      pendingPromptMessageId != null &&
      event.type == 'session-user-input' &&
      event.payload?['prompt']?.toString() == pendingPromptText &&
      isNewSubmissionEvent(event);

  String friendlyErrorMessage(Object error) {
    final text = error.toString().replaceFirst('Exception: ', '');
    if (text.contains('FormatException') || text.contains('FormatUnexpected')) {
      return AppText.current('网关返回了无法识别的响应，可能正在重启或代理异常。请稍后重试，必要时回到首页刷新服务状态。');
    }

    return text;
  }

  bool get isSessionRunning =>
      session.status == 'running' || session.status == 'starting';

  void appendOptimistic({
    required String prompt,
    required bool isSteering,
    required List<SessionAttachmentModel> uploadedAttachments,
    required List<WorkspaceFileReferenceModel> pendingWorkspaceFileRefs,
  }) {
    change(() {
      // 两页快照包含旧记录，不能仅按“继续”等文本确认新请求。
      // 捕获 Gateway 已观测尾部，不用手机时间，避免两端时钟偏差。
      final observedAt = DateTime.tryParse(events.lastOrNull?.timestamp ?? '');
      final confirmedAt = DateTime.tryParse(
        conversationState.latestEventCursor ?? '',
      );
      pendingSubmissionEventWatermark =
          observedAt == null ||
              (confirmedAt != null && confirmedAt.isAfter(observedAt))
          ? confirmedAt
          : observedAt;
      pendingSubmissionEventWatermark ??= DateTime.tryParse(
        session.lastUpdatedAt,
      );
      final timestamp = DateTime.now().toIso8601String();
      pendingPromptMessageId =
          'pending-user-${DateTime.now().microsecondsSinceEpoch}';
      pendingPromptText = prompt;
      pendingWorkingMessageId =
          'pending-working-${DateTime.now().microsecondsSinceEpoch}';
      conversationStore.appendOptimisticMessages([
        buildPendingUserMessage(
          id: pendingPromptMessageId!,
          prompt: prompt,
          timestamp: timestamp,
          attachments: uploadedAttachments,
          workspaceFileRefs: pendingWorkspaceFileRefs,
        ),
        ChatMessageModel(
          id: pendingWorkingMessageId!,
          type: 'system',
          text: isSteering
              ? SessionText.providerSteeringMessage(session.providerLabel)
              : AppText.current('Working...\n正在发起新一轮需求。'),
          timestamp: DateTime.now().toIso8601String(),
          isComplete: false,
          isPendingSteering: isSteering,
        ),
      ]);
    });
  }
}
