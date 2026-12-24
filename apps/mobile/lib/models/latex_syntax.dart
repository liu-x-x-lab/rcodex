import 'package:markdown/markdown.dart' as md;

/// 块级 LaTeX 公式语法（支持单行 `$$...$$` 与多行 `$$\n...\n$$`）。
///
/// 流式未闭合的 `$$` 不会在 `canParse` 命中，避免把后续普通正文整段吞入未闭合公式块。
class LatexBlockSyntax extends md.BlockSyntax {
  const LatexBlockSyntax();

  static const int _maxBlockLines = 160;
  static final _openFence = RegExp(r'^ {0,3}\$\$(.*)$');
  static final _closeFence = RegExp(r'^(.*)\$\$\s*$');

  @override
  RegExp get pattern => _openFence;

  @override
  bool canParse(md.BlockParser parser) {
    final match = _openFence.firstMatch(parser.current.content);
    if (match == null) return false;
    final rest = match.group(1)!.trim();
    if (rest.endsWith(r'$$') && rest.length >= 2) {
      return !rest.substring(0, rest.length - 2).endsWith(r'\');
    }
    for (var i = 1; i < _maxBlockLines; i++) {
      final ahead = parser.peek(i);
      if (ahead == null) break;
      if (_closeFence.hasMatch(ahead.content)) {
        return true;
      }
    }
    return false;
  }

  @override
  md.Node? parse(md.BlockParser parser) {
    final first = _openFence.firstMatch(parser.current.content);
    if (first == null) return null;
    final afterOpen = first.group(1)!;
    final trimmedAfter = afterOpen.trim();

    // 单行块公式：`$$ E = mc^2 $$`
    if (trimmedAfter.endsWith(r'$$') &&
        trimmedAfter.length >= 2 &&
        !trimmedAfter.substring(0, trimmedAfter.length - 2).endsWith(r'\')) {
      final inner = trimmedAfter.substring(0, trimmedAfter.length - 2).trim();
      parser.advance();
      return _buildBlockNode(inner);
    }

    final buffer = <String>[];
    if (afterOpen.trim().isNotEmpty) {
      buffer.add(afterOpen);
    }
    parser.advance();

    var linesRead = 0;
    while (!parser.isDone && linesRead < _maxBlockLines) {
      linesRead += 1;
      final line = parser.current.content;
      final closeMatch = _closeFence.firstMatch(line);
      if (closeMatch != null) {
        final beforeClose = closeMatch.group(1) ?? '';
        if (beforeClose.trim().isNotEmpty) {
          buffer.add(beforeClose);
        }
        parser.advance();
        return _buildBlockNode(buffer.join('\n').trim());
      }
      buffer.add(line);
      parser.advance();
    }

    return _buildBlockNode(buffer.join('\n').trim());
  }

  md.Element _buildBlockNode(String latex) {
    final el = md.Element.empty('rc-math-block');
    el.attributes['latex'] = latex;
    return el;
  }
}

/// 行内 LaTeX 公式语法（支持 `$...$` 与行内 `$$...$$`），内置货币金额防误判规则。
class LatexInlineSyntax extends md.InlineSyntax {
  LatexInlineSyntax() : super(r'\$', startCharacter: 0x24);

  static const int _maxInlineLength = 512;

  static bool _isWhitespace(int unit) =>
      unit == 0x20 || unit == 0x09 || unit == 0x0A || unit == 0x0D;

  static bool _isAsciiDigit(int unit) => unit >= 0x30 && unit <= 0x39;

  static bool _isEscapedAt(String source, int index) {
    var slashes = 0;
    var i = index - 1;
    while (i >= 0 && source.codeUnitAt(i) == 0x5C) {
      slashes += 1;
      i -= 1;
    }
    return slashes.isOdd;
  }

  @override
  bool tryMatch(md.InlineParser parser, [int? startMatchPos]) {
    final pos = startMatchPos ?? parser.pos;
    final source = parser.source;
    if (pos >= source.length || source.codeUnitAt(pos) != 0x24) {
      return false;
    }
    if (_isEscapedAt(source, pos)) {
      return false;
    }

    // 1. 先检查行内 `$$...$$`
    if (pos + 1 < source.length && source.codeUnitAt(pos + 1) == 0x24) {
      final limit = (pos + 2 + _maxInlineLength * 2).clamp(0, source.length);
      for (var i = pos + 2; i < limit - 1; i++) {
        if (source.codeUnitAt(i) == 0x24 &&
            source.codeUnitAt(i + 1) == 0x24 &&
            !_isEscapedAt(source, i)) {
          final inner = source.substring(pos + 2, i).trim();
          if (inner.isEmpty) return false;
          parser.writeText();
          final el = md.Element.empty('rc-math-inline');
          el.attributes['latex'] = inner;
          el.attributes['display'] = 'true';
          parser.addNode(el);
          parser.consume(i + 2 - pos);
          return true;
        }
      }
      return false;
    }

    // 2. 行内单 `$...$`：防货币误判（开口后不能是空白；闭合前不能是空白；闭合后不能紧跟数字或 `$`）
    if (pos + 1 >= source.length) return false;
    final nextUnit = source.codeUnitAt(pos + 1);
    if (_isWhitespace(nextUnit) || nextUnit == 0x24) {
      return false;
    }

    final limit = (pos + 1 + _maxInlineLength).clamp(0, source.length);
    for (var i = pos + 1; i < limit; i++) {
      final unit = source.codeUnitAt(i);
      if (unit == 0x0A || unit == 0x0D) {
        return false;
      }
      if (unit == 0x24 && !_isEscapedAt(source, i)) {
        if (i == pos + 1) return false;
        // 若闭合 `$` 紧邻另一个 `$`，或前面是空白，或后面紧跟数字（如 `$50-$100`），判定为货币/普通文本。
        if (_isWhitespace(source.codeUnitAt(i - 1))) {
          return false;
        }
        if (i + 1 < source.length) {
          final after = source.codeUnitAt(i + 1);
          if (after == 0x24 || _isAsciiDigit(after)) {
            return false;
          }
        }
        final inner = source.substring(pos + 1, i);
        if (_looksLikeCurrencySpan(inner)) {
          return false;
        }
        parser.writeText();
        final el = md.Element.empty('rc-math-inline');
        el.attributes['latex'] = inner;
        parser.addNode(el);
        parser.consume(i + 1 - pos);
        return true;
      }
    }
    return false;
  }

  /// 若片段以纯数字金额开头且包含英文/中文货币间隔（不含任何数学运算符或反斜杠），判定为误匹配的货币文本。
  static bool _looksLikeCurrencySpan(String inner) {
    final trimmed = inner.trim();
    if (trimmed.isEmpty) return true;
    final startsCurrencyAmount = RegExp(
      r'^\d[\d,]*(?:\.\d+)?(?:\s|$)',
    ).hasMatch(trimmed);
    if (!startsCurrencyAmount) return false;
    final hasMathCue = RegExp(
      r'[\\^_=+*/<>|{}\(\)\[\]∫∑∏√α-ωΑ-Ω]',
    ).hasMatch(trimmed);
    return !hasMathCue;
  }

  @override
  bool onMatch(md.InlineParser parser, Match match) => false;
}
