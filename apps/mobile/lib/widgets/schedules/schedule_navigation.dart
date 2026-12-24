import 'package:flutter/material.dart';
import '../../models/session_open_request.dart';
import '../../di/app_scope.dart';
import '../../features/schedules/state/schedule_access.dart';

void openScheduledSession(
  BuildContext context,
  ScheduleRepository repository,
  String sessionId,
) {
  // 返回 AppShell 后再发事件，避免执行会话仍被设置/详情页覆盖。
  final requests = AppScope.read(context).sessionOpenRequest;
  Navigator.of(context).popUntil((route) => route.isFirst);
  requests.openSession(
    SessionOpenRequest(
      namespaceId: repository.namespaceId,
      sessionId: sessionId,
    ),
  );
}
