import 'remote_session.dart';

class GatewayEvent {
  bool get isInternalSessionEvent {
    final session = payload?['session'];
    final data = session is Map ? session : payload;
    return isInternalSessionData(
      internalOrigin: data?['internalOrigin'] ?? payload?['internalOrigin'],
      scheduleId: data?['scheduleId'],
      scheduleRunId: data?['scheduleRunId'],
      approvalDelegationPolicy: data?['approvalDelegationPolicy'],
      hiddenAt: data?['hiddenAt'],
      title: data?['title'],
    );
  }

  const GatewayEvent({
    required this.type,
    required this.timestamp,
    this.sessionId,
    this.payload,
    this.compactedEventIdentities = const {},
  });

  final String type;
  final String timestamp;
  final String? sessionId;
  final Map<String, dynamic>? payload;

  /// 仅供内存投影/热快照使用；压缩后仍能识别原始增量的重放，不进入网络协议。
  final Set<Object> compactedEventIdentities;

  factory GatewayEvent.fromJson(Map<String, dynamic> json) {
    return GatewayEvent(
      type: json['type'] as String? ?? '',
      timestamp: json['timestamp'] as String? ?? '',
      sessionId: json['sessionId'] as String?,
      payload: (json['payload'] as Map?)?.cast<String, dynamic>(),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'type': type,
      'timestamp': timestamp,
      if (sessionId != null) 'sessionId': sessionId,
      if (payload != null) 'payload': payload,
    };
  }

  Map<String, dynamic> toCacheJson() {
    return {
      'type': type,
      'timestamp': timestamp,
      if (sessionId != null) 'sessionId': sessionId,
      if (payload != null)
        'payload': _sanitizeCacheValue(payload) as Map<String, dynamic>,
    };
  }
}

Object? _sanitizeCacheValue(Object? value) {
  if (value is Map) {
    final result = <String, dynamic>{};
    for (final entry in value.entries) {
      final key = entry.key.toString();
      if (const {
        'base64',
        'absolutePath',
        'extractedTextAbsolutePath',
        'rawEvent',
        // 草稿令牌只用于当前确认动作，不能进入本地历史缓存。
        'confirmationToken',
      }.contains(key)) {
        continue;
      }
      result[key] = _sanitizeCacheValue(entry.value);
    }
    return result;
  }
  if (value is Iterable) {
    return value.map(_sanitizeCacheValue).toList(growable: false);
  }
  return value;
}
