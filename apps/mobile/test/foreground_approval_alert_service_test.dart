import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/models/approval_request.dart';

void main() {
  group('ForegroundApprovalAlertService', () {
    test('同一个待授权事件只提醒一次，resolve 后可清理', () {
      final service = ServiceRegistry.foregroundApprovalAlert;
      const approval = ApprovalRequestModel(
        id: 'approval-1',
        sessionId: 'session-1',
        status: 'pending',
        summary: '执行写文件操作',
        reason: '需要确认写入目标文件',
        createdAt: '2026-05-20T10:00:00Z',
      );

      service.clearAlert(approval.id);
      expect(service.shouldAlert(approval), isTrue);

      service.markAlerted(approval.id, sessionId: approval.sessionId);
      expect(service.shouldAlert(approval), isFalse);

      service.clearAlert(approval.id);
      expect(service.shouldAlert(approval), isTrue);
    });

    test('服务端待授权列表为空时清理旧提醒去重状态', () {
      final service = ServiceRegistry.foregroundApprovalAlert;
      const approval = ApprovalRequestModel(
        id: 'approval-reconcile-1',
        sessionId: 'session-reconcile-1',
        status: 'pending',
        summary: '执行命令',
        reason: '需要确认',
        createdAt: '2026-08-12T10:00:00Z',
      );

      service.clearAlert(approval.id);
      service.markAlerted(approval.id, sessionId: approval.sessionId);
      service.reconcilePending(
        sessionId: approval.sessionId,
        approvals: const [],
      );

      expect(service.shouldAlert(approval), isTrue);
      service.clearAlert(approval.id);
    });

    test('单个会话对账不会清理其他会话的提醒状态', () {
      final service = ServiceRegistry.foregroundApprovalAlert;
      const first = ApprovalRequestModel(
        id: 'approval-space-a',
        sessionId: 'session-a',
        status: 'pending',
        summary: 'A',
        reason: '',
        createdAt: '2026-08-12T10:00:00Z',
      );
      const second = ApprovalRequestModel(
        id: 'approval-space-b',
        sessionId: 'session-b',
        status: 'pending',
        summary: 'B',
        reason: '',
        createdAt: '2026-08-12T10:00:00Z',
      );
      service.clearAlert(first.id);
      service.clearAlert(second.id);
      service.markAlerted(first.id, sessionId: first.sessionId);
      service.markAlerted(second.id, sessionId: second.sessionId);

      service.reconcilePending(sessionId: first.sessionId, approvals: const []);

      expect(service.shouldAlert(first), isTrue);
      expect(service.shouldAlert(second), isFalse);
      service.clearAlert(first.id);
      service.clearAlert(second.id);
    });
  });
}
