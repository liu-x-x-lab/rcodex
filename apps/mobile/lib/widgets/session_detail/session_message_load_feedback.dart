import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../di/app_scope.dart';
import '../../features/session_detail/state/conversation_access.dart';
import '../../theme/app_motion.dart';
import 'older_events_load_header.dart';

/// 只负责提示的显示时长与淡出，不持有消息、网络任务、分页或滚动状态。
class SessionMessageLoadFeedback extends StatefulWidget {
  const SessionMessageLoadFeedback({
    super.key,
    required this.loadingOlder,
    this.syncFeedback,
  });

  final bool loadingOlder;
  final ValueListenable<SessionSyncFeedback>? syncFeedback;

  @override
  State<SessionMessageLoadFeedback> createState() =>
      _SessionMessageLoadFeedbackState();
}

enum _FeedbackPresentation { hidden, older, refresh }

class _SessionMessageLoadFeedbackState
    extends State<SessionMessageLoadFeedback> {
  static const _minimumVisibility = Duration(milliseconds: 520);
  static const _fadeDuration = Duration(milliseconds: 140);
  _FeedbackPresentation _displayed = _FeedbackPresentation.hidden;
  bool _visible = false;
  bool _minimumVisibilityElapsed = false;
  int _presentationGeneration = 0;
  Timer? _minimumVisibilityTimer;

  _FeedbackPresentation get _requested {
    if (widget.loadingOlder) {
      return _FeedbackPresentation.older;
    }
    return switch (widget.syncFeedback?.value) {
      SessionSyncFeedback.loading => _FeedbackPresentation.refresh,
      // 同步失败只结束加载反馈，恢复仍由现有前台/重连入口负责。
      _ => _FeedbackPresentation.hidden,
    };
  }

  bool get _displayingLoading =>
      _displayed == _FeedbackPresentation.older ||
      _displayed == _FeedbackPresentation.refresh;

  @override
  void initState() {
    super.initState();
    widget.syncFeedback?.addListener(_syncPresentation);
    _syncPresentation();
  }

  @override
  void didUpdateWidget(SessionMessageLoadFeedback oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.syncFeedback != widget.syncFeedback) {
      oldWidget.syncFeedback?.removeListener(_syncPresentation);
      widget.syncFeedback?.addListener(_syncPresentation);
    }
    _syncPresentation();
  }

  @override
  void dispose() {
    widget.syncFeedback?.removeListener(_syncPresentation);
    _minimumVisibilityTimer?.cancel();
    super.dispose();
  }

  void _syncPresentation() {
    if (!mounted) {
      return;
    }
    final desired = _requested;
    final wantsLoading =
        desired == _FeedbackPresentation.older ||
        desired == _FeedbackPresentation.refresh;
    if (wantsLoading) {
      if (_displayed == desired && _visible) {
        return;
      }
      final startsLoading = !_displayingLoading || !_visible;
      setState(() {
        _displayed = desired;
        _visible = true;
      });
      if (startsLoading) {
        _minimumVisibilityTimer?.cancel();
        _minimumVisibilityElapsed = false;
        final generation = ++_presentationGeneration;
        AppScope.read(context).binding.addPostFrameCallback((_) {
          if (!mounted || generation != _presentationGeneration) {
            return;
          }
          // 从真正呈现首帧开始计时；只延迟提示退出，不延迟正文提交或续批。
          // 用一次 Timer 而非系统时钟差值，避免时间校准影响退出，也便于时序回归。
          _minimumVisibilityTimer = Timer(_minimumVisibility, () {
            _minimumVisibilityTimer = null;
            _minimumVisibilityElapsed = true;
            _syncPresentation();
          });
        });
      }
      return;
    }

    if (_displayingLoading && _visible) {
      if (!_minimumVisibilityElapsed) {
        return;
      }
    }
    _minimumVisibilityTimer?.cancel();
    _minimumVisibilityTimer = null;
    if (_visible) {
      setState(() => _visible = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_displayed == _FeedbackPresentation.hidden) {
      return const SizedBox.shrink();
    }
    final fadeDuration = AppMotion.resolve(context, _fadeDuration);
    if (!_visible && fadeDuration == Duration.zero) {
      return const SizedBox.shrink();
    }
    return IgnorePointer(
      child: AnimatedOpacity(
        opacity: _visible ? 1 : 0,
        duration: fadeDuration,
        onEnd: () {
          if (mounted && !_visible) {
            setState(() => _displayed = _FeedbackPresentation.hidden);
          }
        },
        child: OlderEventsLoadingIndicator(
          label: _displayed == _FeedbackPresentation.older
              ? '正在加载更早消息…'
              : '正在加载消息…',
        ),
      ),
    );
  }
}
