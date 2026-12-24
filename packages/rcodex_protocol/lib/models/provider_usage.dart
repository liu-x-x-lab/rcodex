enum ProviderUsageUnit { usd, cny, tokens, custom }

class ProviderUsageModel {
  const ProviderUsageModel({
    required this.supported,
    required this.fetchedAt,
    this.source,
    this.scope,
    this.providerName,
    this.unit,
    this.unitSymbol,
    this.unlimited = false,
    this.limit,
    this.used,
    this.remaining,
    this.expiresAt,
  });

  final bool supported;
  final String? source;
  final String? scope;
  final String? providerName;
  final ProviderUsageUnit? unit;
  final String? unitSymbol;
  final bool unlimited;
  final double? limit;
  final double? used;
  final double? remaining;
  final DateTime? expiresAt;
  final DateTime fetchedAt;

  factory ProviderUsageModel.fromJson(Map<String, dynamic> json) {
    final unlimited = json['unlimited'] == true;
    return ProviderUsageModel(
      supported: json['supported'] == true,
      source: _optionalString(json['source']),
      scope: _optionalString(json['scope']),
      providerName: _optionalString(json['providerName']),
      unit: _parseUnit(json['unit']),
      unitSymbol: _optionalString(json['unitSymbol']),
      unlimited: unlimited,
      // 不限额 Provider 的上游占位总额不能进入移动端展示模型。
      limit: unlimited ? null : _finiteDouble(json['limit']),
      used: _finiteDouble(json['used']),
      remaining: unlimited ? null : _finiteDouble(json['remaining']),
      expiresAt: _dateTimeFromEpochSeconds(json['expiresAt']),
      fetchedAt:
          DateTime.tryParse(json['fetchedAt']?.toString() ?? '')?.toLocal() ??
          DateTime.fromMillisecondsSinceEpoch(0),
    );
  }
}

ProviderUsageUnit? _parseUnit(Object? value) {
  return switch (value?.toString().trim().toUpperCase()) {
    'USD' => ProviderUsageUnit.usd,
    'CNY' => ProviderUsageUnit.cny,
    'TOKENS' => ProviderUsageUnit.tokens,
    'CUSTOM' => ProviderUsageUnit.custom,
    _ => null,
  };
}

double? _finiteDouble(Object? value) {
  if (value is! num) return null;
  final number = value.toDouble();
  return number.isFinite ? number : null;
}

DateTime? _dateTimeFromEpochSeconds(Object? value) {
  if (value is! num || !value.isFinite || value <= 0) return null;
  return DateTime.fromMillisecondsSinceEpoch(
    value.toInt() * 1000,
    isUtc: true,
  ).toLocal();
}

String? _optionalString(Object? value) {
  final text = value?.toString().trim() ?? '';
  return text.isEmpty ? null : text;
}
