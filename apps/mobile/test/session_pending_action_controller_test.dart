import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_pending_action_controller.dart';
import 'dart:async';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/models/approval_request.dart';
import 'package:remote_vibecoding_mobile/models/input_request.dart';
import 'package:remote_vibecoding_mobile/services/input_request_interaction_controller.dart';

const config = AuthConfig(
  baseUrl: 'https://test.invalid',
  username: 'test',
  token: '',
);

class _Api extends GatewayApi {
  final input = Completer<InputRequestModel>();
  final approval = Completer<ApprovalRequestModel>();
  int inputs = 0, approvals = 0;
  @override
  Future<InputRequestModel> resolveInputRequest(
    AuthConfig config, {
    required String sessionId,
    required String requestId,
    required Map<String, List<String>> answers,
    String? submissionId,
    List<String> skippedQuestionIds = const [],
    bool continueAfterTurn = false,
    bool cancel = false,
  }) {
    inputs++;
    return input.future;
  }

  @override
  Future<ApprovalRequestModel> resolveApproval(
    AuthConfig config, {
    required String sessionId,
    required String approvalId,
    required String decision,
    String? note,
  }) {
    approvals++;
    return approval.future;
  }
}

void main() {
  test('重复审批和输入共用正在提交的请求，完成后只清一次通知', () async {
    final api = _Api();
    final c = SessionPendingActionController(
      api,
      config,
      's',
      onError: (_) {},
      onInteraction: () {},
      scheduleLiveRefreshNow: () {},
      closePendingSheetIfOpen: () {},
      refreshLiveState: () async {},
    );
    addTearDown(c.dispose);
    final data = {'id': 'a', 'sessionId': 's', 'status': 'pending'};
    final a = ApprovalRequestModel.fromJson(data);
    final i = InputRequestModel.fromJson(data);
    c.syncFromSnapshot([a], [i]);
    expect(c.hasPendingActions, isTrue);
    expect(c.hasBlockingActions, isTrue);
    final first = c.resolveApproval(a, a.allowedDecisions.first);
    await c.resolveApproval(a, a.allowedDecisions.first);
    expect(c.resolvingApprovalIds, {'a'});
    expect(api.approvals, 1);
    api.approval.complete(
      ApprovalRequestModel.fromJson({...data, 'status': 'approved'}),
    );
    await first;
    const answers = InputAnswerSubmission({}, [], 'key');
    final submitted = c.resolveInputRequest(i, answers);
    expect(c.resolveInputRequest(i, answers), same(submitted));
    expect(api.inputs, 1);
    expect(c.resolvingInputIds, {'a'});
    api.input.complete(
      InputRequestModel.fromJson({...data, 'status': 'answered'}),
    );
    await submitted;
    expect(c.resolvingInputIds, isEmpty);
    expect(c.resolvingApprovalIds, isEmpty);
    expect(c.shouldDismiss([], []), isTrue);
    expect(c.shouldDismiss([], []), isFalse);
  });
}
