import 'dart:math' as math;

import 'mermaid_svg_shared.dart';

part 'mermaid/mermaid_flowchart_layout.dart';
part 'mermaid/mermaid_flowchart_shapes.dart';

/// 渲染 Mermaid flowchart / graph / stateDiagram / classDiagram / erDiagram 为自包含 SVG。
MermaidRenderResult renderMermaidGraphDiagram(
  List<String> lines, {
  required String diagramType,
  required MermaidPalette palette,
}) {
  final nodes = <String, _GraphNode>{};
  final edges = <_GraphEdge>[];
  final subgraphs = <_Subgraph>[];
  final subgraphStack = <_Subgraph>[];
  var direction = 'TD';

  final header = lines.first.trim();
  final dirMatch = RegExp(
    r'^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)\b',
    caseSensitive: false,
  ).firstMatch(header);
  if (dirMatch != null) {
    direction = dirMatch.group(1)!.toUpperCase();
  } else if (diagramType == 'erDiagram') {
    direction = 'LR';
  }

  _GraphNode ensureNode(String rawToken) {
    final parsed = _parseNodeToken(rawToken);
    final existing = nodes[parsed.id];
    if (existing != null) {
      if (parsed.explicitLabel) {
        existing.label = parsed.label;
        existing.shape = parsed.shape;
      }
      if (subgraphStack.isNotEmpty) {
        existing.subgraphId ??= subgraphStack.last.id;
        subgraphStack.last.nodeIds.add(existing.id);
      }
      return existing;
    }
    if (nodes.length >= maxMermaidNodes) {
      throw const FormatException('node_limit');
    }
    final node = _GraphNode(parsed.id, parsed.label, parsed.shape);
    if (subgraphStack.isNotEmpty) {
      node.subgraphId = subgraphStack.last.id;
      subgraphStack.last.nodeIds.add(node.id);
    }
    nodes[parsed.id] = node;
    return node;
  }

  var stateTerminalIndex = 0;
  String? currentBlockId;
  final classMembers = <String, List<String>>{};

  for (var i = 1; i < lines.length; i++) {
    final line = lines[i].trim();
    if (line.isEmpty || line.startsWith('%%')) continue;

    if (currentBlockId != null) {
      if (line == '}') {
        currentBlockId = null;
        continue;
      }
      classMembers.putIfAbsent(currentBlockId, () => <String>[]).add(line);
      continue;
    }

    final lower = line.toLowerCase();
    if (lower.startsWith('direction ')) {
      final d = line.substring(10).trim().toUpperCase();
      if (const {'TD', 'TB', 'BT', 'LR', 'RL'}.contains(d)) {
        direction = d;
      }
      continue;
    }
    if (lower.startsWith('classdef ') ||
        lower.startsWith('class ') && !line.contains('{') ||
        lower.startsWith('style ') ||
        lower.startsWith('linkstyle ') ||
        lower.startsWith('click ') ||
        lower.startsWith('acc')) {
      continue;
    }
    if (lower.startsWith('subgraph ')) {
      final rawTitle = line.substring(9).trim();
      final idMatch = RegExp(
        r'^([A-Za-z0-9_.-]+)\s*\[(.+)\]$',
      ).firstMatch(rawTitle);
      final id = idMatch?.group(1) ?? 'sg_${subgraphs.length}';
      final title = _stripQuotes(idMatch?.group(2) ?? rawTitle);
      final sg = _Subgraph(id, title);
      subgraphs.add(sg);
      subgraphStack.add(sg);
      continue;
    }
    if (lower == 'end') {
      if (subgraphStack.isNotEmpty) {
        subgraphStack.removeLast();
      }
      continue;
    }

    if (diagramType == 'classDiagram' || diagramType == 'erDiagram') {
      final blockStart = RegExp(
        r'^(?:class\s+)?([A-Za-z0-9_.-]+)\s*\{\s*$',
      ).firstMatch(line);
      if (blockStart != null) {
        final id = blockStart.group(1)!;
        ensureNode(id);
        currentBlockId = id;
        continue;
      }
    }

    if (diagramType == 'stateDiagram') {
      final stateDesc = RegExp(
        r'^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_.-]+)',
        caseSensitive: false,
      ).firstMatch(line);
      if (stateDesc != null) {
        final n = ensureNode(stateDesc.group(2)!);
        n.label = stateDesc.group(1)!;
        n.shape = _NodeShape.rounded;
        continue;
      }
    }

    // 尝试解析边语句（支持链式 `A --> B --> C`）
    final parsedEdges = _parseEdgeChain(line);
    if (parsedEdges != null && parsedEdges.isNotEmpty) {
      for (final edge in parsedEdges) {
        var fromRaw = edge.from;
        var toRaw = edge.to;
        if (diagramType == 'stateDiagram') {
          if (fromRaw == '[*]') {
            fromRaw = '__start_${stateTerminalIndex++}';
            final n = ensureNode(fromRaw);
            n.label = '';
            n.shape = _NodeShape.terminal;
          }
          if (toRaw == '[*]') {
            toRaw = '__end_${stateTerminalIndex++}';
            final n = ensureNode(toRaw);
            n.label = '';
            n.shape = _NodeShape.terminal;
          }
        }
        final u = ensureNode(fromRaw);
        final v = ensureNode(toRaw);
        edges.add(_GraphEdge(u.id, v.id, edge.kind, edge.label));
      }
      continue;
    }

    if (diagramType == 'classDiagram') {
      final memberMatch = RegExp(
        r'^([A-Za-z0-9_.-]+)\s*:\s*(.+)$',
      ).firstMatch(line);
      if (memberMatch != null) {
        final id = memberMatch.group(1)!;
        ensureNode(id);
        classMembers
            .putIfAbsent(id, () => <String>[])
            .add(memberMatch.group(2)!.trim());
        continue;
      }
    }

    // 孤立节点声明
    final cleanStatement = line.replaceFirst(RegExp(r';\s*$'), '').trim();
    if (cleanStatement.isNotEmpty && !cleanStatement.contains(' ')) {
      ensureNode(cleanStatement);
    } else if (RegExp(
      r'^[A-Za-z0-9_.-]+\s*[\[\(\{]',
    ).hasMatch(cleanStatement)) {
      ensureNode(cleanStatement);
    }
  }

  if (nodes.isEmpty) {
    return MermaidRenderResult(
      supported: false,
      diagramType: diagramType,
      errorMessage: '未识别到可渲染的图节点',
    );
  }

  for (final entry in classMembers.entries) {
    final node = nodes[entry.key];
    if (node != null && entry.value.isNotEmpty) {
      final previewMembers = entry.value.take(6).join('\n');
      final suffix = entry.value.length > 6 ? '\n…' : '';
      node.label = '${node.label}\n$previewMembers$suffix';
    }
  }

  final (:totalWidth, :totalHeight, :isHorizontal) = _layoutGraph(
    nodes,
    edges,
    direction,
  );
  final buf = StringBuffer();

  // 子图边框（使用低对比浅底色 + 虚线描边，层次清晰）
  for (final sg in subgraphs) {
    final members = sg.nodeIds
        .map((id) => nodes[id])
        .whereType<_GraphNode>()
        .toList();
    if (members.isEmpty) continue;
    var minX = double.infinity, minY = double.infinity;
    var maxX = -double.infinity, maxY = -double.infinity;
    for (final m in members) {
      minX = math.min(minX, m.x);
      minY = math.min(minY, m.y);
      maxX = math.max(maxX, m.x + m.width);
      maxY = math.max(maxY, m.y + m.height);
    }
    const sgPad = 14.0;
    const sgTop = 28.0;
    final rx = math.max(8.0, minX - sgPad);
    final ry = math.max(8.0, minY - sgTop);
    final rw = (maxX - minX) + sgPad * 2;
    final rh = (maxY - minY) + sgTop + sgPad;
    buf.writeln(
      '<rect x="${rx.toStringAsFixed(1)}" y="${ry.toStringAsFixed(1)}" '
      'width="${rw.toStringAsFixed(1)}" height="${rh.toStringAsFixed(1)}" rx="10" '
      'fill="${palette.subgraphFill}" stroke="${palette.subgraphStroke}" '
      'stroke-width="1.2" stroke-dasharray="5 4"/>',
    );
    if (sg.title.isNotEmpty) {
      buf.writeln(
        '<text x="${(rx + 10).toStringAsFixed(1)}" y="${(ry + 18).toStringAsFixed(1)}" '
        'fill="${palette.mutedText}" font-family="sans-serif" font-size="12" font-weight="600">'
        '${escapeMermaidXml(sg.title)}</text>',
      );
    }
  }

  // 边（使用二次/三次贝塞尔曲线与圆角标签胶囊）
  for (final e in edges) {
    final u = nodes[e.from]!;
    final v = nodes[e.to]!;
    buf.write(
      _renderEdge(u, v, e, isHorizontal: isHorizontal, palette: palette),
    );
  }

  // 节点
  for (final n in nodes.values) {
    buf.write(_renderNode(n, palette));
  }

  return MermaidRenderResult(
    supported: true,
    diagramType: diagramType,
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
