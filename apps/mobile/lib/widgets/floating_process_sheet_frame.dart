import 'package:flutter/material.dart';

import '../theme/app_modal_style.dart';
import '../theme/app_motion.dart';
import 'app_modal_bottom_sheet.dart';

/// 兼容保留：统一收口至 [showAppModalBottomSheet]（内容自适应 + 0.78 屏高封顶 + 下滑即关）。
Future<T?> showFloatingProcessSheet<T>(
  BuildContext context, {
  required WidgetBuilder builder,
}) {
  return showAppModalBottomSheet<T>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.liveDetailSheetMaxHeightRatio,
    sheetAnimationStyle: AppModalStyle.sheetAnimationStyle(
      context,
      enterDuration: const Duration(milliseconds: 260),
    ),
    builder: builder,
  );
}

/// 自适应实时过程内容容器：取消强制半屏吸附与上下拉扯，仅保留增量平滑过渡动画。
class FloatingProcessSheetFrame extends StatefulWidget {
  const FloatingProcessSheetFrame({
    super.key,
    this.sheetKey,
    this.hasUrgent = false,
    required this.builder,
  });

  final Key? sheetKey;
  final bool hasUrgent;
  final Widget Function(BuildContext context, ScrollController scrollController)
  builder;

  @override
  State<FloatingProcessSheetFrame> createState() =>
      _FloatingProcessSheetFrameState();
}

class _FloatingProcessSheetFrameState extends State<FloatingProcessSheetFrame> {
  final ScrollController _scrollController = ScrollController();

  @override
  void dispose() {
    _scrollController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return KeyedSubtree(
      key: widget.sheetKey,
      child: AnimatedSize(
        duration: AppMotion.resolve(
          context,
          const Duration(milliseconds: 180),
        ),
        curve: Curves.easeOutCubic,
        alignment: Alignment.topCenter,
        child: widget.builder(context, _scrollController),
      ),
    );
  }
}
