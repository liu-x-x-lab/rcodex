part of '../../../screens/codex_account_usage_screen.dart';

String _accountTypeLabel(BuildContext context, String? value) {
  return switch (value?.toLowerCase()) {
    'chatgpt' => 'ChatGPT',
    'apikey' || 'api_key' => 'API Key',
    null || '' => context.tr('未知'),
    final type => type,
  };
}

String _planLabel(String value) {
  if (value.isEmpty) return value;
  return '${value[0].toUpperCase()}${value.substring(1)}';
}

String _windowLabel(BuildContext context, CodexRateLimitWindowModel window) {
  final minutes = window.windowDurationMins;
  if (minutes == null || minutes <= 0) return context.tr('额度窗口');
  if (minutes % (7 * 24 * 60) == 0) {
    final weeks = minutes ~/ (7 * 24 * 60);
    return BotMemoryText.accountQuotaWindowWeeks(weeks);
  }
  if (minutes % (24 * 60) == 0) {
    return BotMemoryText.accountQuotaWindowDays(minutes ~/ (24 * 60));
  }
  if (minutes % 60 == 0) {
    return BotMemoryText.accountQuotaWindowHours(minutes ~/ 60);
  }
  return BotMemoryText.accountQuotaWindowMinutes(minutes);
}

String _formatDateTime(DateTime value) {
  final local = value.toLocal();
  return '${local.month.toString().padLeft(2, '0')}-'
      '${local.day.toString().padLeft(2, '0')} '
      '${local.hour.toString().padLeft(2, '0')}:'
      '${local.minute.toString().padLeft(2, '0')}';
}

String _formatProviderAmount(ProviderUsageModel usage, double? value) {
  if (value == null) return '--';
  if (usage.unit == ProviderUsageUnit.tokens) {
    return '${formatTokenCount(value.round())} Token';
  }
  final symbol = switch (usage.unit) {
    ProviderUsageUnit.usd => r'$',
    ProviderUsageUnit.cny => '¥',
    ProviderUsageUnit.custom => usage.unitSymbol ?? '',
    ProviderUsageUnit.tokens || null => usage.unitSymbol ?? '',
  };
  final decimals = value.abs() >= 1000
      ? 2
      : value.abs() >= 1
      ? 2
      : 4;
  final parts = value.toStringAsFixed(decimals).split('.');
  final whole = parts.first;
  final sign = whole.startsWith('-') ? '-' : '';
  final digits = sign.isEmpty ? whole : whole.substring(1);
  final groups = <String>[];
  for (var end = digits.length; end > 0; end -= 3) {
    groups.add(digits.substring((end - 3).clamp(0, end), end));
  }
  final formatted = '$sign${groups.reversed.join(',')}.${parts.last}';
  return symbol.isEmpty ? formatted : '$symbol$formatted';
}

String _relativeTime(BuildContext context, DateTime target, DateTime now) {
  final difference = target.difference(now);
  if (difference.isNegative) return context.tr('已到重置时间');
  if (difference.inDays > 0) {
    return BotMemoryText.accountResetInDays(difference.inDays);
  }
  if (difference.inHours > 0) {
    return BotMemoryText.accountResetInHours(difference.inHours);
  }
  final minutes = difference.inMinutes.clamp(1, 59);
  return BotMemoryText.accountResetInMinutes(minutes);
}
