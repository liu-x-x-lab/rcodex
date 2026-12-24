// 摘要仅用于展示，编辑与发送始终使用原文。
String cleanMarkdownPreview(String text, {String codeLabel = '[代码片段]'}) => text
    .replaceAll(RegExp(r'(```|~~~)[\s\S]*?\1'), codeLabel)
    .replaceAllMapped(RegExp(r'!?\[([^\]\n]*)\]\([^\n)]*\)'), (m) => m[1]!)
    .replaceAllMapped(RegExp(r'file://[^\s]+'), (m) => m[0]!.split('/').last)
    .replaceAll(
      RegExp(r'^\s*(?:>\s*)*(?:#{1,6}\s+|[-+*]\s+)?', multiLine: true),
      '',
    )
    .replaceAll(RegExp(r'\*\*|~~|`|__'), '')
    .replaceAllMapped(RegExp(r'\*([^*\n]+)\*'), (m) => m[1]!)
    .replaceAll(RegExp(r'\n{2,}'), '\n')
    .trim();
