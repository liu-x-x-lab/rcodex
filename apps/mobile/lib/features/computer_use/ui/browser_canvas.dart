import '../../../widgets/app_toast.dart';
import 'dart:async';
import 'package:flutter/gestures.dart';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../l10n/app_text.dart';
import '../data/browser_stream.dart';
import '../state/browser_controller.dart';

List<int>? browserPoint(Offset local, Size size, PictureFrame frame) {
  if (!(Offset.zero & size).contains(local)) return null;
  return [
    (local.dx * frame.width / size.width).floor(),
    (local.dy * frame.height / size.height).floor(),
  ];
}

class BrowserCanvas extends StatefulWidget {
  const BrowserCanvas({super.key, required this.owner, required this.scroll});
  final BrowserController owner;
  final bool scroll;
  @override
  State<BrowserCanvas> createState() => _CanvasState();
}

class _CanvasState extends State<BrowserCanvas> {
  final transform = TransformationController();
  bool decoding = false;
  ui.Image? image;
  PictureFrame? rendered;
  Offset? doublePoint;
  Offset? mark;
  Timer? pulse;
  double zoom = 1, dy = 0;
  bool multi = false;
  BrowserController get c => widget.owner;
  @override
  void initState() {
    super.initState();
    c.frame.addListener(next);
    next();
  }

  @override
  void dispose() {
    pulse?.cancel();
    transform.dispose();
    c.frame.removeListener(next);
    image?.dispose();
    super.dispose();
  }

  // 不走全局 ImageCache；只解码一个任务，过载时直接跳至最新帧。
  int generation = 0;
  void next() {
    final f = c.frame.value;
    if (f == null) {
      generation++;
      image?.dispose();
      image = null;
      rendered = null;
      if (mounted) setState(() {});
      return;
    }
    if (!decoding) unawaited(decode(f, generation));
  }

  Future<void> decode(PictureFrame f, int g) async {
    decoding = true;
    ui.Codec? codec;
    try {
      codec = await ui.instantiateImageCodec(
        f.bytes,
        targetWidth: f.width,
        targetHeight: f.height,
      );
      final pic = (await codec.getNextFrame()).image;
      if (!mounted || g != generation) {
        pic.dispose();
        return;
      }
      image?.dispose();
      image = pic;
      // 渲染层只留尺寸，压缩字节由当前帧独占。
      rendered = (width: f.width, height: f.height, bytes: Uint8List(0));
      setState(() {});
    } catch (_) {
      /* 损坏帧等待下一张，不把图像或错误写入日志。 */
    } finally {
      codec?.dispose();
      decoding = false;
      if (mounted && c.frame.value != null && c.frame.value != f) next();
    }
  }

  void tap(Offset p, Size size, String type) {
    if (rendered == null) return;
    if (!c.control) {
      AppToast.show(context, context.tr('接管后可点击画面'));
      return;
    }
    final point = browserPoint(p, size, rendered!);
    if (point == null || !c.send({'type': type, 'coordinate': point})) return;
    HapticFeedback.selectionClick();
    setState(() => mark = p);
    pulse?.cancel();
    pulse = Timer(const Duration(milliseconds: 300), () {
      if (mounted) setState(() => mark = null);
    });
  }

  @override
  Widget build(BuildContext context) {
    final f = rendered;
    if (c.stream?.shield == true) {
      return Center(
        child: Text(
          context.tr('正在保护敏感输入，画面已暂时隐藏'),
          style: const TextStyle(color: Colors.white),
        ),
      );
    }
    if (f == null) {
      return Center(
        child: Text(
          context.tr('正在同步画面…'),
          style: const TextStyle(color: Colors.white70),
        ),
      );
    }
    return Stack(
      fit: StackFit.expand,
      children: [
        InteractiveViewer(
          transformationController: transform,
          maxScale: 3.5,
          panEnabled: multi || !widget.scroll && zoom > 1.05,
          onInteractionEnd: (_) {
            if (multi) setState(() => multi = false);
          },
          onInteractionStart: (d) {
            dy = 0;
            multi = d.pointerCount > 1;
          },
          onInteractionUpdate: (d) {
            if (!multi && d.pointerCount > 1) setState(() => multi = true);
            final z = transform.value.getMaxScaleOnAxis();
            if (z != zoom) setState(() => zoom = z);
            if (!multi && c.control && (widget.scroll || zoom <= 1.05)) {
              dy += d.focalPointDelta.dy;
              if (dy.abs() > 24 &&
                  c.send({
                    'type': 'scroll',
                    'direction': dy > 0 ? 'up' : 'down',
                    'amount': (dy.abs() / 16).round().clamp(1, 20),
                  })) {
                dy = 0;
              }
            }
          },
          child: Center(
            child: AspectRatio(
              aspectRatio: f.width / f.height,
              child: LayoutBuilder(
                builder: (context, box) => RawGestureDetector(
                  gestures: {
                    LongPressGestureRecognizer:
                        GestureRecognizerFactoryWithHandlers<
                          LongPressGestureRecognizer
                        >(
                          () => LongPressGestureRecognizer(
                            duration: const Duration(milliseconds: 450),
                          ),
                          (r) {
                            r.onLongPressStart = (d) async {
                              final connection = c.stream;
                              if (!c.control) return;
                              HapticFeedback.mediumImpact();
                              final scene = transform.toScene(
                                (context.findRenderObject() as RenderBox)
                                    .globalToLocal(d.globalPosition),
                              );
                              final choice = await showMenu<String>(
                                context: context,
                                position: RelativeRect.fromLTRB(
                                  d.globalPosition.dx,
                                  d.globalPosition.dy,
                                  0,
                                  0,
                                ),
                                items: [
                                  PopupMenuItem(
                                    value: 'right_click',
                                    child: Text(context.tr('右键点击')),
                                  ),
                                  PopupMenuItem(
                                    value: 'double_click',
                                    child: Text(context.tr('双击此处')),
                                  ),
                                  PopupMenuItem(
                                    value: 'zoom',
                                    child: Text(context.tr('局部放大')),
                                  ),
                                ],
                              );
                              if (mounted &&
                                  choice != null &&
                                  connection == c.stream &&
                                  rendered != null) {
                                if (choice == 'zoom') {
                                  transform.value = Matrix4.identity()
                                    ..translateByDouble(
                                      -scene.dx,
                                      -scene.dy,
                                      0,
                                      1,
                                    )
                                    ..scaleByDouble(2, 2, 1, 1);
                                  setState(() => zoom = 2);
                                } else {
                                  tap(d.localPosition, box.biggest, choice);
                                }
                              }
                            };
                          },
                        ),
                  },
                  child: GestureDetector(
                    onTapUp: (d) =>
                        tap(d.localPosition, box.biggest, 'left_click'),
                    onDoubleTapDown: (d) => doublePoint = d.localPosition,
                    onDoubleTap: () {
                      if (doublePoint != null) {
                        tap(doublePoint!, box.biggest, 'double_click');
                      }
                    },
                    child: Stack(
                      fit: StackFit.expand,
                      children: [
                        RawImage(image: image, fit: BoxFit.fill),
                        if (mark != null)
                          Positioned(
                            left: mark!.dx - 18,
                            top: mark!.dy - 18,
                            child: IgnorePointer(
                              child: TweenAnimationBuilder<double>(
                                key: ValueKey(mark),
                                duration: const Duration(milliseconds: 300),
                                tween: Tween(begin: 0.4, end: 1.0),
                                builder: (_, scale, child) =>
                                    Transform.scale(scale: scale, child: child),
                                child: Container(
                                  width: 36,
                                  height: 36,
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    border: Border.all(
                                      color: Colors.orange,
                                      width: 2,
                                    ),
                                  ),
                                ),
                              ),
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
        if (zoom > 1.05)
          Positioned(
            top: 6,
            right: 6,
            child: FilledButton.tonal(
              onPressed: () {
                transform.value = Matrix4.identity();
                setState(() => zoom = 1);
              },
              child: Text('${zoom.toStringAsFixed(1)}× · ${context.tr("复位")}'),
            ),
          ),
      ],
    );
  }
}
