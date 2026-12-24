import 'package:flutter/foundation.dart';

/// 在帧后发送结束快照，弹层退场时仍允许读取，最后一个监听解绑后再释放。
class LiveSheetNotifier<T> extends ValueNotifier<T> {
  LiveSheetNotifier(super.value);
  bool _retired = false;
  bool _disposed = false;

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    super.dispose();
  }

  void retire(T terminal) {
    if (_retired || _disposed) return;
    value = terminal;
    _retired = true;
    if (!hasListeners) dispose();
  }

  @override
  void removeListener(VoidCallback listener) {
    super.removeListener(listener);
    if (_retired && !hasListeners) dispose();
  }
}
