import 'package:flutter/material.dart';
import '../routing/app_router.dart';
import '../features/session_detail/state/pending_image_source.dart';
import '../l10n/app_text.dart';
import '../models/chat_image.dart';
import '../models/session_attachment.dart';
import 'chat_image_viewer.dart';

class PendingImageStrip extends StatelessWidget {
  const PendingImageStrip({super.key, required this.images});
  final List<PendingSessionAttachmentModel> images;
  @override
  Widget build(BuildContext context) => Wrap(
    alignment: WrapAlignment.end,
    spacing: 6,
    runSpacing: 6,
    children: [
      for (final image in images)
        PendingImageTile(image: image, attachments: images),
    ],
  );
}

class PendingImageTile extends StatefulWidget {
  const PendingImageTile({
    super.key,
    required this.image,
    required this.attachments,
  });
  final PendingSessionAttachmentModel image;
  final List<PendingSessionAttachmentModel> attachments;
  @override
  State<PendingImageTile> createState() => _PendingImageTileState();
}

class _PendingImageTileState extends State<PendingImageTile> {
  int attempt = 0;
  void open() {
    final images = widget.attachments
        .where((e) => isSupportedSessionImageAttachment(e.name))
        .toList();
    final index = images.indexOf(widget.image);
    if (index < 0) return;
    // 只有本机选择器返回的文件可走 FileImage，远端消息不能指定本地路径。
    final items = images.indexed.map((entry) {
      final image = entry.$2;
      final ext = image.name.split('.').last.toLowerCase();
      return ChatImageViewerItem(
        key: 'local-${entry.$1}',
        resolveSource: (_) async => ChatImageSourceModel(
          originalSource: image.name,
          displayLabel: image.name,
          uri: null,
        ),
        localFile: pendingImageSource(
          path: image.path,
          mimeType: 'image/${ext == 'jpg' ? 'jpeg' : ext}',
          suggestedFileName: image.name,
        ),
      );
    }).toList();
    AppRouter.pushPage<void>(
      context,
      (_) => ChatImageViewerScreen(
        source: ChatImageSourceModel(
          originalSource: widget.image.name,
          displayLabel: widget.image.name,
          uri: null,
        ),
        items: items,
        initialIndex: index,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bound = (104 * MediaQuery.devicePixelRatioOf(context)).round();
    return SizedBox.square(
      dimension: 52,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(10),
        child: Stack(
          fit: StackFit.expand,
          children: [
            Image(
              image: ResizeImage(
                pendingImageProvider(widget.image.path),
                width: bound,
                height: bound,
                policy: ResizeImagePolicy.fit,
              ),
              key: ValueKey((widget.image.path, attempt)),
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) => Material(
                child: IconButton(
                  tooltip: context.tr('图片加载失败，点击重试'),
                  icon: const Icon(Icons.refresh),
                  onPressed: () => setState(() => attempt++),
                ),
              ),
              frameBuilder: (context, child, frame, sync) => frame == null
                  ? child
                  : Stack(
                      fit: StackFit.expand,
                      children: [
                        child,
                        Material(
                          type: MaterialType.transparency,
                          child: InkWell(
                            onTap: open,
                            child: Semantics(
                              button: true,
                              label: context.tr('图片预览'),
                            ),
                          ),
                        ),
                      ],
                    ),
            ),
          ],
        ),
      ),
    );
  }
}
