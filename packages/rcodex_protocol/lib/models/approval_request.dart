import 'dart:convert';

class ApprovalRequestModel {
  const ApprovalRequestModel({
    required this.id,
    required this.sessionId,
    required this.status,
    required this.summary,
    required this.reason,
    required this.createdAt,
    this.source,
    this.command,
    this.cwd,
    this.sourceEventType,
    this.rawEvent,
    this.threadId,
    this.turnId,
    this.itemId,
    this.backendRequestId,
    this.requestMethod,
    this.riskLevel,
    this.resolvedAt,
    this.decisionNote,
    this.rawPermissionMetadata,
  });

  final String id;
  final String sessionId;
  final String status;
  final String summary;
  final String reason;
  final String createdAt;
  final String? source;
  final String? command;
  final String? cwd;
  final String? sourceEventType;
  final String? rawEvent;
  final String? threadId;
  final String? turnId;
  final String? itemId;
  final String? backendRequestId;
  final String? requestMethod;
  final String? riskLevel;
  bool get isHumanInput => requestMethod == 'computer-use-human-input';
  final String? resolvedAt;
  final String? decisionNote;
  final Map<String, dynamic>? rawPermissionMetadata;

  bool get isPending => status == 'pending';
  bool get isAutoApproved => decisionNote == 'auto-approved-for-workspace';

  /// 优先读取 Gateway 下发的顶层 permissionMetadata；旧协议未下发时回退解析 rawEvent。
  Map<String, dynamic> get permissionMetadata {
    if (rawPermissionMetadata != null) {
      return rawPermissionMetadata!;
    }
    try {
      final decoded = jsonDecode(rawEvent ?? '{}');
      return decoded is Map<String, dynamic> ? decoded : const {};
    } on FormatException {
      return const {};
    }
  }

  // 旧 Provider 无字段时沿用原操作；显式空列表不能降级为全部允许。
  List<String> get allowedDecisions {
    final raw = permissionMetadata['allowedDecisions'];
    const supported = ['approved', 'always', 'rejected'];
    return raw is List
        ? supported.where(raw.contains).toList(growable: false)
        : supported;
  }

  String? get permissionMode =>
      permissionMetadata['permissionMode']?.toString();

  bool canResolve(String decision) =>
      isPending && allowedDecisions.contains(decision);

  factory ApprovalRequestModel.fromJson(Map<String, dynamic> json) {
    final rawMetadata = json['permissionMetadata'];
    return ApprovalRequestModel(
      id: json['id'] as String? ?? '',
      sessionId: json['sessionId'] as String? ?? '',
      status: json['status'] as String? ?? '',
      summary: (json['summary'] ?? json['title'])?.toString() ?? '',
      reason: json['reason'] as String? ?? '',
      createdAt: json['createdAt'] as String? ?? '',
      source: json['source'] as String?,
      command: (json['command'] ?? json['description'])?.toString(),
      cwd: json['cwd'] as String?,
      sourceEventType: json['sourceEventType'] as String?,
      rawEvent: json['rawEvent'] as String?,
      threadId: json['threadId']?.toString(),
      turnId: json['turnId']?.toString(),
      itemId: json['itemId']?.toString(),
      backendRequestId: json['backendRequestId']?.toString(),
      requestMethod: (json['requestMethod'] ?? json['method'])?.toString(),
      riskLevel: json['riskLevel']?.toString(),
      resolvedAt: json['resolvedAt'] as String?,
      decisionNote: json['decisionNote'] as String?,
      rawPermissionMetadata: rawMetadata is Map
          ? rawMetadata.cast<String, dynamic>()
          : null,
    );
  }
}
