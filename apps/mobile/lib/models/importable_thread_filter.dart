import 'importable_thread.dart';

/// 只处理已加载的历史；筛选结果的数量不冒充来源全部历史的数量。
List<ImportableThreadGroupModel> filterImportableThreadGroups(
  List<ImportableThreadGroupModel> groups, {
  String query = '',
  String? provider,
}) {
  final normalized = query.trim().toLowerCase();
  if (normalized.isEmpty && provider == null) return groups;
  final result = <ImportableThreadGroupModel>[];
  for (final group in groups) {
    final pathMatches = group.workspacePath.toLowerCase().contains(normalized);
    final threads = group.threads
        .where((thread) {
          if (provider != null && thread.provider != provider) return false;
          return normalized.isEmpty ||
              pathMatches ||
              '${thread.title} ${thread.preview} ${thread.providerLabel} '
                      '${thread.workspacePath}'
                  .toLowerCase()
                  .contains(normalized);
        })
        .toList(growable: false);
    if (threads.isEmpty) continue;
    result.add(
      ImportableThreadGroupModel(
        workspacePath: group.workspacePath,
        updatedAt: group.updatedAt,
        totalCount: threads.length,
        truncated: false,
        threads: threads,
      ),
    );
  }
  return result;
}

List<String> importableThreadFilterProviders(
  List<ImportableThreadGroupModel> groups,
  List<ImportableThreadSourceModel> sources,
) {
  final available = {
    for (final source in sources)
      if (source.enabled && source.supported) source.provider,
    // 旧 Gateway 没有来源状态时，实际历史仍可用；按已知导入来源固定顺序展示。
    for (final group in groups)
      for (final thread in group.threads) thread.provider,
  };
  return [
    'codex',
    'claude-code',
    'antigravity',
    'deepseek-harness',
    'pi-agent',
  ].where(available.contains).toList(growable: false);
}
