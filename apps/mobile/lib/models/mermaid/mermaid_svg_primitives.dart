part of '../mermaid_svg_shared.dart';

String escapeMermaidXml(String value) {
  return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
}

List<String> splitMermaidLabelLines(String raw) {
  final normalized = raw
      .replaceAll(RegExp(r'<br\s*/?>', caseSensitive: false), '\n')
      .replaceAll(r'\n', '\n')
      .trim();
  if (normalized.isEmpty) return const [''];
  return normalized
      .split('\n')
      .map((line) => line.trim())
      .toList(growable: false);
}

double estimateMermaidLineWidth(String line, {double fontSize = 13.0}) {
  var width = 0.0;
  for (final rune in line.runes) {
    final isWide =
        (rune >= 0x4E00 && rune <= 0x9FFF) ||
        (rune >= 0x3000 && rune <= 0x30FF) ||
        (rune >= 0xFF00 && rune <= 0xFFEF);
    width += isWide ? fontSize * 1.04 : fontSize * 0.60;
  }
  return width;
}

({double width, double height}) measureMermaidTextBlock(
  String label, {
  double fontSize = 13.0,
  double lineHeight = 18.0,
  double minWidth = 72.0,
  double minHeight = 40.0,
  double padX = 28.0,
  double padY = 18.0,
}) {
  final lines = splitMermaidLabelLines(label);
  var maxLine = 0.0;
  for (final line in lines) {
    maxLine = math.max(
      maxLine,
      estimateMermaidLineWidth(line, fontSize: fontSize),
    );
  }
  final width = math.max(minWidth, maxLine + padX);
  final height = math.max(minHeight, lines.length * lineHeight + padY);
  return (width: width, height: height);
}

String renderMermaidTextLines({
  required String label,
  required double cx,
  required double cy,
  required String color,
  double fontSize = 13.0,
  double lineHeight = 18.0,
  String fontWeight = '500',
  String anchor = 'middle',
}) {
  final lines = splitMermaidLabelLines(label);
  final totalHeight = lines.length * lineHeight;
  final startY = cy - totalHeight / 2 + lineHeight * 0.72;
  final buf = StringBuffer();
  for (var i = 0; i < lines.length; i++) {
    final y = startY + i * lineHeight;
    buf.writeln(
      '<text x="${cx.toStringAsFixed(1)}" y="${y.toStringAsFixed(1)}" '
      'fill="$color" font-family="sans-serif" font-size="${fontSize.toStringAsFixed(0)}" '
      'font-weight="$fontWeight" text-anchor="$anchor">${escapeMermaidXml(lines[i])}</text>',
    );
  }
  return buf.toString();
}

String renderMermaidArrowHead({
  required double tipX,
  required double tipY,
  required double fromX,
  required double fromY,
  required String color,
  double size = 8.5,
}) {
  final dx = tipX - fromX;
  final dy = tipY - fromY;
  final len = math.sqrt(dx * dx + dy * dy);
  if (len < 0.001) return '';
  final ux = dx / len;
  final uy = dy / len;
  final backX = tipX - ux * size;
  final backY = tipY - uy * size;
  final perpX = -uy * (size * 0.45);
  final perpY = ux * (size * 0.45);
  return '<polygon points="${tipX.toStringAsFixed(1)},${tipY.toStringAsFixed(1)} '
      '${(backX + perpX).toStringAsFixed(1)},${(backY + perpY).toStringAsFixed(1)} '
      '${(backX - perpX).toStringAsFixed(1)},${(backY - perpY).toStringAsFixed(1)}" '
      'fill="$color"/>\n';
}

String wrapMermaidSvg({
  required double width,
  required double height,
  required MermaidPalette palette,
  required String body,
}) {
  final w = math.max(120.0, width).ceil();
  final h = math.max(80.0, height).ceil();
  return '''<svg xmlns="http://www.w3.org/2000/svg" width="$w" height="$h" viewBox="0 0 $w $h">
<rect x="0" y="0" width="$w" height="$h" rx="12" fill="${palette.canvasBg}"/>
$body
</svg>''';
}
