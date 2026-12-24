import '../di/platform_binding.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import 'session_conversation_scroll_controller.dart';

/// App 会话流水唯一的滚动位置维护者。
///
/// Screen 只发送跟随最新、定位搜索等语义命令；用户阅读意图、命令取消及其
/// ScrollController 的布局校准集中维护，避免异步入口互相覆盖位置。
final class SessionConversationPositionController extends ChangeNotifier {
  final void Function(void Function(Duration)) addPostFrameCallback;
  final VoidCallback scheduleFrame;
  SessionConversationPositionController({
    ScrollController? scrollController,
    this.addPostFrameCallback = PlatformBinding.addPostFrameCallback,
    this.scheduleFrame = PlatformBinding.scheduleFrame,
  }) : scrollController =
           scrollController ?? SessionConversationScrollController(),
       _ownsScrollController = scrollController == null {
    this.scrollController.addListener(_handleMetricsChanged);
    final controller = this.scrollController;
    if (controller is SessionConversationScrollController) {
      controller.shouldFollowLatest = () => shouldFollowContent;
    }
  }

  static const double _nearBottomThreshold = 120;
  static const double _bottomTolerance = 1;
  static const Duration _scrollDuration = Duration(milliseconds: 280);
  final ScrollController scrollController;
  final bool _ownsScrollController;

  bool _followingLatest = true;
  bool _isNearBottom = true;
  bool _userDragActive = false;
  bool _movedTowardLatest = false;
  bool _disposed = false;
  int _commandGeneration = 0;
  bool get followingLatest => _followingLatest;

  bool get shouldFollowContent =>
      _followingLatest && _isNearBottom && !_userDragActive;

  double get pendingScrollDelta =>
      scrollController is SessionConversationScrollController
      ? (scrollController as SessionConversationScrollController)
            .pendingScrollDelta
      : 0;

  VoidCallback? _layoutLatest;
  VoidCallback? _layoutTop;
  void Function(GlobalKey)? _layoutEntry;
  VoidCallback? revealAgentRelationships;
  ValueChanged<String>? revealAgent;

  /// 直接以目标行作为懒列表分界，未挂载的历史行也能定位，无需估算高度。
  void revealEntry(GlobalKey key, {GlobalKey? childKey}) {
    pauseForUserReading();
    _layoutEntry?.call(key);
    if (childKey == null) return;
    final command = _commandGeneration;
    // 懒列表先挂载整张卡片，再定位卡内任务；用户开始滚动后不再抢夺位置。
    _runAfterFrame(() {
      final target = childKey.currentContext;
      if (target != null && _isCommandCurrent(command)) {
        unawaited(
          Scrollable.ensureVisible(
            target,
            alignmentPolicy: ScrollPositionAlignmentPolicy.keepVisibleAtEnd,
          ),
        );
      }
    });
  }

  void attachLayout({
    required VoidCallback onLatest,
    required VoidCallback onTop,
    void Function(GlobalKey)? onEntry,
    required double? Function() leadingExtent,
    required VoidCallback invalidateLayout,
  }) {
    _layoutLatest = onLatest;
    _layoutTop = onTop;
    _layoutEntry = onEntry;
    final controller = scrollController;
    if (controller is SessionConversationScrollController) {
      controller.managedLayout = true;
      controller.leadingExtent = leadingExtent;
      controller.invalidateLayout = invalidateLayout;
    }
  }

  void detachLayout() {
    _layoutLatest = null;
    _layoutTop = null;
    _layoutEntry = null;
    final controller = scrollController;
    if (controller is SessionConversationScrollController) {
      controller.managedLayout = false;
      controller.leadingExtent = null;
      controller.invalidateLayout = null;
    }
  }

  void prepareLayout({double? anchorTop, bool latest = false}) {
    final controller = scrollController;
    if (controller is SessionConversationScrollController) {
      controller.prepareLayout(anchorTop: anchorTop, latest: latest);
    }
  }

  void handleMetricsNotification(ScrollMetricsNotification notification) {
    if (notification.depth == 0) _updateMetrics(notification.metrics);
  }

  bool get isNearBottom => _isNearBottom;
  bool get showScrollToLatest => !_followingLatest || !_isNearBottom;

  /// 接收 Viewport 上报的真实手势。用户触摸列表时立即取消旧自动定位；只有明确
  /// 向旧内容方向移动才暂停跟随，明确滑到底部并结束手势才恢复。
  bool handleScrollNotification(
    ScrollNotification notification, {
    required bool loadingOlder,
  }) {
    if (notification.depth != 0 || notification.metrics.axis != Axis.vertical) {
      return false;
    }

    if (notification is ScrollStartNotification &&
        notification.dragDetails != null) {
      _userDragActive = true;
      _movedTowardLatest = false;
      _markUserInteraction();
      return false;
    }

    if (notification is ScrollUpdateNotification &&
        notification.dragDetails != null) {
      _markUserInteraction();
      final delta = notification.scrollDelta ?? 0;
      if (delta < 0) {
        pauseForUserReading();
      } else if (delta > 0) {
        _movedTowardLatest = true;
      }
      return false;
    }

    if (notification is OverscrollNotification &&
        notification.dragDetails != null) {
      _markUserInteraction();
      if (notification.overscroll < 0) {
        pauseForUserReading();
      } else if (notification.overscroll > 0) {
        _movedTowardLatest = true;
      }
      return false;
    }

    if (notification is ScrollEndNotification) {
      final reachedLatest =
          _userDragActive &&
          _movedTowardLatest &&
          !loadingOlder &&
          _isAtBottom(notification.metrics);
      _userDragActive = false;
      _movedTowardLatest = false;
      if (reachedLatest) {
        _setFollowingLatest(true);
        _updateMetrics(notification.metrics);
      }
    }
    return false;
  }

  /// 用户开始阅读旧内容时暂停跟随，同时让所有尚未执行的定位命令失效。
  void pauseForUserReading() {
    _markUserInteraction();
    _setFollowingLatest(false);
  }

  /// 缓存首帧或首次远端数据提交后跟随当前最新位置。
  void followInitialContent() {
    _setFollowingLatest(true);
    _scheduleBottomSettle(force: true);
  }

  /// 发送新需求后优先显示刚发送的用户消息；目标尚未挂载时退化到最新位置。
  void followSubmittedMessage(GlobalKey? Function() resolveTargetKey) {
    _setFollowingLatest(true);
    final command = ++_commandGeneration;
    _runAfterFrame(() {
      if (!_isCommandCurrent(command)) {
        return;
      }
      final targetContext = resolveTargetKey()?.currentContext;
      if (targetContext == null) {
        if (_layoutLatest != null) {
          _layoutLatest!();
        } else {
          _settleToBottom(command: command);
        }
        return;
      }
      unawaited(
        _ensureVisible(targetContext, command: command, alignment: 0.16),
      );
    });
  }

  /// 会话数据发生变化。普通更新只能在用户仍处于跟随状态且更新前靠近底部时跟随；
  /// 强制跟随只用于用户明确提交/恢复初始内容等语义入口。
  void handleConversationChanged({
    required bool loadingOlder,
    bool forceFollow = false,
  }) {
    if (forceFollow) {
      _setFollowingLatest(true);
      _scheduleBottomSettle(force: true);
      return;
    }
    if (loadingOlder || !_followingLatest || !_isNearBottom) {
      _notifyIfNeeded();
      return;
    }
    _scheduleBottomSettle(force: false);
  }

  /// 搜索属于用户主动离开最新位置，定位完成后保持阅读状态。
  void revealSearchResult(GlobalKey targetKey) {
    _setFollowingLatest(false);
    final command = ++_commandGeneration;
    _runAfterFrame(() {
      if (!_isCommandCurrent(command)) {
        return;
      }
      final targetContext = targetKey.currentContext;
      if (targetContext == null) {
        return;
      }
      unawaited(
        _ensureVisible(targetContext, command: command, alignment: 0.18),
      );
    });
  }

  /// 用户点击“回到最新”。这是恢复跟随的唯一显式按钮入口。
  void scrollToLatest() {
    _setFollowingLatest(true);
    _scheduleBottomSettle(force: true);
  }

  /// 标题栏回到顶部属于主动阅读旧内容，不会自动加载历史。
  void scrollToTop() {
    pauseForUserReading();
    if (_layoutTop != null) {
      _layoutTop!();
      return;
    }
    final command = ++_commandGeneration;
    _runAfterFrame(() {
      if (!_isCommandCurrent(command) || !scrollController.hasClients) {
        return;
      }
      final position = scrollController.position;
      unawaited(
        _animateTo(
          position,
          _clampOffset(position, position.minScrollExtent),
          command,
        ),
      );
    });
  }

  /// 键盘、输入栏、Plan 或文件列表改变可用高度时，先把越界 offset 收回合法范围；
  /// 只有仍跟随且此前靠近底部时才继续校准到最新位置。
  void handleViewportSizeChanged({required bool loadingOlder}) {
    if (_layoutLatest != null) return;
    final command = ++_commandGeneration;
    _runAfterFrame(() {
      if (!_isCommandCurrent(command) || !scrollController.hasClients) {
        return;
      }
      final position = scrollController.position;
      final clamped = _clampOffset(position, position.pixels);
      if ((clamped - position.pixels).abs() > _bottomTolerance) {
        position.jumpTo(clamped);
      }
      if (!loadingOlder && _followingLatest && _isNearBottom) {
        final target = _clampOffset(position, position.maxScrollExtent);
        if ((target - position.pixels).abs() > _bottomTolerance) {
          position.jumpTo(target);
        }
      }
      _handleMetricsChanged();
    });
  }

  void _scheduleBottomSettle({required bool force}) {
    final command = ++_commandGeneration;
    if (_layoutLatest != null) {
      if (force && !_userDragActive && !_isNearBottom) {
        _isNearBottom = true;
        _notifyIfNeeded();
      }
      if (!_userDragActive && (force || shouldFollowContent)) _layoutLatest!();
      return;
    }
    _runAfterFrame(() {
      if (!_isCommandCurrent(command)) {
        return;
      }
      if (_layoutLatest != null) return;
      if (force) {
        _settleToBottom(command: command);
        return;
      }
      unawaited(_animateToBottom(command));
    });
  }

  void _runAfterFrame(VoidCallback callback) {
    addPostFrameCallback((_) => callback());
    // 纯控制器命令未必伴随页面 setState；显式请求一帧，避免回调永久等待。
    scheduleFrame();
  }

  Future<void> _animateToBottom(int command) async {
    if (!_isCommandCurrent(command) || !scrollController.hasClients) {
      return;
    }
    final position = scrollController.position;
    await _animateTo(
      position,
      _clampOffset(position, position.maxScrollExtent),
      command,
    );
  }

  Future<void> _animateTo(
    ScrollPosition position,
    double target,
    int command,
  ) async {
    if (!_isCommandCurrent(command) ||
        !scrollController.hasClients ||
        !identical(scrollController.position, position)) {
      return;
    }
    try {
      await position.animateTo(
        target,
        duration: _scrollDuration,
        curve: Curves.easeOutCubic,
      );
    } on FlutterError {
      // 页面切换或 ScrollPosition 更换时让旧命令自然失效。
    }
    if (_isCommandCurrent(command)) {
      _handleMetricsChanged();
    }
  }

  Future<void> _ensureVisible(
    BuildContext targetContext, {
    required int command,
    required double alignment,
  }) async {
    if (!_isCommandCurrent(command)) {
      return;
    }
    try {
      await Scrollable.ensureVisible(
        targetContext,
        alignment: alignment,
        duration: _scrollDuration,
        curve: Curves.easeOutCubic,
      );
    } on FlutterError {
      // 懒列表可能在动画开始前回收目标条目；保持当前位置即可。
    }
    if (_isCommandCurrent(command)) {
      _handleMetricsChanged();
    }
  }

  // 兼容独立 ScrollView 的单次定位；正式会话视口由 attachLayout 的布局协议处理。
  void _settleToBottom({required int command}) {
    if (!_isCommandCurrent(command) || !scrollController.hasClients) return;
    final position = scrollController.position;
    final target = _clampOffset(position, position.maxScrollExtent);
    if ((target - position.pixels).abs() > _bottomTolerance) {
      position.jumpTo(target);
    }
    _handleMetricsChanged();
  }

  void _handleMetricsChanged() {
    if (_disposed || !scrollController.hasClients) {
      return;
    }
    _updateMetrics(scrollController.position);
  }

  void _updateMetrics(ScrollMetrics metrics) {
    if (!metrics.hasContentDimensions || !metrics.hasPixels) {
      return;
    }
    final normalizedPixels = metrics.pixels
        .clamp(metrics.minScrollExtent, metrics.maxScrollExtent)
        .toDouble();
    final distanceToBottom = (metrics.maxScrollExtent - normalizedPixels)
        .clamp(0, double.infinity)
        .toDouble();
    final nextIsNearBottom = distanceToBottom <= _nearBottomThreshold;
    if (nextIsNearBottom == _isNearBottom) {
      return;
    }
    _isNearBottom = nextIsNearBottom;
    _notifyIfNeeded();
  }

  bool _isAtBottom(ScrollMetrics metrics) {
    if (!metrics.hasContentDimensions || !metrics.hasPixels) {
      return false;
    }
    final normalizedPixels = metrics.pixels
        .clamp(metrics.minScrollExtent, metrics.maxScrollExtent)
        .toDouble();
    return metrics.maxScrollExtent - normalizedPixels <= 24;
  }

  double _clampOffset(ScrollMetrics metrics, double offset) {
    if (!offset.isFinite ||
        !metrics.minScrollExtent.isFinite ||
        !metrics.maxScrollExtent.isFinite ||
        metrics.maxScrollExtent < metrics.minScrollExtent) {
      return metrics.minScrollExtent;
    }
    return offset
        .clamp(metrics.minScrollExtent, metrics.maxScrollExtent)
        .toDouble();
  }

  void _markUserInteraction() {
    _commandGeneration += 1;
    final controller = scrollController;
    if (controller is SessionConversationScrollController) {
      controller.cancelPendingLayout();
    }
  }

  void _setFollowingLatest(bool value) {
    if (_followingLatest == value) {
      return;
    }
    _followingLatest = value;
    _notifyIfNeeded();
  }

  bool _isCommandCurrent(int command) =>
      !_disposed && command == _commandGeneration;

  void _notifyIfNeeded() {
    if (!_disposed) {
      notifyListeners();
    }
  }

  @override
  void dispose() {
    if (_disposed) {
      return;
    }
    _disposed = true;
    _commandGeneration += 1;
    scrollController.removeListener(_handleMetricsChanged);
    if (_ownsScrollController) {
      scrollController.dispose();
    }
    super.dispose();
  }
}
