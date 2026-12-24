import 'dart:math' as math;

import 'mermaid_flowchart_renderer.dart';
import 'mermaid_svg_shared.dart';

export 'mermaid_svg_shared.dart'
    show
        MermaidRenderResult,
        maxMermaidSourceBytes,
        maxMermaidSourceLines,
        withinMermaidBudget;

part 'mermaid/mermaid_sequence_diagram.dart';
part 'mermaid/mermaid_chart_diagrams.dart';

/// 纯 Dart 离线 Mermaid 解析与 SVG 渲染入口（支持 flowchart/graph/sequence/state/class/er/pie/mindmap/gantt）。
MermaidRenderResult renderMermaidToSvg(String source, {bool dark = false}) {
  if (!withinMermaidBudget(source)) {
    return const MermaidRenderResult(
      supported: false,
      errorMessage: '图表内容超出在线渲染限制，请查看源码。',
    );
  }
  final rawLines = source.replaceAll('\r\n', '\n').split('\n');
  final lines = <String>[];
  var inInitBlock = false;
  for (final raw in rawLines) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty ||
        trimmed.startsWith('%%{') && trimmed.endsWith('}%%')) {
      continue;
    }
    if (trimmed.startsWith('%%{')) {
      inInitBlock = true;
      continue;
    }
    if (inInitBlock) {
      if (trimmed.endsWith('}%%')) inInitBlock = false;
      continue;
    }
    if (trimmed.startsWith('%%')) continue;
    lines.add(raw);
  }
  if (lines.isEmpty) {
    return const MermaidRenderResult(supported: false, errorMessage: '图表内容为空');
  }

  final header = lines.first.trim();
  final lowerHeader = header.toLowerCase();
  final palette = MermaidPalette.forBrightness(dark);

  try {
    if (lowerHeader.startsWith('flowchart') ||
        lowerHeader.startsWith('graph')) {
      return renderMermaidGraphDiagram(
        lines,
        diagramType: 'flowchart',
        palette: palette,
      );
    }
    if (lowerHeader.startsWith('statediagram')) {
      return renderMermaidGraphDiagram(
        lines,
        diagramType: 'stateDiagram',
        palette: palette,
      );
    }
    if (lowerHeader.startsWith('classdiagram')) {
      return renderMermaidGraphDiagram(
        lines,
        diagramType: 'classDiagram',
        palette: palette,
      );
    }
    if (lowerHeader.startsWith('erdiagram')) {
      return renderMermaidGraphDiagram(
        lines,
        diagramType: 'erDiagram',
        palette: palette,
      );
    }
    if (lowerHeader.startsWith('sequencediagram')) {
      return _renderSequenceDiagram(lines, palette);
    }
    if (lowerHeader.startsWith('pie')) {
      return _renderPieChart(lines, palette);
    }
    if (lowerHeader.startsWith('mindmap')) {
      return _renderMindmap(lines, palette);
    }
    if (lowerHeader.startsWith('gantt')) {
      return _renderGantt(lines, palette);
    }
    return MermaidRenderResult(
      supported: false,
      diagramType: header.split(RegExp(r'\s+')).first,
      errorMessage: '暂不支持在线预览此图表类型，可切换查看源码。',
    );
  } catch (_) {
    return const MermaidRenderResult(
      supported: false,
      errorMessage: '图表解析失败，请切换源码查看。',
    );
  }
}
