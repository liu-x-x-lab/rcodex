import '../l10n/protocol_text.dart';

class SessionProgressItemModel {
  const SessionProgressItemModel({
    required this.type,
    required this.label,
    required this.detail,
    required this.timestamp,
  });

  final String type;
  final String label;
  final String detail;
  final DateTime? timestamp;

  factory SessionProgressItemModel.fromJson(Map<String, dynamic> json) {
    final type = json['type']?.toString() ?? 'status';
    final label = json['label']?.toString() ?? '';
    final detail = json['detail']?.toString() ?? '';
    return SessionProgressItemModel(
      type: type,
      label: ProtocolText.gatewaySessionSummaryText(label),
      detail: _localizedProgressDetail(type, detail),
      timestamp: DateTime.tryParse(json['timestamp']?.toString() ?? ''),
    );
  }
}

class SessionSummaryModel {
  const SessionSummaryModel({
    required this.sessionId,
    required this.status,
    required this.statusLabel,
    required this.nextAction,
    required this.progressItems,
    required this.changedFilesCount,
    required this.insertions,
    required this.deletions,
    required this.hasLargeDiff,
    required this.pendingApprovalCount,
    required this.pendingInputCount,
    required this.updatedAt,
    this.latestCommand,
    this.latestTest,
  });

  final String sessionId;
  final String status;
  final String statusLabel;
  final String nextAction;
  final List<SessionProgressItemModel> progressItems;
  final int changedFilesCount;
  final int insertions;
  final int deletions;
  final bool hasLargeDiff;
  final String? latestCommand;
  final String? latestTest;
  final int pendingApprovalCount;
  final int pendingInputCount;
  final DateTime? updatedAt;

  factory SessionSummaryModel.fromJson(Map<String, dynamic> json) {
    final status = json['status']?.toString() ?? '';
    final statusLabel = json['statusLabel']?.toString() ?? '';
    return SessionSummaryModel(
      sessionId: json['sessionId']?.toString() ?? '',
      status: status,
      statusLabel: ProtocolText.gatewaySessionSummaryStatus(
        status,
        statusLabel,
      ),
      nextAction: ProtocolText.gatewaySessionSummaryText(
        json['nextAction']?.toString() ?? '',
      ),
      progressItems: ((json['progressItems'] as List?) ?? const [])
          .map(
            (item) => SessionProgressItemModel.fromJson(
              (item as Map).cast<String, dynamic>(),
            ),
          )
          .toList(),
      changedFilesCount: _intValue(json['changedFilesCount']),
      insertions: _intValue(json['insertions']),
      deletions: _intValue(json['deletions']),
      hasLargeDiff: json['hasLargeDiff'] == true,
      latestCommand: _optionalText(json['latestCommand']),
      latestTest: _optionalText(json['latestTest']),
      pendingApprovalCount: _intValue(json['pendingApprovalCount']),
      pendingInputCount: _intValue(json['pendingInputCount']),
      updatedAt: DateTime.tryParse(json['updatedAt']?.toString() ?? ''),
    );
  }
}

String _localizedProgressDetail(String type, String detail) {
  return switch (type) {
    'command' => ProtocolText.gatewayCommandDetail(detail),
    'change' ||
    'approval' ||
    'input' => ProtocolText.gatewaySessionSummaryText(detail),
    _ => detail,
  };
}

String? _optionalText(Object? value) {
  final text = value?.toString().trim() ?? '';
  return text.isEmpty ? null : text;
}

int _intValue(Object? value) {
  if (value is int) {
    return value;
  }
  if (value is num) {
    return value.round();
  }
  return int.tryParse(value?.toString() ?? '') ?? 0;
}
