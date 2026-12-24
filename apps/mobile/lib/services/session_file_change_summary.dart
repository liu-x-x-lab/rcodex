import '../l10n/app_text.dart';
import '../l10n/domains/session_text.dart';

String _normalizeDiffPath(Object? value) {
  var path = value?.toString().trim() ?? '';
  if (path.startsWith('"') && path.endsWith('"') && path.length >= 2) {
    path = path.substring(1, path.length - 1);
  }
  path = path
      .replaceAll('\\\\', '\\')
      .replaceAll(r'\"', '"')
      .replaceAll('\\', '/')
      .replaceFirst(RegExp(r'^/?(?:a|b)/'), '')
      .replaceAll(RegExp(r'^/+|/+$'), '');
  return path;
}

void _appendUniquePath(List<String> paths, Set<String> seen, Object? value) {
  final path = _normalizeDiffPath(value);
  if (path.isEmpty || path == 'dev/null' || !seen.add(path)) {
    return;
  }
  paths.add(path);
}

List<String> unifiedDiffFilePaths(String diff) {
  final paths = <String>[];
  final seen = <String>{};
  var currentChunkHasHeader = false;
  final headerPattern = RegExp(r'^diff --git "?a/(.+?)"? "?b/(.+?)"?\s*$');
  final addedPattern = RegExp(r'^\+\+\+\s+"?b/(.+?)"?\s*$');
  final deletedPattern = RegExp(r'^---\s+"?a/(.+?)"?\s*$');

  for (final line in diff.split(RegExp(r'\r?\n'))) {
    final header = headerPattern.firstMatch(line);
    if (line.startsWith('diff --git ')) {
      currentChunkHasHeader = header != null;
    }
    if (header != null) {
      _appendUniquePath(paths, seen, header.group(2));
      continue;
    }
    if (currentChunkHasHeader) {
      continue;
    }
    final added = addedPattern.firstMatch(line);
    if (added != null) {
      _appendUniquePath(paths, seen, added.group(1));
      continue;
    }
    final deleted = deletedPattern.firstMatch(line);
    if (deleted != null) {
      _appendUniquePath(paths, seen, deleted.group(1));
    }
  }
  return paths;
}

String summarizeChangedFilePaths(
  Iterable<Object?> pathValues, {
  String? fallback,
}) {
  final paths = <String>[];
  final seen = <String>{};
  for (final value in pathValues) {
    _appendUniquePath(paths, seen, value);
  }
  if (paths.isEmpty) {
    return fallback ?? AppText.current('文件变更');
  }

  final visibleNames = paths
      .take(3)
      .map((path) {
        final segments = path.split('/').where((segment) => segment.isNotEmpty);
        return segments.isEmpty ? path : segments.last;
      })
      .toList(growable: false);
  final separator = AppText.isCurrentEnglish ? ', ' : '、';
  final suffix = paths.length > visibleNames.length
      ? SessionText.fileListSuffix(paths.length)
      : '';
  return '${visibleNames.join(separator)}$suffix';
}
