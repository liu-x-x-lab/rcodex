import 'package:flutter/foundation.dart';

/// 页面更换数据源时旧控制器随之释放，迟到的请求不得再通知视图。
abstract class ViewController extends ChangeNotifier {
  bool _disposed = false;
  bool get mounted => !_disposed;
  void update(VoidCallback change) {
    if (!mounted) return;
    change();
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}
