import '../../computer_use/state/browser_controller.dart';
import '../../../models/gateway_event.dart';
import '../../../models/chat_message.dart';
import '../../../services/session_event_message_mapper.dart';
import '../../../services/foreground_approval_alert_service.dart';
import 'package:flutter/foundation.dart';
import '../../../models/auth_config.dart';
import '../../../models/input_request.dart';
import '../../../models/approval_request.dart';
import '../../../services/gateway_api.dart';
import '../../../services/input_request_interaction_controller.dart';
import '../../../services/session_detail_state_reducer.dart';

class SessionPendingActionController extends ChangeNotifier {
  SessionPendingActionController(
    this._gatewayApi,
    this.config,
    this.sessionId, {
    this.browser,
    required this.onError,
    required this.onInteraction,
    required this._scheduleLiveRefreshNow,
    required this._closePendingSheetIfOpen,
    required this._refreshLiveState,
  });
  final BrowserBridge? browser;
  final GatewayApi _gatewayApi;
  final AuthConfig config;
  final String sessionId;
  final ValueChanged<String?> onError;
  final VoidCallback onInteraction,
      _scheduleLiveRefreshNow,
      _closePendingSheetIfOpen;
  final Future<void> Function() _refreshLiveState;
  bool _disposed = false;
  bool get mounted => !_disposed;
  void _change(VoidCallback change) {
    if (!mounted) return;
    change();
    notifyListeners();
  }

  void _notifyPendingSheetChanged() {
    if (mounted) pendingSheetRevision.value++;
  }

  @override
  void dispose() {
    _disposed = true;
    pendingSheetRevision.dispose();
    _inputs.clear();
    _resolvingApprovalIds.clear();
    inputRequestController.dispose();
    super.dispose();
  }

  final _inputs = <String, Future<InputRequestModel>>{};
  Set<String> get resolvingInputIds => Set.unmodifiable(_inputs.keys);
  final _resolvingApprovalIds = <String>{};
  Set<String> get resolvingApprovalIds =>
      Set.unmodifiable(_resolvingApprovalIds);
  bool get submittingDecision => _resolvingApprovalIds.isNotEmpty;
  void syncFromSnapshot(
    List<ApprovalRequestModel> nextApprovals,
    List<InputRequestModel> nextInputs,
  ) {
    if (!mounted) return;
    approvals = nextApprovals;
    inputRequests = nextInputs;
    inputRequestController.updateRequests(nextInputs);
    _notifyPendingSheetChanged();
  }

  bool shouldDismiss(
    List<ApprovalRequestModel> approvals,
    List<InputRequestModel> inputRequests,
  ) {
    final hasPending =
        approvals.any((item) => item.isPending) ||
        inputRequests.any((item) => item.isPending);
    if (hasPending) {
      _notificationCleared = false;
      return false;
    }
    if (_notificationCleared) {
      return false;
    }
    _notificationCleared = true;
    return true;
  }

  List<ApprovalRequestModel> approvals = const [];
  List<InputRequestModel> inputRequests = const [];
  final inputRequestController = InputRequestInteractionController();
  bool _notificationCleared = false;
  final ValueNotifier<int> pendingSheetRevision = ValueNotifier<int>(0);
  String? pendingSheetError;
  bool get hasPendingActions =>
      approvals.any((item) => item.isPending) ||
      inputRequests.any((item) => item.isPending);

  // 异步提问保留待答入口，但不阻止插话。阻塞型 RPC 发送后须等原生确认，
  // sending/uncertain 期间仍不能把任务视为已经恢复执行。
  bool get hasBlockingActions =>
      approvals.any((item) => item.isPending) ||
      inputRequests.any(
        (item) =>
            item.isBlocking &&
            (item.isPending ||
                item.status == 'sending' ||
                item.status == 'uncertain'),
      );

  void markPending() {
    if (mounted) _notificationCleared = false;
  }

  void mergeApproval(ApprovalRequestModel approval) {
    if (!mounted) return;
    approvals = SessionDetailStateReducer.mergeApproval(approvals, approval);
    _notifyPendingSheetChanged();
    notifyListeners();
  }

  void mergeInput(InputRequestModel request) {
    if (!mounted) return;
    inputRequests = SessionDetailStateReducer.mergeInputRequest(
      inputRequests,
      request,
    );
    inputRequestController.updateRequests([request]);
    _notifyPendingSheetChanged();
    notifyListeners();
  }

  Future<void> resolveApproval(
    ApprovalRequestModel approval,
    String decision,
  ) async {
    // 弹层打开后请求可能已被其他客户端处理，提交前以最新状态再次校验。
    final current = approvals
        .where((item) => item.id == approval.id)
        .firstOrNull;
    if (!mounted ||
        submittingDecision ||
        current == null ||
        !current.canResolve(decision)) {
      return;
    }
    _change(() {
      _resolvingApprovalIds.add(approval.id);
      onError(null);
      pendingSheetError = null;
    });
    _notifyPendingSheetChanged();

    try {
      if (approval.isHumanInput && browser != null) {
        await browser!.approve(
          sessionId,
          approval.id,
          approval.itemId,
          decision,
        );
        if (!mounted) return;
        _change(
          () =>
              approvals = approvals.where((a) => a.id != approval.id).toList(),
        );
        _notifyPendingSheetChanged();
        _closePendingSheetIfOpen();
        onInteraction();
        _scheduleLiveRefreshNow();
        return;
      }
      final updatedApproval = await _gatewayApi.resolveApproval(
        config,
        sessionId: sessionId,
        approvalId: approval.id,
        decision: decision,
        note: decision,
      );
      if (!mounted) return;
      _change(() {
        approvals = SessionDetailStateReducer.mergeApproval(
          approvals,
          updatedApproval,
        );
        pendingSheetError = null;
      });
      _notifyPendingSheetChanged();
      onInteraction();
      _scheduleLiveRefreshNow();
      if (mounted &&
          !approvals.any((item) => item.isPending) &&
          !inputRequests.any((item) => item.isPending)) {
        _closePendingSheetIfOpen();
      }
    } catch (error) {
      if (!mounted) return;
      final message = error.toString().replaceFirst('Exception: ', '');
      _change(() {
        onError(message);
        pendingSheetError = message;
      });
      _notifyPendingSheetChanged();
      await _refreshLiveState();
      if (!mounted) {
        return;
      }
      final stillPending = approvals.any(
        (item) => item.id == approval.id && item.isPending,
      );
      if (!stillPending &&
          !approvals.any((item) => item.isPending) &&
          !inputRequests.any((item) => item.isPending)) {
        _closePendingSheetIfOpen();
      } else {
        _notifyPendingSheetChanged();
      }
    } finally {
      if (mounted) {
        _change(() {
          _resolvingApprovalIds.remove(approval.id);
        });
        _notifyPendingSheetChanged();
      }
    }
  }

  Future<InputRequestModel> resolveInputRequest(
    InputRequestModel request,
    InputAnswerSubmission answers,
  ) {
    if (!mounted) return Future.error(StateError('disposed'));
    return _inputs.putIfAbsent(
      request.id,
      () => _submit(request, answers).whenComplete(() {
        _inputs.remove(request.id);
      }),
    );
  }

  Future<InputRequestModel> _submit(
    InputRequestModel request,
    InputAnswerSubmission answers,
  ) async {
    try {
      final updated = await _gatewayApi.resolveInputRequest(
        config,
        sessionId: request.sessionId,
        requestId: request.id,
        answers: answers.answers,
        submissionId: answers.submissionId,
        skippedQuestionIds: answers.skippedQuestionIds,
        continueAfterTurn: request.canContinue,
        cancel: answers.cancel,
      );
      if (!mounted) return updated;
      mergeInput(updated);
      onInteraction();
      _scheduleLiveRefreshNow();
      return updated;
    } catch (_) {
      // HTTP 回包可能丢失，先校准状态；表单保留草稿及提交标识，不自动重发。
      if (mounted) _scheduleLiveRefreshNow();
      rethrow;
    }
  }

  List<ChatMessageModel> foregroundMessages(
    ForegroundApprovalAlertService service,
    ApprovalRequestModel approval,
    String timestamp,
    bool visible,
  ) {
    if (!mounted || !visible || !service.shouldAlert(approval)) return const [];
    service.markAlerted(approval.id, sessionId: approval.sessionId);

    return const SessionEventMessageMapper().applyEvent(
      currentMessages: const [],
      event: GatewayEvent(
        type: 'session-output',
        sessionId: sessionId,
        timestamp: timestamp,
        payload: {
          'eventType': 'foreground/approval-alert',
          'jsonPayload': {
            'summary': approval.summary,
            'reason': approval.reason,
          },
        },
      ),
    );
  }
}
