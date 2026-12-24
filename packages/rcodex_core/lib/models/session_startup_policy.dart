import 'package:rcodex_protocol/models/remote_session.dart';

const sessionAutoRestoreWindow = Duration(hours: 2);

String? resolveStartupSelectedSessionId({
  required List<RemoteSessionModel> sessions,
  String? currentSelectedSessionId,
  String? cachedSelectedSessionId,
  DateTime? lastInteractionAt,
  DateTime? now,
  Duration restoreWindow = sessionAutoRestoreWindow,
}) {
  final visibleSessions = sessions
      .where((session) => !session.isHidden)
      .toList(growable: false);
  if (visibleSessions.isEmpty) {
    return null;
  }

  // 用户刚点选或导入会话后，列表刷新不应被其他可继续会话抢走选中态。
  if (currentSelectedSessionId != null &&
      visibleSessions.any(
        (session) => session.id == currentSelectedSessionId,
      )) {
    return currentSelectedSessionId;
  }

  final referenceNow = now ?? DateTime.now();
  final canRestoreCachedSelection = _isWithinRestoreWindow(
    lastInteractionAt: lastInteractionAt,
    now: referenceNow,
    restoreWindow: restoreWindow,
  );
  if (canRestoreCachedSelection &&
      cachedSelectedSessionId != null &&
      visibleSessions.any((session) => session.id == cachedSelectedSessionId)) {
    return cachedSelectedSessionId;
  }

  for (final session in visibleSessions) {
    if (_shouldForceRestore(session)) {
      return session.id;
    }
  }

  // 普通历史会话只在短时间内恢复，避免长时间离开后再次打开仍停留在旧任务。
  if (!canRestoreCachedSelection) {
    return null;
  }

  return visibleSessions.first.id;
}

bool _shouldForceRestore(RemoteSessionModel session) {
  return session.status == 'waiting-approval' ||
      session.status == 'running' ||
      session.status == 'starting' ||
      session.isResumable;
}

bool _isWithinRestoreWindow({
  required DateTime? lastInteractionAt,
  required DateTime now,
  required Duration restoreWindow,
}) {
  if (lastInteractionAt == null) {
    return false;
  }

  final elapsed = now.difference(lastInteractionAt);
  return elapsed <= restoreWindow;
}
