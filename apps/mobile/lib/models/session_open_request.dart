class SessionOpenRequest {
  const SessionOpenRequest({
    this.requestId,
    this.notifySpaceSwitch = false,
    required this.namespaceId,
    required this.sessionId,
    this.targetKind = 'session',
    this.resultMarker,
  });

  final String? requestId;
  final bool notifySpaceSwitch;
  final String namespaceId;
  final String sessionId;

  /// 目标类型：`session`（默认）| `botgroup` | `taskbot`。
  final String targetKind;
  final String? resultMarker;

  static SessionOpenRequest? tryParse(Map<dynamic, dynamic>? raw) {
    final namespaceId = raw?['namespaceId']?.toString().trim() ?? '';
    final sessionId = raw?['sessionId']?.toString().trim() ?? '';
    if (namespaceId.isEmpty || sessionId.isEmpty) {
      return null;
    }
    final requestId = raw?['requestId']?.toString().trim();
    final rawKind = raw?['targetKind']?.toString().trim();
    final targetKind =
        (rawKind == 'botgroup' || rawKind == 'taskbot') ? rawKind! : 'session';
    final marker = raw?['resultMarker']?.toString().trim();
    return SessionOpenRequest(
      requestId: requestId == null || requestId.isEmpty ? null : requestId,
      namespaceId: namespaceId,
      sessionId: sessionId,
      targetKind: targetKind,
      resultMarker: marker == null || marker.isEmpty ? null : marker,
    );
  }
}
