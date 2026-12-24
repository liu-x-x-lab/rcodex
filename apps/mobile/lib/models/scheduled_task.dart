import 'dart:convert';

Map<String, dynamic> scheduleMap(Object? value) =>
    value is Map ? Map<String, dynamic>.from(value) : {};

class SchedulePage<T> {
  const SchedulePage(this.items, {required this.total, required this.offset});
  final List<T> items;
  final int total;
  final int offset;
  bool get hasMore => offset + items.length < total;
}

class ScheduledTask {
  ScheduledTask.fromJson(Map<String, dynamic> json)
    : _data = jsonDecode(jsonEncode(json)) as Map<String, dynamic>;

  final Map<String, dynamic> _data;
  String get id => _data['id']?.toString() ?? '';
  int get version => (_data['version'] as num?)?.toInt() ?? 0;
  String get name => _data['name']?.toString() ?? '';
  String get prompt => _data['prompt']?.toString() ?? '';
  String get status => _data['status']?.toString() ?? '';
  String get mode => _data['executionMode']?.toString() ?? 'assistant';
  String? get nextRunAt => _data['nextRunAt'] as String?;
  String? get lastRunStatus => _data['lastRunStatus'] as String?;
  String? get targetBotName => _data['targetBotName'] as String?;
  String? get targetGroupName => _data['targetGroupName'] as String?;
  bool get isRunning {
    final activeRun = _data['activeRun'];
    if (activeRun is! Map) return false;
    final status = activeRun['status']?.toString() ?? '';
    return status == 'running' || status == 'queued' || status == 'waiting_session';
  }
  Map<String, dynamic> get trigger => scheduleMap(_data['trigger']);

  /// 完整复制输入，只剔除服务端元数据。编辑部分字段不能重置高级设置。
  Map<String, dynamic> editableInput() {
    final copy = jsonDecode(jsonEncode(_data)) as Map<String, dynamic>;
    for (final key in const [
      'id',
      'version',
      'status',
      'consecutiveFailures',
      'nextRunAt',
      'lastRunAt',
      'lastRunStatus',
      'sourceSessionId',
      'createdBy',
      'createdAt',
      'updatedAt',
      'activeRun',
    ]) {
      copy.remove(key);
    }
    return copy;
  }
}
