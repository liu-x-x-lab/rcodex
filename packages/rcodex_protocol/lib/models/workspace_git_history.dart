import 'workspace_git_status.dart';

final _gitHashPattern = RegExp(r'^(?:[a-f0-9]{40}|[a-f0-9]{64})$');
String? _historyHash(Object? value) =>
    value is String && value.length <= 64 && _gitHashPattern.hasMatch(value)
    ? value
    : null;
String? _historyCursor(Map<String, dynamic> json) =>
    json['hasMore'] == true &&
        _historyHash(json['snapshotHead']) != null &&
        json['nextCursor'] is String &&
        (json['nextCursor'] as String).isNotEmpty &&
        (json['nextCursor'] as String).length <= 1024
    ? json['nextCursor'] as String
    : null;

class WorkspaceGitHistoryPage {
  WorkspaceGitHistoryPage.fromJson(Map<String, dynamic> json)
    : isRepository = switch (json['state']) {
        'repository' => true,
        'not-repository' => false,
        _ => throw const FormatException('未知 Git 状态'),
      },
      snapshotHead = _historyHash(json['snapshotHead']),
      entries = (json['entries'] is List ? json['entries'] as List : const [])
          .whereType<Map>()
          .take(20)
          // 先验证原始hash，不能把超长输入截短成合法的SHA-256提交。
          .where((item) => _historyHash(item['hash']) != null)
          .map(
            (item) =>
                WorkspaceGitCommitModel.fromJson(item.cast<String, dynamic>()),
          )
          .toList(growable: false),
      nextCursor = _historyCursor(json),
      // 上游缺失有效分页信息时不继续请求，也不把部分数据称为全部历史。
      truncated =
          json['truncated'] == true ||
          (json['hasMore'] == true && _historyCursor(json) == null) ||
          (json['entries'] is List && (json['entries'] as List).length > 20),
      sampledAt = DateTime.tryParse(
        json['sampledAt'] is String &&
                (json['sampledAt'] as String).length <= 64
            ? json['sampledAt'] as String
            : '',
      );
  final bool isRepository;
  final String? snapshotHead;
  final List<WorkspaceGitCommitModel> entries;
  final String? nextCursor;
  final bool truncated;
  final DateTime? sampledAt;
  bool get hasMore => nextCursor != null;
}
