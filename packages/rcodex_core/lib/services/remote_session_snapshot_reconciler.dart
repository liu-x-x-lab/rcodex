import 'package:rcodex_protocol/models/remote_session.dart';

const _terminalSessionStatuses = {'completed', 'failed', 'cancelled'};
const _activeSessionStatuses = {'starting', 'running', 'waiting-approval'};

RemoteSessionModel reconcileRemoteSessionSnapshot(
  RemoteSessionModel? current,
  RemoteSessionModel incoming,
) {
  if (current == null || current.id != incoming.id) {
    return incoming;
  }

  final currentUpdatedAt = DateTime.tryParse(current.lastUpdatedAt);
  final incomingUpdatedAt = DateTime.tryParse(incoming.lastUpdatedAt);
  if (currentUpdatedAt != null &&
      incomingUpdatedAt != null &&
      incomingUpdatedAt.isBefore(currentUpdatedAt)) {
    return current;
  }

  if (_terminalSessionStatuses.contains(current.status) &&
      _activeSessionStatuses.contains(incoming.status) &&
      !_isClearlyNewTurn(current, incoming)) {
    // 终态会清除 activeTurnId，旧运行态响应晚到时不能仅凭非空 turn
    // 判定为新一轮；必须由新的开始时间或不同的已知 turn 证明。
    return current;
  }

  return incoming;
}

bool _isClearlyNewTurn(
  RemoteSessionModel current,
  RemoteSessionModel incoming,
) {
  final incomingTurnId = incoming.activeTurnId?.trim() ?? '';
  if (incomingTurnId.isEmpty) {
    return false;
  }

  final currentTurnId = current.activeTurnId?.trim() ?? '';
  if (currentTurnId.isNotEmpty && currentTurnId != incomingTurnId) {
    return true;
  }

  final incomingStartedAt = DateTime.tryParse(incoming.lastTurnStartedAt ?? '');
  final currentFinishedAt = DateTime.tryParse(
    current.lastTurnFinishedAt ?? current.finishedAt ?? '',
  );
  if (incomingStartedAt != null && currentFinishedAt != null) {
    return !incomingStartedAt.isBefore(currentFinishedAt);
  }

  return false;
}
