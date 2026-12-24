import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

/// 图表 180ms 长按接管 + 轻点选点手势包装器：
/// - 普通竖直滑动在 180ms 前移出触控阈值会自动放弃长按竞争，100% 透传外层纵向滚动；
/// - 轻点直接触发 [onTapPosition]；长按满 180ms 后触发 [onScrubStart]/[onScrubUpdate]。
class ChartLongPressScrubber extends StatelessWidget {
  const ChartLongPressScrubber({
    super.key,
    required this.child,
    required this.onTapPosition,
    required this.onScrubStart,
    required this.onScrubUpdate,
    this.longPressDuration = const Duration(milliseconds: 180),
  });

  final Widget child;
  final ValueChanged<Offset> onTapPosition;
  final ValueChanged<Offset> onScrubStart;
  final ValueChanged<Offset> onScrubUpdate;
  final Duration longPressDuration;

  @override
  Widget build(BuildContext context) {
    return RawGestureDetector(
      behavior: HitTestBehavior.opaque,
      gestures: <Type, GestureRecognizerFactory>{
        TapGestureRecognizer:
            GestureRecognizerFactoryWithHandlers<TapGestureRecognizer>(
              () => TapGestureRecognizer(),
              (instance) {
                instance.onTapUp = (details) =>
                    onTapPosition(details.localPosition);
              },
            ),
        LongPressGestureRecognizer:
            GestureRecognizerFactoryWithHandlers<LongPressGestureRecognizer>(
              () => LongPressGestureRecognizer(duration: longPressDuration),
              (instance) {
                instance.onLongPressStart = (details) =>
                    onScrubStart(details.localPosition);
                instance.onLongPressMoveUpdate = (details) =>
                    onScrubUpdate(details.localPosition);
              },
            ),
      },
      child: child,
    );
  }
}
