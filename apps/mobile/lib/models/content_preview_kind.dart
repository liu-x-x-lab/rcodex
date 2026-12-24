/// 跨会话 / 智能体 / 协作群统一的文件与代码块预览分类。
enum ContentPreviewKind {
  image,
  drawio,
  svg,
  mermaid,
  html,
  markdown,
  text,
  binary,
}

/// 剥离链接末尾的 `#L12`、`?query` 或 `:12:4` 行列号，还原真实文件名与后缀。
String stripPreviewFilePathSuffix(String pathOrName) {
  return pathOrName
      .trim()
      .replaceAll(RegExp(r'[#?].*$'), '')
      .replaceAll(RegExp(r':\d+(?::\d+|-\d+)?$'), '');
}

bool isDrawioFilePath(String pathOrName) {
  final clean = stripPreviewFilePathSuffix(pathOrName).toLowerCase();
  return clean.endsWith('.drawio') ||
      clean.endsWith('.drawio.xml') ||
      clean.endsWith('.drawio.svg');
}

bool isSvgFilePath(String pathOrName) {
  if (isDrawioFilePath(pathOrName)) {
    return false;
  }
  final clean = stripPreviewFilePathSuffix(pathOrName).toLowerCase();
  return clean.endsWith('.svg');
}

bool isMermaidFilePath(String pathOrName) {
  final clean = stripPreviewFilePathSuffix(pathOrName).toLowerCase();
  return clean.endsWith('.mmd') || clean.endsWith('.mermaid');
}

bool isHtmlFilePath(String pathOrName) {
  final clean = stripPreviewFilePathSuffix(pathOrName).toLowerCase();
  return clean.endsWith('.html') || clean.endsWith('.htm');
}

bool isMarkdownFilePath(String pathOrName) {
  final clean = stripPreviewFilePathSuffix(pathOrName).toLowerCase();
  return clean.endsWith('.md') || clean.endsWith('.markdown');
}

/// 根据文本文件名/路径推断富预览类型（复合后缀 `.drawio.svg` / `.drawio.xml` 优先于 `.svg` / `.xml`）。
ContentPreviewKind resolveTextFilePreviewKind(
  String pathOrName, {
  String? fallbackName,
}) {
  final candidates = [
    pathOrName,
    if (fallbackName != null && fallbackName.trim().isNotEmpty) fallbackName,
  ];
  for (final candidate in candidates) {
    if (isDrawioFilePath(candidate)) return ContentPreviewKind.drawio;
  }
  for (final candidate in candidates) {
    if (isSvgFilePath(candidate)) return ContentPreviewKind.svg;
  }
  for (final candidate in candidates) {
    if (isMermaidFilePath(candidate)) return ContentPreviewKind.mermaid;
  }
  for (final candidate in candidates) {
    if (isHtmlFilePath(candidate)) return ContentPreviewKind.html;
  }
  for (final candidate in candidates) {
    if (isMarkdownFilePath(candidate)) return ContentPreviewKind.markdown;
  }
  return ContentPreviewKind.text;
}

/// 统一判定已解析远端文件（Session / TaskBot / BotGroup）的打开路由。
ContentPreviewKind resolveRemoteFilePreviewKind({
  required String path,
  String? displayName,
  required bool isImage,
  bool isBinary = false,
}) {
  if (isImage) {
    return ContentPreviewKind.image;
  }
  if (isBinary) {
    return ContentPreviewKind.binary;
  }
  return resolveTextFilePreviewKind(path, fallbackName: displayName);
}
