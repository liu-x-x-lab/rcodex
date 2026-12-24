typedef SessionListRefreshAction = Future<void> Function();

/// 串行调度会话列表刷新，并把在途期间的重复触发压缩为一次尾随刷新。
///
/// 队列长度恒定为一：无论 WebSocket 重连、前台恢复和手动刷新在同一轮内
/// 触发多少次，都只会在当前请求结束后再补一次，避免并发覆盖和请求风暴。
class SessionListRefreshScheduler {
  Future<void>? _inFlight;
  bool _pending = false;
  int _epoch = 0;

  bool get hasPendingWork => _inFlight != null || _pending;

  Future<void> schedule(SessionListRefreshAction action) {
    _pending = true;
    final active = _inFlight;
    if (active != null) {
      return active;
    }

    final epoch = _epoch;
    late final Future<void> next;
    next = _drain(epoch, action).whenComplete(() {
      if (identical(_inFlight, next)) {
        _inFlight = null;
      }
    });
    _inFlight = next;
    return next;
  }

  /// 空间切换或页面销毁后丢弃尚未开始的尾随刷新。
  ///
  /// 已发出的网络请求仍由页面 generation 拒绝写回；新空间可以立即启动自己的
  /// 刷新，不必等待旧空间的请求超时。
  void invalidate() {
    _epoch += 1;
    _pending = false;
    _inFlight = null;
  }

  Future<void> _drain(int epoch, SessionListRefreshAction action) async {
    while (epoch == _epoch && _pending) {
      _pending = false;
      await action();
    }
  }
}
