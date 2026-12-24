// 先折叠内部控制块再截尾，保留未完成的结束围栏，避免后续帧暴露参数。
String compactLiveActions(String raw) => raw.replaceAllMapped(
  RegExp(r'```[ \t]*botgroup-action[\s\S]*?(?:```|$)', caseSensitive: false),
  (m) {
    final block = m[0]!;
    if (block.endsWith('```')) return '\n';
    final suffix = RegExp(r'`{1,2}$').firstMatch(block)?[0] ?? '';
    return '```botgroup-action$suffix';
  },
);

String cleanLivePreview(String? raw) {
  var text = compactLiveActions(raw ?? '')
      .replaceFirst(RegExp(r'```botgroup-action`{0,2}$'), '')
      .replaceAll(RegExp(r'\r\n?'), '\n')
      .replaceAll(
        RegExp(
          r'^[ \t]*\[PASS\][ \t]*$',
          multiLine: true,
          caseSensitive: false,
        ),
        '',
      )
      .replaceAll(RegExp(r'[ \t]+\n'), '\n')
      .replaceAll(RegExp(r'\n{3,}'), '\n\n')
      .trim();
  bool open(String value) => '```'.allMatches(value).length.isOdd;
  final partial = RegExp(
    r'```[ \t]*([a-z-]*)$',
    caseSensitive: false,
  ).firstMatch(text);
  if (partial != null &&
      'botgroup-action'.startsWith(partial[1]!.toLowerCase())) {
    final before = text.substring(0, partial.start).trimRight();
    if (partial[1]!.isNotEmpty || !open(before)) text = before;
  } else {
    text = text.replaceFirst(RegExp(r'(?:^|\n)[ \t]*`{1,2}$'), '').trimRight();
  }
  final chars = text.runes.toList();
  final limit = open(text) ? 716 : 720;
  if (chars.length > limit) {
    var tail = String.fromCharCodes(chars.skip(chars.length - limit + 1));
    final head = tail.substring(0, 240);
    final cut =
        RegExp(r'\n\n').firstMatch(head) ??
        RegExp(r'\n').firstMatch(head) ??
        RegExp(r'[。！？!?]|\.\s').firstMatch(head);
    if (cut != null) tail = tail.substring(cut.end);
    if (open(tail) != open(text)) tail = tail.replaceFirst('```', '');
    text = '…${tail.trimLeft()}';
  }
  if (open(text)) text += '\n```';
  return RegExp(r'[\p{L}\p{N}\p{S}]', unicode: true).hasMatch(text) ? text : '';
}
