import 'package:flutter/foundation.dart';
import 'package:rcodex_core/services/session_sync_scheduler.dart' as core;

export 'package:rcodex_core/services/session_sync_scheduler.dart'
    show SessionSyncExecutor, SessionSyncFeedback, SessionSyncRequest;

class SessionSyncScheduler extends core.SessionSyncScheduler {
  SessionSyncScheduler()
    : this._(
        ValueNotifier<core.SessionSyncFeedback>(core.SessionSyncFeedback.idle),
      );

  SessionSyncScheduler._(this._feedback)
    : super(onFeedbackChanged: (value) => _feedback.value = value);

  final ValueNotifier<core.SessionSyncFeedback> _feedback;

  ValueListenable<core.SessionSyncFeedback> get feedback => _feedback;

  @override
  void dispose() {
    if (isDisposed) return;
    super.dispose();
    _feedback.dispose();
  }
}
