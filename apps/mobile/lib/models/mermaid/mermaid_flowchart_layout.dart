part of '../mermaid_flowchart_renderer.dart';

enum _NodeShape { rect, rounded, stadium, diamond, circle, cylinder, terminal }

enum _EdgeKind { solid, dashed, thick, undirected }

class _GraphNode {
  _GraphNode(this.id, this.label, this.shape);
  final String id;
  String label;
  _NodeShape shape;
  String? subgraphId;
  int layer = 0;
  int order = 0;
  double x = 0;
  double y = 0;
  double width = 96;
  double height = 44;
}

class _GraphEdge {
  _GraphEdge(this.from, this.to, this.kind, this.label);
  final String from;
  final String to;
  final _EdgeKind kind;
  final String label;
}

class _Subgraph {
  _Subgraph(this.id, this.title);
  final String id;
  final String title;
  final Set<String> nodeIds = <String>{};
}

({double totalWidth, double totalHeight, bool isHorizontal}) _layoutGraph(
  Map<String, _GraphNode> nodes,
  List<_GraphEdge> edges,
  String direction,
) {
  // 计算每个节点尺寸
  for (final node in nodes.values) {
    if (node.shape == _NodeShape.terminal) {
      node.width = 24;
      node.height = 24;
      continue;
    }
    final measured = measureMermaidTextBlock(
      node.label,
      minWidth: node.shape == _NodeShape.circle ? 54 : 84,
      minHeight: node.shape == _NodeShape.diamond ? 56 : 42,
      padX: node.shape == _NodeShape.diamond ? 48 : 30,
      padY: node.shape == _NodeShape.diamond ? 28 : 18,
    );
    if (node.shape == _NodeShape.circle) {
      final side = math.max(measured.width, measured.height);
      node.width = side;
      node.height = side;
    } else {
      node.width = measured.width;
      node.height = measured.height;
    }
  }

  // 抗环拓扑分层（Longest-path + 断环保护）
  _assignLayers(nodes, edges);

  final isHorizontal = direction == 'LR' || direction == 'RL';
  final reversed = direction == 'BT' || direction == 'RL';
  if (reversed) {
    var maxLayer = 0;
    for (final n in nodes.values) {
      if (n.layer > maxLayer) maxLayer = n.layer;
    }
    for (final n in nodes.values) {
      n.layer = maxLayer - n.layer;
    }
  }

  // 按层分组并用相邻平均顺序降低边交叉
  final byLayer = <int, List<_GraphNode>>{};
  for (final n in nodes.values) {
    byLayer.putIfAbsent(n.layer, () => <_GraphNode>[]).add(n);
  }
  final sortedLayers = byLayer.keys.toList()..sort();
  for (var pass = 0; pass < 2; pass++) {
    for (final layer in sortedLayers) {
      final group = byLayer[layer]!;
      if (layer > 0) {
        group.sort((a, b) {
          double avgPrev(_GraphNode target) {
            final preds = edges
                .where(
                  (e) =>
                      e.to == target.id && nodes[e.from]!.layer < target.layer,
                )
                .map((e) => nodes[e.from]!.order.toDouble())
                .toList();
            if (preds.isEmpty) return target.order.toDouble();
            return preds.reduce((x, y) => x + y) / preds.length;
          }

          return avgPrev(a).compareTo(avgPrev(b));
        });
      }
      for (var idx = 0; idx < group.length; idx++) {
        group[idx].order = idx;
      }
    }
  }

  const padding = 34.0;
  const layerGap = 54.0;
  const siblingGap = 30.0;
  final layerDepth = <int, double>{};
  final layerBreadth = <int, double>{};
  var maxBreadth = 0.0;

  for (final layer in sortedLayers) {
    final group = byLayer[layer]!;
    var depth = 0.0;
    var breadth = 0.0;
    for (var idx = 0; idx < group.length; idx++) {
      final n = group[idx];
      depth = math.max(depth, isHorizontal ? n.width : n.height);
      breadth += isHorizontal ? n.height : n.width;
      if (idx > 0) breadth += siblingGap;
    }
    layerDepth[layer] = depth;
    layerBreadth[layer] = breadth;
    maxBreadth = math.max(maxBreadth, breadth);
  }

  var cursorPrimary = padding;
  for (final layer in sortedLayers) {
    final group = byLayer[layer]!;
    final depth = layerDepth[layer]!;
    final breadth = layerBreadth[layer]!;
    var cursorCross = padding + (maxBreadth - breadth) / 2;
    for (final n in group) {
      if (isHorizontal) {
        n.x = cursorPrimary + (depth - n.width) / 2;
        n.y = cursorCross;
        cursorCross += n.height + siblingGap;
      } else {
        n.x = cursorCross;
        n.y = cursorPrimary + (depth - n.height) / 2;
        cursorCross += n.width + siblingGap;
      }
    }
    cursorPrimary += depth + layerGap;
  }

  final totalWidth =
      (isHorizontal ? cursorPrimary - layerGap : maxBreadth + padding) +
      padding;
  final totalHeight =
      (isHorizontal ? maxBreadth + padding : cursorPrimary - layerGap) +
      padding;

  return (
    totalWidth: totalWidth,
    totalHeight: totalHeight,
    isHorizontal: isHorizontal,
  );
}

void _assignLayers(Map<String, _GraphNode> nodes, List<_GraphEdge> edges) {
  final adj = <String, List<String>>{};
  final inDegree = <String, int>{for (final id in nodes.keys) id: 0};
  for (final e in edges) {
    if (e.from == e.to) continue;
    adj.putIfAbsent(e.from, () => <String>[]).add(e.to);
    inDegree[e.to] = (inDegree[e.to] ?? 0) + 1;
  }

  final queue = <String>[
    for (final entry in inDegree.entries)
      if (entry.value == 0) entry.key,
  ];
  final visited = <String>{};
  while (visited.length < nodes.length) {
    if (queue.isEmpty) {
      // 存在环路时选取最小入度未访问节点继续分层，避免死循环。
      String? pick;
      var bestDeg = 1 << 30;
      for (final id in nodes.keys) {
        if (!visited.contains(id) && (inDegree[id] ?? 0) < bestDeg) {
          bestDeg = inDegree[id] ?? 0;
          pick = id;
        }
      }
      if (pick == null) break;
      queue.add(pick);
    }
    final current = queue.removeAt(0);
    if (!visited.add(current)) continue;
    final curLayer = nodes[current]!.layer;
    for (final next in adj[current] ?? const <String>[]) {
      if (!visited.contains(next)) {
        nodes[next]!.layer = math.max(nodes[next]!.layer, curLayer + 1);
        inDegree[next] = math.max(0, (inDegree[next] ?? 1) - 1);
        if (inDegree[next] == 0) {
          queue.add(next);
        }
      }
    }
  }
}

String _stripQuotes(String raw) {
  final t = raw.trim();
  if ((t.startsWith('"') && t.endsWith('"')) ||
      (t.startsWith("'") && t.endsWith("'"))) {
    return t.substring(1, t.length - 1);
  }
  return t;
}

({String id, String label, _NodeShape shape, bool explicitLabel})
_parseNodeToken(String raw) {
  final clean = raw.trim().replaceFirst(RegExp(r';\s*$'), '');
  final patterns = <(RegExp, _NodeShape)>[
    (RegExp(r'^([A-Za-z0-9_.-]+)\s*\(\[(.+)\]\)$'), _NodeShape.stadium),
    (RegExp(r'^([A-Za-z0-9_.-]+)\s*\(\((.+)\)\)$'), _NodeShape.circle),
    (RegExp(r'^([A-Za-z0-9_.-]+)\s*\[\((.+)\)\]$'), _NodeShape.cylinder),
    (RegExp(r'^([A-Za-z0-9_.-]+)\s*\[\[(.+)\]\]$'), _NodeShape.rect),
    (RegExp(r'^([A-Za-z0-9_.-]+)\s*\{\{(.+)\}\}$'), _NodeShape.diamond),
    (RegExp(r'^([A-Za-z0-9_.-]+)\s*\{(.+)\}$'), _NodeShape.diamond),
    (RegExp(r'^([A-Za-z0-9_.-]+)\s*\((.+)\)$'), _NodeShape.rounded),
    (RegExp(r'^([A-Za-z0-9_.-]+)\s*\[(.+)\]$'), _NodeShape.rect),
  ];
  for (final (re, shape) in patterns) {
    final m = re.firstMatch(clean);
    if (m != null) {
      return (
        id: m.group(1)!,
        label: _stripQuotes(m.group(2)!),
        shape: shape,
        explicitLabel: true,
      );
    }
  }
  final idOnly = RegExp(r'^([A-Za-z0-9_.-]+)$').firstMatch(clean);
  final id = idOnly?.group(1) ?? clean;
  return (id: id, label: id, shape: _NodeShape.rect, explicitLabel: false);
}

final _connectorRe = RegExp(
  r'(?:\|\|?--[o|{]{1,2}|[}o|]{1,2}--\|\|?|-->>?|->>?|==+>|-.+?-?->|--+>|---+|\.\.+>|<\|--|\*--|o--|-->\|[^|]+\||--\s+[^-]+?\s+-->)',
);

List<({String from, String to, _EdgeKind kind, String label})>? _parseEdgeChain(
  String line,
) {
  final clean = line.replaceFirst(RegExp(r';\s*$'), '').trim();
  // 兼容 `A --> B : label` 与 `A -- label --> B` 与 `A -->|label| B`
  var mainPart = clean;
  var trailingLabel = '';
  final colonIdx = clean.indexOf(' : ');
  if (colonIdx > 0 && !_connectorRe.hasMatch(clean.substring(colonIdx + 3))) {
    trailingLabel = _stripQuotes(clean.substring(colonIdx + 3));
    mainPart = clean.substring(0, colonIdx).trim();
  }

  final matches = _connectorRe.allMatches(mainPart).toList();
  if (matches.isEmpty) {
    return null;
  }

  final result = <({String from, String to, _EdgeKind kind, String label})>[];
  var prevStart = 0;
  for (var i = 0; i < matches.length; i++) {
    final m = matches[i];
    final nextStart = i + 1 < matches.length
        ? matches[i + 1].start
        : mainPart.length;
    final fromToken = mainPart.substring(prevStart, m.start).trim();
    var toToken = mainPart.substring(m.end, nextStart).trim();
    prevStart = m.end;
    if (fromToken.isEmpty || toToken.isEmpty) continue;

    final conn = m.group(0)!;
    var label = '';
    final pipeMatch = RegExp(r'^--?>\|([^|]+)\|$').firstMatch(conn);
    final midTextMatch = RegExp(r'^--\s+(.+?)\s+-->$').firstMatch(conn);
    if (pipeMatch != null) {
      label = _stripQuotes(pipeMatch.group(1)!);
    } else if (midTextMatch != null) {
      label = _stripQuotes(midTextMatch.group(1)!);
    }
    if (label.isEmpty && i == matches.length - 1 && trailingLabel.isNotEmpty) {
      label = trailingLabel;
    }

    // 兼容 `A -->|label| B` 中 `|label|` 紧跟在 `toToken` 头部的情况
    final leadingPipe = RegExp(r'^\|([^|]+)\|\s*(.+)$').firstMatch(toToken);
    if (leadingPipe != null) {
      if (label.isEmpty) label = _stripQuotes(leadingPipe.group(1)!);
      toToken = leadingPipe.group(2)!.trim();
    }

    final kind = conn.contains('==')
        ? _EdgeKind.thick
        : (conn.contains('-.') ||
              conn.contains('..') ||
              conn.startsWith('--') && conn.endsWith('--'))
        ? _EdgeKind.dashed
        : conn == '---'
        ? _EdgeKind.undirected
        : _EdgeKind.solid;
    result.add((from: fromToken, to: toToken, kind: kind, label: label));
  }
  return result;
}
