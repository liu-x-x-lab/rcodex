import 'package:flutter/material.dart';

import '../../features/session_detail/state/preview_access.dart';
import '../../models/auth_config.dart';
import '../../models/chat_image.dart';
import '../chat_image_preview.dart';
import '../resolved_markdown_image.dart';

bool sameImageGateway(AuthConfig a, AuthConfig b) =>
    a.baseUrl == b.baseUrl &&
    a.lanBaseUrl == b.lanBaseUrl &&
    a.connectionMode == b.connectionMode &&
    a.token == b.token;

/// 图片源只在内容或连接变化时转换，滚轮逐帧缩放不重复解码 Base64/计算哈希。
class SessionImageThumbnail extends StatefulWidget {
  const SessionImageThumbnail({
    super.key,
    required this.item,
    required this.config,
    required this.namespaceId,
    required this.sessionId,
    this.onOpen,
  });
  final SessionImageItem item;
  final AuthConfig config;
  final String namespaceId;
  final String sessionId;
  final ChatImageOpenCallback? onOpen;

  @override
  State<SessionImageThumbnail> createState() => _SessionImageThumbnailState();
}

class _SessionImageThumbnailState extends State<SessionImageThumbnail> {
  ChatImageSourceModel? _source;

  @override
  void initState() {
    super.initState();
    _updateSource();
  }

  @override
  void didUpdateWidget(covariant SessionImageThumbnail oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.item.source != widget.item.source ||
        oldWidget.item.label != widget.item.label ||
        oldWidget.item.generatedImage != widget.item.generatedImage ||
        oldWidget.namespaceId != widget.namespaceId ||
        oldWidget.sessionId != widget.sessionId ||
        !sameImageGateway(oldWidget.config, widget.config)) {
      _updateSource();
    }
  }

  void _updateSource() {
    final item = widget.item;
    final image = item.generatedImage;
    if (image == null && requiresSessionImageLinkResolution(item.source)) {
      _source = null;
      return;
    }
    _source = image != null
        ? ChatImageSourceModel.fromGeneratedImage(
            image: image,
            namespaceId: widget.namespaceId,
            sessionId: widget.sessionId,
            config: widget.config,
          )
        : ChatImageSourceModel.fromSource(
            source: item.source,
            displayLabel: item.label,
            config: widget.config,
            sessionId: widget.sessionId,
            namespaceId: widget.namespaceId,
          );
  }

  @override
  Widget build(BuildContext context) {
    final source = _source;
    if (source != null) {
      return ChatImagePreview(
        source: source,
        compact: true,
        onOpen: widget.onOpen,
      );
    }
    return ResolvedMarkdownImage(
      source: widget.item.source,
      displayLabel: widget.item.label,
      gatewayConfig: widget.config,
      sessionId: widget.sessionId,
      namespaceId: widget.namespaceId,
      compact: true,
      onOpen: widget.onOpen,
    );
  }
}
