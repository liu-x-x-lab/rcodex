const int kMaxImportableThreads = 1000;

String importableThreadProviderLabel(String provider) => switch (provider) {
  'codex' => 'Codex',
  'claude-code' => 'Claude Code',
  'antigravity' => 'Antigravity CLI',
  'deepseek-harness' => 'DeepSeek Harness',
  'pi-agent' => 'PI Agent',
  _ => 'AI',
};

class ImportableThreadModel {
  const ImportableThreadModel({
    required this.id,
    required this.provider,
    required this.title,
    required this.preview,
    required this.workspacePath,
    required this.createdAt,
    required this.updatedAt,
    required this.hasReplayableHistory,
  });

  final String id;
  final String provider;
  final String title;
  final String preview;
  final String workspacePath;
  final String createdAt;
  final String updatedAt;
  final bool hasReplayableHistory;

  factory ImportableThreadModel.fromJson(Map<String, dynamic> json) {
    return ImportableThreadModel(
      id: json['id'] as String? ?? '',
      provider: json['provider'] as String? ?? 'codex',
      title: json['title'] as String? ?? '',
      preview: json['preview'] as String? ?? '',
      workspacePath: json['workspacePath'] as String? ?? '',
      createdAt: json['createdAt'] as String? ?? '',
      updatedAt: json['updatedAt'] as String? ?? '',
      hasReplayableHistory: json['hasReplayableHistory'] as bool? ?? false,
    );
  }

  String get providerLabel => importableThreadProviderLabel(provider);
}

enum ImportableThreadSourceState {
  available,
  empty,
  unsupported,
  disabled;

  factory ImportableThreadSourceState.fromWireValue(Object? value) {
    return switch (value?.toString()) {
      'available' => ImportableThreadSourceState.available,
      'empty' => ImportableThreadSourceState.empty,
      'unsupported' => ImportableThreadSourceState.unsupported,
      _ => ImportableThreadSourceState.disabled,
    };
  }
}

class ImportableThreadSourceModel {
  const ImportableThreadSourceModel({
    required this.provider,
    required this.enabled,
    required this.supported,
    required this.status,
    required this.itemCount,
  });

  final String provider;
  final bool enabled;
  final bool supported;
  final ImportableThreadSourceState status;
  final int itemCount;

  String get providerLabel => importableThreadProviderLabel(provider);

  factory ImportableThreadSourceModel.fromJson(Map<String, dynamic> json) {
    final enabled = json['enabled'] == true;
    final supported = json['supported'] == true;
    final status = ImportableThreadSourceState.fromWireValue(json['status']);
    final valid = switch (status) {
      ImportableThreadSourceState.available ||
      ImportableThreadSourceState.empty => enabled && supported,
      ImportableThreadSourceState.unsupported => enabled && !supported,
      ImportableThreadSourceState.disabled => json['status'] == 'disabled',
    };
    if (!valid) {
      return ImportableThreadSourceModel(
        provider: json['provider']?.toString() ?? '',
        enabled: false,
        supported: false,
        status: ImportableThreadSourceState.disabled,
        itemCount: 0,
      );
    }
    final rawCount = (json['itemCount'] as num?)?.toInt() ?? 0;
    return ImportableThreadSourceModel(
      provider: json['provider']?.toString() ?? '',
      enabled: status == ImportableThreadSourceState.disabled ? false : enabled,
      supported: supported,
      status: status,
      itemCount: status == ImportableThreadSourceState.available
          ? rawCount.clamp(0, 1000000)
          : 0,
    );
  }
}

class ImportableThreadGroupModel {
  const ImportableThreadGroupModel({
    required this.workspacePath,
    required this.updatedAt,
    required this.totalCount,
    required this.truncated,
    required this.threads,
  });

  final String workspacePath;
  final String updatedAt;
  final int totalCount;
  final bool truncated;
  final List<ImportableThreadModel> threads;

  factory ImportableThreadGroupModel.fromJson(Map<String, dynamic> json) {
    final threads = ((json['threads'] as List?) ?? const [])
        .whereType<Map>()
        .take(kMaxImportableThreads)
        .map(
          (item) =>
              ImportableThreadModel.fromJson(item.cast<String, dynamic>()),
        )
        .take(10)
        .toList(growable: false);
    return ImportableThreadGroupModel(
      workspacePath: _normalizeImportableWorkspacePath(
        json['workspacePath'] as String? ?? '',
      ),
      updatedAt: json['updatedAt'] as String? ?? '',
      totalCount: (json['totalCount'] as num?)?.toInt() ?? threads.length,
      truncated: json['truncated'] as bool? ?? false,
      threads: threads,
    );
  }
}

class ImportableThreadsPayload {
  const ImportableThreadsPayload({
    required this.groups,
    required this.truncated,
    this.sources = const [],
  });

  final List<ImportableThreadGroupModel> groups;
  final bool truncated;
  final List<ImportableThreadSourceModel> sources;

  factory ImportableThreadsPayload.fromJson(Map<String, dynamic> json) {
    final sources = _parseImportableThreadSources(json['sources']);
    final rawGroups = json['groups'] as List?;
    if (rawGroups != null) {
      return ImportableThreadsPayload(
        groups: rawGroups
            .whereType<Map>()
            .map(
              (item) => ImportableThreadGroupModel.fromJson(
                item.cast<String, dynamic>(),
              ),
            )
            .take(100)
            .toList(growable: false),
        truncated: json['truncated'] as bool? ?? false,
        sources: sources,
      );
    }

    final threads = ((json['threads'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (item) =>
              ImportableThreadModel.fromJson(item.cast<String, dynamic>()),
        )
        .toList(growable: false);
    return ImportableThreadsPayload(
      groups: _groupImportableThreads(threads),
      truncated: false,
      sources: sources,
    );
  }
}

const _knownImportSourceProviders = <String>{
  'codex',
  'claude-code',
  'antigravity',
  'deepseek-harness',
  'pi-agent',
};

List<ImportableThreadSourceModel> _parseImportableThreadSources(Object? value) {
  if (value is! List) return const [];
  final result = <ImportableThreadSourceModel>[];
  final seen = <String>{};
  for (final item in value.take(16)) {
    if (item is! Map) continue;
    final json = item.cast<String, dynamic>();
    final provider = json['provider']?.toString() ?? '';
    if (!_knownImportSourceProviders.contains(provider) ||
        !seen.add(provider)) {
      continue;
    }
    result.add(ImportableThreadSourceModel.fromJson(json));
    if (result.length >= _knownImportSourceProviders.length) break;
  }
  return List.unmodifiable(result);
}

List<ImportableThreadGroupModel> _groupImportableThreads(
  List<ImportableThreadModel> threads,
) {
  final groups = <String, List<ImportableThreadModel>>{};
  for (final thread in threads) {
    final key = _normalizeImportableWorkspacePath(thread.workspacePath);
    groups.putIfAbsent(key, () => <ImportableThreadModel>[]).add(thread);
  }
  final result = groups.entries.map((entry) {
    final items = [...entry.value]
      ..sort((left, right) => right.updatedAt.compareTo(left.updatedAt));
    return ImportableThreadGroupModel(
      workspacePath: entry.key,
      updatedAt: items.isEmpty ? '' : items.first.updatedAt,
      totalCount: items.length,
      truncated: items.length > 10,
      threads: items.take(10).toList(growable: false),
    );
  }).toList();
  result.sort((left, right) => right.updatedAt.compareTo(left.updatedAt));
  return result;
}

String importableWorkspacePathDisplay(String workspacePath) {
  final normalized = _normalizeImportableWorkspacePath(workspacePath);
  if (normalized.isEmpty) {
    return '未指定目录';
  }
  return normalized;
}

String _normalizeImportableWorkspacePath(String value) {
  final normalized = value.trim();
  if (normalized == '/' || RegExp(r'^[A-Za-z]:[\\/]$').hasMatch(normalized)) {
    return normalized;
  }
  return normalized.replaceAll(RegExp(r'[\\/]+$'), '');
}
