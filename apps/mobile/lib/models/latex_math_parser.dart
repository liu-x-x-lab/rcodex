import 'latex/latex_ast_nodes.dart';
export 'latex/latex_ast_nodes.dart';

part 'latex/latex_token_reader.dart';

LatexNode parseLatexMath(String input) {
  final parser = _LatexParser(input);
  return parser.parseSequence();
}

class _LatexParser {
  _LatexParser(this.source);
  final String source;
  int pos = 0;
  int _depth = 0;

  bool get isDone => pos >= source.length;

  LatexNode parseSequence({String? stopToken, bool stopAtRowOrCell = false}) {
    if (++_depth > 48) {
      _depth -= 1;
      return const LatexTextNode('…', italic: false);
    }
    final items = <LatexNode>[];
    while (!isDone) {
      _skipWhitespace();
      if (isDone) break;
      if (stopAtRowOrCell) {
        if (source.startsWith(r'\\', pos) || source.codeUnitAt(pos) == 0x26) {
          break;
        }
        if (source.startsWith(r'\end{', pos)) {
          break;
        }
      }
      if (stopToken != null && source.startsWith(stopToken, pos)) {
        break;
      }
      if (source.codeUnitAt(pos) == 0x7D) {
        // `}` 结束当前分组
        break;
      }
      items.add(_parseAtomWithScripts());
    }
    _depth -= 1;
    if (items.isEmpty) return const LatexTextNode('', italic: false);
    if (items.length == 1) return items.first;
    return LatexSequenceNode(items);
  }

  LatexNode _parseAtomWithScripts() {
    final base = _parseAtom();
    LatexNode? sup;
    LatexNode? sub;
    while (!isDone) {
      _skipWhitespace();
      if (isDone) break;
      final c = source.codeUnitAt(pos);
      if (c == 0x5E && sup == null) {
        pos += 1;
        sup = _parseGroupOrSingle();
      } else if (c == 0x5F && sub == null) {
        pos += 1;
        sub = _parseGroupOrSingle();
      } else {
        break;
      }
    }
    if (sup == null && sub == null) return base;
    final limitsAboveBelow =
        (base is LatexOperatorNode && base.isLarge) ||
        (base is LatexTextNode &&
            const {'lim', 'sup', 'inf', 'max', 'min'}.contains(base.text));
    return LatexScriptNode(
      base: base,
      superscript: sup,
      subscript: sub,
      limitsAboveBelow: limitsAboveBelow,
    );
  }

  LatexNode _parseGroupOrSingle() {
    _skipWhitespace();
    if (isDone) return const LatexTextNode('', italic: false);
    if (source.codeUnitAt(pos) == 0x7B) {
      pos += 1;
      final inner = parseSequence();
      if (!isDone && source.codeUnitAt(pos) == 0x7D) {
        pos += 1;
      }
      return inner;
    }
    return _parseAtom();
  }

  LatexNode _parseAtom() {
    _skipWhitespace();
    if (isDone) return const LatexTextNode('', italic: false);
    final c = source.codeUnitAt(pos);

    if (c == 0x7B) {
      pos += 1;
      final inner = parseSequence();
      if (!isDone && source.codeUnitAt(pos) == 0x7D) pos += 1;
      return inner;
    }

    if (c == 0x5C) {
      final cmd = _readCommandName();
      switch (cmd) {
        case '':
          return const LatexTextNode(r'\', italic: false);
        case ',':
          return const LatexSpaceNode(2.5);
        case ':':
          return const LatexSpaceNode(4.0);
        case ';':
          return const LatexSpaceNode(5.5);
        case ' ':
          return const LatexSpaceNode(5.0);
        case 'quad':
          return const LatexSpaceNode(10.0);
        case 'qquad':
          return const LatexSpaceNode(18.0);
        case '!':
          return const LatexSpaceNode(0);
        case 'frac':
        case 'dfrac':
        case 'tfrac':
        case 'cfrac':
          final num = _parseGroupOrSingle();
          final den = _parseGroupOrSingle();
          return LatexFractionNode(num, den, hasBar: true);
        case 'binom':
          final top = _parseGroupOrSingle();
          final bot = _parseGroupOrSingle();
          return LatexDelimitedNode(
            '(',
            LatexFractionNode(top, bot, hasBar: false),
            ')',
          );
        case 'sqrt':
          final degRaw = _readOptionalBracketGroup();
          final body = _parseGroupOrSingle();
          return LatexRootNode(
            body,
            degree: degRaw.isEmpty ? null : parseLatexMath(degRaw),
          );
        case 'left':
          final leftDel = _readDelimiter();
          final inner = parseSequence(stopToken: r'\right');
          var rightDel = '';
          if (source.startsWith(r'\right', pos)) {
            pos += 6;
            rightDel = _readDelimiter();
          }
          return LatexDelimitedNode(leftDel, inner, rightDel);
        case 'begin':
          return _parseEnvironment();
        case 'text':
        case 'textrm':
        case 'mbox':
        case 'operatorname':
          return LatexTextNode(_readRawBraceGroup(), italic: false);
        case 'textbf':
        case 'mathbf':
        case 'boldsymbol':
        case 'bm':
          final raw = _readRawBraceGroup();
          return LatexTextNode(
            raw,
            italic: cmd != 'textbf' && cmd != 'mathbf',
            bold: true,
          );
        case 'mathrm':
        case 'mathit':
        case 'mathcal':
          final raw = _readRawBraceGroup();
          return LatexTextNode(raw, italic: cmd == 'mathit');
        case 'texttt':
          return LatexTextNode(_readRawBraceGroup(), italic: false, mono: true);
        case 'mathbb':
          final raw = _readRawBraceGroup().trim();
          final mapped = raw
              .split('')
              .map((ch) => latexBlackboard[ch] ?? ch)
              .join();
          return LatexTextNode(mapped, italic: false);
        case 'hat':
        case 'widehat':
          return LatexAccentNode('^', _parseGroupOrSingle());
        case 'bar':
        case 'overline':
          return LatexAccentNode('¯', _parseGroupOrSingle());
        case 'underline':
          return LatexAccentNode('_', _parseGroupOrSingle());
        case 'vec':
          return LatexAccentNode('→', _parseGroupOrSingle());
        case 'tilde':
        case 'widetilde':
          return LatexAccentNode('~', _parseGroupOrSingle());
        case 'dot':
          return LatexAccentNode('·', _parseGroupOrSingle());
        case 'ddot':
          return LatexAccentNode('··', _parseGroupOrSingle());
        case 'limits':
        case 'nolimits':
        case 'displaystyle':
        case 'textstyle':
          return const LatexSpaceNode(0);
      }

      if (latexLargeOperators.containsKey(cmd)) {
        return LatexOperatorNode(latexLargeOperators[cmd]!, isLarge: true);
      }
      if (latexNamedFunctions.contains(cmd)) {
        return LatexTextNode(cmd, italic: false);
      }
      if (latexSymbols.containsKey(cmd)) {
        return LatexOperatorNode(latexSymbols[cmd]!);
      }
      return LatexTextNode('\\$cmd', italic: false);
    }

    // 单个 ASCII 字母或数字/标点
    if ((c >= 0x30 && c <= 0x39)) {
      final start = pos;
      while (!isDone) {
        final d = source.codeUnitAt(pos);
        if ((d >= 0x30 && d <= 0x39) || d == 0x2E) {
          pos += 1;
        } else {
          break;
        }
      }
      return LatexTextNode(source.substring(start, pos), italic: false);
    }

    if ((c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A)) {
      pos += 1;
      return LatexTextNode(source[pos - 1], italic: true);
    }

    pos += 1;
    final ch = source[pos - 1];
    final pretty = switch (ch) {
      '-' => '−',
      '*' => '·',
      _ => ch,
    };
    return LatexTextNode(pretty, italic: false);
  }

  LatexNode _parseEnvironment() {
    final envName = _readRawBraceGroup().trim();
    final rows = <List<LatexNode>>[];
    var currentRow = <LatexNode>[];
    var guard = 0;

    while (!isDone && ++guard < 256) {
      _skipWhitespace();
      if (isDone) break;
      if (source.startsWith(r'\end{', pos)) {
        pos += 4;
        _readRawBraceGroup();
        break;
      }
      final cell = parseSequence(stopAtRowOrCell: true);
      currentRow.add(cell);
      _skipWhitespace();
      if (isDone) break;
      if (source.codeUnitAt(pos) == 0x26) {
        pos += 1;
        continue;
      }
      if (source.startsWith(r'\\', pos)) {
        pos += 2;
        rows.add(currentRow);
        currentRow = <LatexNode>[];
        continue;
      }
      if (source.startsWith(r'\end{', pos)) {
        pos += 4;
        _readRawBraceGroup();
        break;
      }
      // 防御前进
      pos += 1;
    }
    if (currentRow.isNotEmpty) {
      rows.add(currentRow);
    }
    final (left, right, leftAligned) = switch (envName) {
      'pmatrix' => ('(', ')', false),
      'bmatrix' => ('[', ']', false),
      'Bmatrix' => ('{', '}', false),
      'vmatrix' => ('|', '|', false),
      'Vmatrix' => ('‖', '‖', false),
      'cases' => ('{', '', true),
      'aligned' ||
      'align' ||
      'align*' ||
      'gather' ||
      'gather*' ||
      'eqnarray' => ('', '', true),
      _ => ('', '', false),
    };
    return LatexMatrixNode(
      rows: rows,
      leftDelimiter: left,
      rightDelimiter: right,
      leftAligned: leftAligned,
    );
  }
}
