/// 单轮消息的模型 Token 用量与生成速度快照（协作群与智能体共用）。
class BotGroupMessageUsageModel {
  const BotGroupMessageUsageModel({
    required this.inputTokens,
    required this.outputTokens,
    this.cachedInputTokens,
    required this.totalTokens,
    this.durationMs,
    this.tokensPerSecond,
  });

  final int inputTokens;
  final int outputTokens;
  final int? cachedInputTokens;
  final int totalTokens;
  final double? durationMs;
  final double? tokensPerSecond;

  static BotGroupMessageUsageModel? tryParse(dynamic raw) {
    if (raw is! Map) return null;
    final inputTokens = (raw['inputTokens'] as num?)?.toInt() ?? 0;
    final outputTokens = (raw['outputTokens'] as num?)?.toInt() ?? 0;
    final rawTotal = (raw['totalTokens'] as num?)?.toInt();
    final totalTokens = rawTotal ?? (inputTokens + outputTokens);
    // totalTokens 缺失或 <= 0 时视为无效用量，返回 null 以优雅隐藏。
    if (totalTokens <= 0) {
      return null;
    }
    final cachedRaw = (raw['cachedInputTokens'] as num?)?.toInt();
    final durationRaw = (raw['durationMs'] as num?)?.toDouble();
    final tpsRaw = (raw['tokensPerSecond'] as num?)?.toDouble();
    return BotGroupMessageUsageModel(
      inputTokens: inputTokens < 0 ? 0 : inputTokens,
      outputTokens: outputTokens < 0 ? 0 : outputTokens,
      cachedInputTokens:
          (cachedRaw != null && cachedRaw > 0) ? cachedRaw : null,
      totalTokens: totalTokens,
      durationMs:
          (durationRaw != null && durationRaw.isFinite && durationRaw > 0)
              ? durationRaw
              : null,
      tokensPerSecond:
          (tpsRaw != null && tpsRaw.isFinite && tpsRaw > 0) ? tpsRaw : null,
    );
  }
}
