import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../l10n/app_text.dart';
import '../models/remote_session.dart';
import '../models/session_edge_switcher.dart';
import '../utils/app_haptics.dart';
import '../theme/app_theme_tokens.dart';
import 'session_console_pixel_status.dart';

class SessionEdgeSwitcherOverlay extends StatefulWidget {
  const SessionEdgeSwitcherOverlay({
    super.key,
    required this.candidates,
    required this.selectedSessionId,
    required this.placement,
    required this.onSelectSession,
    required this.onPlacementChanged,
    this.unreadSessionIds = const {},
  });

  static const double itemExtent = 44;
  static const int maxVisibleItems = 6;

  final List<SessionEdgeCandidate> candidates;
  final String? selectedSessionId;
  final SessionEdgePlacement placement;
  final ValueChanged<RemoteSessionModel> onSelectSession;
  final ValueChanged<SessionEdgePlacement> onPlacementChanged;
  final Set<String> unreadSessionIds;

  @override
  State<SessionEdgeSwitcherOverlay> createState() =>
      _SessionEdgeSwitcherOverlayState();
}

class _SessionEdgeSwitcherOverlayState
    extends State<SessionEdgeSwitcherOverlay> {
  static const double _surfaceWidth = 56;
  static const double _hitWidth = 64;
  static const double _surfaceEdgeInset = 8;
  static const double _surfaceVerticalPadding = 10;
  static const double _circleExtent = 40;
  static const double _topReservedSpace = 64;
  static const double _bottomReservedSpace = 92;

  final GlobalKey _layoutKey = GlobalKey();
  final GlobalKey _capsuleKey = GlobalKey();
  final ScrollController _scrollController = ScrollController();
  late SessionEdgePlacement _placement;
  bool _dragging = false;
  double _dragAnchorDy = 0;

  @override
  void initState() {
    super.initState();
    _placement = widget.placement.normalized();
    AppScope.read(context).binding.addPostFrameCallback((_) {
      _ensureSelectedVisible();
    });
  }

  @override
  void didUpdateWidget(covariant SessionEdgeSwitcherOverlay oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_dragging &&
        (widget.placement.side != oldWidget.placement.side ||
            widget.placement.verticalFraction !=
                oldWidget.placement.verticalFraction)) {
      _placement = widget.placement.normalized();
    }
    if (widget.selectedSessionId != oldWidget.selectedSessionId ||
        !_sameCandidateIds(widget.candidates, oldWidget.candidates)) {
      AppScope.read(context).binding.addPostFrameCallback((_) {
        _ensureSelectedVisible();
      });
    }
  }

  @override
  void dispose() {
    _scrollController.dispose();
    super.dispose();
  }

  void _ensureSelectedVisible() {
    if (!mounted || !_scrollController.hasClients) {
      return;
    }
    final selectedId = widget.selectedSessionId;
    final index = widget.candidates.indexWhere(
      (candidate) => candidate.session.id == selectedId,
    );
    if (index < 0) {
      return;
    }

    final viewportExtent =
        math.min(
          widget.candidates.length,
          SessionEdgeSwitcherOverlay.maxVisibleItems,
        ) *
        SessionEdgeSwitcherOverlay.itemExtent;
    final itemStart = index * SessionEdgeSwitcherOverlay.itemExtent;
    final itemEnd = itemStart + SessionEdgeSwitcherOverlay.itemExtent;
    final currentOffset = _scrollController.offset;
    var targetOffset = currentOffset;
    if (itemStart < currentOffset) {
      targetOffset = itemStart;
    } else if (itemEnd > currentOffset + viewportExtent) {
      targetOffset = itemEnd - viewportExtent;
    }
    targetOffset = targetOffset.clamp(
      0.0,
      _scrollController.position.maxScrollExtent,
    );
    if ((targetOffset - currentOffset).abs() > 0.5) {
      _scrollController.jumpTo(targetOffset);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.candidates.isEmpty) {
      return const SizedBox.shrink();
    }

    return LayoutBuilder(
      builder: (context, constraints) {
        final mediaPadding = MediaQuery.paddingOf(context);
        final visibleItemCount = math.min(
          widget.candidates.length,
          SessionEdgeSwitcherOverlay.maxVisibleItems,
        );
        final viewportHeight =
            visibleItemCount * SessionEdgeSwitcherOverlay.itemExtent;
        final capsuleHeight = viewportHeight + _surfaceVerticalPadding * 2;
        final safeTop = mediaPadding.top + _topReservedSpace;
        final safeBottom = mediaPadding.bottom + _bottomReservedSpace;
        final availableTravel = math.max(
          0.0,
          constraints.maxHeight - safeTop - safeBottom - capsuleHeight,
        );
        final capsuleTop =
            safeTop + _placement.verticalFraction * availableTravel;

        return SizedBox.expand(
          key: _layoutKey,
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              Positioned(
                key: const Key('session-edge-bar-position'),
                top: capsuleTop,
                left: _placement.side == SessionEdgeSide.left ? 0 : null,
                right: _placement.side == SessionEdgeSide.right ? 0 : null,
                child: _buildHitArea(
                  context,
                  viewportHeight: viewportHeight,
                  constraints: constraints,
                  safeTop: safeTop,
                  safeBottom: safeBottom,
                  capsuleHeight: capsuleHeight,
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _buildHitArea(
    BuildContext context, {
    required double viewportHeight,
    required BoxConstraints constraints,
    required double safeTop,
    required double safeBottom,
    required double capsuleHeight,
  }) {
    final attachedLeft = _placement.side == SessionEdgeSide.left;
    return SizedBox(
      key: const Key('session-edge-capsule-hit-area'),
      width: _hitWidth,
      height: capsuleHeight,
      child: Padding(
        padding: EdgeInsets.only(
          left: attachedLeft ? _surfaceEdgeInset : 0,
          right: attachedLeft ? 0 : _surfaceEdgeInset,
        ),
        child: SizedBox(
          key: _capsuleKey,
          width: _surfaceWidth,
          height: capsuleHeight,
          child: _buildCapsuleSurface(
            context,
            viewportHeight: viewportHeight,
            constraints: constraints,
            safeTop: safeTop,
            safeBottom: safeBottom,
            capsuleHeight: capsuleHeight,
          ),
        ),
      ),
    );
  }

  Widget _buildCapsuleSurface(
    BuildContext context, {
    required double viewportHeight,
    required BoxConstraints constraints,
    required double safeTop,
    required double safeBottom,
    required double capsuleHeight,
  }) {
    final tokens = context.appThemeTokens;
    final radius = BorderRadius.circular(24);
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return Semantics(
      label: context.tr('移动会话切换条'),
      child: GestureDetector(
        // 普通纵向滑动由内部列表接管，只有长按成立后才移动整个悬浮条。
        behavior: HitTestBehavior.translucent,
        onLongPressStart: _startBarDrag,
        onLongPressMoveUpdate: (details) => _handleBarDrag(
          details,
          constraints: constraints,
          safeTop: safeTop,
          safeBottom: safeBottom,
          capsuleHeight: capsuleHeight,
        ),
        onLongPressEnd: (_) => _finishBarDrag(),
        onLongPressCancel: _finishBarDrag,
        child: Material(
          key: const Key('session-edge-capsule-surface'),
          color: _panelSurfaceColor(
            isDark,
          ).withValues(alpha: isDark ? 232 / 255 : 238 / 255),
          elevation: 8,
          shadowColor: tokens.shadow.withValues(alpha: isDark ? 0.48 : 0.23),
          borderRadius: radius,
          clipBehavior: Clip.antiAlias,
          child: Padding(
            padding: const EdgeInsets.symmetric(
              vertical: _surfaceVerticalPadding,
            ),
            child: SizedBox(
              key: const Key('session-edge-viewport'),
              width: _surfaceWidth,
              height: viewportHeight,
              child: ListView.builder(
                controller: _scrollController,
                primary: false,
                padding: EdgeInsets.zero,
                physics:
                    widget.candidates.length >
                        SessionEdgeSwitcherOverlay.maxVisibleItems
                    ? const BouncingScrollPhysics()
                    : const NeverScrollableScrollPhysics(),
                itemExtent: SessionEdgeSwitcherOverlay.itemExtent,
                itemCount: widget.candidates.length,
                itemBuilder: (context, index) =>
                    _buildSessionItem(context, widget.candidates[index]),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildSessionItem(
    BuildContext context,
    SessionEdgeCandidate candidate,
  ) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final session = candidate.session;
    final selected = session.id == widget.selectedSessionId;
    final unread = widget.unreadSessionIds.contains(session.id);
    final seedColor = _seedColor(session.id);
    final panelSurfaceColor = _panelSurfaceColor(isDark);

    return Align(
      alignment: Alignment.center,
      child: SizedBox(
        key: Key('session-edge-item-${session.id}'),
        width: SessionEdgeSwitcherOverlay.itemExtent,
        height: SessionEdgeSwitcherOverlay.itemExtent,
        child: Center(
          child: SizedBox.square(
            key: Key('session-edge-circle-${session.id}'),
            dimension: _circleExtent,
            child: DecoratedBox(
              key: Key('session-edge-circle-decoration-${session.id}'),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(12),
              ),
              child: Semantics(
                button: true,
                selected: selected,
                label: session.displayTitle,
                child: Material(
                  key: Key('session-edge-circle-material-${session.id}'),
                  color: seedColor.withValues(
                    alpha: isDark
                        ? (selected ? 92 / 255 : 72 / 255)
                        : (selected ? 58 / 255 : 42 / 255),
                  ),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                  clipBehavior: Clip.antiAlias,
                  child: InkWell(
                    customBorder: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                    onTap: () {
                      AppHaptics.tick();
                      widget.onSelectSession(session);
                    },
                    child: Stack(
                      alignment: Alignment.center,
                      clipBehavior: Clip.none,
                      children: [
                        SessionConsolePixelStatusIndicator(
                          status: session.status,
                          seed: session.id,
                          size: 24,
                          showCompletedAvatar: true,
                        ),
                        if (unread)
                          Positioned(
                            key: Key('session-edge-unread-${session.id}'),
                            left: 1,
                            bottom: 1,
                            child: DecoratedBox(
                              decoration: BoxDecoration(
                                color: const Color(0xFFF97316),
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: panelSurfaceColor,
                                  width: 2,
                                ),
                              ),
                              child: const SizedBox.square(dimension: 10),
                            ),
                          ),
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

  void _startBarDrag(LongPressStartDetails details) {
    _dragging = true;
    AppHaptics.action();
    final renderBox = _capsuleKey.currentContext?.findRenderObject();
    if (renderBox is RenderBox) {
      _dragAnchorDy = renderBox
          .globalToLocal(details.globalPosition)
          .dy
          .clamp(0.0, renderBox.size.height);
    } else {
      _dragAnchorDy = 0;
    }
  }

  void _handleBarDrag(
    LongPressMoveUpdateDetails details, {
    required BoxConstraints constraints,
    required double safeTop,
    required double safeBottom,
    required double capsuleHeight,
  }) {
    final renderBox = _layoutKey.currentContext?.findRenderObject();
    if (renderBox is! RenderBox) {
      return;
    }
    final localPosition = renderBox.globalToLocal(details.globalPosition);
    final availableTravel = math.max(
      0.0,
      constraints.maxHeight - safeTop - safeBottom - capsuleHeight,
    );
    final desiredTop = localPosition.dy - _dragAnchorDy;
    final verticalFraction = availableTravel <= 0
        ? 0.0
        : ((desiredTop - safeTop) / availableTravel).clamp(0.0, 1.0);
    final nextSide = localPosition.dx < constraints.maxWidth / 2
        ? SessionEdgeSide.left
        : SessionEdgeSide.right;
    if (nextSide != _placement.side) {
      AppHaptics.tick();
    }
    setState(() {
      _placement = SessionEdgePlacement(
        side: nextSide,
        verticalFraction: verticalFraction,
      );
    });
  }

  void _finishBarDrag() {
    if (!_dragging) {
      return;
    }
    _dragging = false;
    widget.onPlacementChanged(_placement.normalized());
  }
}

Color _seedColor(String seed) {
  // 与 Android 系统悬浮共用固定色板，避免主题 token 差异造成跨端观感不一致。
  const colors = [
    Color(0xFF2563EB),
    Color(0xFF0891B2),
    Color(0xFF16A34A),
    Color(0xFFD97706),
    Color(0xFFDC2626),
    Color(0xFF475569),
  ];
  var hash = 0;
  for (final codeUnit in seed.codeUnits) {
    hash = (hash * 31 + codeUnit) & 0x7fffffff;
  }
  return colors[hash % colors.length];
}

Color _panelSurfaceColor(bool isDark) {
  return isDark ? const Color(0xFF111827) : const Color(0xFFF8FAFC);
}

bool _sameCandidateIds(
  List<SessionEdgeCandidate> left,
  List<SessionEdgeCandidate> right,
) {
  if (left.length != right.length) {
    return false;
  }
  for (var index = 0; index < left.length; index += 1) {
    if (left[index].session.id != right[index].session.id) {
      return false;
    }
  }
  return true;
}
