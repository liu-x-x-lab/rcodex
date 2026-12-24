import 'remote_session.dart';

enum SessionImportJobStatus {
  queued,
  reading,
  persisting,
  completed,
  failed;

  static SessionImportJobStatus fromJson(Object? value) {
    return SessionImportJobStatus.values.firstWhere(
      (status) => status.name == value?.toString(),
      orElse: () => SessionImportJobStatus.queued,
    );
  }
}

class SessionImportJobModel {
  const SessionImportJobModel({
    required this.id,
    required this.threadId,
    required this.provider,
    required this.status,
    required this.bytesRead,
    required this.totalBytes,
    required this.progress,
    required this.parsedLineCount,
    required this.persistedEventCount,
    required this.createdAt,
    required this.updatedAt,
    this.session,
    this.error,
  });

  final String id;
  final String threadId;
  final String provider;
  final SessionImportJobStatus status;
  final int bytesRead;
  final int totalBytes;
  final int progress;
  final int parsedLineCount;
  final int persistedEventCount;
  final String createdAt;
  final String updatedAt;
  final RemoteSessionModel? session;
  final String? error;

  bool get isCompleted => status == SessionImportJobStatus.completed;
  bool get isFailed => status == SessionImportJobStatus.failed;
  bool get isTerminal => isCompleted || isFailed;
  double get progressValue => progress / 100;

  factory SessionImportJobModel.fromJson(Map<String, dynamic> json) {
    final rawSession = json['session'];
    return SessionImportJobModel(
      id: json['id']?.toString() ?? '',
      threadId: json['threadId']?.toString() ?? '',
      provider: json['provider']?.toString() ?? 'codex',
      status: SessionImportJobStatus.fromJson(json['status']),
      bytesRead: _nonNegativeInt(json['bytesRead']),
      totalBytes: _nonNegativeInt(json['totalBytes']),
      progress: _nonNegativeInt(json['progress']).clamp(0, 100),
      parsedLineCount: _nonNegativeInt(json['parsedLineCount']),
      persistedEventCount: _nonNegativeInt(json['persistedEventCount']),
      createdAt: json['createdAt']?.toString() ?? '',
      updatedAt: json['updatedAt']?.toString() ?? '',
      session: rawSession is Map
          ? RemoteSessionModel.fromJson(rawSession.cast<String, dynamic>())
          : null,
      error: json['error']?.toString(),
    );
  }
}

int _nonNegativeInt(Object? value) {
  final parsed = value is num ? value.toInt() : int.tryParse('$value') ?? 0;
  return parsed < 0 ? 0 : parsed;
}
