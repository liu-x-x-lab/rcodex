part of '../mermaid_svg_renderer.dart';

MermaidRenderResult _renderSequenceDiagram(
  List<String> lines,
  MermaidPalette palette,
) {
  final participants = <String, String>{};
  final participantOrder = <String>[];
  final items =
      <({String kind, String from, String to, String text, bool dashed})>[];

  void addParticipant(String id, [String? alias]) {
    if (!participants.containsKey(id)) {
      if (participants.length >= maxMermaidNodes) {
        throw const FormatException('node_limit');
      }
      participants[id] = (alias != null && alias.isNotEmpty) ? alias : id;
      participantOrder.add(id);
    } else if (alias != null && alias.isNotEmpty) {
      participants[id] = alias;
    }
  }

  for (var i = 1; i < lines.length; i++) {
    final line = lines[i].trim();
    if (line.isEmpty || line.startsWith('%%')) continue;
    final pMatch = RegExp(
      r'^(?:participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$',
      caseSensitive: false,
    ).firstMatch(line);
    if (pMatch != null) {
      addParticipant(pMatch.group(1)!, pMatch.group(2)?.trim());
      continue;
    }
    final noteMatch = RegExp(
      r'^Note\s+(?:over|left of|right of)\s+([^:]+):\s*(.+)$',
      caseSensitive: false,
    ).firstMatch(line);
    if (noteMatch != null) {
      final target = noteMatch.group(1)!.split(',').first.trim();
      addParticipant(target);
      items.add((
        kind: 'note',
        from: target,
        to: target,
        text: noteMatch.group(2)!.trim(),
        dashed: false,
      ));
      continue;
    }
    final msgMatch = RegExp(
      r'^([A-Za-z0-9_.-]+)\s*(-->>|->>|-->|->|--x|-x)\+?-?\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$',
    ).firstMatch(line);
    if (msgMatch != null) {
      final from = msgMatch.group(1)!;
      final arrow = msgMatch.group(2)!;
      final to = msgMatch.group(3)!;
      final text = msgMatch.group(4)!.trim();
      addParticipant(from);
      addParticipant(to);
      items.add((
        kind: 'msg',
        from: from,
        to: to,
        text: text,
        dashed: arrow.startsWith('--'),
      ));
      continue;
    }
    final blockMatch = RegExp(
      r'^(alt|else|opt|loop|par|rect|critical|break)\b(.*)$',
      caseSensitive: false,
    ).firstMatch(line);
    if (blockMatch != null) {
      items.add((
        kind: 'banner',
        from: '',
        to: '',
        text:
            '${blockMatch.group(1)!.toUpperCase()} ${blockMatch.group(2)!.trim()}'
                .trim(),
        dashed: false,
      ));
    }
  }

  if (participantOrder.isEmpty) {
    return const MermaidRenderResult(
      supported: false,
      diagramType: 'sequenceDiagram',
      errorMessage: '未识别到时序图参与者',
    );
  }

  const colGap = 148.0;
  const sidePad = 36.0;
  const topBoxH = 42.0;
  const rowStep = 50.0;
  final centers = <String, double>{};
  final boxWidths = <String, double>{};
  var x = sidePad;
  for (final id in participantOrder) {
    final label = participants[id]!;
    final box = measureMermaidTextBlock(
      label,
      minWidth: 92,
      minHeight: topBoxH,
    );
    boxWidths[id] = box.width;
    centers[id] = x + box.width / 2;
    x += math.max(colGap, box.width + 28);
  }
  final totalWidth = x + sidePad - 28;
  final topY = 26.0;
  final bodyStartY = topY + topBoxH + 26.0;
  final bodyHeight = math.max(1, items.length) * rowStep;
  final bottomY = bodyStartY + bodyHeight + 14.0;
  final totalHeight = bottomY + topBoxH + 26.0;

  final buf = StringBuffer();
  for (final id in participantOrder) {
    final cx = centers[id]!;
    final bw = boxWidths[id]!;
    final bx = cx - bw / 2;
    buf.writeln(
      '<line x1="${cx.toStringAsFixed(1)}" y1="${(topY + topBoxH).toStringAsFixed(1)}" '
      'x2="${cx.toStringAsFixed(1)}" y2="${bottomY.toStringAsFixed(1)}" '
      'stroke="${palette.subgraphStroke}" stroke-width="1.3" stroke-dasharray="5 4"/>',
    );
    for (final boxY in [topY, bottomY]) {
      buf.writeln(
        '<rect x="${bx.toStringAsFixed(1)}" y="${boxY.toStringAsFixed(1)}" '
        'width="${bw.toStringAsFixed(1)}" height="$topBoxH" rx="8" '
        'fill="${palette.nodeFill}" stroke="${palette.nodeStroke}" stroke-width="1.5"/>',
      );
      buf.write(
        renderMermaidTextLines(
          label: participants[id]!,
          cx: cx,
          cy: boxY + topBoxH / 2,
          color: palette.nodeText,
        ),
      );
    }
  }

  for (var idx = 0; idx < items.length; idx++) {
    final item = items[idx];
    final y = bodyStartY + idx * rowStep;
    if (item.kind == 'banner') {
      buf.writeln(
        '<rect x="18" y="${(y - 16).toStringAsFixed(1)}" '
        'width="${(totalWidth - 36).toStringAsFixed(1)}" height="24" rx="6" '
        'fill="${palette.accentSoft}"/>',
      );
      buf.write(
        renderMermaidTextLines(
          label: item.text,
          cx: totalWidth / 2,
          cy: y - 4,
          color: palette.accent,
          fontSize: 11,
          fontWeight: '700',
        ),
      );
      continue;
    }
    if (item.kind == 'note') {
      final cx = centers[item.from]!;
      final box = measureMermaidTextBlock(
        item.text,
        minWidth: 96,
        minHeight: 28,
        padX: 20,
        padY: 10,
      );
      buf.writeln(
        '<rect x="${(cx - box.width / 2).toStringAsFixed(1)}" y="${(y - 14).toStringAsFixed(1)}" '
        'width="${box.width.toStringAsFixed(1)}" height="${box.height.toStringAsFixed(1)}" rx="6" '
        'fill="${palette.edgeLabelBg}" stroke="${palette.subgraphStroke}" stroke-width="1"/>',
      );
      buf.write(
        renderMermaidTextLines(
          label: item.text,
          cx: cx,
          cy: y - 14 + box.height / 2,
          color: palette.mutedText,
          fontSize: 11,
        ),
      );
      continue;
    }

    final sx = centers[item.from]!;
    final ex = centers[item.to]!;
    final dashAttr = item.dashed ? ' stroke-dasharray="5 4"' : '';
    if (sx == ex) {
      buf.writeln(
        '<path d="M ${sx.toStringAsFixed(1)} ${(y - 8).toStringAsFixed(1)} '
        'h 42 v 22 h -36" fill="none" stroke="${palette.edgeStroke}" '
        'stroke-width="1.5"$dashAttr/>',
      );
      buf.write(
        renderMermaidArrowHead(
          tipX: sx,
          tipY: y + 14,
          fromX: sx + 20,
          fromY: y + 14,
          color: palette.edgeStroke,
        ),
      );
      buf.write(
        renderMermaidTextLines(
          label: item.text,
          cx: sx + 48,
          cy: y - 16,
          color: palette.nodeText,
          fontSize: 12,
          anchor: 'start',
        ),
      );
    } else {
      final lineEndX = ex > sx ? ex - 6 : ex + 6;
      buf.writeln(
        '<line x1="${sx.toStringAsFixed(1)}" y1="${y.toStringAsFixed(1)}" '
        'x2="${lineEndX.toStringAsFixed(1)}" y2="${y.toStringAsFixed(1)}" '
        'stroke="${palette.edgeStroke}" stroke-width="1.5"$dashAttr/>',
      );
      buf.write(
        renderMermaidArrowHead(
          tipX: ex,
          tipY: y,
          fromX: sx,
          fromY: y,
          color: palette.edgeStroke,
        ),
      );
      buf.write(
        renderMermaidTextLines(
          label: item.text,
          cx: (sx + ex) / 2,
          cy: y - 13,
          color: palette.nodeText,
          fontSize: 12,
        ),
      );
    }
  }

  return MermaidRenderResult(
    supported: true,
    diagramType: 'sequenceDiagram',
    width: totalWidth,
    height: totalHeight,
    svg: wrapMermaidSvg(
      width: totalWidth,
      height: totalHeight,
      palette: palette,
      body: buf.toString(),
    ),
  );
}
