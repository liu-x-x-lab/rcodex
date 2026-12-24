import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../routing/app_router.dart';
import '../../di/app_scope.dart';
import '../../features/session_detail/state/preview_access.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/chat_image.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';
import 'session_image_rail_dock.dart';
import 'session_image_thumbnail.dart';
import '../chat_image_viewer.dart';

/// 图片滚轮只响应图片区域，保持透明间隙和流水原有尺寸。
class SessionImageRail extends StatefulWidget {
  const SessionImageRail({
    super.key,
    required this.images,
    required this.gatewayConfig,
    required this.namespaceId,
    required this.sessionId,
    required this.collapseRequests,
    this.suppressed = false,
    required this.maxHeight,
    this.onRetryHistory,
    this.onRequestHistory,
  });
  final List<SessionImageItem> images;
  final AuthConfig gatewayConfig;
  final String namespaceId;
  final String sessionId;
  final ValueListenable<int> collapseRequests;
  final bool suppressed;
  final double maxHeight;
  final VoidCallback? onRetryHistory;
  final VoidCallback? onRequestHistory;

  @override
  State<SessionImageRail> createState() => _SessionImageRailState();
}

class _SessionImageRailState extends State<SessionImageRail> {
  static const itemExtent = 92.0;
  int _selected = 0;
  late FixedExtentScrollController _wheel;
  late List<String> _keys;
  Key _dockKey = UniqueKey();
  bool _previewing = false;
  String? _accessibilityFocus;

  @override
  void initState() {
    super.initState();
    _keys = widget.images.map((e) => e.key).toList();
    _wheel = FixedExtentScrollController();
  }

  @override
  void didUpdateWidget(covariant SessionImageRail oldWidget) {
    super.didUpdateWidget(oldWidget);
    final keys = widget.images.map((e) => e.key).toList();
    final changedSession =
        oldWidget.sessionId != widget.sessionId ||
        oldWidget.namespaceId != widget.namespaceId ||
        !sameImageGateway(oldWidget.gatewayConfig, widget.gatewayConfig);
    if (changedSession) {
      _dockKey = UniqueKey();
      _previewing = false;
    }
    final focus = _accessibilityFocus;
    if (changedSession ||
        widget.suppressed ||
        widget.maxHeight < 80 ||
        (focus == 'wheel' && keys.length < 2) ||
        (focus == 'history' && widget.onRetryHistory == null) ||
        (focus != null &&
            focus.startsWith('image:') &&
            !keys.contains(focus.substring(6)))) {
      _accessibilityFocus = null;
    }
    if (changedSession || !listEquals(keys, _keys)) {
      final selectedKey = _keys.isEmpty
          ? null
          : _keys[_selected.clamp(0, _keys.length - 1)];
      _selected = changedSession
          ? 0
          : math.max(0, keys.indexOf(selectedKey ?? ''));
      final previous = _wheel;
      _wheel = FixedExtentScrollController(initialItem: _selected);
      AppScope.read(
        context,
      ).binding.addPostFrameCallback((_) => previous.dispose());
      _keys = keys;
    }
  }

  @override
  void dispose() {
    _wheel.dispose();
    super.dispose();
  }

  void _move(int delta) {
    final index = (_selected + delta).clamp(0, widget.images.length - 1);
    if (AppMotion.disabled(context)) {
      _wheel.jumpToItem(index);
      return;
    }
    _wheel.animateToItem(
      index,
      duration: AppMotion.standard,
      curve: AppMotion.stateCurve,
    );
  }

  void _onAccessibilityFocus(String identity, bool focused) {
    // 系统无障碍标志也可能来自其他应用，只在图片实际获得读屏焦点时暂停。
    // 先收到新焦点、再收到旧焦点离开时，不能清掉当前正在阅读的节点。
    final next = focused
        ? identity
        : (_accessibilityFocus == identity ? null : _accessibilityFocus);
    if (!mounted || next == _accessibilityFocus) return;
    setState(() => _accessibilityFocus = next);
  }

  Future<void> _openGallery(
    int index,
    ChatImageSourceModel source,
    ResolvedChatImage image,
  ) async {
    if (_previewing) return;
    widget.onRequestHistory?.call();
    setState(() {
      _previewing = true;
      _accessibilityFocus = null;
    });
    final items = List<SessionImageItem>.of(widget.images, growable: false);
    final config = widget.gatewayConfig;
    final namespace = widget.namespaceId;
    final session = widget.sessionId;
    var selectedKey = items[index].key;
    await AppRouter.pushPage<void>(
      context,
      (_) => ChatImageViewerScreen(
        source: source,
        initialProvider: image.provider,
        initialSaveSource: image.saveSource,
        initialIndex: index,
        items: [
          for (final item in items)
            ChatImageViewerItem(
              key: item.key,
              resolveSource: (refresh) => resolveSessionImageSource(
                item: item,
                config: config,
                namespaceId: namespace,
                sessionId: session,
                refresh: refresh,
              ),
            ),
        ],
        onPageChanged: (index) => selectedKey = items[index].key,
      ),
    );
    if (!mounted ||
        widget.sessionId != session ||
        widget.namespaceId != namespace ||
        !sameImageGateway(config, widget.gatewayConfig)) {
      return;
    }
    setState(() => _previewing = false);
    // 预览期间新图片可能插到前面，返回时按身份定位，不使用已经变化的序号。
    final selected = widget.images.indexWhere(
      (item) => item.key == selectedKey,
    );
    if (selected < 0) return;
    setState(() => _selected = selected);
    if (_wheel.hasClients) _wheel.jumpToItem(selected);
  }

  Widget _image(int index) {
    final identity = 'image:${widget.images[index].key}';
    return Semantics(
      label: '${context.tr('图片')} ${index + 1}/${widget.images.length}',
      onDidGainAccessibilityFocus: () => _onAccessibilityFocus(identity, true),
      onDidLoseAccessibilityFocus: () => _onAccessibilityFocus(identity, false),
      child: SizedBox.square(
        dimension: 80,
        child: SessionImageThumbnail(
          key: ValueKey(widget.images[index].key),
          item: widget.images[index],
          config: widget.gatewayConfig,
          namespaceId: widget.namespaceId,
          sessionId: widget.sessionId,
          onOpen: (source, image) => _openGallery(index, source, image),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if ((widget.images.isEmpty && widget.onRetryHistory == null) ||
        widget.maxHeight < 80) {
      return const SizedBox.shrink();
    }
    final height = math.min(300.0, widget.maxHeight);
    final count = widget.images.length;
    final tokens = context.appThemeTokens;
    return ValueListenableBuilder<int>(
      valueListenable: widget.collapseRequests,
      builder: (context, collapseRequestId, child) => SessionImageRailDock(
        key: _dockKey,
        count: count,
        height: height,
        hidden: widget.suppressed,
        collapseRequestId: collapseRequestId,
        previewing: _previewing,
        accessibilityFocused: _accessibilityFocus != null,
        onExpanded: widget.onRequestHistory,
        child: child!,
      ),
      child: RepaintBoundary(
        child: SizedBox(
          key: const ValueKey('session-image-rail'),
          width: 112,
          height: height,
          child: Column(
            children: [
              Expanded(
                child: count < 2
                    ? Center(
                        child: count == 0
                            ? const SizedBox.shrink()
                            : _image(_selected.clamp(0, count - 1)),
                      )
                    : Semantics(
                        label: context.tr('会话图片'),
                        onDidGainAccessibilityFocus: () =>
                            _onAccessibilityFocus('wheel', true),
                        onDidLoseAccessibilityFocus: () =>
                            _onAccessibilityFocus('wheel', false),
                        value: '${_selected + 1}/$count',
                        increasedValue:
                            '${math.min(_selected + 2, count)}/$count',
                        decreasedValue: '${math.max(_selected, 1)}/$count',
                        onIncrease: _selected + 1 < count
                            ? () => _move(1)
                            : null,
                        onDecrease: _selected > 0 ? () => _move(-1) : null,
                        child: ListWheelScrollView.useDelegate(
                          key: ValueKey(_wheel),
                          controller: _wheel,
                          itemExtent: itemExtent,
                          diameterRatio: 8,
                          perspective: 0.001,
                          physics: const FixedExtentScrollPhysics(),
                          onSelectedItemChanged: (index) =>
                              setState(() => _selected = index),
                          childDelegate: ListWheelChildBuilderDelegate(
                            childCount: count,
                            builder: (context, index) => AnimatedBuilder(
                              animation: _wheel,
                              child: _image(index),
                              builder: (context, child) {
                                final current = _wheel.hasClients
                                    ? _wheel.offset / itemExtent
                                    : _selected.toDouble();
                                final distance = (index - current).abs().clamp(
                                  0.0,
                                  2.0,
                                );
                                return Center(
                                  child: Transform.scale(
                                    key: ValueKey('session-image-scale-$index'),
                                    scale: 1.12 - 0.24 * distance,
                                    child: child,
                                  ),
                                );
                              },
                            ),
                          ),
                        ),
                      ),
              ),
              if (widget.onRetryHistory != null)
                Semantics(
                  onDidGainAccessibilityFocus: () =>
                      _onAccessibilityFocus('history', true),
                  onDidLoseAccessibilityFocus: () =>
                      _onAccessibilityFocus('history', false),
                  child: IconButton(
                    onPressed: widget.onRetryHistory,
                    tooltip: context.tr('重试'),
                    icon: const Icon(Icons.refresh_rounded, size: 18),
                    constraints: const BoxConstraints(
                      minHeight: 48,
                      minWidth: 48,
                    ),
                  ),
                )
              else if (count > 1)
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Text(
                    '${_selected + 1} / $count',
                    textScaler: TextScaler.noScaling,
                    style: TextStyle(fontSize: 11, color: tokens.textSecondary),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
