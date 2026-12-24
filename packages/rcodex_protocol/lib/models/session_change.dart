class SessionChangedFileModel {
  const SessionChangedFileModel({
    required this.path,
    required this.status,
    required this.insertions,
    required this.deletions,
    required this.hasLargeDiff,
    required this.summary,
    required this.updatedAt,
  });

  final String path;
  final String status;
  final int insertions;
  final int deletions;
  final bool hasLargeDiff;
  final String summary;
  final DateTime? updatedAt;

  factory SessionChangedFileModel.fromJson(Map<String, dynamic> json) {
    return SessionChangedFileModel(
      path: json['path']?.toString() ?? '',
      status: json['status']?.toString() ?? 'unknown',
      insertions: _intValue(json['insertions']),
      deletions: _intValue(json['deletions']),
      hasLargeDiff: json['hasLargeDiff'] == true,
      summary: json['summary']?.toString() ?? '',
      updatedAt: DateTime.tryParse(json['updatedAt']?.toString() ?? ''),
    );
  }
}

class SessionChangesSummaryModel {
  const SessionChangesSummaryModel({
    required this.files,
    required this.changedFilesCount,
    required this.insertions,
    required this.deletions,
    required this.hasLargeDiff,
    this.updatedAt,
  });

  final List<SessionChangedFileModel> files;
  final int changedFilesCount;
  final int insertions;
  final int deletions;
  final bool hasLargeDiff;
  final DateTime? updatedAt;

  factory SessionChangesSummaryModel.empty() {
    return const SessionChangesSummaryModel(
      files: [],
      changedFilesCount: 0,
      insertions: 0,
      deletions: 0,
      hasLargeDiff: false,
    );
  }

  factory SessionChangesSummaryModel.fromJson(Map<String, dynamic> json) {
    final files = ((json['files'] as List?) ?? const [])
        .map(
          (item) => SessionChangedFileModel.fromJson(
            (item as Map).cast<String, dynamic>(),
          ),
        )
        .toList();
    return SessionChangesSummaryModel(
      files: files,
      changedFilesCount: _intValue(json['changedFilesCount'], files.length),
      insertions: _intValue(json['insertions']),
      deletions: _intValue(json['deletions']),
      hasLargeDiff: json['hasLargeDiff'] == true,
      updatedAt: DateTime.tryParse(json['updatedAt']?.toString() ?? ''),
    );
  }
}

class SessionTurnFileChangesModel {
  const SessionTurnFileChangesModel({
    required this.files,
    required this.totalCount,
    required this.truncated,
  });

  final List<SessionChangedFileModel> files;
  final int totalCount;
  final bool truncated;

  factory SessionTurnFileChangesModel.fromJson(Map<String, dynamic> json) {
    final files = ((json['files'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (item) =>
              SessionChangedFileModel.fromJson(item.cast<String, dynamic>()),
        )
        .where((file) => file.path.trim().isNotEmpty)
        .toList(growable: false);
    final reportedTotal = _intValue(json['totalCount'], files.length);
    final totalCount = reportedTotal < files.length
        ? files.length
        : reportedTotal;
    return SessionTurnFileChangesModel(
      files: files,
      totalCount: totalCount,
      truncated: json['truncated'] == true || totalCount > files.length,
    );
  }
}

class SessionFileDiffChunkModel {
  const SessionFileDiffChunkModel({
    required this.path,
    required this.diff,
    required this.cursor,
    required this.truncated,
    required this.maxLines,
    this.nextCursor,
  });

  final String path;
  final String diff;
  final int cursor;
  final int? nextCursor;
  final bool truncated;
  final int maxLines;

  factory SessionFileDiffChunkModel.fromJson(Map<String, dynamic> json) {
    return SessionFileDiffChunkModel(
      path: json['path']?.toString() ?? '',
      diff: json['diff']?.toString() ?? '',
      cursor: _intValue(json['cursor']),
      nextCursor: json['nextCursor'] == null
          ? null
          : _intValue(json['nextCursor']),
      truncated: json['truncated'] == true,
      maxLines: _intValue(json['maxLines'], 300),
    );
  }
}

int _intValue(Object? value, [int fallback = 0]) {
  if (value is int) {
    return value;
  }
  if (value is num) {
    return value.round();
  }
  return int.tryParse(value?.toString() ?? '') ?? fallback;
}
