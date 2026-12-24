/// OpenViking 记忆中心与系统组件状态数据模型（对应 /memory/v2/* 与 /console-api/system/components）。
class MemoryProjectFacetModel {
  const MemoryProjectFacetModel({
    required this.projectId,
    required this.name,
    this.canonicalRepoRoot = '',
    this.activeCount = 0,
    this.staleCount = 0,
  });

  final String projectId;
  final String name;
  final String canonicalRepoRoot;
  final int activeCount;
  final int staleCount;

  factory MemoryProjectFacetModel.fromJson(Map<String, dynamic> json) {
    return MemoryProjectFacetModel(
      projectId: json['projectId']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      canonicalRepoRoot: json['canonicalRepoRoot']?.toString() ?? '',
      activeCount: (json['activeCount'] as num?)?.toInt() ?? 0,
      staleCount: (json['staleCount'] as num?)?.toInt() ?? 0,
    );
  }
}

class MemoryCountsModel {
  const MemoryCountsModel({
    this.active = 0,
    this.pinned = 0,
    this.pendingApprovals = 0,
    this.stale = 0,
    this.conflicts = 0,
    this.trash = 0,
    this.totalHits = 0,
    this.totalReads = 0,
  });

  final int active;
  final int pinned;
  final int pendingApprovals;
  final int stale;
  final int conflicts;
  final int trash;
  final int totalHits;
  final int totalReads;

  factory MemoryCountsModel.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const MemoryCountsModel();
    return MemoryCountsModel(
      active: (json['active'] as num?)?.toInt() ?? 0,
      pinned: (json['pinned'] as num?)?.toInt() ?? 0,
      pendingApprovals: (json['pendingApprovals'] as num?)?.toInt() ?? 0,
      stale: (json['stale'] as num?)?.toInt() ?? 0,
      conflicts: (json['conflicts'] as num?)?.toInt() ?? 0,
      trash: (json['trash'] as num?)?.toInt() ?? 0,
      totalHits: (json['totalHits'] as num?)?.toInt() ?? 0,
      totalReads: (json['totalReads'] as num?)?.toInt() ?? 0,
    );
  }
}

class MemoryGovernanceStatusModel {
  const MemoryGovernanceStatusModel({
    required this.mode,
    required this.health,
    this.engineVersion,
    this.circuitState = 'closed',
    this.counts = const MemoryCountsModel(),
    this.projects = const [],
  });

  final String mode;
  final String health;
  final String? engineVersion;
  final String circuitState;
  final MemoryCountsModel counts;
  final List<MemoryProjectFacetModel> projects;

  bool get isDisabled => mode == 'disabled' || health == 'disabled';

  factory MemoryGovernanceStatusModel.fromJson(Map<String, dynamic> json) {
    final facets = json['facets'];
    final rawProjects = facets is Map ? facets['projects'] : null;
    return MemoryGovernanceStatusModel(
      mode: json['mode']?.toString() ?? 'disabled',
      health: json['health']?.toString() ?? 'disabled',
      engineVersion: json['engineVersion']?.toString(),
      circuitState: json['circuitState']?.toString() ?? 'closed',
      counts: MemoryCountsModel.fromJson(
        json['counts'] is Map
            ? (json['counts'] as Map).cast<String, dynamic>()
            : null,
      ),
      projects: rawProjects is List
          ? rawProjects
                .whereType<Map>()
                .map(
                  (e) => MemoryProjectFacetModel.fromJson(
                    e.cast<String, dynamic>(),
                  ),
                )
                .where((p) => p.projectId.isNotEmpty)
                .toList(growable: false)
          : const [],
    );
  }
}

class MemoryEntrySummaryModel {
  const MemoryEntrySummaryModel({
    required this.id,
    required this.uri,
    required this.version,
    required this.title,
    required this.scope,
    required this.kind,
    required this.tier,
    required this.status,
    required this.pinned,
    required this.abstractText,
    this.relatedPaths = const [],
    this.projectId,
    this.groupId,
    this.botId,
    this.hitCount = 0,
    this.readCount = 0,
    this.staleReason,
    this.updatedAt = '',
  });

  final String id;
  final String uri;
  final int version;
  final String title;
  final String scope;
  final String kind;
  final String tier;
  final String status;
  final bool pinned;
  final String abstractText;
  final List<String> relatedPaths;
  final String? projectId;
  final String? groupId;
  final String? botId;
  final int hitCount;
  final int readCount;
  final String? staleReason;
  final String updatedAt;

  bool get isStale => status == 'stale';

  String get scopeLabel => switch (scope) {
    'project' => '项目记忆',
    'group' => '协作群',
    'bot_project' => '助手项目',
    'bot_global' => '助手全局',
    'user' => '个人偏好',
    _ => scope,
  };

  factory MemoryEntrySummaryModel.fromJson(Map<String, dynamic> json) {
    final rawPaths = json['relatedPaths'];
    return MemoryEntrySummaryModel(
      id: json['id']?.toString() ?? '',
      uri: json['uri']?.toString() ?? '',
      version: (json['version'] as num?)?.toInt() ?? 1,
      title: json['title']?.toString() ?? '',
      scope: json['scope']?.toString() ?? 'project',
      kind: json['kind']?.toString() ?? 'experience',
      tier: json['tier']?.toString() ?? 'L2_EXPERIENCE',
      status: json['status']?.toString() ?? 'active',
      pinned: json['pinned'] == true,
      abstractText: json['abstract']?.toString() ?? '',
      relatedPaths: rawPaths is List
          ? rawPaths.map((e) => e.toString()).toList(growable: false)
          : const [],
      projectId: json['projectId']?.toString(),
      groupId: json['groupId']?.toString(),
      botId: json['botId']?.toString(),
      hitCount: (json['hitCount'] as num?)?.toInt() ?? 0,
      readCount: (json['readCount'] as num?)?.toInt() ?? 0,
      staleReason: json['staleReason']?.toString(),
      updatedAt: json['updatedAt']?.toString() ?? '',
    );
  }
}

class MemoryEntryListPageModel {
  const MemoryEntryListPageModel({
    required this.items,
    this.nextCursor,
    this.totalEstimate = 0,
    this.effectiveSearchMode = 'keyword',
    this.degradedReason,
  });

  final List<MemoryEntrySummaryModel> items;
  final String? nextCursor;
  final int totalEstimate;
  final String effectiveSearchMode;
  final String? degradedReason;

  bool get hasMore => nextCursor != null && nextCursor!.trim().isNotEmpty;

  factory MemoryEntryListPageModel.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'];
    final cursor = json['nextCursor']?.toString().trim();
    return MemoryEntryListPageModel(
      items: rawItems is List
          ? rawItems
                .whereType<Map>()
                .map(
                  (e) => MemoryEntrySummaryModel.fromJson(
                    e.cast<String, dynamic>(),
                  ),
                )
                .toList(growable: false)
          : const [],
      nextCursor: cursor == null || cursor.isEmpty ? null : cursor,
      totalEstimate: (json['totalEstimate'] as num?)?.toInt() ?? 0,
      effectiveSearchMode: json['effectiveSearchMode']?.toString() ?? 'keyword',
      degradedReason: json['degradedReason']?.toString(),
    );
  }
}

class MemoryEntryContentModel {
  const MemoryEntryContentModel({
    required this.id,
    required this.uri,
    required this.version,
    required this.level,
    required this.content,
    this.truncated = false,
    this.source = 'openviking',
  });

  final String id;
  final String uri;
  final int version;
  final String level;
  final String content;
  final bool truncated;
  final String source;

  factory MemoryEntryContentModel.fromJson(Map<String, dynamic> json) {
    return MemoryEntryContentModel(
      id: json['id']?.toString() ?? '',
      uri: json['uri']?.toString() ?? '',
      version: (json['version'] as num?)?.toInt() ?? 1,
      level: json['level']?.toString() ?? 'full',
      content: json['content']?.toString() ?? '',
      truncated: json['truncated'] == true,
      source: json['source']?.toString() ?? 'openviking',
    );
  }
}

class OpenVikingComponentSnapshotModel {
  const OpenVikingComponentSnapshotModel({
    required this.enabled,
    required this.baseUrl,
    required this.hasApiKey,
    this.status = 'disabled',
    this.circuitState = 'closed',
    this.version,
    this.lastError,
    this.lastCheckedAt,
  });

  final bool enabled;
  final String baseUrl;
  final bool hasApiKey;
  final String status;
  final String circuitState;
  final String? version;
  final String? lastError;
  final String? lastCheckedAt;

  bool get isHealthy => enabled && status == 'healthy';

  factory OpenVikingComponentSnapshotModel.fromJson(Map<String, dynamic> json) {
    final config = json['config'] is Map
        ? (json['config'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final runtime = json['runtime'] is Map
        ? (json['runtime'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    return OpenVikingComponentSnapshotModel(
      enabled: config['enabled'] == true,
      baseUrl: config['baseUrl']?.toString() ?? '',
      hasApiKey: config['hasApiKey'] == true,
      status: runtime['status']?.toString() ?? 'disabled',
      circuitState: runtime['circuitState']?.toString() ?? 'closed',
      version: runtime['version']?.toString(),
      lastError: runtime['lastError']?.toString(),
      lastCheckedAt: runtime['lastCheckedAt']?.toString(),
    );
  }
}

class OpenVikingTestResultModel {
  const OpenVikingTestResultModel({
    required this.ok,
    required this.healthy,
    required this.latencyMs,
    this.version,
    this.code,
    required this.message,
  });

  final bool ok;
  final bool healthy;
  final int latencyMs;
  final String? version;
  final String? code;
  final String message;

  factory OpenVikingTestResultModel.fromJson(Map<String, dynamic> json) {
    return OpenVikingTestResultModel(
      ok: json['ok'] == true,
      healthy: json['healthy'] == true,
      latencyMs: (json['latencyMs'] as num?)?.toInt() ?? 0,
      version: json['version']?.toString(),
      code: json['code']?.toString(),
      message: json['message']?.toString() ?? '',
    );
  }
}
