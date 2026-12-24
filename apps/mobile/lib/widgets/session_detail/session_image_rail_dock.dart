import 'dart:async';

import 'package:flutter/material.dart';

import '../../di/app_scope.dart';
import '../../l10n/app_text.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';

/// 只管理浮图的可见性，保留滚轮子树，缩边不重新解析或下载图片。
class SessionImageRailDock extends StatefulWidget {
  const SessionImageRailDock({
    super.key,
    required this.child,
    required this.height,
    required this.count,
    required this.hidden,
    required this.previewing,
    this.collapseRequestId = 0,
    this.accessibilityFocused = false,
    this.onExpanded,
  });

  final Widget child;
  final double height;
  final int count;
  final bool hidden;
  final bool previewing;
  final int collapseRequestId;
  final bool accessibilityFocused;
  final VoidCallback? onExpanded;

  @override
  State<SessionImageRailDock> createState() => _SessionImageRailDockState();
}

class _SessionImageRailDockState extends State<SessionImageRailDock>
    with WidgetsBindingObserver {
  Timer? _idle;
  final _pointers = <int>{};
  bool _docked = false;
  bool _animationDone = false;
  bool _wheelScrolling = false;
  bool _focused = false;
  bool _foreground = true;

  bool get _canIdle =>
      !_docked &&
      !widget.hidden &&
      !widget.previewing &&
      _foreground &&
      !widget.accessibilityFocused &&
      !(_focused &&
          _binding.focusManager.highlightMode ==
              FocusHighlightMode.traditional) &&
      !_wheelScrolling &&
      _pointers.isEmpty;

  late final _binding = AppScope.read(context).binding;
  @override
  void initState() {
    super.initState();
    _binding.addObserver(this);
    _binding.focusManager.addHighlightModeListener(_onHighlightMode);
    final state = _binding.lifecycleState;
    _foreground = state == null || state == AppLifecycleState.resumed;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncIdle();
  }

  @override
  void didUpdateWidget(covariant SessionImageRailDock oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.hidden != oldWidget.hidden ||
        widget.previewing != oldWidget.previewing ||
        widget.accessibilityFocused != oldWidget.accessibilityFocused) {
      if (widget.hidden) {
        _pointers.clear();
        _wheelScrolling = false;
      }
      _syncIdle(restart: true);
    }
    if (widget.collapseRequestId != oldWidget.collapseRequestId) _dock();
    // Token流和图片目录更新不延长闲置时间，也不把已经收起的滚轮撑开。
  }

  void _onHighlightMode(FocusHighlightMode mode) {
    // 手机触摸可能留下输入焦点，只在真实键盘导航时用焦点暂停计时。
    _syncIdle(restart: true);
  }

  void _dock() {
    if (!mounted || !_canIdle) return;
    _idle?.cancel();
    _idle = null;
    setState(() {
      _docked = true;
      _animationDone = AppMotion.disabled(context);
    });
  }

  void _syncIdle({bool restart = false}) {
    if (!_canIdle || restart) {
      _idle?.cancel();
      _idle = null;
    }
    if (!_canIdle) return;
    _idle ??= Timer(const Duration(seconds: 4), () {
      _idle = null;
      _dock();
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    if (!_foreground) {
      _pointers.clear();
      _wheelScrolling = false;
    }
    _syncIdle(restart: true);
  }

  void _releasePointer(PointerEvent event) {
    _pointers.remove(event.pointer);
    _syncIdle(restart: true);
  }

  bool _onScroll(ScrollNotification notification) {
    if (notification.depth == 0) {
      if (notification is ScrollStartNotification) _wheelScrolling = true;
      if (notification is ScrollEndNotification) _wheelScrolling = false;
      _syncIdle(restart: notification is ScrollEndNotification);
    }
    // 图片手势独立，不触发正文的上拉历史或滚动隐藏。
    return true;
  }

  void _expand() {
    setState(() {
      _docked = false;
      _animationDone = false;
    });
    _syncIdle(restart: true);
    widget.onExpanded?.call();
  }

  @override
  void dispose() {
    _idle?.cancel();
    _binding.removeObserver(this);
    _binding.focusManager.removeHighlightModeListener(_onHighlightMode);
    super.dispose();
  }

  Widget _handle() {
    final tokens = context.appThemeTokens;
    return Align(
      alignment: Alignment.centerRight,
      child: Semantics(
        label: context.tr('会话图片'),
        value: '${widget.count}',
        hint: context.tr('展开图片'),
        button: true,
        onTap: _expand,
        excludeSemantics: true,
        child: Tooltip(
          message: context.tr('展开图片'),
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              key: const ValueKey('session-image-dock-handle'),
              onTap: _expand,
              borderRadius: const BorderRadius.horizontal(
                left: Radius.circular(12),
              ),
              child: SizedBox(
                width: 48,
                height: 64,
                child: Align(
                  alignment: Alignment.centerRight,
                  child: Container(
                    key: const ValueKey('session-image-dock-tab'),
                    width: 28,
                    height: 56,
                    decoration: BoxDecoration(
                      color: tokens.surfaceRaised,
                      border: Border.all(color: tokens.border),
                      borderRadius: const BorderRadius.horizontal(
                        left: Radius.circular(12),
                      ),
                    ),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(
                          widget.count == 0
                              ? Icons.refresh_rounded
                              : Icons.photo_library_outlined,
                          size: 18,
                          color: tokens.textSecondary,
                        ),
                        if (widget.count > 0) ...[
                          const SizedBox(height: 4),
                          Text(
                            widget.count > 99 ? '99+' : '${widget.count}',
                            textScaler: TextScaler.noScaling,
                            style: TextStyle(
                              fontSize: 11,
                              color: tokens.textSecondary,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final duration = AppMotion.resolve(context, AppMotion.standard);
    return Offstage(
      offstage: widget.hidden,
      child: Focus(
        canRequestFocus: false,
        // 这里只观察子控件焦点，不把滚轮标签和数量合并成新的读屏节点。
        includeSemantics: false,
        onFocusChange: (focused) {
          _focused = focused;
          _syncIdle(restart: true);
        },
        child: Listener(
          onPointerDown: (event) {
            _pointers.add(event.pointer);
            _syncIdle();
          },
          onPointerUp: _releasePointer,
          onPointerCancel: _releasePointer,
          onPointerSignal: (_) => _syncIdle(restart: true),
          child: SizedBox(
            width: 118,
            height: widget.height,
            child: Stack(
              children: [
                Positioned.fill(
                  child: ClipRect(
                    child: Offstage(
                      offstage: _docked && _animationDone,
                      child: ExcludeFocus(
                        excluding: widget.hidden || _docked,
                        child: IgnorePointer(
                          ignoring: _docked,
                          child: ExcludeSemantics(
                            excluding: _docked,
                            child: AnimatedSlide(
                              offset: _docked
                                  ? const Offset(1, 0)
                                  : Offset.zero,
                              duration: duration,
                              curve: AppMotion.stateCurve,
                              child: AnimatedOpacity(
                                opacity: _docked ? 0 : 1,
                                duration: duration,
                                onEnd: () {
                                  if (mounted && _docked && !_animationDone) {
                                    setState(() => _animationDone = true);
                                  }
                                },
                                child: TickerMode(
                                  enabled: !widget.hidden && !_docked,
                                  child:
                                      NotificationListener<ScrollNotification>(
                                        onNotification: _onScroll,
                                        child: Padding(
                                          padding: const EdgeInsets.only(
                                            right: 6,
                                          ),
                                          child: widget.child,
                                        ),
                                      ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                // Stack本身不接收点击；收起时只有48×64入口拦截手势。
                if (_docked) _handle(),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
