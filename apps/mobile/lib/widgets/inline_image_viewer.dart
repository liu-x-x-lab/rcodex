part of 'inline_image_gallery.dart';

class _Viewer extends StatefulWidget {
  const _Viewer({required this.tile, required this.initial});
  final _Tile tile;
  final InlineBytes initial;
  @override
  State<_Viewer> createState() => _ViewerState();
}

class _ViewerState extends State<_Viewer> {
  late int index = widget.tile.index;
  late final controller = PageController(initialPage: index);
  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tile = widget.tile;
    return Scaffold(
      backgroundColor: const Color(0xff0b0c0e),
      body: Stack(
        children: [
          PageView.builder(
            controller: controller,
            itemCount: tile.items.length,
            onPageChanged: (i) => setState(() => index = i),
            itemBuilder: (_, i) => i != index
                ? const SizedBox.shrink()
                : _Tile(
                    key: ValueKey(i),
                    loader: tile.loader,
                    items: tile.items,
                    index: i,
                    auto: true,
                    viewer: true,
                    openFile: tile.openFile,
                    initial: i == tile.index ? widget.initial : null,
                  ),
          ),
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: DecoratedBox(
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [Color(0xcc000000), Colors.transparent],
                ),
              ),
              child: SafeArea(
                bottom: false,
                child: Row(
                  children: [
                    const BackButton(color: Colors.white),
                    Expanded(
                      child: Text(
                        inlineName(tile.items[index]),
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: Colors.white),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.all(12),
                      child: Text(
                        '${index + 1} / ${tile.items.length}',
                        style: const TextStyle(
                          color: Colors.white,
                          fontFeatures: [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

extension _Original on _TileState {
  Future<void> original(bool save) async {
    if (busy) return;
    final task = job = MediaJob();
    updateViewer(() => busy = true);
    try {
      var image = photo!;
      if (image.thumb) {
        final data = await widget.loader.resolve(href, task);
        image = await widget.loader.read(data, href, 0, task);
        task.check();
        if (image.thumb) throw const InlineImageFailure(500);
        updateViewer(() => photo = image);
      }
      if (save) {
        await ChatImageSaveService().save(
          ChatImageSaveSource.bytes(
            bytes: image.bytes,
            mimeType: image.mime,
            suggestedFileName: name,
          ),
        );
        if (mounted) AppToast.show(context, context.tr('已保存到相册'));
      }
    } catch (_) {
      if (mounted) {
        AppToast.showError(context, context.tr(save ? '图片保存失败，请重试' : '图片加载失败'));
      }
    } finally {
      if (mounted) updateViewer(() => busy = false);
    }
  }

  Widget viewerBody(InlineBytes? image) {
    if (image == null) return Center(child: placeholder());
    return Stack(
      fit: StackFit.expand,
      children: [
        Dismissible(
          key: ValueKey(href),
          direction: DismissDirection.down,
          confirmDismiss: (_) async {
            Navigator.pop(context);
            return false;
          },
          child: InteractiveViewer(
            maxScale: 6,
            child: Image.memory(
              image.bytes,
              fit: BoxFit.contain,
              gaplessPlayback: true,
              errorBuilder: (_, _, _) => Center(
                child: Text(
                  context.tr('图片加载失败'),
                  style: const TextStyle(color: Colors.white),
                ),
              ),
            ),
          ),
        ),
        Positioned(
          bottom: 0,
          left: 0,
          right: 0,
          child: DecoratedBox(
            decoration: const BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.bottomCenter,
                end: Alignment.topCenter,
                colors: [Colors.black, Color(0xcc000000), Colors.transparent],
              ),
            ),
            child: SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(8, 32, 8, 8),
                child: Wrap(
                  alignment: WrapAlignment.center,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 8,
                  children: [
                    if (busy)
                      const SizedBox.square(
                        dimension: 16,
                        child: CircularProgressIndicator(
                          color: Colors.white,
                          strokeWidth: 2,
                        ),
                      )
                    else if (image.thumb)
                      TextButton(
                        style: TextButton.styleFrom(
                          minimumSize: const Size(44, 44),
                          backgroundColor: const Color(0x2effffff),
                          foregroundColor: Colors.white,
                        ),
                        onPressed: () => original(false),
                        child: Text(
                          '${context.tr("查看原图")} (${(image.size / 1048576).toStringAsFixed(1)} MB)',
                          style: const TextStyle(
                            fontFeatures: [FontFeature.tabularFigures()],
                          ),
                        ),
                      )
                    else
                      Text(
                        context.tr('已显示原图'),
                        style: const TextStyle(color: Colors.white),
                      ),
                    FilledButton(
                      style: FilledButton.styleFrom(
                        minimumSize: const Size(44, 44),
                        backgroundColor: const Color(0xfff4f4f2),
                        foregroundColor: const Color(0xff181816),
                      ),
                      onPressed: busy ? null : () => original(true),
                      child: Text(context.tr('保存相册')),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}
