import 'dart:async';

import 'package:flutter/foundation.dart';

import 'taskbot_avatar_state_resolver.dart';

/// 离散状态驱动的居中头像形态控制器：
/// - 滚动迟滞：上翻 `pixels > 56dp` 自动收缩为 `compact`，回落 `<= 20dp` 恢复 `stage`；
/// - 键盘弹起立即切 `compact`，收起后延时 `120ms` 防闪烁恢复；
/// - 视口高度 `< 520dp` 常驻 `compact`；
/// - 空对话首屏强制 `emptyHero` 避免双大头像重复。
class TaskBotCenterStageController {
  TaskBotCenterStageController()
    : modeNotifier = ValueNotifier<TaskBotHeaderMode>(TaskBotHeaderMode.stage);

  static const double compactEnterPx = 56.0;
  static const double compactExitPx = 20.0;
  static const double shortViewportPx = 520.0;

  final ValueNotifier<TaskBotHeaderMode> modeNotifier;
  Timer? _keyboardRestoreTimer;
  bool _isEmptyFeed = false;
  bool _keyboardOpen = false;
  bool _shortViewport = false;
  bool _scrolledCompact = false;
  bool _spotlightOpen = false;
  bool _disposed = false;

  TaskBotHeaderMode get mode => modeNotifier.value;

  void syncContext({
    required bool isEmptyFeed,
    required bool keyboardOpen,
    required double viewportHeight,
  }) {
    if (_disposed) return;
    final nextShort = viewportHeight < shortViewportPx;
    final wasKeyboardOpen = _keyboardOpen;
    _isEmptyFeed = isEmptyFeed;
    _keyboardOpen = keyboardOpen;
    _shortViewport = nextShort;

    if (keyboardOpen) {
      _keyboardRestoreTimer?.cancel();
      _keyboardRestoreTimer = null;
      _spotlightOpen = false;
      _emitResolvedMode();
      return;
    }

    if (wasKeyboardOpen && !keyboardOpen) {
      if (isEmptyFeed) {
        // 空态切换无需等待键盘收起 120ms 防抖窗口，立刻进入 emptyHero。
        _keyboardRestoreTimer?.cancel();
        _keyboardRestoreTimer = null;
        _emitResolvedMode();
        return;
      }
      _keyboardRestoreTimer?.cancel();
      _keyboardRestoreTimer = Timer(const Duration(milliseconds: 120), () {
        if (!_disposed && !_keyboardOpen) {
          _emitResolvedMode();
        }
      });
      return;
    }

    _emitResolvedMode();
  }

  void handleScrollPixels(double pixels) {
    if (_disposed) return;
    var nextScrolled = _scrolledCompact;
    if (!_scrolledCompact && pixels > compactEnterPx) {
      nextScrolled = true;
    } else if (_scrolledCompact && pixels <= compactExitPx) {
      nextScrolled = false;
    }
    if (nextScrolled == _scrolledCompact) return;
    _scrolledCompact = nextScrolled;
    _emitResolvedMode();
  }

  void openSpotlight() {
    if (_disposed || _isEmptyFeed) return;
    _spotlightOpen = true;
    _emitResolvedMode();
  }

  void closeSpotlight() {
    if (_disposed || !_spotlightOpen) return;
    _spotlightOpen = false;
    _emitResolvedMode();
  }

  void resetForTarget() {
    if (_disposed) return;
    _keyboardRestoreTimer?.cancel();
    _keyboardRestoreTimer = null;
    _scrolledCompact = false;
    _spotlightOpen = false;
    _emitResolvedMode();
  }

  void _emitResolvedMode() {
    final TaskBotHeaderMode next;
    if (_isEmptyFeed) {
      _spotlightOpen = false;
      next = TaskBotHeaderMode.emptyHero;
    } else if (_spotlightOpen) {
      next = TaskBotHeaderMode.spotlight;
    } else if (_keyboardOpen || _shortViewport || _scrolledCompact) {
      next = TaskBotHeaderMode.compact;
    } else {
      next = TaskBotHeaderMode.stage;
    }
    if (modeNotifier.value != next) {
      modeNotifier.value = next;
    }
  }

  void dispose() {
    _disposed = true;
    _keyboardRestoreTimer?.cancel();
    _keyboardRestoreTimer = null;
    modeNotifier.dispose();
  }
}
