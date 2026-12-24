import '../l10n/app_text.dart';
import '../l10n/domains/session_text.dart';
import '../models/approval_request.dart';

class ForegroundApprovalAlertService {
  ForegroundApprovalAlertService();

  final Set<String> _alertedApprovalIds = <String>{};
  final Map<String, String> _approvalSessionIds = <String, String>{};

  // 仅在审批仍处于待处理状态且此前没有提醒过时，才允许触发一次前台提示。
  bool shouldAlert(ApprovalRequestModel approval) {
    if (!approval.isPending) {
      return false;
    }

    return !_alertedApprovalIds.contains(approval.id);
  }

  void markAlerted(String approvalId, {String? sessionId}) {
    if (approvalId.trim().isEmpty) {
      return;
    }

    _alertedApprovalIds.add(approvalId);
    final normalizedSessionId = sessionId?.trim();
    if (normalizedSessionId != null && normalizedSessionId.isNotEmpty) {
      _approvalSessionIds[approvalId] = normalizedSessionId;
    }
  }

  bool hasAlert(String sessionId, String approvalId) =>
      _approvalSessionIds[approvalId] == sessionId;

  void clearAlert(String approvalId) {
    if (approvalId.trim().isEmpty) {
      return;
    }

    _alertedApprovalIds.remove(approvalId);
    _approvalSessionIds.remove(approvalId);
  }

  void reconcilePending({
    required String sessionId,
    required Iterable<ApprovalRequestModel> approvals,
  }) {
    final normalizedSessionId = sessionId.trim();
    if (normalizedSessionId.isEmpty) {
      return;
    }
    final pendingIds = approvals
        .where((approval) => approval.isPending)
        .map((approval) => approval.id)
        .where((id) => id.trim().isNotEmpty)
        .toSet();
    final staleIds = _approvalSessionIds.entries
        .where(
          (entry) =>
              entry.value == normalizedSessionId &&
              !pendingIds.contains(entry.key),
        )
        .map((entry) => entry.key)
        .toList(growable: false);
    for (final id in staleIds) {
      clearAlert(id);
    }
  }

  String buildMessage({
    required String sessionTitle,
    required ApprovalRequestModel approval,
  }) {
    final normalizedTitle = sessionTitle.trim().isEmpty
        ? AppText.current('当前会话')
        : sessionTitle.trim();
    final summary = approval.summary.trim();
    return SessionText.foregroundApprovalAlert(normalizedTitle, summary);
  }
}
