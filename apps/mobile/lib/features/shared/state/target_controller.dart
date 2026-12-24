import 'package:flutter/foundation.dart';

/// 每个目标独占一个控制器。切换时先释放旧实例，让进行中的回包自动失效。
abstract class TargetController extends ChangeNotifier {
  bool _disposed = false;
  bool _started = false;
  bool get active => !_disposed;

  void initialize() {
    if (_started || !active) return;
    _started = true;
    onStart();
  }

  @protected
  void onStart() {}

  void change(VoidCallback apply) {
    if (!active) return;
    apply();
    notifyListeners();
  }

  @override
  void dispose() {
    if (!active) return;
    _disposed = true;
    super.dispose();
  }
}
