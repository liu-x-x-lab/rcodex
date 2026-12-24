import 'dart:convert';
import 'dart:math' as math;

part 'mermaid/mermaid_svg_primitives.dart';

const int maxMermaidSourceBytes = 128 * 1024;
const int maxMermaidSourceLines = 1500;
const int maxMermaidNodes = 250;

class MermaidRenderResult {
  const MermaidRenderResult({
    required this.supported,
    this.svg,
    this.diagramType,
    this.errorMessage,
    this.width = 0,
    this.height = 0,
  });

  final bool supported;
  final String? svg;
  final String? diagramType;
  final String? errorMessage;
  final double width;
  final double height;
}

class MermaidPalette {
  const MermaidPalette({
    required this.dark,
    required this.canvasBg,
    required this.nodeFill,
    required this.nodeStroke,
    required this.nodeText,
    required this.mutedText,
    required this.edgeStroke,
    required this.edgeLabelBg,
    required this.subgraphFill,
    required this.subgraphStroke,
    required this.accent,
    required this.accentSoft,
  });

  final bool dark;
  final String canvasBg;
  final String nodeFill;
  final String nodeStroke;
  final String nodeText;
  final String mutedText;
  final String edgeStroke;
  final String edgeLabelBg;
  final String subgraphFill;
  final String subgraphStroke;
  final String accent;
  final String accentSoft;

  factory MermaidPalette.forBrightness(bool dark) {
    if (dark) {
      return const MermaidPalette(
        dark: true,
        canvasBg: '#161920',
        nodeFill: '#222734',
        nodeStroke: '#5b8cff',
        nodeText: '#e6ebf5',
        mutedText: '#9aa4b8',
        edgeStroke: '#8ba2c7',
        edgeLabelBg: '#1d222d',
        subgraphFill: '#1b202b',
        subgraphStroke: '#3b4459',
        accent: '#6b9bff',
        accentSoft: '#25324d',
      );
    }
    return const MermaidPalette(
      dark: false,
      canvasBg: '#f8fafc',
      nodeFill: '#ffffff',
      nodeStroke: '#2563eb',
      nodeText: '#0f172a',
      mutedText: '#475569',
      edgeStroke: '#475569',
      edgeLabelBg: '#f1f5f9',
      subgraphFill: '#f1f5f9',
      subgraphStroke: '#cbd5e1',
      accent: '#2563eb',
      accentSoft: '#dbeafe',
    );
  }
}

bool withinMermaidBudget(String source) {
  if (source.trim().isEmpty) return false;
  if (source.length > maxMermaidSourceBytes) return false;
  if (source.length > maxMermaidSourceBytes ~/ 3 &&
      utf8.encode(source).length > maxMermaidSourceBytes) {
    return false;
  }
  return '\n'.allMatches(source).length + 1 <= maxMermaidSourceLines;
}
