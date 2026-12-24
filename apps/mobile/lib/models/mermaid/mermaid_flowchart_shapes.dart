part of '../mermaid_flowchart_renderer.dart';

String _renderNode(_GraphNode n, MermaidPalette palette) {
  final x = n.x;
  final y = n.y;
  final w = n.width;
  final h = n.height;
  final cx = x + w / 2;
  final cy = y + h / 2;
  final shapeSvg = switch (n.shape) {
    _NodeShape.terminal =>
      '<circle cx="${cx.toStringAsFixed(1)}" cy="${cy.toStringAsFixed(1)}" r="10" '
          'fill="${palette.nodeStroke}"/>',
    _NodeShape.circle =>
      '<circle cx="${cx.toStringAsFixed(1)}" cy="${cy.toStringAsFixed(1)}" '
          'r="${(w / 2).toStringAsFixed(1)}" fill="${palette.nodeFill}" '
          'stroke="${palette.nodeStroke}" stroke-width="1.6"/>',
    _NodeShape.diamond =>
      '<polygon points="${cx.toStringAsFixed(1)},${y.toStringAsFixed(1)} '
          '${(x + w).toStringAsFixed(1)},${cy.toStringAsFixed(1)} '
          '${cx.toStringAsFixed(1)},${(y + h).toStringAsFixed(1)} '
          '${x.toStringAsFixed(1)},${cy.toStringAsFixed(1)}" '
          'fill="${palette.nodeFill}" stroke="${palette.nodeStroke}" stroke-width="1.6"/>',
    _NodeShape.stadium =>
      '<rect x="${x.toStringAsFixed(1)}" y="${y.toStringAsFixed(1)}" '
          'width="${w.toStringAsFixed(1)}" height="${h.toStringAsFixed(1)}" '
          'rx="${(h / 2).toStringAsFixed(1)}" fill="${palette.nodeFill}" '
          'stroke="${palette.nodeStroke}" stroke-width="1.6"/>',
    _NodeShape.rounded =>
      '<rect x="${x.toStringAsFixed(1)}" y="${y.toStringAsFixed(1)}" '
          'width="${w.toStringAsFixed(1)}" height="${h.toStringAsFixed(1)}" rx="10" '
          'fill="${palette.nodeFill}" stroke="${palette.nodeStroke}" stroke-width="1.6"/>',
    _NodeShape.cylinder =>
      '<rect x="${x.toStringAsFixed(1)}" y="${y.toStringAsFixed(1)}" '
          'width="${w.toStringAsFixed(1)}" height="${h.toStringAsFixed(1)}" rx="14" '
          'fill="${palette.nodeFill}" stroke="${palette.nodeStroke}" stroke-width="1.6"/>'
          '<ellipse cx="${cx.toStringAsFixed(1)}" cy="${(y + 8).toStringAsFixed(1)}" '
          'rx="${(w / 2).toStringAsFixed(1)}" ry="6" fill="${palette.accentSoft}" '
          'stroke="${palette.nodeStroke}" stroke-width="1.2"/>',
    _NodeShape.rect =>
      '<rect x="${x.toStringAsFixed(1)}" y="${y.toStringAsFixed(1)}" '
          'width="${w.toStringAsFixed(1)}" height="${h.toStringAsFixed(1)}" rx="6" '
          'fill="${palette.nodeFill}" stroke="${palette.nodeStroke}" stroke-width="1.6"/>',
  };
  if (n.shape == _NodeShape.terminal) {
    return shapeSvg;
  }
  return '$shapeSvg\n${renderMermaidTextLines(label: n.label, cx: cx, cy: cy, color: palette.nodeText)}';
}

String _renderEdge(
  _GraphNode u,
  _GraphNode v,
  _GraphEdge edge, {
  required bool isHorizontal,
  required MermaidPalette palette,
}) {
  final strokeWidth = edge.kind == _EdgeKind.thick ? '2.4' : '1.5';
  final dashAttr = edge.kind == _EdgeKind.dashed
      ? ' stroke-dasharray="5 4"'
      : '';
  final hasArrow = edge.kind != _EdgeKind.undirected;

  if (u.id == v.id) {
    final sx = u.x + u.width;
    final sy = u.y + u.height * 0.35;
    final ex = u.x + u.width;
    final ey = u.y + u.height * 0.72;
    final buf = StringBuffer()
      ..writeln(
        '<path d="M ${sx.toStringAsFixed(1)} ${sy.toStringAsFixed(1)} '
        'C ${(sx + 34).toStringAsFixed(1)} ${(sy - 14).toStringAsFixed(1)}, '
        '${(ex + 34).toStringAsFixed(1)} ${(ey + 14).toStringAsFixed(1)}, '
        '${(hasArrow ? ex + 6 : ex).toStringAsFixed(1)} ${ey.toStringAsFixed(1)}" '
        'fill="none" stroke="${palette.edgeStroke}" stroke-width="$strokeWidth"$dashAttr/>',
      );
    if (hasArrow) {
      buf.write(
        renderMermaidArrowHead(
          tipX: ex,
          tipY: ey,
          fromX: ex + 24,
          fromY: ey + 6,
          color: palette.edgeStroke,
        ),
      );
    }
    return buf.toString();
  }

  late double sx, sy, ex, ey, ctrl2x, ctrl2y;
  late String pathD;
  if (isHorizontal) {
    final forward = u.x <= v.x;
    sx = forward ? u.x + u.width : u.x;
    sy = u.y + u.height / 2;
    ex = forward ? v.x : v.x + v.width;
    ey = v.y + v.height / 2;
    final lineEndX = hasArrow ? (forward ? ex - 6 : ex + 6) : ex;
    final dx = (lineEndX - sx) * 0.5;
    ctrl2x = lineEndX - dx;
    ctrl2y = ey;
    pathD =
        'M ${sx.toStringAsFixed(1)} ${sy.toStringAsFixed(1)} '
        'C ${(sx + dx).toStringAsFixed(1)} ${sy.toStringAsFixed(1)}, '
        '${ctrl2x.toStringAsFixed(1)} ${ctrl2y.toStringAsFixed(1)}, '
        '${lineEndX.toStringAsFixed(1)} ${ey.toStringAsFixed(1)}';
  } else {
    final forward = u.y <= v.y;
    sx = u.x + u.width / 2;
    sy = forward ? u.y + u.height : u.y;
    ex = v.x + v.width / 2;
    ey = forward ? v.y : v.y + v.height;
    final lineEndY = hasArrow ? (forward ? ey - 6 : ey + 6) : ey;
    final dy = (lineEndY - sy) * 0.5;
    ctrl2x = ex;
    ctrl2y = lineEndY - dy;
    pathD =
        'M ${sx.toStringAsFixed(1)} ${sy.toStringAsFixed(1)} '
        'C ${sx.toStringAsFixed(1)} ${(sy + dy).toStringAsFixed(1)}, '
        '${ctrl2x.toStringAsFixed(1)} ${ctrl2y.toStringAsFixed(1)}, '
        '${ex.toStringAsFixed(1)} ${lineEndY.toStringAsFixed(1)}';
  }

  final buf = StringBuffer();
  buf.writeln(
    '<path d="$pathD" fill="none" stroke="${palette.edgeStroke}" '
    'stroke-width="$strokeWidth"$dashAttr/>',
  );
  if (hasArrow) {
    buf.write(
      renderMermaidArrowHead(
        tipX: ex,
        tipY: ey,
        fromX: ctrl2x,
        fromY: ctrl2y,
        color: palette.edgeStroke,
      ),
    );
  }
  if (edge.label.trim().isNotEmpty) {
    final mx = (sx + ex) / 2;
    final my = (sy + ey) / 2;
    final labelBox = measureMermaidTextBlock(
      edge.label,
      fontSize: 11,
      lineHeight: 14,
      minWidth: 28,
      minHeight: 20,
      padX: 12,
      padY: 6,
    );
    buf.writeln(
      '<rect x="${(mx - labelBox.width / 2).toStringAsFixed(1)}" '
      'y="${(my - labelBox.height / 2).toStringAsFixed(1)}" '
      'width="${labelBox.width.toStringAsFixed(1)}" height="${labelBox.height.toStringAsFixed(1)}" '
      'rx="6" fill="${palette.edgeLabelBg}"/>',
    );
    buf.write(
      renderMermaidTextLines(
        label: edge.label,
        cx: mx,
        cy: my,
        color: palette.mutedText,
        fontSize: 11,
        lineHeight: 14,
      ),
    );
  }
  return buf.toString();
}
