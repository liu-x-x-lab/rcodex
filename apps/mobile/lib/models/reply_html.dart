import 'dart:convert';
import 'reply_preview_shell.dart';

const maxReplyHtmlBytes = 256 * 1024;
const maxInteractiveHtmlPreviewBytes = 5 * 1024 * 1024;
const maxInlineSvgPreviewBytes = 512 * 1024;
const maxInlineMermaidPreviewBytes = 128 * 1024;
const maxInlineDrawioPreviewBytes = 1024 * 1024;

final _htmlStart = RegExp(
  r'^\s*(?:<!doctype\s+html\b[^>]{0,256}>\s*)?<html(?=[\s>])',
  caseSensitive: false,
);
final _htmlEnd = RegExp(r'</html\s*>\s*$', caseSensitive: false);
final _svgStart = RegExp(
  r'^\s*(?:<\?xml\b[^?>]{0,256}\?>\s*)?(?:<!--[\s\S]{0,1024}?-->\s*)*<svg(?=[\s>])',
  caseSensitive: false,
);
final _svgEnd = RegExp(r'</svg\s*>\s*$', caseSensitive: false);
final _drawioRootStart = RegExp(
  r'^\s*(?:<\?xml\b[^?>]{0,256}\?>\s*)?(?:<!--[\s\S]{0,1024}?-->\s*)*<(?:mxfile|mxGraphModel)(?=[\s>])',
  caseSensitive: false,
);
final _drawioSvgEmbedded = RegExp(
  r'''<svg\b[^>]*\bcontent\s*=\s*(?:"[^"]*(?:mxfile|mxGraphModel)[^"]*"|'[^']*(?:mxfile|mxGraphModel)[^']*')''',
  caseSensitive: false,
);
final _htmlFragmentTag = RegExp(
  r'<(?:div|section|article|main|header|footer|nav|aside|table|thead|tbody|form|canvas|style|h[1-6]|ul|ol|dl|p|details|figure|svg|body|button|input|select|textarea|blockquote|pre)\b[^>]*>',
  caseSensitive: false,
);

bool startsHtmlDocument(String source) => _htmlStart.hasMatch(source);

bool completeHtmlDocument(String source) =>
    startsHtmlDocument(source) &&
    _htmlEnd.hasMatch(source) &&
    withinHtmlBudget(source);

bool withinByteBudget(String source, int maxBytes) =>
    source.isNotEmpty &&
    source.length <= maxBytes &&
    (source.length <= maxBytes ~/ 3 ||
        utf8.encode(source).length <= maxBytes);

bool withinHtmlBudget(String source) =>
    withinByteBudget(source, maxReplyHtmlBytes);

bool withinInteractiveHtmlBudget(String source) =>
    withinByteBudget(source, maxInteractiveHtmlPreviewBytes);

bool isHtmlFilePreview(String path, String source) =>
    RegExp(r'\.html?$', caseSensitive: false).hasMatch(path) &&
    withinHtmlBudget(source);

bool isHtmlFenceLanguage(String language) =>
    language == 'html' || language == 'htm';

/// 闭合围栏内的 HTML / HTM 内容既支持完整文档，也支持结构化片段（如卡片、表格、可视化容器）。
bool isPreviewableHtmlFence(String language, String source) {
  if (!isHtmlFenceLanguage(language)) return false;
  if (!withinInteractiveHtmlBudget(source)) return false;
  if (startsHtmlDocument(source)) {
    return _htmlEnd.hasMatch(source);
  }
  return _htmlFragmentTag.hasMatch(source);
}

/// 将闭合围栏内的 HTML 片段包装成带基础排版与暗亮配色兼容的完整文档。
String wrapHtmlFragmentForPreview(String source, {bool dark = false}) {
  if (startsHtmlDocument(source)) {
    return source;
  }
  final scheme = dark ? 'dark' : 'light';
  final bg = dark ? '#111418' : '#ffffff';
  final fg = dark ? '#e5e7eb' : '#111827';
  return '''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{color-scheme:$scheme}
html,body{margin:0;padding:0;background:$bg;color:$fg;font-family:system-ui,-apple-system,sans-serif;line-height:1.5;overflow-wrap:anywhere}
body{padding:16px;box-sizing:border-box}
img,svg,canvas{max-width:100%;height:auto}
pre{overflow:auto}
</style>
</head>
<body>
$source
</body>
</html>''';
}

bool startsSvgDocument(String source) => _svgStart.hasMatch(source);

bool completeSvgDocument(String source) =>
    startsSvgDocument(source) &&
    _svgEnd.hasMatch(source) &&
    withinByteBudget(source, maxInlineSvgPreviewBytes);

bool isDrawioContent(String source) {
  if (_drawioRootStart.hasMatch(source)) return true;
  if (startsSvgDocument(source) && _drawioSvgEmbedded.hasMatch(source)) {
    return true;
  }
  return false;
}

bool isPreviewableDrawioFence(String language, String source) {
  if (!withinByteBudget(source, maxInlineDrawioPreviewBytes)) {
    return false;
  }
  if (language == 'drawio' || language == 'mxfile') {
    return source.trim().isNotEmpty;
  }
  if (language == 'xml' || language == 'svg') {
    return isDrawioContent(source);
  }
  return false;
}

bool isPreviewableSvgFence(String language, String source) {
  if (isPreviewableDrawioFence(language, source)) {
    return false;
  }
  if (language != 'svg' && language != 'xml') {
    return false;
  }
  return completeSvgDocument(source);
}

bool isMermaidFenceLanguage(String language) =>
    language == 'mermaid' || language == 'mmd';

bool isLatexFenceLanguage(String language) =>
    language == 'math' || language == 'latex' || language == 'tex';

String buildReplyPreviewHtml(
  String source, {
  bool dark = false,
  bool english = false,
}) {
  if (!withinHtmlBudget(source)) throw const FormatException('reply_size');
  return replyPreviewTemplate
      .replaceAll('__REPLY_THEME__', dark ? 'dark' : 'light')
      .replaceFirst('__REPLY_LANG__', english ? 'en' : 'zh')
      .replaceFirst('__REPLY_BASE64__', base64.encode(utf8.encode(source)));
}
