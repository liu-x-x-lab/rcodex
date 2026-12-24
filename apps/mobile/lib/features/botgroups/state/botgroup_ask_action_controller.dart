import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../models/botgroup.dart';
import 'botgroup_conversation.dart';
import '../../../models/input_request.dart';
import '../../../models/auth_config.dart';
import '../../../services/gateway_api.dart';
import '../../../services/input_request_interaction_controller.dart';
import '../../../l10n/app_text.dart';
import '../../../l10n/domains/bot_memory_text.dart';
import 'botgroup_ask_user_state.dart';

class BotGroupAskActionController extends ChangeNotifier {
  BotGroupAskActionController({
    required this.chat,
    required this.api,
    required this.config,
    required this.reply,
    required this.dismiss,
    required this.interrupt,
    required this.approve,
    required this.validApproval,
    required this.validInput,
    required this.stopHaptic,
    required this.notice,
    required this.errorToast,
    required this.sync,
    required this.scroll,
    required this.saveCache,
  });
  final BotGroupConversation chat;
  final GatewayApi api;
  final AuthConfig config;
  final Future<BotGroupSendResult> Function(String, int?, String?) reply;
  final Future<BotGroupDismissAskResult> Function(int) dismiss;
  final Future<void> Function(String?) interrupt;
  final Future<void> Function(String, String, String) approve;
  final bool Function(String, String) validApproval;
  final bool Function(InputRequestModel) validInput;
  final VoidCallback stopHaptic;
  final ValueChanged<String> notice;
  final ValueChanged<String> errorToast;
  final Future<void> Function() sync;
  final VoidCallback scroll;
  final VoidCallback saveCache;

  bool _disposed = false;
  bool get _active => !_disposed && chat.isCurrent();
  void _change(VoidCallback update) {
    if (!_active) return;
    update();
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    inputRequestController.dispose();
    super.dispose();
  }

  final InputRequestInteractionController inputRequestController =
      InputRequestInteractionController();
  bool sendingUnscopedAsk = false;
  final Set<int> sendingAskSeqs = <int>{};
  final Set<int> dismissingAskSeqs = <int>{};

  void focus(int seq) => _change(() => chat.focusedPendingAskSeq = seq);
  final _approvals = <(String, String)>{};
  final _inputs = <(String, String)>{};
  final _interrupting = <String?>{};
  void applyAskReceipt(BotGroupSendResult result, {int? targetSeq}) =>
      chat.applyAskReceipt(result, targetSeq: targetSeq);
  Future<InputRequestModel> resolveGroupInputRequest(
    InputRequestModel request,
    InputAnswerSubmission answers,
  ) async {
    final key = (request.sessionId, request.id);
    if (!_active || !validInput(request) || !_inputs.add(key)) {
      throw Exception(AppText.current('该事项已失效'));
    }
    try {
      final updated = await api.resolveBotGroupInput(
        config,
        chat.group.id,
        request.id,
        answers: answers.answers,
        submissionId: answers.submissionId,
        skippedQuestionIds: answers.skippedQuestionIds,
        continueAfterTurn: request.canContinue,
        cancel: answers.cancel,
      );
      if (!_active) return updated;
      inputRequestController.updateRequests([updated]);
      _change(() {});
      unawaited(sync());
      return updated;
    } catch (_) {
      if (_active) unawaited(sync());
      rethrow;
    } finally {
      _inputs.remove(key);
    }
  }

  Future<bool> sendAskReply(
    String replyText, {
    int? askSeq,
    String? askId,
  }) async {
    final trimmed = replyText.trim();
    if (!_active || trimmed.isEmpty) return false;
    if (askSeq != null) {
      if (sendingAskSeqs.contains(askSeq) ||
          dismissingAskSeqs.contains(askSeq)) {
        return false;
      }
      _change(() => sendingAskSeqs.add(askSeq));
    } else {
      if (sendingUnscopedAsk) return false;
      _change(() => sendingUnscopedAsk = true);
    }
    try {
      final sendRes = await reply(trimmed, askSeq, askId);
      if (!_active) return false;
      if (sendRes.alreadyResolved) {
        notice('该拍板已处理');
        _change(() {
          if (askSeq != null) {
            chat.messages = chat.messages
                .map(
                  (m) => m.seq == askSeq
                      ? m.copyWithAskSettlement(
                          askUserStatus:
                              sendRes.askStatus ??
                              BotGroupAskUserStatus.resolved,
                          askResolvedBySeq: sendRes.resolvedBySeq,
                        )
                      : m,
                )
                .toList(growable: false);
          }
          applyAskReceipt(sendRes, targetSeq: askSeq);
        });
        saveCache();
        return true;
      }
      _change(() {
        if (askSeq != null) {
          chat.messages = chat.messages
              .map(
                (m) => m.seq == askSeq
                    ? m.copyWithAskSettlement(
                        askUserStatus: BotGroupAskUserStatus.resolved,
                        askResolvedBySeq: sendRes.userMessage?.seq,
                        askResolvedReply: trimmed,
                        askResolvedAt: DateTime.now().toUtc().toIso8601String(),
                      )
                    : m,
              )
              .toList(growable: false);
        }
        chat.append(sendRes.userMessage);
        applyAskReceipt(sendRes, targetSeq: askSeq);
      });
      saveCache();
      await sync();
      if (_active) scroll();
      return true;
    } catch (error) {
      if (_active) {
        errorToast(error.toString().replaceFirst('Exception: ', ''));
      }
      return false;
    } finally {
      if (_active) {
        _change(() {
          if (askSeq != null) {
            sendingAskSeqs.remove(askSeq);
          } else {
            sendingUnscopedAsk = false;
          }
        });
      }
    }
  }

  Future<bool> dismissAsk(int askSeq) async {
    if (!_active ||
        dismissingAskSeqs.contains(askSeq) ||
        sendingAskSeqs.contains(askSeq)) {
      return false;
    }
    _change(() => dismissingAskSeqs.add(askSeq));
    try {
      final res = await dismiss(askSeq);
      if (!_active) return false;
      _change(() {
        chat.messages = chat.messages
            .map(
              (m) => m.seq == askSeq
                  ? m.copyWithAskSettlement(
                      askUserStatus: res.askUserStatus,
                      askResolvedAt:
                          res.askResolvedAt ??
                          DateTime.now().toUtc().toIso8601String(),
                      askDismissReason: 'user_dismissed',
                    )
                  : m,
            )
            .toList(growable: false);
        chat.group = chat.group.copyWithStats(
          chat.group.stats.copyWith(
            pendingAsk: res.pendingAsk,
            pendingAskCount: res.pendingAskCount,
            pendingAskQuestion: res.pendingAskQuestion,
            clearPendingAskQuestion: res.pendingAskQuestion == null,
            pendingAsks: res.pendingAsks,
            hasPendingAsksField: true,
          ),
        );
        chat.focusedPendingAskSeq = resolveNextFocusedPendingAskSeq(
          items: chat.resolvePendingAsks(),
          currentFocusedSeq: chat.focusedPendingAskSeq,
        );
      });
      saveCache();
      return true;
    } catch (error) {
      if (_active) {
        errorToast(error.toString().replaceFirst('Exception: ', ''));
      }
      return false;
    } finally {
      if (_active) {
        _change(() => dismissingAskSeqs.remove(askSeq));
      }
    }
  }

  Future<void> interruptCollaboration({String? botId}) async {
    if (!_active || !_interrupting.add(botId)) return;
    stopHaptic();
    try {
      await interrupt(botId);
      if (!_active) return;
      String targetLabel = AppText.current('全部协作');
      if (botId != null && botId.isNotEmpty) {
        for (final m in chat.group.members) {
          if (m.botId == botId) {
            targetLabel = m.displayName;
            break;
          }
        }
      }
      notice(BotMemoryText.botGroupInterrupted(targetLabel));
      await sync();
    } catch (error) {
      if (!_active) return;
      errorToast(error.toString().replaceFirst('Exception: ', ''));
    } finally {
      _interrupting.remove(botId);
    }
  }

  Future<void> resolveLiveApproval(
    String sessionId,
    String approvalId,
    String decision,
  ) async {
    final key = (sessionId, approvalId);
    if (!_active ||
        !validApproval(sessionId, approvalId) ||
        !_approvals.add(key)) {
      throw Exception(AppText.current('该事项已失效'));
    }
    try {
      await approve(sessionId, approvalId, decision);
      if (_active) await sync();
    } finally {
      _approvals.remove(key);
    }
  }
}
