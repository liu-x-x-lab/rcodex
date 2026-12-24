import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../routing/app_router.dart';
import '../di/app_scope.dart';
import '../features/session_detail/state/preview_access.dart';
import '../l10n/app_text.dart';
import '../models/chat_image.dart';
import '../theme/app_motion.dart';
import 'chat_image_viewer.dart';

export 'chat_image_viewer.dart';

typedef ChatImageOpenCallback =
    void Function(ChatImageSourceModel source, ResolvedChatImage image);

class ChatImagePreview extends StatefulWidget {
  const ChatImagePreview({
    super.key,
    required this.source,
    this.maxHeight = 260,
    this.compact = false,
    this.cacheService,
    this.saveService,
    this.onOpen,
    this.gallery,
    this.index = 0,
  });

  final ChatImageSourceModel source;
  final double maxHeight;
  final bool compact;
  final GeneratedImageCacheService? cacheService;
  final ChatImageSaver? saveService;
  final ChatImageOpenCallback? onOpen;
  final List<ChatImageViewerItem>? gallery;
  final int index;

  @override
  State<ChatImagePreview> createState() => _ChatImagePreviewState();
}

class _ChatImagePreviewState extends State<ChatImagePreview> {
  Object _heroTag = Object();
  ImageProvider? _provider;
  ChatImageSaveSource? _saveSource;
  bool _loading = true;
  int _loadRevision = 0;

  ChatImageSourceModel get source => widget.source;
  GeneratedImageCacheService? _boundCache;
  GeneratedImageCacheService get _cacheService => _boundCache!;
  ChatImageSaver get _saveService =>
      widget.saveService ?? ChatImageSaveService();

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncCache();
  }

  void _syncCache({bool sourceChanged = false}) {
    final cache =
        widget.cacheService ?? AppScope.of(context).generatedImageCache;
    if (sourceChanged || !identical(cache, _boundCache)) {
      _boundCache = cache;
      _loadImage();
    }
  }

  @override
  void didUpdateWidget(covariant ChatImagePreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncCache(
      sourceChanged:
          _sourceSignature(oldWidget.source) != _sourceSignature(source),
    );
  }

  Object _sourceSignature(ChatImageSourceModel value) {
    final headers =
        value.headers.entries.map((e) => '${e.key}:${e.value}').toList()
          ..sort();
    return (
      value.originalSource,
      value.namespaceId,
      value.sessionId,
      value.sha256,
      value.uri,
      value.groupImageFallback,
      value.mimeType,
      value.revalidateWithEtag,
      headers.join('\n'),
      value.sha256?.isNotEmpty == true ? null : value.bytes,
    );
  }

  void _loadImage({bool refresh = false}) {
    final revision = ++_loadRevision;
    setStateIfMounted(() {
      _stopSizing();
      _ratio = null;
      _heroTag = Object();
      _provider = null;
      _saveSource = null;
      _loading = source.canPreview;
    });
    if (source.canPreview) {
      unawaited(_resolveAndShowImage(revision, refresh: refresh));
    }
  }

  Future<void> _resolveAndShowImage(
    int revision, {
    bool refresh = false,
  }) async {
    ResolvedChatImage? resolved;
    try {
      resolved = await resolveChatImage(
        source,
        _cacheService,
        refresh: refresh,
        onRevalidated: (updated) {
          if (!mounted || revision != _loadRevision) return;
          _showResolvedImage(updated.provider, updated.saveSource);
        },
      );
    } catch (_) {
      // 解析或读取缓存失败同样允许原位重试。
      resolved = null;
    }
    if (!mounted || revision != _loadRevision) {
      return;
    }
    _showResolvedImage(resolved?.provider, resolved?.saveSource);
  }

  void _showResolvedImage(
    ImageProvider? provider,
    ChatImageSaveSource? saveSource,
  ) {
    setStateIfMounted(() {
      if (!identical(provider, _provider)) {
        _stopSizing();
        _ratio = null;
      }
      _provider = provider;
      _saveSource = saveSource;
      _loading = false;
    });
  }

  void setStateIfMounted(VoidCallback callback) {
    if (!mounted) {
      return;
    }
    setState(callback);
  }

  double? _ratio;
  ImageStream? _stream;
  ImageStreamListener? _listener;

  void _stopSizing() {
    if (_listener != null) _stream?.removeListener(_listener!);
    _stream = null;
    _listener = null;
  }

  @override
  void dispose() {
    _stopSizing();
    super.dispose();
  }

  // 和 Image 共享同一缩略图缓存键；拿到第一帧就释放监听，避免原图二次解码。
  void _measure(ImageProvider thumbnail) {
    if (widget.compact || _ratio != null || _stream != null) return;
    final stream = thumbnail.resolve(createLocalImageConfiguration(context));
    _stream = stream;
    _listener = ImageStreamListener(
      (info, sync) {
        final ratio = info.image.width / info.image.height;
        info.dispose();
        if (!mounted || _stream != stream) return;
        _stopSizing();
        if (sync) {
          _ratio = ratio;
        } else {
          setState(() => _ratio = ratio);
        }
      },
      onError: (_, _) {
        if (_stream == stream) _stopSizing();
      },
    );
    stream.addListener(_listener!);
  }

  @override
  Widget build(BuildContext context) {
    final provider = _provider;
    final revision = _loadRevision;
    final compact = widget.compact;
    return LayoutBuilder(
      builder: (context, c) {
        final available = c.maxWidth.isFinite ? c.maxWidth : 360.0;
        final maxW = math.min(240.0, available * 0.72);
        final thumb = provider == null
            ? null
            : _thumbnailProvider(
                context,
                provider,
                BoxConstraints(maxWidth: compact ? available : 240),
              );
        if (thumb != null) _measure(thumb);
        final r = _ratio ?? 4 / 3;
        final tall = !compact && r < 0.55;
        final wide = !compact && r > 1.85;
        final maxH = math.min(widget.maxHeight, c.maxHeight);
        final side = math.min(available, maxH);
        final width = compact
            ? side
            : tall
            ? math.min(available, 148.0)
            : _ratio == null
            ? math.min(available, 180.0)
            : wide
            ? maxW
            : math.min(maxW, maxH * r);
        final height = compact
            ? side
            : math.min(
                maxH,
                tall
                    ? 260.0
                    : wide
                    ? (width / r).clamp(112.0, 160.0).toDouble()
                    : width / r,
              );
        final failure = Center(
          child: compact
              ? const Icon(Icons.broken_image_outlined, size: 20)
              : Text(context.tr('图片加载失败，点击重试'), textAlign: TextAlign.center),
        );
        final radius = BorderRadius.circular(compact ? 10 : 12);
        return Align(
          widthFactor: 1,
          heightFactor: 1,
          child: AnimatedSize(
            duration: AppMotion.resolve(context, AppMotion.fast),
            child: SizedBox(
              width: width,
              height: height,
              child: ClipRRect(
                borderRadius: radius,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    ColoredBox(
                      color: Theme.of(
                        context,
                      ).colorScheme.surfaceContainerHighest,
                    ),
                    if (_loading)
                      const Center(
                        child: SizedBox.square(
                          dimension: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                      )
                    else if (thumb == null)
                      failure
                    else
                      Hero(
                        tag: _heroTag,
                        child: Image(
                          image: thumb,
                          key: ValueKey('chat-image-${source.originalSource}'),
                          fit: compact || wide || tall
                              ? BoxFit.cover
                              : BoxFit.contain,
                          alignment: tall
                              ? Alignment.topCenter
                              : Alignment.center,
                          errorBuilder: (_, _, _) {
                            AppScope.read(context).binding.addPostFrameCallback(
                              (_) {
                                if (mounted &&
                                    revision == _loadRevision &&
                                    identical(_provider, provider)) {
                                  _showResolvedImage(null, null);
                                }
                              },
                            );
                            return failure;
                          },
                        ),
                      ),
                    if (tall || wide)
                      Positioned(
                        right: 6,
                        bottom: 6,
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            color: Colors.black54,
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 2,
                            ),
                            child: Text(
                              tall ? context.tr('长图') : context.tr('宽图'),
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 11,
                              ),
                            ),
                          ),
                        ),
                      ),
                    Material(
                      type: MaterialType.transparency,
                      child: Semantics(
                        label: compact && widget.onOpen != null
                            ? null
                            : provider == null && !_loading
                            ? context.tr('图片加载失败，点击重试')
                            : context.tr('图片预览'),
                        button: true,
                        child: InkWell(
                          key: const ValueKey('chat-image-preview'),
                          onTap: _loading
                              ? null
                              : provider == null
                              ? () => _loadImage(refresh: true)
                              : () => _openPreview(context, provider),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  /// 会话流里的缩略图按显示尺寸解码，避免整张原图常驻图片缓存。
  ///
  /// 解码上限取显示宽度的 2 倍正方形：BoxFit.cover 下常见宽图（≤3:1）仍有足够像素，
  /// 点开大图时使用原始 provider，不受此限制。
  ImageProvider _thumbnailProvider(
    BuildContext context,
    ImageProvider provider,
    BoxConstraints constraints,
  ) {
    final width = constraints.maxWidth;
    if (!width.isFinite || width <= 0) {
      return provider;
    }
    final devicePixelRatio = MediaQuery.maybeDevicePixelRatioOf(context) ?? 1;
    final bound = (width * devicePixelRatio * 2).round();
    return ResizeImage(
      provider,
      width: bound,
      height: bound,
      policy: ResizeImagePolicy.fit,
    );
  }

  void _openPreview(BuildContext context, ImageProvider provider) {
    final onOpen = widget.onOpen;
    if (onOpen != null && _saveSource != null) {
      onOpen(
        source,
        ResolvedChatImage(provider: provider, saveSource: _saveSource!),
      );
      return;
    }
    // 捕获打开瞬间的图片与页码，消息行被回收后仍可安全翻页。
    final reduced = AppMotion.isReduced(context);
    final viewer = ChatImageViewerScreen(
      heroTag: reduced ? null : _heroTag,
      source: source,
      items: widget.gallery,
      initialIndex: widget.index,
      initialProvider: provider,
      initialSaveSource: _saveSource,
      cacheService: _cacheService,
      saveService: _saveService,
    );
    if (reduced) {
      AppRouter.pushFadePage<void>(
        context,
        (_) => viewer,
        duration: AppMotion.resolve(context, AppMotion.fast),
      );
    } else {
      AppRouter.pushPage<void>(context, (_) => viewer);
    }
  }
}

/// 同条消息共享一组延迟解析的原图引用，页码保持附件顺序。
class ChatImageGrid extends StatelessWidget {
  const ChatImageGrid({
    super.key,
    required this.sources,
    this.alignEnd = false,
  });
  final List<ChatImageSourceModel> sources;
  final bool alignEnd;
  @override
  Widget build(BuildContext context) {
    if (sources.isEmpty) return const SizedBox.shrink();
    final columns = sources.length == 2 || sources.length == 4 ? 2 : 3;
    final items = [
      for (final (i, source) in sources.indexed)
        ChatImageViewerItem(
          key: '$i-${source.originalSource}',
          resolveSource: (_) async => source,
        ),
    ];
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Align(
        alignment: alignEnd ? Alignment.centerRight : Alignment.centerLeft,
        child: sources.length == 1
            ? ChatImagePreview(source: sources.first)
            : LayoutBuilder(
                builder: (_, constraints) {
                  final width = math.min(
                    columns == 2 ? 228.0 : 240.0,
                    constraints.maxWidth,
                  );
                  final side = math.max(
                    0.0,
                    (width - 4 * (columns - 1)) / columns,
                  );
                  return SizedBox(
                    width: width,
                    child: Wrap(
                      spacing: 4,
                      runSpacing: 4,
                      alignment: alignEnd
                          ? WrapAlignment.end
                          : WrapAlignment.start,
                      children: [
                        for (final (i, source) in sources.indexed)
                          SizedBox.square(
                            dimension: side,
                            child: ChatImagePreview(
                              source: source,
                              compact: true,
                              gallery: items,
                              index: i,
                            ),
                          ),
                      ],
                    ),
                  );
                },
              ),
      ),
    );
  }
}
