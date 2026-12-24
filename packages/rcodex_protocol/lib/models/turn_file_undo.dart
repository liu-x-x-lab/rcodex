import '../l10n/protocol_text.dart';

class TurnFileUndoFile {
  const TurnFileUndoFile({
    required this.path,
    this.previousPath,
    this.conflict = false,
  });
  final String path;
  final String? previousPath;
  final bool conflict;
}

class TurnFileUndoPreview {
  const TurnFileUndoPreview({
    required this.state,
    this.action,
    this.token,
    this.reason,
    this.message,
    this.files = const [],
    this.completedRequestIds = const [],
  });
  final String state;
  final String? action;
  final String? token;
  final String? reason;
  final String? message;
  final List<TurnFileUndoFile> files;
  final List<String> completedRequestIds;
  bool get canExecute =>
      ['undo', 'redo', 'recover'].contains(action) && token != null;

  factory TurnFileUndoPreview.fromJson(Map<String, dynamic> json) {
    final state = json['state'];
    final rawFiles = json['files'];
    if (![
          'ready',
          'undone',
          'applying',
          'unavailable',
          'recording',
        ].contains(state) ||
        rawFiles is! List ||
        rawFiles.length > 128) {
      throw FormatException(ProtocolText.current('网关返回了无法识别的文件操作结果。'));
    }
    return TurnFileUndoPreview(
      state: state as String,
      action: json['action'] as String?,
      token: json['token'] as String?,
      reason: json['reason'] as String?,
      message: json['message'] as String?,
      files: rawFiles
          .map((value) {
            final file = (value as Map).cast<String, dynamic>();
            return TurnFileUndoFile(
              path: file['path'] as String,
              previousPath: file['previousPath'] as String?,
              conflict: file['conflict'] == true,
            );
          })
          .toList(growable: false),
      completedRequestIds: (json['completedRequestIds'] as List? ?? const [])
          .whereType<String>()
          .take(16)
          .toList(growable: false),
    );
  }
}

class TurnFileUndoRequest {
  const TurnFileUndoRequest({
    required this.action,
    required this.token,
    required this.requestId,
  });
  final String action;
  final String token;
  final String requestId;
  Map<String, String> toJson() => {
    'action': action,
    'token': token,
    'requestId': requestId,
  };
}
