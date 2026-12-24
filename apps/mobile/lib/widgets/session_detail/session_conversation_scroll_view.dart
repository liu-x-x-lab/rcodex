import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';

import '../../features/session_detail/state/conversation_access.dart';
import '../../theme/app_system_ui.dart';
import 'session_conversation_anchored_scroll_view.dart';

/// 以一条稳定消息为中心，历史向上生长，新内容向下生长。
/// 两侧都保持懒构建，前插历史不再依赖整份列表的估算高度差。
class SessionConversationScrollView extends StatefulWidget {
  const SessionConversationScrollView({
    super.key,
    required this.positionController,
    required this.entryKeys,
    required this.itemBuilder,
    required this.header,
    required this.topPadding,
    this.scrollViewKey,
    this.bottomDockHeightListenable,
    this.includeBottomSafeInset = false,
  });

  final SessionConversationPositionController positionController;
  final List<GlobalKey> entryKeys;
  final IndexedWidgetBuilder itemBuilder;
  final Widget header;
  final double topPadding;
  final GlobalKey? scrollViewKey;
  final ValueListenable<double>? bottomDockHeightListenable;
  final bool includeBottomSafeInset;

  @override
  State<SessionConversationScrollView> createState() =>
      _SessionConversationScrollViewState();
}

class _SessionConversationScrollViewState
    extends State<SessionConversationScrollView> {
  final _centerKey = GlobalKey();
  final _leadingKey = GlobalKey();
  final _viewportKey = GlobalKey();
  GlobalKey? _pivotKey;
  int _pivotIndex = 0;

  static final ValueNotifier<double> _fallbackDockHeight = ValueNotifier(12);

  ValueListenable<double> get _dockHeightListenable =>
      widget.bottomDockHeightListenable ?? _fallbackDockHeight;

  @override
  void initState() {
    super.initState();
    widget.positionController.attachLayout(
      onLatest: _showLatest,
      onTop: _showTop,
      onEntry: _showEntry,
      leadingExtent: _leadingExtent,
      invalidateLayout: _invalidateLayout,
    );
    widget.bottomDockHeightListenable?.addListener(_handleDockHeightChanged);
    _selectLatest();
  }

  @override
  void didUpdateWidget(SessionConversationScrollView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.bottomDockHeightListenable !=
        widget.bottomDockHeightListenable) {
      oldWidget.bottomDockHeightListenable?.removeListener(
        _handleDockHeightChanged,
      );
      widget.bottomDockHeightListenable?.addListener(_handleDockHeightChanged);
    }
    if (oldWidget.positionController != widget.positionController) {
      oldWidget.positionController.detachLayout();
      widget.positionController.attachLayout(
        onLatest: _showLatest,
        onTop: _showTop,
        onEntry: _showEntry,
        leadingExtent: _leadingExtent,
        invalidateLayout: _invalidateLayout,
      );
    }
    if (widget.positionController.shouldFollowContent) {
      _selectLatest();
      return;
    }
    final viewport = _viewportKey.currentContext?.findRenderObject();
    final nextIndexes = <GlobalKey, int>{
      for (var i = 0; i < widget.entryKeys.length; i++) widget.entryKeys[i]: i,
    };
    if (viewport is RenderBox && viewport.hasSize) {
      final viewportTop = viewport.localToGlobal(Offset.zero).dy;
      // 只访问已挂载条目的 RenderBox。消息对象和正文不会在此复制或解析。
      for (final key in oldWidget.entryKeys) {
        if (!nextIndexes.containsKey(key)) continue;
        final row = key.currentContext?.findRenderObject();
        if (row is! RenderBox || !row.attached || !row.hasSize) continue;
        if (!_isPainted(row)) continue;
        // 惯性 tick 可能已推进 pixels，但 RenderBox 仍是上一帧位置；必须计入
        // 尚未绘制的滚动量，否则每次流式更新都会把这一帧的惯性位移抵消。
        final top =
            row.localToGlobal(Offset.zero).dy -
            viewportTop -
            widget.positionController.pendingScrollDelta;
        if (top + row.size.height <= 0 || top >= viewport.size.height) continue;
        _pivotKey = key;
        _pivotIndex = nextIndexes[key]!;
        widget.positionController.prepareLayout(anchorTop: top);
        return;
      }
    }
    // 折叠过程可能移除所有可见子行，此时保留仍存在的分界；仅在分界也消失时
    // 选择邻近行并夹紧边界，防止超出内容范围后留下空白视口。
    final previousIndex = nextIndexes[_pivotKey];
    if (previousIndex != null) {
      _pivotIndex = previousIndex;
    } else {
      _pivotIndex = _pivotIndex.clamp(0, widget.entryKeys.length);
      _pivotKey = _pivotIndex < widget.entryKeys.length
          ? widget.entryKeys[_pivotIndex]
          : null;
      widget.positionController.prepareLayout(
        anchorTop: widget.topPadding + 44,
      );
    }
  }

  void _selectLatest() {
    _pivotIndex = widget.entryKeys.isEmpty ? 0 : widget.entryKeys.length - 1;
    _pivotKey = widget.entryKeys.isEmpty ? null : widget.entryKeys[_pivotIndex];
    widget.positionController.prepareLayout(latest: true);
  }

  bool _isPainted(RenderObject row) {
    RenderObject? parent = row.parent;
    while (parent != null && parent is! RenderViewport) {
      // 懒列表会保留缓存区的 RenderBox。其所在 Sliver 完全离屏时，
      // localToGlobal 的缓存绘制偏移不能充当“可见消息”坐标。
      if (parent is RenderSliver && parent.geometry?.visible != true) {
        return false;
      }
      parent = parent.parent;
    }
    return parent is RenderViewport;
  }

  double? _leadingExtent() {
    final sliver = _leadingKey.currentContext?.findRenderObject();
    return sliver is RenderSliver ? sliver.geometry?.scrollExtent : null;
  }

  void _invalidateLayout() {
    // 数据内容完全相同时 Flutter 可以跳过 RenderObject 的布局；仍需消费本帧
    // 锚定请求，不能把“贴底”留到用户下一次滑动时才执行。
    final leading = _leadingKey.currentContext?.findRenderObject();
    final viewport = leading?.parent;
    if (viewport is RenderViewport) viewport.markNeedsLayout();
  }

  void _showLatest() {
    if (mounted) setState(_selectLatest);
  }

  void _showEntry(GlobalKey key) {
    final index = widget.entryKeys.indexOf(key);
    if (!mounted || index < 0) return;
    setState(() {
      _pivotIndex = index;
      _pivotKey = key;
      widget.positionController.prepareLayout(
        anchorTop: widget.topPadding + 12,
      );
    });
  }

  void _showTop() {
    if (!mounted) return;
    setState(() {
      _pivotIndex = 0;
      _pivotKey = widget.entryKeys.firstOrNull;
      widget.positionController.prepareLayout(
        anchorTop: widget.topPadding + 44,
      );
    });
  }

  void _handleDockHeightChanged() {
    if (!mounted) return;
    if (widget.positionController.shouldFollowContent) {
      widget.positionController.prepareLayout(latest: true);
      _invalidateLayout();
    }
  }

  @override
  void dispose() {
    widget.bottomDockHeightListenable?.removeListener(_handleDockHeightChanged);
    widget.positionController.detachLayout();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final pivot = _pivotIndex;
    final keys = widget.entryKeys;
    final indexes = <Key, int>{
      for (var i = 0; i < keys.length; i++) keys[i]: i,
    };
    final leadingSliver = SliverPadding(
      key: _leadingKey,
      padding: EdgeInsets.fromLTRB(20, widget.topPadding, 20, 0),
      sliver: SliverList(
        delegate: SliverChildBuilderDelegate(
          (context, index) => index == pivot
              ? widget.header
              : widget.itemBuilder(context, pivot - index - 1),
          childCount: pivot + 1,
          addAutomaticKeepAlives: false,
          findChildIndexCallback: (key) {
            final i = indexes[key];
            return i != null && i < pivot ? pivot - i - 1 : null;
          },
        ),
      ),
    );
    final trailingList = SliverList(
      delegate: SliverChildBuilderDelegate(
        (context, index) => widget.itemBuilder(context, pivot + index),
        childCount: keys.length - pivot,
        addAutomaticKeepAlives: false,
        findChildIndexCallback: (key) {
          final i = indexes[key];
          return i != null && i >= pivot ? i - pivot : null;
        },
      ),
    );
    return SizedBox.expand(
      key: _viewportKey,
      child: ValueListenableBuilder<double>(
        valueListenable: _dockHeightListenable,
        builder: (context, dockHeight, _) {
          final bottomSafe = widget.includeBottomSafeInset
              ? AppSystemUi.bottomSafeInset(context)
              : 0.0;
          return SessionConversationAnchoredScrollView(
            key: widget.scrollViewKey,
            controller: widget.positionController.scrollController,
            center: _centerKey,
            slivers: [
              leadingSliver,
              SliverPadding(
                key: _centerKey,
                padding: EdgeInsets.fromLTRB(
                  20,
                  0,
                  20,
                  dockHeight + bottomSafe + 12,
                ),
                sliver: trailingList,
              ),
            ],
          );
        },
      ),
    );
  }
}
