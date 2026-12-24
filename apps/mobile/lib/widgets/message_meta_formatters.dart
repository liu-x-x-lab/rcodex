import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/message_usage.dart';

/// 格式化群成员或消息快照上的推理强度档位；忽略空值与模糊的 default。
String? formatBotGroupReasoningEffortLabel(String? effort) {
  final trimmed = effort?.trim() ?? '';
  if (trimmed.isEmpty || trimmed.toLowerCase() == 'default') return null;
  return switch (trimmed.toLowerCase()) {
    'none' || 'off' => 'Off',
    'minimal' => AppText.isCurrentEnglish ? 'Minimal' : '极低',
    'low' => 'Low',
    'medium' => 'Medium',
    'high' => 'High',
    'xhigh' => 'Extra High',
    'ultra' => 'Ultra',
    'max' => 'Max',
    _ => trimmed,
  };
}

/// 合并模型名与推理强度档位（如 `gpt-5.4 · High`），无有效信息时返回 null。
String? formatBotGroupModelAndEffort({
  String? model,
  String? provider,
  String? reasoningEffort,
}) {
  final m = model?.trim() ?? '';
  final p = provider?.trim() ?? '';
  final base = m.isNotEmpty ? m : p;
  final effort = formatBotGroupReasoningEffortLabel(reasoningEffort);
  if (base.isEmpty && effort == null) return null;
  if (base.isEmpty) return effort;
  if (effort == null) return base;
  return '$base · $effort';
}

/// 对齐 Console 紧凑 Token 计数格式（如 `12.3k`、`1.2M`）。
String formatBotGroupCompactTokens(int tokens) {
  if (tokens <= 0) return '';
  if (tokens >= 1000000) return '${(tokens / 1000000).toStringAsFixed(1)}M';
  if (tokens >= 1000) return '${(tokens / 1000).toStringAsFixed(1)}k';
  return tokens.toString();
}

/// 格式化消息单行用量与生成速度摘要（如 `12.3k tok · 42.5 tok/s`）。
String formatBotGroupUsageLabel(BotGroupMessageUsageModel usage) {
  final compact = formatBotGroupCompactTokens(usage.totalTokens);
  if (compact.isEmpty) return '';
  final tps = usage.tokensPerSecond;
  if (tps != null && tps.isFinite && tps > 0) {
    return '$compact tok · ${tps.toStringAsFixed(1)} tok/s';
  }
  return '$compact tok';
}

String formatBotGroupUsageTooltip(
  BuildContext context,
  BotGroupMessageUsageModel usage,
) {
  final parts = <String>[
    '${context.tr('输入')} ${usage.inputTokens} tok',
    if (usage.cachedInputTokens != null && usage.cachedInputTokens! > 0)
      '${context.tr('缓存命中')} ${usage.cachedInputTokens} tok',
    '${context.tr('输出')} ${usage.outputTokens} tok',
    '${context.tr('总计')} ${usage.totalTokens} tok',
    if (usage.durationMs != null && usage.durationMs! > 0)
      '${context.tr('耗时')} ${(usage.durationMs! / 1000).toStringAsFixed(1)}s',
    if (usage.tokensPerSecond != null && usage.tokensPerSecond! > 0)
      '${context.tr('生成速度')} ${usage.tokensPerSecond!.toStringAsFixed(1)} tok/s',
  ];
  return parts.join(' · ');
}

String formatBotGroupMessageClock(String? iso) {
  if (iso == null || iso.trim().isEmpty) return '';
  final dt = DateTime.tryParse(iso.trim())?.toLocal();
  if (dt == null) return '';
  final hh = dt.hour.toString().padLeft(2, '0');
  final mm = dt.minute.toString().padLeft(2, '0');
  final now = DateTime.now();
  if (dt.year == now.year && dt.month == now.month && dt.day == now.day) {
    return '$hh:$mm';
  }
  final mo = dt.month.toString().padLeft(2, '0');
  final day = dt.day.toString().padLeft(2, '0');
  return '$mo/$day $hh:$mm';
}
