import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import '../di/app_scope.dart';
import '../l10n/app_text.dart';
import '../routing/app_router.dart';
import '../shared/markdown/inline_media.dart';
import '../shared/markdown/inline_media_bridge.dart';
import '../theme/app_theme_tokens.dart';
import 'app_toast.dart';

part 'inline_image_viewer.dart';

class InlineGallery extends StatelessWidget {
  const InlineGallery({
    super.key,
    required this.loader,
    required this.items,
    required this.openFile,
  });
  final InlineImageLoader loader;
  final List<String> items;
  final ValueChanged<String> openFile;

  @override
  Widget build(BuildContext context) {
    final n = items.length;
    final cols = n == 3 && MediaQuery.sizeOf(context).width > 320 ? 3 : 2;
    final settings = AppScope.maybeOf(context)?.appearanceSettings;
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: LayoutBuilder(
        builder: (context, c) {
          final width = math.min(
            c.maxWidth,
            n == 1
                ? 260.0
                : n >= 4
                ? 268.0
                : 272.0,
          );
          final side = (width - 6 * (cols - 1)) / cols;
          return Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final (i, href) in items.take(4).indexed)
                ListenableBuilder(
                  listenable: Listenable.merge([settings]),
                  builder: (context, _) {
                    final auto = settings?.autoLoadImagesOnCellular ?? true;
                    final wide = n == 3 && cols == 2 && i == 2;
                    return SizedBox(
                      width: n == 1 || wide ? width : side,
                      height: n == 1 ? null : side,
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(
                          n == 1
                              ? 14
                              : n == 3
                              ? 10
                              : 12,
                        ),
                        child: _Tile(
                          key: ValueKey((loader.identity, href, n, auto)),
                          loader: loader,
                          items: items,
                          index: i,
                          auto: auto,
                          openFile: openFile,
                        ),
                      ),
                    );
                  },
                ),
            ],
          );
        },
      ),
    );
  }
}

class _Tile extends StatefulWidget {
  const _Tile({
    super.key,
    required this.loader,
    required this.items,
    required this.index,
    required this.auto,
    required this.openFile,
    this.initial,
    this.viewer = false,
  });
  final InlineImageLoader loader;
  final List<String> items;
  final int index;
  final bool auto, viewer;
  final InlineBytes? initial;
  final ValueChanged<String> openFile;
  @override
  State<_Tile> createState() => _TileState();
}

class _TileState extends State<_Tile> {
  void updateViewer(VoidCallback change) => setState(change);
  late InlineBytes? photo = widget.initial;
  Map<String, dynamic>? file;
  MediaJob? job;
  ScrollPosition? scroll;
  bool paused = false, busy = false, queued = false;
  int? status;
  String get href => widget.items[widget.index];
  String get name => inlineName(href);
  bool get single => widget.items.length == 1;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    scroll?.removeListener(schedule);
    scroll = widget.viewer ? null : Scrollable.maybeOf(context)?.position;
    scroll?.addListener(schedule);
    schedule();
  }

  void schedule() {
    if (queued) return;
    queued = true;
    AppScope.read(context).binding.addPostFrameCallback((_) {
      queued = false;
      if (!mounted || photo != null || paused || status != null) return;
      final box = context.findRenderObject();
      if (box is! RenderBox || !box.hasSize) return;
      final viewport = RenderAbstractViewport.maybeOf(box);
      if (!widget.viewer && viewport != null) {
        final rect = MatrixUtils.transformRect(
          box.getTransformTo(viewport),
          Offset.zero & box.size,
        );
        if (!viewport.paintBounds.overlaps(rect)) {
          job?.cancel();
          job = null;
          return;
        }
      }
      if (job == null) unawaited(load());
    });
  }

  @override
  void dispose() {
    scroll?.removeListener(schedule);
    job?.cancel();
    super.dispose();
  }

  Future<void> load({bool manual = false}) async {
    final task = job = MediaJob();
    task.refresh = status != null;
    if (manual) {
      setState(() {
        paused = false;
        status = null;
      });
    }
    try {
      await task.run(() async {
        final data = await widget.loader.resolve(href, task);
        task.check();
        final defer = !manual && !widget.auto && await onCellular();
        task.check();
        setState(() {
          file = data;
          paused = defer;
        });
        if (defer) return;
        final image = await widget.loader.read(
          data,
          href,
          single ? 720 : 360,
          task,
        );
        task.check();
        setState(() => photo = image);
      });
    } catch (e) {
      if (mounted && !task.cancelled) {
        setState(() => status = e is InlineImageFailure ? e.status : 500);
      }
    } finally {
      if (job == task) job = null;
    }
  }

  Widget placeholder() {
    final tokens = context.appThemeTokens;
    if (status == null && !paused) {
      return ColoredBox(
        color: tokens.surfaceSoft,
        child: const SizedBox(height: 138, width: 220),
      );
    }
    final gone = status == 403 || status == 404;
    final size = file?['size'];
    final desc = paused
        ? (size is num
              ? '${context.tr("原图")} ${(size / 1048576).toStringAsFixed(1)} MB'
              : '')
        : context.tr(gone ? '图片不可用' : '图片加载失败');
    final action = context.tr(paused ? '点击预览' : '重试');
    final details = Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          name,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            color: tokens.textPrimary,
            fontSize: 13.5,
            fontWeight: FontWeight.w500,
          ),
        ),
        Text(
          desc,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            color: tokens.textSecondary,
            fontSize: 11.5,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
    return Material(
      color: tokens.surfaceSoft,
      child: InkWell(
        onTap: gone ? null : () => load(manual: true),
        onLongPress: gone || paused ? null : () => widget.openFile(href),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 56),
          child: Padding(
            padding: const EdgeInsets.all(6),
            child: LayoutBuilder(
              builder: (context, c) {
                final button = Text(
                  action,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: Theme.of(context).colorScheme.primary,
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                  ),
                );
                if (c.maxWidth < 195 ||
                    MediaQuery.textScalerOf(context).scale(14) > 18) {
                  return Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: SizedBox(width: c.maxWidth, child: details),
                        ),
                      ),
                      if (!gone)
                        FittedBox(fit: BoxFit.scaleDown, child: button),
                    ],
                  );
                }
                return Row(
                  children: [
                    Icon(
                      paused
                          ? Icons.image_outlined
                          : Icons.broken_image_outlined,
                      size: 20,
                      color: tokens.textMuted,
                    ),
                    const SizedBox(width: 8),
                    Expanded(child: details),
                    if (!gone) Flexible(child: button),
                  ],
                );
              },
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final image = photo;
    if (widget.viewer) return viewerBody(image);
    if (image == null && (paused || status != null)) return placeholder();
    final w = file?['imageWidth'], h = file?['imageHeight'];
    final ratio = w is num && h is num && w > 0 && h > 0 ? w / h : 1.6;
    final tile = image == null
        ? placeholder()
        : Semantics(
            button: true,
            label: name,
            child: GestureDetector(
              onTap: () => AppRouter.pushPage<void>(
                context,
                (_) => _Viewer(tile: widget, initial: image),
              ),
              child: Stack(
                fit: StackFit.expand,
                children: [
                  TickerMode(
                    enabled: !MediaQuery.disableAnimationsOf(context),
                    child: Image.memory(
                      image.bytes,
                      fit: single ? BoxFit.contain : BoxFit.cover,
                      cacheWidth: single ? 720 : 360,
                      errorBuilder: (_, _, _) {
                        AppScope.read(context).binding.addPostFrameCallback((_) {
                          if (mounted && photo == image) {
                            setState(() {
                              photo = null;
                              status = 500;
                            });
                          }
                        });
                        return const SizedBox.shrink();
                      },
                    ),
                  ),
                  if (image.gif)
                    Positioned(
                      left: 8,
                      bottom: 8,
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: const Color(0xA6000000),
                          borderRadius: BorderRadius.circular(6),
                        ),
                        child: Text(
                          context.tr('GIF'),
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 10.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ),
                  if (widget.index == 3 && widget.items.length > 4)
                    ColoredBox(
                      color: const Color(0x88000000),
                      child: Center(
                        child: Text(
                          '+${widget.items.length - 4}',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 18,
                            fontWeight: FontWeight.w600,
                            fontFeatures: [FontFeature.tabularFigures()],
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          );
    if (!single) return tile;
    return Align(
      alignment: Alignment.centerLeft,
      heightFactor: 1,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: 240,
          maxWidth: w == null ? 220 : 260,
        ),
        child: AspectRatio(aspectRatio: ratio, child: tile),
      ),
    );
  }
}
