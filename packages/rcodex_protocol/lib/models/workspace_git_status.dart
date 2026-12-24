String? _text(Object? value, int maxLength) => value is String
    ? value.substring(0, value.length.clamp(0, maxLength))
    : null;
Map<String, dynamic> _map(Object? value) =>
    value is Map ? value.cast<String, dynamic>() : const {};
int? _count(Object? value, {int max = 2000}) =>
    value is int && value >= 0 && value <= max ? value : null;

class WorkspaceGitStatusModel {
  WorkspaceGitStatusModel.fromJson(Map<String, dynamic> json)
    : isRepository = switch (json['state']) {
        'repository' => true,
        'not-repository' => false,
        _ => throw const FormatException('未知 Git 状态'),
      },
      repositoryRoot = _text(json['repositoryRoot'], 4096),
      snapshotId = _text(json['snapshotId'], 64),
      branch = _text(json['branch'], 1024),
      detached = json['detached'] == true,
      commit = json['commit'] is Map
          ? WorkspaceGitCommitModel.fromJson(_map(json['commit']))
          : null,
      staged = _count(_map(json['counts'])['staged']),
      unstaged = _count(_map(json['counts'])['unstaged']),
      untracked = _count(_map(json['counts'])['untracked']),
      entries = (json['entries'] is List ? json['entries'] as List : const [])
          .whereType<Map>()
          .take(50)
          .map(
            (value) =>
                WorkspaceGitEntryModel.fromJson(value.cast<String, dynamic>()),
          )
          .where((value) => value.path.isNotEmpty)
          .toList(growable: false),
      sampledAt = DateTime.tryParse(_text(json['sampledAt'], 64) ?? ''),
      truncated = json['truncated'] == true,
      offset = _count(json['offset']) ?? 0,
      readEntryCount = _count(json['readEntryCount']),
      nextOffset = json['hasMore'] == true ? _count(json['nextOffset']) : null;
  final bool isRepository;
  final String? repositoryRoot;
  final String? snapshotId;
  final String? branch;
  final bool detached;
  final WorkspaceGitCommitModel? commit;
  final int? staged;
  final int? unstaged;
  final int? untracked;
  final List<WorkspaceGitEntryModel> entries;
  final DateTime? sampledAt;
  final bool truncated;
  final int offset;
  final int? readEntryCount;
  final int? nextOffset;
  bool get hasMore => nextOffset != null && nextOffset! > offset;
}

class WorkspaceGitCommitModel {
  WorkspaceGitCommitModel.fromJson(Map<String, dynamic> json)
    : hash = _text(json['hash'], 64),
      author = _text(json['author'], 128),
      shortHash = _text(json['shortHash'], 64),
      subject = _text(json['subject'], 240),
      committedAt = DateTime.tryParse(_text(json['committedAt'], 64) ?? '');
  final String? shortHash;
  final String? hash;
  final String? author;
  final String? subject;
  final DateTime? committedAt;
}

class WorkspaceGitEntryModel {
  WorkspaceGitEntryModel.fromJson(Map<String, dynamic> json)
    : path = _text(json['path'], 4096) ?? '',
      originalPath = _text(json['originalPath'], 4096),
      indexStatus = _text(json['indexStatus'], 1) ?? ' ',
      worktreeStatus = _text(json['worktreeStatus'], 1) ?? ' ';
  final String path;
  final String? originalPath;
  final String indexStatus;
  final String worktreeStatus;
  bool get isUntracked => indexStatus == '?' && worktreeStatus == '?';
  bool get isConflicted => const {
    'DD',
    'AU',
    'UD',
    'UA',
    'DU',
    'AA',
    'UU',
  }.contains('$indexStatus$worktreeStatus');
}
