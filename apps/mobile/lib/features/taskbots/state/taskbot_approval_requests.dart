import '../../../models/taskbot.dart';

// 会话与任务可能给出相同 approvalId，展示标识与接口原始标识分开。
Map<String, ({String? taskId, TaskBotPendingApproval request, String label})>
taskBotApprovalRequests(
  TaskBotPrimaryChatView? view,
  String name,
  Set<String> handled, {
  bool includeHandled = false,
}) {
  final result =
      <
        String,
        ({String? taskId, TaskBotPendingApproval request, String label})
      >{};
  void add(TaskBotPendingApproval? request, String? taskId, String label) {
    if (request == null || request.approvalId.isEmpty) return;
    final key = [
      taskId == null ? 'thread' : 'task',
      taskId ?? '',
      request.sessionId,
      request.approvalId,
    ].map(Uri.encodeComponent).join(':');
    if (includeHandled || !handled.contains(key)) {
      result[key] = (taskId: taskId, request: request, label: label);
    }
  }

  add(view?.thread.pendingApproval, null, name);
  for (final task in view?.activeTasks ?? const <TaskBotActiveTask>[]) {
    add(task.pendingApproval, task.id, task.title);
  }
  return result;
}
