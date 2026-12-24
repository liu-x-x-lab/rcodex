part of '../mermaid_svg_renderer.dart';

MermaidRenderResult _renderPieChart(
  List<String> lines,
  MermaidPalette palette,
) {
  var title = '';
  final slices = <({String label, double value})>[];
  for (final line in lines) {
    final t = line.trim();
    if (t.toLowerCase().startsWith('pie')) {
      final m = RegExp(r'title\s+(.+)$', caseSensitive: false).firstMatch(t);
      if (m != null) title = m.group(1)!.trim();
      continue;
    }
    if (t.toLowerCase().startsWith('title ')) {
      title = t.substring(6).trim();
      continue;
    }
    final m = RegExp(r'^"([^"]+)"\s*:\s*([0-9]+(?:\.[0-9]+)?)$').firstMatch(t);
    if (m != null) {
      final v = double.tryParse(m.group(2)!) ?? 0;
      if (v > 0) slices.add((label: m.group(1)!, value: v));
    }
  }
  if (slices.isEmpty) {
    return const MermaidRenderResult(
      supported: false,
      diagramType: 'pie',
      errorMessage: '未识别到有效饼图数据',
    );
  }
  final total = slices.fold<double>(0, (sum, s) => sum + s.value);
  const colors = [
    '#3b82f6',
    '#10b981',
    '#f59e0b',
    '#ec4899',
    '#8b5cf6',
    '#06b6d4',
    '#ef4444',
    '#84cc16',
  ];
  const r = 82.0;
  const cx = 114.0;
  final topOffset = title.isNotEmpty ? 42.0 : 20.0;
  final cy = topOffset + r + 10;
  final buf = StringBuffer();
  if (title.isNotEmpty) {
    buf.write(
      renderMermaidTextLines(
        label: title,
        cx: 210,
        cy: 22,
        color: palette.nodeText,
        fontSize: 15,
        fontWeight: '700',
      ),
    );
  }

  var angle = -math.pi / 2;
  for (var i = 0; i < slices.length; i++) {
    final s = slices[i];
    final color = colors[i % colors.length];
    final sweep = (s.value / total) * math.pi * 2;
    if (slices.length == 1) {
      buf.writeln('<circle cx="$cx" cy="$cy" r="$r" fill="$color"/>');
    } else {
      final x1 = cx + r * math.cos(angle);
      final y1 = cy + r * math.sin(angle);
      final x2 = cx + r * math.cos(angle + sweep);
      final y2 = cy + r * math.sin(angle + sweep);
      final largeArc = sweep > math.pi ? 1 : 0;
      buf.writeln(
        '<path d="M $cx $cy L ${x1.toStringAsFixed(2)} ${y1.toStringAsFixed(2)} '
        'A $r $r 0 $largeArc 1 ${x2.toStringAsFixed(2)} ${y2.toStringAsFixed(2)} Z" '
        'fill="$color" stroke="${palette.canvasBg}" stroke-width="1.5"/>',
      );
    }
    angle += sweep;

    final ly = topOffset + 14 + i * 24;
    final lx = 228.0;
    final pct = ((s.value / total) * 100).toStringAsFixed(1);
    buf.writeln(
      '<rect x="$lx" y="${(ly - 6).toStringAsFixed(1)}" width="12" height="12" rx="3" fill="$color"/>',
    );
    buf.writeln(
      '<text x="${lx + 18}" y="${(ly + 4).toStringAsFixed(1)}" fill="${palette.nodeText}" '
      'font-family="sans-serif" font-size="12">${escapeMermaidXml('${s.label} ($pct%)')}</text>',
    );
  }
  final totalHeight = math.max(
    cy + r + 24,
    topOffset + 24 + slices.length * 24.0,
  );
  return MermaidRenderResult(
    supported: true,
    diagramType: 'pie',
    width: 440,
    height: totalHeight,
    svg: wrapMermaidSvg(
      width: 440,
      height: totalHeight,
      palette: palette,
      body: buf.toString(),
    ),
  );
}

MermaidRenderResult _renderMindmap(List<String> lines, MermaidPalette palette) {
  final nodes = <({int depth, String label, int idx})>[];
  for (var i = 1; i < lines.length; i++) {
    final raw = lines[i];
    final trimmed = raw.trim();
    if (trimmed.isEmpty || trimmed.startsWith('%%')) continue;
    final indent = raw.length - raw.trimLeft().length;
    final cleanLabel = trimmed
        .replaceAll(RegExp(r'^(?:root|\(\(|\(|\[\[|\[|\{\{|\{)'), '')
        .replaceAll(RegExp(r'(?:\)\)|\)|\]\]|\]|\}\}|\})$'), '')
        .trim();
    nodes.add((
      depth: indent,
      label: cleanLabel.isEmpty ? trimmed : cleanLabel,
      idx: nodes.length,
    ));
  }
  if (nodes.isEmpty) {
    return const MermaidRenderResult(
      supported: false,
      diagramType: 'mindmap',
      errorMessage: '思维导图为空',
    );
  }
  final distinctIndents = nodes.map((e) => e.depth).toSet().toList()..sort();
  final depthLevel = {
    for (var i = 0; i < distinctIndents.length; i++) distinctIndents[i]: i,
  };

  const rowH = 38.0;
  const indentStep = 148.0;
  final totalHeight = nodes.length * rowH + 36;
  var maxW = 260.0;
  final buf = StringBuffer();
  final lastByLevel = <int, ({double x, double y})>{};

  for (var i = 0; i < nodes.length; i++) {
    final n = nodes[i];
    final lvl = depthLevel[n.depth] ?? 0;
    final x = 24.0 + lvl * indentStep;
    final y = 20.0 + i * rowH;
    final box = measureMermaidTextBlock(
      n.label,
      minWidth: 88,
      minHeight: 30,
      padX: 20,
      padY: 10,
    );
    maxW = math.max(maxW, x + box.width + 28);
    if (lvl > 0) {
      final parent = lastByLevel[lvl - 1];
      if (parent != null) {
        final cy = y + box.height / 2;
        buf.writeln(
          '<path d="M ${parent.x.toStringAsFixed(1)} ${parent.y.toStringAsFixed(1)} '
          'C ${(parent.x + 28).toStringAsFixed(1)} ${parent.y.toStringAsFixed(1)}, '
          '${(x - 28).toStringAsFixed(1)} ${cy.toStringAsFixed(1)}, '
          '${x.toStringAsFixed(1)} ${cy.toStringAsFixed(1)}" '
          'fill="none" stroke="${palette.edgeStroke}" stroke-width="1.4"/>',
        );
      }
    }
    lastByLevel[lvl] = (x: x + box.width, y: y + box.height / 2);
    buf.writeln(
      '<rect x="${x.toStringAsFixed(1)}" y="${y.toStringAsFixed(1)}" '
      'width="${box.width.toStringAsFixed(1)}" height="${box.height.toStringAsFixed(1)}" rx="15" '
      'fill="${lvl == 0 ? palette.accentSoft : palette.nodeFill}" '
      'stroke="${palette.nodeStroke}" stroke-width="1.4"/>',
    );
    buf.write(
      renderMermaidTextLines(
        label: n.label,
        cx: x + box.width / 2,
        cy: y + box.height / 2,
        color: palette.nodeText,
        fontSize: 12,
      ),
    );
  }
  return MermaidRenderResult(
    supported: true,
    diagramType: 'mindmap',
    width: maxW,
    height: totalHeight,
    svg: wrapMermaidSvg(
      width: maxW,
      height: totalHeight,
      palette: palette,
      body: buf.toString(),
    ),
  );
}

MermaidRenderResult _renderGantt(List<String> lines, MermaidPalette palette) {
  var title = '';
  final tasks = <({String section, String name, bool done, bool active})>[];
  var currentSection = '';
  for (var i = 1; i < lines.length; i++) {
    final t = lines[i].trim();
    if (t.isEmpty || t.startsWith('%%')) continue;
    final lower = t.toLowerCase();
    if (lower.startsWith('title ')) {
      title = t.substring(6).trim();
      continue;
    }
    if (lower.startsWith('section ')) {
      currentSection = t.substring(8).trim();
      continue;
    }
    if (lower.startsWith('dateformat') ||
        lower.startsWith('axisformat') ||
        lower.startsWith('excludes')) {
      continue;
    }
    final colonIdx = t.indexOf(':');
    if (colonIdx > 0) {
      final name = t.substring(0, colonIdx).trim();
      final meta = t.substring(colonIdx + 1).toLowerCase();
      tasks.add((
        section: currentSection,
        name: name,
        done: meta.contains('done'),
        active: meta.contains('active'),
      ));
    }
  }
  if (tasks.isEmpty) {
    return const MermaidRenderResult(
      supported: false,
      diagramType: 'gantt',
      errorMessage: '未识别到甘特图任务',
    );
  }
  const labelW = 160.0;
  const chartW = 280.0;
  const rowH = 34.0;
  final topOffset = title.isNotEmpty ? 42.0 : 20.0;
  final stepW = chartW / math.max(1, tasks.length);
  final buf = StringBuffer();
  if (title.isNotEmpty) {
    buf.write(
      renderMermaidTextLines(
        label: title,
        cx: (labelW + chartW + 32) / 2,
        cy: 20,
        color: palette.nodeText,
        fontSize: 15,
        fontWeight: '700',
      ),
    );
  }
  for (var i = 0; i < tasks.length; i++) {
    final task = tasks[i];
    final y = topOffset + i * rowH;
    final barX = labelW + 12 + i * (stepW * 0.65);
    final barW = math.max(44.0, chartW - (i * stepW * 0.65));
    final fill = task.done
        ? palette.subgraphStroke
        : (task.active ? palette.accent : palette.nodeStroke);
    buf.writeln(
      '<text x="16" y="${(y + 18).toStringAsFixed(1)}" fill="${palette.nodeText}" '
      'font-family="sans-serif" font-size="12">${escapeMermaidXml(task.name)}</text>',
    );
    buf.writeln(
      '<rect x="${barX.toStringAsFixed(1)}" y="${(y + 4).toStringAsFixed(1)}" '
      'width="${math.min(barW, 130.0).toStringAsFixed(1)}" height="20" rx="6" fill="$fill"/>',
    );
  }
  final totalW = labelW + chartW + 40;
  final totalH = topOffset + tasks.length * rowH + 20;
  return MermaidRenderResult(
    supported: true,
    diagramType: 'gantt',
    width: totalW,
    height: totalH,
    svg: wrapMermaidSvg(
      width: totalW,
      height: totalH,
      palette: palette,
      body: buf.toString(),
    ),
  );
}
