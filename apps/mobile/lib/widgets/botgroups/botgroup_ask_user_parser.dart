class ParsedAskOptionDisplay {
  const ParsedAskOptionDisplay({
    required this.isRecommended,
    required this.title,
    this.subtitle,
  });

  final bool isRecommended;
  final String title;
  final String? subtitle;
}

class ParsedAskUserOption {
  const ParsedAskUserOption({
    required this.key,
    required this.label,
    required this.isSubQuestion,
  });

  final String key;
  final String label;

  /// 是否属于反问/子问题而非可直接发送的答案选项（如以 ? / ？ 结尾）。
  final bool isSubQuestion;
}

class ParsedAskUserDecision {
  const ParsedAskUserDecision({
    required this.prompt,
    required this.options,
    required this.interactiveChoices,
  });

  final String prompt;
  final List<ParsedAskUserOption> options;

  /// 当所有条目均非子问题且 >= 2 项（或后端显式提供 options）时，视为可直接点击拍板的选项集。
  final bool interactiveChoices;
}

String _cleanOptionText(String raw) {
  return raw.trim().replaceAll(RegExp(r'[;；。\s]+$'), '').trim();
}

bool _looksLikeQuestion(String text) {
  return RegExp(r'[?？]\s*$').hasMatch(text.trim());
}

/// 从后端显式 `meta.askUserOptions` 或历史/纯文本 `meta.askUserQuestion` 中解析拍板问题与编号选项。
/// 支持：
/// 1. 结构化 `options: List<String>`；
/// 2. 多行编号列表（`1. ...` / `2、...` / `A. ...` / `- ...`）；
/// 3. 行内编号列表（`请拍板：1）... 2）...` 或 `1) ... 2) ...`）。
ParsedAskUserDecision parseAskUserDecision(
  String? rawQuestion, [
  List<dynamic>? rawOptions,
]) {
  final question = (rawQuestion ?? '').trim();

  // 1. 优先使用后端显式解析出的结构化 options
  if (rawOptions != null) {
    final explicit = rawOptions
        .map((item) => item is String ? _cleanOptionText(item) : '')
        .where((text) => text.isNotEmpty)
        .take(6)
        .toList(growable: false);
    if (explicit.isNotEmpty) {
      return ParsedAskUserDecision(
        prompt: question,
        options: [
          for (var idx = 0; idx < explicit.length; idx += 1)
            ParsedAskUserOption(
              key: '${idx + 1}',
              label: explicit[idx],
              isSubQuestion: false,
            ),
        ],
        interactiveChoices: true,
      );
    }
  }

  if (question.isEmpty) {
    return const ParsedAskUserDecision(
      prompt: '',
      options: [],
      interactiveChoices: false,
    );
  }

  // 2. 尝试解析多行编号列表（如 "1. ...\n2. ..." / "1）...\n2）..." / "A. ...\nB. ..."）
  final lines = question
      .split(RegExp(r'\r?\n'))
      .map((line) => line.trim())
      .where((line) => line.isNotEmpty)
      .toList(growable: false);
  final lineItemRe = RegExp(r'^(?:(\d+|[A-Fa-f])\s*[.、)）]|[-•*])\s+(.+)$');
  final multiLinePrompt = <String>[];
  final multiLineOptions = <({String key, String label, bool isSubQuestion})>[];
  var seenOption = false;

  for (final line in lines) {
    final match = lineItemRe.firstMatch(line);
    if (match != null) {
      seenOption = true;
      final rawBody = match.group(2) ?? '';
      final label = _cleanOptionText(rawBody);
      if (label.isNotEmpty && multiLineOptions.length < 6) {
        final keyGroup = match.group(1);
        multiLineOptions.add((
          key: keyGroup != null && keyGroup.isNotEmpty
              ? keyGroup.toUpperCase()
              : '${multiLineOptions.length + 1}',
          label: label,
          isSubQuestion: _looksLikeQuestion(rawBody),
        ));
      }
    } else if (!seenOption) {
      multiLinePrompt.add(line);
    } else if (multiLineOptions.isNotEmpty) {
      final last = multiLineOptions.last;
      final merged = _cleanOptionText('${last.label} $line');
      multiLineOptions[multiLineOptions.length - 1] = (
        key: last.key,
        label: merged,
        isSubQuestion: _looksLikeQuestion(merged),
      );
    }
  }

  if (multiLineOptions.length >= 2) {
    final options = multiLineOptions
        .map(
          (item) => ParsedAskUserOption(
            key: item.key,
            label: item.label,
            isSubQuestion: item.isSubQuestion,
          ),
        )
        .toList(growable: false);
    final allSubQuestions = options.every((item) => item.isSubQuestion);
    return ParsedAskUserDecision(
      prompt: multiLinePrompt.join('\n').trim(),
      options: options,
      interactiveChoices: !allSubQuestions,
    );
  }

  // 3. 尝试解析行内编号列表（如 "请管理员拍板：1）...？2）...？" 或 "选哪项：1. 方案A；2. 方案B"）
  final inlineMarkerRe = RegExp(r'(?:^|[\s:：;；。？?])([1-6])\s*[)）\.、]\s*');
  final markers = <({String num, int start, int bodyStart})>[];
  for (final match in inlineMarkerRe.allMatches(question)) {
    final fullMatch = match.group(0) ?? '';
    final num = match.group(1) ?? '';
    if (num.isEmpty) continue;
    final trimmedLeft = fullMatch.trimLeft();
    final leadingLen = fullMatch.length - trimmedLeft.length;
    final startsWithPunct = RegExp(r'^[:：;；。？?]').hasMatch(trimmedLeft);
    final markerStart = match.start + leadingLen + (startsWithPunct ? 1 : 0);
    markers.add((
      num: num,
      start: markerStart,
      bodyStart: match.end,
    ));
  }

  // 仅当编号从 1 开始严格递增且至少 2 项时才切分，避免误切正文中的版本号/日期数字。
  if (markers.length >= 2 && markers.first.num == '1') {
    final sequential = <({String num, int start, int bodyStart})>[];
    for (final marker in markers) {
      if (int.tryParse(marker.num) == sequential.length + 1) {
        sequential.add(marker);
      }
    }
    if (sequential.length >= 2) {
      final prompt = question.substring(0, sequential.first.start).trim();
      final inlineOptions = <ParsedAskUserOption>[];
      for (var idx = 0; idx < sequential.length; idx += 1) {
        final end = idx + 1 < sequential.length
            ? sequential[idx + 1].start
            : question.length;
        final rawBody =
            question.substring(sequential[idx].bodyStart, end).trim();
        final label = _cleanOptionText(rawBody);
        if (label.isNotEmpty) {
          inlineOptions.add(
            ParsedAskUserOption(
              key: sequential[idx].num,
              label: label,
              isSubQuestion: _looksLikeQuestion(rawBody),
            ),
          );
        }
      }
      if (inlineOptions.length >= 2) {
        final allQuestions = inlineOptions.every((item) => item.isSubQuestion);
        return ParsedAskUserDecision(
          prompt: prompt,
          options: inlineOptions,
          interactiveChoices: !allQuestions,
        );
      }
    }
  }

  return ParsedAskUserDecision(
    prompt: question,
    options: const [],
    interactiveChoices: false,
  );
}

final RegExp _askRecommendBracketRe = RegExp(
  r'(?:（|\()\s*(?:推荐|recommended)\s*(?:）|\))',
  caseSensitive: false,
);
final RegExp _askRecommendPrefixPunctRe = RegExp(
  r'^(?:推荐方案(?:\s*[A-Za-z0-9]+)?|推荐|recommended)\s*[:：\-—]\s*',
  caseSensitive: false,
);
final RegExp _askRecommendPrefixWordRe = RegExp(
  r'^(?:推荐方案|推荐|recommended)(?:\s+|$)',
  caseSensitive: false,
);

/// 将单条 Ask 选项原文拆分为展示层所需的推荐标记、主标题与副标题，
/// 不修改原始 `option.key` / `option.label` 发送契约。
ParsedAskOptionDisplay parseAskOptionDisplay(String rawLabel) {
  final source = rawLabel.trim();
  if (source.isEmpty) {
    return const ParsedAskOptionDisplay(isRecommended: false, title: '');
  }

  final isRecommended = _askRecommendBracketRe.hasMatch(source) ||
      _askRecommendPrefixPunctRe.hasMatch(source) ||
      _askRecommendPrefixWordRe.hasMatch(source);

  var cleaned = source
      .replaceAll(_askRecommendBracketRe, ' ')
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim();

  if (isRecommended) {
    final afterPunct = cleaned.replaceFirst(_askRecommendPrefixPunctRe, '').trim();
    if (afterPunct.isNotEmpty && afterPunct != cleaned) {
      cleaned = afterPunct;
    } else {
      final afterWord =
          cleaned.replaceFirst(_askRecommendPrefixWordRe, '').trim();
      if (afterWord.isNotEmpty) {
        cleaned = afterWord;
      }
    }
  }
  // 清洗后清理可能残留的前置标点或括号空白。
  cleaned = cleaned.replaceFirst(RegExp(r'^[:：\-\s]+'), '').trim();
  if (cleaned.isEmpty) {
    cleaned = source;
  }

  final split = _splitTitleAndSubtitle(cleaned);
  return ParsedAskOptionDisplay(
    isRecommended: isRecommended,
    title: split.$1,
    subtitle: split.$2,
  );
}

(String, String?) _splitTitleAndSubtitle(String text) {
  // 1. 优先识别破折号分隔（—— / — / 空格双连字符），不依赖冒号位置。
  for (final sep in const ['——', '—', ' -- ']) {
    final idx = text.indexOf(sep);
    if (idx > 0) {
      final left = text.substring(0, idx).trim();
      final right = text.substring(idx + sep.length).trim();
      if (left.isNotEmpty && right.isNotEmpty) {
        return (left, right);
      }
    }
  }

  // 2. 退回到首个非 URL 协议、非 HH:MM 时间格式的中英文冒号。
  for (var i = 0; i < text.length; i += 1) {
    final ch = text[i];
    if (ch != '：' && ch != ':') continue;
    if (ch == ':') {
      // 跳过 URL 协议冒号（http:// / https:// / file:// / ftp:// 等）
      if (i + 2 < text.length &&
          text[i + 1] == '/' &&
          text[i + 2] == '/') {
        continue;
      }
      // 跳过时间戳冒号（如 12:30）
      final prevIsDigit = i > 0 &&
          text.codeUnitAt(i - 1) >= 48 &&
          text.codeUnitAt(i - 1) <= 57;
      final nextIsDigit = i + 1 < text.length &&
          text.codeUnitAt(i + 1) >= 48 &&
          text.codeUnitAt(i + 1) <= 57;
      if (prevIsDigit && nextIsDigit) {
        continue;
      }
    }
    final left = text.substring(0, i).trim();
    final right = text.substring(i + 1).trim();
    if (left.isNotEmpty && right.isNotEmpty) {
      return (left, right);
    }
  }

  return (text, null);
}

