part of '../latex_math_parser.dart';

extension on _LatexParser {
  void _skipWhitespace() {
    while (!isDone) {
      final c = source.codeUnitAt(pos);
      if (c == 0x20 || c == 0x09 || c == 0x0A || c == 0x0D) {
        pos += 1;
      } else {
        break;
      }
    }
  }

  String _readRawBraceGroup() {
    _skipWhitespace();
    if (isDone) return '';
    if (source.codeUnitAt(pos) != 0x7B) {
      final ch = source[pos];
      pos += 1;
      return ch;
    }
    pos += 1;
    final start = pos;
    var depth = 1;
    while (!isDone && depth > 0) {
      final c = source.codeUnitAt(pos);
      if (c == 0x5C && pos + 1 < source.length) {
        pos += 2;
        continue;
      }
      if (c == 0x7B) depth += 1;
      if (c == 0x7D) depth -= 1;
      if (depth > 0) pos += 1;
    }
    final text = source.substring(start, pos);
    if (!isDone && source.codeUnitAt(pos) == 0x7D) pos += 1;
    return text;
  }

  String _readOptionalBracketGroup() {
    _skipWhitespace();
    if (isDone || source.codeUnitAt(pos) != 0x5B) return '';
    pos += 1;
    final start = pos;
    var depth = 1;
    while (!isDone && depth > 0) {
      final c = source.codeUnitAt(pos);
      if (c == 0x5B) depth += 1;
      if (c == 0x5D) depth -= 1;
      if (depth > 0) pos += 1;
    }
    final text = source.substring(start, pos);
    if (!isDone && source.codeUnitAt(pos) == 0x5D) pos += 1;
    return text;
  }

  String _readCommandName() {
    pos += 1; // skip `\`
    if (isDone) return '';
    final first = source.codeUnitAt(pos);
    final isLetter =
        (first >= 0x41 && first <= 0x5A) || (first >= 0x61 && first <= 0x7A);
    if (!isLetter) {
      pos += 1;
      return source[pos - 1];
    }
    final start = pos;
    while (!isDone) {
      final c = source.codeUnitAt(pos);
      if ((c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A)) {
        pos += 1;
      } else {
        break;
      }
    }
    return source.substring(start, pos);
  }

  String _readDelimiter() {
    _skipWhitespace();
    if (isDone) return '';
    if (source.codeUnitAt(pos) == 0x5C) {
      final cmd = _readCommandName();
      if (cmd == 'lbrace' || cmd == '{') return '{';
      if (cmd == 'rbrace' || cmd == '}') return '}';
      if (cmd == 'langle') return '⟨';
      if (cmd == 'rangle') return '⟩';
      if (cmd == 'lfloor') return '⌊';
      if (cmd == 'rfloor') return '⌋';
      if (cmd == 'lceil') return '⌈';
      if (cmd == 'rceil') return '⌉';
      if (cmd == '|' || cmd == 'Vert') return '‖';
      return cmd;
    }
    final ch = source[pos];
    pos += 1;
    return ch == '.' ? '' : ch;
  }
}
