import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// 仅在拖拽结束、读屏步进或复位时写入，窗口缩放只影响显示。
class SessionSplitPreference {
  static const key = 'ui.split_side_pane_width';
  double? width;
  bool _edited = false;

  Future<void> load() async {
    try {
      final value = (await SharedPreferences.getInstance()).get(key);
      if (!_edited &&
          value is double &&
          value.isFinite &&
          value >= 220 &&
          value <= 420) {
        width = value;
      }
    } catch (e) {
      debugPrint('读取侧栏宽度失败 $e');
    }
  }

  Future<void> save(double? next) async {
    _edited = true;
    width = next;
    try {
      final prefs = await SharedPreferences.getInstance();
      if (width != next) return;
      final saved = next == null
          ? await prefs.remove(key)
          : await prefs.setDouble(key, next);
      if (!saved) debugPrint('未能保存侧栏宽度');
    } catch (e) {
      debugPrint('保存侧栏宽度失败 $e');
    }
  }
}
