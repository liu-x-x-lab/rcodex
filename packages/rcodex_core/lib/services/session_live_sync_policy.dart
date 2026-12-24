const List<Duration> sessionHttpFallbackDelays = [
  Duration(seconds: 5),
  Duration(seconds: 10),
  Duration(seconds: 15),
];

/// WebSocket 断线后的 HTTP 兜底采用有界退避，避免弱网时持续高频刷新。
Duration sessionHttpFallbackDelay(int attempt) {
  final normalizedAttempt = attempt < 0 ? 0 : attempt;
  final lastIndex = sessionHttpFallbackDelays.length - 1;
  final index = normalizedAttempt > lastIndex ? lastIndex : normalizedAttempt;
  return sessionHttpFallbackDelays[index];
}
