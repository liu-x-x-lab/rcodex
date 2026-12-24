import 'dart:convert';

const int maxMarkdownPreviewBytes = 512 * 1024;

/// 去除路径末尾的 `#anchor`、`?query` 与 `:line(:col)` 后缀，便于统一判定扩展名。
String stripFilePathSuffix(String pathOrName) {
  return pathOrName
      .trim()
      .replaceAll(RegExp(r'[#?].*$'), '')
      .replaceAll(RegExp(r':\d+(?::\d+|-\d+)?$'), '');
}

/// 统一判定是否为 Markdown 文档路径（忽略大小写匹配 `.md` / `.markdown`）。
bool isMarkdownFilePath(String pathOrName) {
  final clean = stripFilePathSuffix(pathOrName).toLowerCase();
  return clean.endsWith('.md') || clean.endsWith('.markdown');
}

/// 判定 Markdown 正文是否在 512 KB 安全渲染预算内，超大文档自动降级源码视图防止卡顿。
bool isWithinMarkdownPreviewBudget(String content) {
  if (content.isEmpty) return true;
  if (content.length <= maxMarkdownPreviewBytes ~/ 3) return true;
  return utf8.encode(content).length <= maxMarkdownPreviewBytes;
}

class SessionFileLinkModel {
  const SessionFileLinkModel({
    required this.relativePath,
    required this.displayName,
    required this.size,
    required this.modifiedAt,
    this.line,
    this.column,
    this.worktreePath,
  });

  final String relativePath;
  final String displayName;
  final int size;
  final String modifiedAt;
  final int? line;
  final int? column;
  final String? worktreePath;

  factory SessionFileLinkModel.fromJson(Map<String, dynamic> json) {
    return SessionFileLinkModel(
      relativePath: json['relativePath'] as String? ?? '',
      displayName: json['displayName'] as String? ?? '',
      size: (json['size'] as num?)?.toInt() ?? 0,
      modifiedAt: json['modifiedAt'] as String? ?? '',
      line: (json['line'] as num?)?.toInt(),
      column: (json['column'] as num?)?.toInt(),
      worktreePath: json['worktreePath'] as String?,
    );
  }
}

class SessionFilePreviewUnavailableException implements Exception {
  const SessionFilePreviewUnavailableException(this.message);

  final String message;

  @override
  String toString() => message;
}

bool isSessionLocalFileHref(String? hrefValue) {
  final href = hrefValue?.trim() ?? '';
  if (href.isEmpty || href.startsWith('#') || href.startsWith('?')) {
    return false;
  }
  if (RegExp(r'^[A-Za-z]:[\\/]').hasMatch(href)) {
    return true;
  }

  final relativeLocationHref = RegExp(
    r'^[^:/\\?#]+\.[A-Za-z\d][A-Za-z\d._-]*:\d+(?::\d+|-\d+)?$',
    caseSensitive: false,
  ).hasMatch(href);
  final uri = Uri.tryParse(href);
  final scheme = uri?.scheme.toLowerCase() ?? '';
  if (scheme == 'file') {
    return true;
  }
  if (scheme.isNotEmpty && !relativeLocationHref) {
    return false;
  }
  if (href.startsWith('/')) {
    return true;
  }
  return href.startsWith('./') ||
      href.startsWith('../') ||
      href.contains('/') ||
      href.contains('\\') ||
      RegExp(
        r'^[^:/\\?#]+\.[A-Za-z\d][A-Za-z\d._-]*(?::\d+(?::\d+|-\d+)?)?(?:\?[^#]*)?(?:#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)?$',
        caseSensitive: false,
      ).hasMatch(href);
}
