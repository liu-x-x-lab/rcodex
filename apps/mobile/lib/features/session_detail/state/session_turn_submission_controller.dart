import '../../../services/attachment_write_through_service.dart';
import 'dart:async';
import 'package:flutter/foundation.dart';
import 'session_turn_recovery.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:rcodex_protocol/models/session_attachment.dart';
import '../../../models/chat_message.dart';
import 'package:rcodex_protocol/models/workspace_file_reference.dart';
import '../../../services/gateway_api_exception.dart';
import '../../../services/session_submission_recovery.dart';
import '../../../services/remote_session_snapshot_reconciler.dart';
import '../../../services/session_sync_scheduler.dart';
import '../../../utils/single_flight_gate.dart';
import '../../../l10n/app_text.dart';

class SessionTurnSubmissionController extends SessionTurnRecovery {
  SessionTurnSubmissionController(
    super.data,
    super.live,
    super.cache, {
    required this.writer,
    required this.readPrompt,
    required this.clearPrompt,
    required this.followSubmitted,
    required this.canSubmit,
    required this.canInterrupt,
    required this.forking,
    required this.openSession,
    required this.showError,
  });
  final AttachmentWriteThroughService writer;
  final String Function() readPrompt;
  final VoidCallback clearPrompt;
  final ValueChanged<String?> followSubmitted;
  final bool Function() canSubmit, canInterrupt, forking;
  final Future<void> Function(RemoteSessionModel) openSession;
  final ValueChanged<String> showError;
  bool creatingSessionFromSlash = false;
  final SingleFlightGate _followUpSubmissionGate = SingleFlightGate();
  Future<void> submitFollowUp() async {
    if (!mounted || submittingPrompt || interruptingTurn) return;
    await _followUpSubmissionGate.run(_submitFollowUpOnce);
  }

  Future<void> _submitFollowUpOnce() async {
    final prompt = readPrompt().trim();
    if ((prompt.isEmpty && data.attachments.pendingAttachments.isEmpty) ||
        !canSubmit() ||
        data.attachments.picking) {
      return;
    }

    if (_isNewSessionCommand(prompt)) {
      await createSessionFromSlashCommand(prompt);
      return;
    }

    final isSteering = data.isSessionRunning;
    final draft = data.attachments.takeDraftPayload();
    final pendingAttachments = draft.files;
    final pendingWorkspaceFileRefs = data.session.isAssistant
        ? const <WorkspaceFileReferenceModel>[]
        : draft.refs;
    data.onInteraction();

    data.firstReplyBaselineAssistantCount = data.conversationMessages
        .where((item) => item.isAssistant && item.text.trim().isNotEmpty)
        .length;
    data.awaitingFirstReplyHaptic = true;
    change(() {
      submittingPrompt = true;
      data.errorMessage = null;
    });

    String? submittedPromptMessageId;
    try {
      final uploadedAttachments = pendingAttachments.isEmpty
          ? const <SessionAttachmentModel>[]
          : await writer.upload(
              config: data.config,
              scope: AttachmentCacheScope.session,
              targetId: data.initialSession.id,
              namespaceId: data.namespaceId,
              pending: pendingAttachments,
              send: () => data.gatewayApi.uploadSessionAttachments(
                data.config,
                sessionId: data.initialSession.id,
                files: pendingAttachments,
              ),
            );

      if (!mounted) {
        return;
      }

      data.appendOptimistic(
        prompt: prompt,
        isSteering: isSteering,
        uploadedAttachments: uploadedAttachments,
        pendingWorkspaceFileRefs: pendingWorkspaceFileRefs,
      );
      submittedPromptMessageId = data.pendingPromptMessageId;
      data.syncTurnElapsedTimer();
      followSubmitted(data.pendingPromptMessageId);
      live.syncLiveRefreshState(forceStart: !live.socketConnected);
      unawaited(data.syncWakelockState());

      final updatedSession = isSteering
          ? await data.gatewayApi.steerSession(
              data.config,
              sessionId: data.initialSession.id,
              // 中途引导接口要求非空正文，普通续聊保留用户原始空正文。
              prompt: prompt.isEmpty ? AppText.current('请查看附带的附件并处理。') : prompt,
              clientUserMessageId: data.pendingPromptMessageId,
              deliveryMode: data.session.provider == 'pi-agent'
                  ? 'steer'
                  : null,
              attachments: uploadedAttachments,
              workspaceFileRefs: pendingWorkspaceFileRefs,
            )
          : await data.gatewayApi.continueSession(
              data.config,
              sessionId: data.initialSession.id,
              prompt: prompt,
              attachments: uploadedAttachments,
              workspaceFileRefs: pendingWorkspaceFileRefs,
              model: data.session.modelOverride,
              reasoningEffort: data.session.reasoningEffort,
              serviceTier: data.session.serviceTier,
              permissionMode: data.runtime.permissionModeForRequest,
            );
      if (!mounted) return;
      if (readPrompt().trim() == prompt) {
        clearPrompt();
      }
      final nextSession = reconcileRemoteSessionSnapshot(
        data.session,
        updatedSession,
      );
      final acceptedSteeringMessageId = isSteering
          ? data.pendingWorkingMessageId
          : null;
      if (acceptedSteeringMessageId != null) {
        // Gateway 已确认 turn/steer 后，请求已经进入活动轮次。此时只保留
        // 乐观用户消息等待权威事件去重，不能继续显示成“排队/发送中”。
        data.conversationStore.removeOptimisticMessage(
          acceptedSteeringMessageId,
        );
      }
      change(() {
        data.session = nextSession;
        data.pending.inputRequestController.updateSessionStatus(
          data.session.status,
        );
        data.attachments.removeSubmitted(
          pendingAttachments,
          pendingWorkspaceFileRefs,
        );
        if (data.pendingWorkingMessageId == acceptedSteeringMessageId) {
          data.pendingWorkingMessageId = null;
        }
      });
      data.onChanged(nextSession);
      data.runtime.syncProviderBindingStateForSession(nextSession);
      data.syncTurnElapsedTimer();
      live.scheduleLiveRefreshNow();
      unawaited(data.syncWakelockState());
    } catch (error) {
      if (!mounted) {
        return;
      }
      final apiError = error is GatewayApiException ? error : null;
      // 502 可能只是响应链路失败。清除 pending 关联前先核对权威用户事件，
      // 让晚到的接收记录仍能匹配本次提交；明确业务拒绝不进入确认流程。
      final acceptedWithoutResponse =
          submittedPromptMessageId != null &&
          await recoverSessionSubmission(
            error: error,
            isConfirmed: () => mounted && data.pendingPromptMessageId == null,
            reconcileEvents: () => live.scheduleSessionSync(
              const SessionSyncRequest(events: true),
              force: true,
            ),
          );
      if (!mounted) return;
      if (acceptedWithoutResponse && readPrompt().trim() == prompt) {
        clearPrompt();
      }
      RemoteSessionModel? reconciledErrorSession;
      data.conversationStore.removeOptimisticMessage(
        data.pendingPromptMessageId ?? '',
      );
      data.conversationStore.removeOptimisticMessage(
        data.pendingWorkingMessageId ?? '',
      );
      change(() {
        final authoritativeSession = apiError?.session;
        if (authoritativeSession != null) {
          final nextSession = reconcileRemoteSessionSnapshot(
            data.session,
            authoritativeSession,
          );
          syncInterruptRequestState(nextSession);
          data.session = nextSession;
          data.pending.inputRequestController.updateSessionStatus(
            data.session.status,
          );
          reconciledErrorSession = nextSession;
        }
        data.pendingPromptMessageId = null;
        data.pendingPromptText = null;
        data.pendingWorkingMessageId = null;
        if (acceptedWithoutResponse) {
          data.attachments.removeSubmitted(
            pendingAttachments,
            pendingWorkspaceFileRefs,
          );
        }
        data.errorMessage = acceptedWithoutResponse
            ? null
            : data.friendlyErrorMessage(error);
      });
      if (reconciledErrorSession case final session?) {
        data.onChanged(session);
      }
      // mutation 的响应可能丢失，但 Gateway 已经进入 starting/running。
      // 失败边界只对账当前 session，并等待旧的全量刷新结束，避免旧快照覆盖新状态。
      await reconcileAfterSubmissionFailure();
    } finally {
      if (mounted) {
        change(() {
          submittingPrompt = false;
        });
      }

      if (mounted) {
        live.syncLiveRefreshState();
        data.syncTurnElapsedTimer();
        unawaited(data.syncWakelockState());
      }
    }
  }

  Future<bool> interruptCurrentTurn() async {
    if (!mounted ||
        interruptingTurn ||
        submittingPrompt ||
        interruptRequested ||
        !canInterrupt()) {
      return false;
    }

    data.awaitingFirstReplyHaptic = false;
    final requestedTurnId = data.session.activeTurnId;
    final interruptMessage = ChatMessageModel(
      id: 'interrupt-${DateTime.now().microsecondsSinceEpoch}',
      type: 'system',
      text: AppText.current('正在终止当前轮次...\n已发送中断请求，请等待当前 turn 结束。'),
      timestamp: DateTime.now().toIso8601String(),
      isComplete: false,
    );
    data.conversationStore.appendOptimisticMessage(interruptMessage);
    change(() {
      interruptingTurn = true;
      interruptRequestedTurnId = requestedTurnId;
      data.errorMessage = null;
    });
    data.onInteraction();
    data.handleMessageListUpdated(forceScrollToBottom: true);
    live.syncLiveRefreshState(forceStart: !live.socketConnected);
    unawaited(data.syncWakelockState());

    try {
      final updatedSession = await data.gatewayApi.interruptSession(
        data.config,
        sessionId: data.initialSession.id,
      );
      if (!mounted) {
        return false;
      }

      final nextSession = reconcileRemoteSessionSnapshot(
        data.session,
        updatedSession,
      );
      change(() {
        syncInterruptRequestState(nextSession);
        data.session = nextSession;
        data.pending.inputRequestController.updateSessionStatus(
          data.session.status,
        );
      });
      data.onChanged(nextSession);
      data.syncTurnElapsedTimer();
      live.syncLiveRefreshState(forceStart: !live.socketConnected);
      unawaited(data.syncWakelockState());
      return true;
    } catch (error) {
      if (!mounted) {
        return false;
      }

      final message = data.friendlyErrorMessage(error);
      final reconciledTerminal = await reconcileAfterInterruptFailure();
      if (!mounted) {
        return false;
      }
      change(() {
        interruptRequestedTurnId = null;
        data.errorMessage = reconciledTerminal ? null : message;
      });
      return reconciledTerminal;
    } finally {
      if (mounted) {
        change(() {
          interruptingTurn = false;
        });
      }

      if (mounted) {
        data.syncTurnElapsedTimer();
        unawaited(data.syncWakelockState());
      }
    }
  }

  bool _isNewSessionCommand(String prompt) {
    return prompt == '/new' || prompt.startsWith('/new ');
  }

  Future<void> createSessionFromSlashCommand(String prompt) async {
    if (!mounted || submittingPrompt || interruptingTurn) return;
    final nextPrompt = prompt.length > 4 ? prompt.substring(4).trim() : null;
    if (data.attachments.pendingAttachments.isNotEmpty ||
        data.attachments.pendingWorkspaceFileRefs.isNotEmpty) {
      change(() {
        data.errorMessage = AppText.current('/new 暂不支持携带附件或引用文件，请先移除后再新建会话。');
      });
      return;
    }

    if (forking()) {
      return;
    }

    change(() {
      creatingSessionFromSlash = true;
      submittingPrompt = true;
      data.errorMessage = null;
    });

    try {
      final session = await data.gatewayApi.forkSession(
        data.config,
        sessionId: data.session.id,
        prompt: nextPrompt,
        model: data.session.modelOverride,
        reasoningEffort: data.session.reasoningEffort,
        serviceTier: data.session.serviceTier,
        permissionMode: data.runtime.permissionModeForRequest,
      );

      if (!mounted) return;
      if (readPrompt().trim() == prompt) clearPrompt();
      await openSession(session);
    } catch (error) {
      if (!mounted) {
        return;
      }

      final message = error.toString().replaceFirst('Exception: ', '');
      change(() {
        data.errorMessage = message;
      });
      showError(message);
    } finally {
      if (mounted) {
        change(() {
          creatingSessionFromSlash = false;
          submittingPrompt = false;
        });
      }
    }
  }
}
