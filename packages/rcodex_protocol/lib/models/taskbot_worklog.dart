import 'taskbot.dart';

/// 预设拟人卡通职能头像条目（对应 GET /taskbots/preset-avatars）。
class TaskBotPresetAvatarModel {
  const TaskBotPresetAvatarModel({
    required this.id,
    required this.name,
    required this.role,
    required this.mediaUrl,
    this.mediaKind = 'image',
    this.mascot,
    this.accessory,
    this.palette,
  });

  final String id;
  final String name;
  final String role;
  final String mediaUrl;
  final String mediaKind;
  final String? mascot;
  final String? accessory;
  final String? palette;

  TaskBotAvatarConfig toAvatarConfig() => TaskBotAvatarConfig(
    mascot: mascot,
    accessory: accessory,
    palette: palette,
    mediaUrl: mediaUrl,
    mediaKind: mediaKind,
  );

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'role': role,
    'mediaUrl': mediaUrl,
    'mediaKind': mediaKind,
    if (mascot != null && mascot!.trim().isNotEmpty) 'mascot': mascot!.trim(),
    if (accessory != null && accessory!.trim().isNotEmpty)
      'accessory': accessory!.trim(),
    if (palette != null && palette!.trim().isNotEmpty)
      'palette': palette!.trim(),
  };

  factory TaskBotPresetAvatarModel.fromJson(Map<String, dynamic> json) {
    String? pickNullable(Object? value) {
      final trimmed = value?.toString().trim();
      return (trimmed != null && trimmed.isNotEmpty) ? trimmed : null;
    }

    return TaskBotPresetAvatarModel(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      role: json['role']?.toString() ?? '',
      mediaUrl: json['mediaUrl']?.toString() ?? '',
      mediaKind: json['mediaKind']?.toString() ?? 'image',
      mascot: pickNullable(json['mascot']),
      accessory: pickNullable(json['accessory']),
      palette: pickNullable(json['palette']),
    );
  }
}

/// 自定义头像上传返回结果（对应 POST /taskbots/avatar-media）。
class UploadedTaskBotAvatarMediaModel {
  const UploadedTaskBotAvatarMediaModel({
    required this.mediaUrl,
    required this.mediaKind,
    this.posterUrl,
    this.mimeType,
    this.byteSize = 0,
  });

  final String mediaUrl;
  final String mediaKind;
  final String? posterUrl;
  final String? mimeType;
  final int byteSize;

  factory UploadedTaskBotAvatarMediaModel.fromJson(Map<String, dynamic> json) {
    return UploadedTaskBotAvatarMediaModel(
      mediaUrl: json['mediaUrl']?.toString() ?? '',
      mediaKind: json['mediaKind']?.toString() ?? 'image',
      posterUrl: json['posterUrl']?.toString(),
      mimeType: json['mimeType']?.toString(),
      byteSize: (json['byteSize'] as num?)?.toInt() ?? 0,
    );
  }
}

class TaskBotActivitySummaryModel {
  const TaskBotActivitySummaryModel({
    this.lastActiveAt,
    this.lastSource,
    this.lastSourceTitle,
    this.todayDate = '',
    this.todayTotal = 0,
    this.todayFailed = 0,
    this.todayDurationMs = 0,
    this.bySource = const {},
    this.loadLevel = 'idle',
  });

  final String? lastActiveAt;
  final String? lastSource;
  final String? lastSourceTitle;
  final String todayDate;
  final int todayTotal;
  final int todayFailed;
  final int todayDurationMs;
  final Map<String, int> bySource;
  final String loadLevel;

  factory TaskBotActivitySummaryModel.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const TaskBotActivitySummaryModel();
    final rawBySource = json['bySource'];
    final parsedSources = <String, int>{};
    if (rawBySource is Map) {
      for (final entry in rawBySource.entries) {
        parsedSources[entry.key.toString()] =
            (entry.value as num?)?.toInt() ?? 0;
      }
    }
    return TaskBotActivitySummaryModel(
      lastActiveAt: json['lastActiveAt']?.toString(),
      lastSource: json['lastSource']?.toString(),
      lastSourceTitle: json['lastSourceTitle']?.toString(),
      todayDate: json['todayDate']?.toString() ?? '',
      todayTotal: (json['todayTotal'] as num?)?.toInt() ?? 0,
      todayFailed: (json['todayFailed'] as num?)?.toInt() ?? 0,
      todayDurationMs: (json['todayDurationMs'] as num?)?.toInt() ?? 0,
      bySource: Map.unmodifiable(parsedSources),
      loadLevel: json['loadLevel']?.toString() ?? 'idle',
    );
  }
}

class TaskBotWorklogEntryModel {
  const TaskBotWorklogEntryModel({
    required this.id,
    required this.botId,
    required this.source,
    this.sourceId,
    this.sourceTitle,
    required this.summary,
    required this.status,
    this.durationMs,
    this.model,
    required this.createdAt,
  });

  final String id;
  final String botId;
  final String source;
  final String? sourceId;
  final String? sourceTitle;
  final String summary;
  final String status;
  final int? durationMs;
  final String? model;
  final String createdAt;

  String get sourceLabel => switch (source) {
    'group' => '协作群',
    'chat' => '单聊',
    'task' => '任务',
    'heartbeat' => '巡检',
    _ => source,
  };

  factory TaskBotWorklogEntryModel.fromJson(Map<String, dynamic> json) {
    return TaskBotWorklogEntryModel(
      id: json['id']?.toString() ?? '',
      botId: json['botId']?.toString() ?? '',
      source: json['source']?.toString() ?? 'chat',
      sourceId: json['sourceId']?.toString(),
      sourceTitle: json['sourceTitle']?.toString(),
      summary: json['summary']?.toString() ?? '',
      status: json['status']?.toString() ?? 'succeeded',
      durationMs: (json['durationMs'] as num?)?.toInt(),
      model: json['model']?.toString(),
      createdAt: json['createdAt']?.toString() ?? '',
    );
  }
}

class TaskBotWorklogsQueryResultModel {
  const TaskBotWorklogsQueryResultModel({
    required this.date,
    required this.summary,
    required this.entries,
    required this.totalCount,
    required this.availableDates,
  });

  final String date;
  final TaskBotActivitySummaryModel summary;
  final List<TaskBotWorklogEntryModel> entries;
  final int totalCount;
  final List<String> availableDates;

  factory TaskBotWorklogsQueryResultModel.fromJson(Map<String, dynamic> json) {
    final rawEntries = json['entries'];
    final rawDates = json['availableDates'];
    return TaskBotWorklogsQueryResultModel(
      date: json['date']?.toString() ?? '',
      summary: TaskBotActivitySummaryModel.fromJson(
        json['summary'] is Map
            ? (json['summary'] as Map).cast<String, dynamic>()
            : null,
      ),
      entries: rawEntries is List
          ? rawEntries
                .whereType<Map>()
                .map(
                  (e) => TaskBotWorklogEntryModel.fromJson(
                    e.cast<String, dynamic>(),
                  ),
                )
                .toList(growable: false)
          : const [],
      totalCount: (json['totalCount'] as num?)?.toInt() ?? 0,
      availableDates: rawDates is List
          ? rawDates.map((e) => e.toString()).toList(growable: false)
          : const [],
    );
  }
}

/// 小助手工作文件作用域：绑定工作区 vs 小助手个人目录。
enum TaskBotFileScope {
  workspace('workspace', '工作区'),
  home('home', '个人目录');

  const TaskBotFileScope(this.wireValue, this.label);

  final String wireValue;
  final String label;

  static TaskBotFileScope fromWire(String? value) {
    return value?.trim() == 'home'
        ? TaskBotFileScope.home
        : TaskBotFileScope.workspace;
  }
}

class TaskBotFileEntryModel {
  const TaskBotFileEntryModel({
    required this.name,
    required this.kind,
    required this.path,
    this.size,
    this.modifiedAt,
    this.displayName,
    this.previewKind,
  });

  final String name;
  final String kind;
  final String path;
  final int? size;
  final String? modifiedAt;
  final String? displayName;
  final String? previewKind;

  bool get isDirectory => kind == 'directory';
  bool get isImage => previewKind == 'image';
  bool get isTextPreviewable => previewKind == 'text';
  String get effectiveLabel =>
      displayName?.trim().isNotEmpty == true ? displayName!.trim() : name;

  String get readableSize {
    final bytes = size;
    if (bytes == null) return '';
    if (bytes < 1024) return '$bytes B';
    final kb = bytes / 1024;
    if (kb < 1024) return '${kb.toStringAsFixed(kb >= 100 ? 0 : 1)} KB';
    final mb = kb / 1024;
    return '${mb.toStringAsFixed(mb >= 100 ? 0 : 1)} MB';
  }

  factory TaskBotFileEntryModel.fromJson(Map<String, dynamic> json) {
    // Gateway 目录接口返回 type: 'directory' | 'file'，兼容历史或本地 mock 的 kind/isDirectory 字段。
    final rawType = (json['type'] ?? json['kind'])?.toString().trim();
    final normalizedKind =
        (rawType == 'directory' ||
            rawType == 'dir' ||
            json['isDirectory'] == true)
        ? 'directory'
        : (rawType != null && rawType.isNotEmpty ? rawType : 'file');
    return TaskBotFileEntryModel(
      name: json['name']?.toString() ?? '',
      kind: normalizedKind,
      path: json['path']?.toString() ?? '',
      size: (json['size'] as num?)?.toInt(),
      modifiedAt: json['modifiedAt']?.toString(),
      displayName: json['displayName']?.toString(),
      previewKind: json['previewKind']?.toString(),
    );
  }
}

class TaskBotResolvedFileModel {
  const TaskBotResolvedFileModel({
    required this.scope,
    required this.relativePath,
    required this.displayName,
    required this.size,
    required this.modifiedAt,
    required this.previewKind,
    this.mimeType = '',
    this.line,
    this.column,
  });

  final TaskBotFileScope scope;
  final String relativePath;
  final String displayName;
  final int size;
  final String modifiedAt;
  final String previewKind;
  final String mimeType;
  final int? line;
  final int? column;

  bool get isImage => previewKind == 'image';
  bool get isBinary => previewKind == 'binary';
  bool get isTextPreviewable => previewKind == 'text';
  String get effectiveLabel =>
      displayName.trim().isNotEmpty
          ? displayName.trim()
          : relativePath.replaceAll('\\', '/').split('/').last;

  TaskBotFileEntryModel toFileEntry() {
    return TaskBotFileEntryModel(
      name: effectiveLabel,
      kind: 'file',
      path: relativePath,
      size: size,
      modifiedAt: modifiedAt,
      displayName: displayName,
      previewKind: previewKind,
    );
  }

  factory TaskBotResolvedFileModel.fromJson(Map<String, dynamic> json) {
    return TaskBotResolvedFileModel(
      scope: TaskBotFileScope.fromWire(json['scope']?.toString()),
      relativePath: json['relativePath']?.toString() ?? '',
      displayName: json['displayName']?.toString() ?? '',
      size: (json['size'] as num?)?.toInt() ?? 0,
      modifiedAt: json['modifiedAt']?.toString() ?? '',
      previewKind: json['previewKind']?.toString() ?? 'text',
      mimeType: json['mimeType']?.toString() ?? '',
      line: (json['line'] as num?)?.toInt(),
      column: (json['column'] as num?)?.toInt(),
    );
  }
}

class TaskBotDirectoryListingModel {
  const TaskBotDirectoryListingModel({
    required this.botId,
    required this.scope,
    required this.workspaceKind,
    required this.path,
    this.parentPath,
    required this.entries,
    required this.totalCount,
    this.truncated = false,
  });

  final String botId;
  final TaskBotFileScope scope;
  final String workspaceKind;
  final String path;
  final String? parentPath;
  final List<TaskBotFileEntryModel> entries;
  final int totalCount;
  final bool truncated;

  factory TaskBotDirectoryListingModel.fromJson(Map<String, dynamic> json) {
    final rawEntries = json['entries'];
    return TaskBotDirectoryListingModel(
      botId: json['botId']?.toString() ?? '',
      scope: TaskBotFileScope.fromWire(json['scope']?.toString()),
      workspaceKind: json['workspaceKind']?.toString() ?? 'bound',
      path: json['path']?.toString() ?? '',
      parentPath: json['parentPath']?.toString(),
      entries: rawEntries is List
          ? rawEntries
                .whereType<Map>()
                .map(
                  (e) =>
                      TaskBotFileEntryModel.fromJson(e.cast<String, dynamic>()),
                )
                .toList(growable: false)
          : const [],
      totalCount: (json['totalCount'] as num?)?.toInt() ?? 0,
      truncated: json['truncated'] == true,
    );
  }
}
