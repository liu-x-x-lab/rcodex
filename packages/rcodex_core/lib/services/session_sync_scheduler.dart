typedef SessionSyncExecutor =
    Future<void> Function(SessionSyncRequest request, int generation);

enum SessionSyncFeedback { idle, loading, failed }

/// 描述一次会话同步需要覆盖的模块。
///
/// 多个触发源在同一任务执行期间到达时会按字段取并集，确保尾随同步既不丢失
/// 模块，也不会因为连续的重连/前台恢复信号形成并发请求。
class SessionSyncRequest {
  const SessionSyncRequest({
    this.session = false,
    this.approvals = false,
    this.inputRequests = false,
    this.scheduleDrafts = false,
    this.events = false,
    this.timeline = false,
    this.initial = false,
    this.followLatest = false,
    this.showFeedback = false,
    this.showFailureFeedback = false,
    this.olderHistory = false,
  });

  final bool session;
  final bool approvals;
  final bool inputRequests;
  final bool scheduleDrafts;
  final bool events;
  final bool timeline;
  final bool initial;
  final bool followLatest;
  final bool showFeedback;
  final bool showFailureFeedback;
  final bool olderHistory;

  SessionSyncRequest merge(SessionSyncRequest other) {
    return SessionSyncRequest(
      session: session || other.session,
      approvals: approvals || other.approvals,
      inputRequests: inputRequests || other.inputRequests,
      scheduleDrafts: scheduleDrafts || other.scheduleDrafts,
      events: events || other.events,
      timeline: timeline || other.timeline,
      initial: initial || other.initial,
      followLatest: followLatest || other.followLatest,
      showFeedback: showFeedback || other.showFeedback,
      showFailureFeedback: showFailureFeedback || other.showFailureFeedback,
      olderHistory: olderHistory || other.olderHistory,
    );
  }
}

/// 将单个会话的 HTTP 同步任务串行化，并把在途期间的新请求压缩为一次尾随执行。
class SessionSyncScheduler {
  SessionSyncScheduler({void Function(SessionSyncFeedback)? onFeedbackChanged})
    : _onFeedbackChanged = onFeedbackChanged;

  final void Function(SessionSyncFeedback)? _onFeedbackChanged;
  SessionSyncFeedback _feedback = SessionSyncFeedback.idle;
  Future<void>? _inFlight;
  SessionSyncRequest? _pending;
  int _epoch = 0;
  int _executingEpoch = 0;
  int _runGeneration = 0;
  bool _feedbackRequested = false;
  bool _messageSyncFailed = false;
  bool _disposed = false;

  bool get hasPendingWork => _inFlight != null || _pending != null;
  bool get isDisposed => _disposed;
  SessionSyncFeedback get feedbackState => _feedback;

  void _setFeedback(SessionSyncFeedback value) {
    if (_feedback == value) return;
    _feedback = value;
    _onFeedbackChanged?.call(value);
  }

  Future<void> schedule(
    SessionSyncRequest request,
    SessionSyncExecutor executor,
  ) {
    if (_disposed) {
      return Future<void>.value();
    }
    _pending = _pending?.merge(request) ?? request;
    if (request.showFeedback) {
      showMessageSyncFeedback();
    } else if (request.showFailureFeedback) {
      monitorMessageSyncFailure();
    }
    final active = _inFlight;
    if (active != null) {
      return active;
    }

    final epoch = _epoch;
    late final Future<void> next;
    next = _drain(epoch, executor).whenComplete(() {
      if (identical(_inFlight, next)) {
        _inFlight = null;
        if (!_disposed && epoch == _epoch) {
          // 反馈覆盖一次校准与合并的尾随请求，避免多个触发源造成闪动。
          if (_feedbackRequested) {
            _setFeedback(
              _messageSyncFailed
                  ? SessionSyncFeedback.failed
                  : SessionSyncFeedback.idle,
            );
          }
          _feedbackRequested = false;
        }
      }
    });
    _inFlight = next;
    return next;
  }

  /// 空间切换或页面销毁后使尚未开始的尾随任务失效。
  ///
  /// 已经进入网络层的 Future 无法取消，但执行方仍应结合 mounted/页面 generation
  /// 拒绝写回；调度器保证该任务结束后不会继续启动旧队列。
  void invalidate() {
    _epoch += 1;
    _pending = null;
    _feedbackRequested = false;
    _messageSyncFailed = false;
    if (!_disposed) {
      _setFeedback(SessionSyncFeedback.idle);
    }
  }

  /// 显式请求显示加载反馈；后台校准保持静默。
  void showMessageSyncFeedback() {
    if (_disposed) {
      return;
    }
    _feedbackRequested = true;
    _setFeedback(SessionSyncFeedback.loading);
  }

  /// 后台校准不显示 Loading，但仍记录内部同步结果。
  void monitorMessageSyncFailure() {
    if (_disposed) {
      return;
    }
    _feedbackRequested = true;
  }

  /// 只记录消息读取结果，授权/配置等旁路模块失败不冒充消息加载失败。
  void recordMessageSyncResult({required bool succeeded}) {
    if (_disposed || _executingEpoch != _epoch) {
      return;
    }
    _messageSyncFailed = !succeeded;
    if (succeeded &&
        !_feedbackRequested &&
        _feedback == SessionSyncFeedback.failed) {
      _setFeedback(SessionSyncFeedback.idle);
    }
  }

  void dispose() {
    if (_disposed) {
      return;
    }
    invalidate();
    _disposed = true;
  }

  Future<void> _drain(int epoch, SessionSyncExecutor executor) async {
    _executingEpoch = epoch;
    while (epoch == _epoch) {
      final request = _pending;
      if (request == null) {
        return;
      }
      _pending = null;
      _runGeneration += 1;
      try {
        await executor(request, _runGeneration);
      } catch (_) {
        recordMessageSyncResult(succeeded: false);
        rethrow;
      }
    }
  }
}
