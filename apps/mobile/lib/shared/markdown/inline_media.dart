final _link = RegExp(
  r'(?<!\\)!?\[[^\]\n]*\]\((<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)',
);
final _image = RegExp(r'\.(png|jpe?g|webp|gif)$', caseSensitive: false);
final _external = RegExp(
  r'^(?://|\\\\|(?!(?:file:///|[a-z]:[\\/]))[\w+.-]+:)',
  caseSensitive: false,
);
final _fence = RegExp(r'^ {0,3}(`{3,}|~{3,})');
final _ticks = RegExp(r'(?<!\\)`+');
String inlineName(String href) {
  try {
    return Uri.decodeComponent(href).split(RegExp(r'[\\/]')).last;
  } catch (_) {
    return 'image';
  }
}

/// 普通段与媒体分开，防止流式输出在代码或未闭合链接上误发请求。
List<Object> inlineMedia(String text) {
  final result = <Object>[],
      seen = <String>{},
      bottom = <String>[],
      lines = <String>[];
  var group = <String>[], fence = '', ticks = 0;
  void flushGroup() {
    if (group.isNotEmpty) result.add(group);
    group = [];
  }

  void flushText() {
    final body = lines.join('\n');
    if (body.trim().isNotEmpty) result.add(body);
    lines.clear();
  }

  for (final line in text.split('\n')) {
    final marker = _fence.firstMatch(line)?[1];
    if (marker != null ||
        fence.isNotEmpty ||
        line.startsWith('    ') ||
        line.startsWith('\t')) {
      if (fence.isEmpty && marker != null) {
        fence = marker;
      } else if (marker != null &&
          marker.startsWith(fence) &&
          line.trim() == marker) {
        fence = '';
      }
      flushGroup();
      lines.add(line);
      continue;
    }
    final found = <(String, String)>[];
    final body = StringBuffer(), plain = StringBuffer();
    var cursor = 0, pos = 0;
    void scan(int end) {
      for (final m in _ticks.allMatches(line.substring(cursor, end))) {
        if (ticks == 0) {
          ticks = m[0]!.length;
        } else if (ticks == m[0]!.length) {
          ticks = 0;
        }
      }
      cursor = end;
    }

    for (final m in _link.allMatches(line)) {
      scan(m.start);
      if (ticks != 0) continue;
      cursor = m.end;
      final href = m[1]!
          .trim()
          .replaceAll(RegExp(r'^<|>$'), '')
          .split(RegExp('[?#]'))
          .first;
      if (!_image.hasMatch(href) || _external.hasMatch(href)) continue;
      String key;
      try {
        key = Uri.decodeComponent(
          href
              .replaceFirst(RegExp('^file://', caseSensitive: false), '')
              .replaceAll('\\', '/')
              .replaceFirst(RegExp(r'^(\./)+'), ''),
        );
      } catch (_) {
        continue;
      }
      final part = line.substring(pos, m.start);
      plain.write(part);
      body.write(
        '$part[${inlineName(href).replaceAll(RegExp(r'[\[\]\r\n]'), '_')}](<${href.replaceAll(">", "%3E")}>)',
      );
      pos = m.end;
      found.add((href, key));
    }
    scan(line.length);
    if (found.isEmpty) {
      if (line.trim().isNotEmpty) flushGroup();
      lines.add(line);
      continue;
    }
    final inline = ('$plain${line.substring(pos)}').trim().isNotEmpty;
    if (inline) {
      flushGroup();
    } else {
      flushText();
    }
    var overflow = false;
    for (final (href, key) in found) {
      if (seen.contains(key)) continue;
      if (seen.length >= 12) {
        overflow = true;
        continue;
      }
      seen.add(key);
      (inline ? bottom : group).add(href);
    }
    if (inline || overflow) {
      flushGroup();
      lines.add('$body${line.substring(pos)}');
    }
  }
  flushGroup();
  flushText();
  if (bottom.isNotEmpty) result.add(bottom);
  return seen.isEmpty ? [text] : result;
}
