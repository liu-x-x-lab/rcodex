import 'dart:async';

import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../features/session_detail/state/preview_access.dart';
import '../l10n/app_text.dart';
import '../theme/app_motion.dart';
import '../models/chat_image.dart';

/// 只保存图片引用，创建可见页时才解析和加载，不提前解码整个会话。
class ChatImageViewerItem {
  const ChatImageViewerItem({
    required this.key,
    required this.resolveSource,
    this.localFile,
  });
  final ChatImageSaveSource? localFile;

  final String key;
  final Future<ChatImageSourceModel> Function(bool refresh) resolveSource;
}

class ChatImageViewerPage extends StatefulWidget {
  const ChatImageViewerPage({
    super.key,
    required this.item,
    required this.active,
    required this.cache,
    required this.onChanged,
    this.onToggle,
    this.heroTag,
    this.initialProvider,
    this.initialSaveSource,
  });

  final ChatImageViewerItem item;
  final bool active;
  final Object? heroTag;
  final VoidCallback? onToggle;
  final GeneratedImageCacheService cache;
  final ImageProvider? initialProvider;
  final ChatImageSaveSource? initialSaveSource;
  final void Function(ChatImageSaveSource? source, bool zoomed) onChanged;

  @override
  State<ChatImageViewerPage> createState() => _ChatImageViewerPageState();
}

class _ChatImageViewerPageState extends State<ChatImageViewerPage>
    with SingleTickerProviderStateMixin {
  Offset anchor = Offset.zero;
  late final AnimationController zoom;
  late Matrix4Tween tween;
  void toggleZoom() {
    final end = Matrix4.identity();
    if (!_zoomed) {
      end.setEntry(0, 0, 2.5);
      end.setEntry(1, 1, 2.5);
      end.setTranslationRaw(-1.5 * anchor.dx, -1.5 * anchor.dy, 0);
    }
    zoom.stop();
    if (AppMotion.isReduced(context)) {
      _transform.value = end;
      return;
    }
    tween = Matrix4Tween(begin: _transform.value.clone(), end: end);
    zoom.forward(from: 0);
  }

  final _transform = TransformationController();
  ImageProvider? _provider;
  ChatImageSaveSource? _saveSource;
  bool _loading = true, _zoomed = false;
  int _revision = 0;

  @override
  void initState() {
    super.initState();
    zoom =
        AnimationController(
          vsync: this,
          duration: const Duration(milliseconds: 180),
        )..addListener(() {
          _transform.value = tween.transform(
            Curves.easeOut.transform(zoom.value),
          );
        });

    _transform.addListener(_onTransform);
    _provider = widget.initialProvider;
    _saveSource = widget.initialSaveSource;
    _loading = _provider == null;
    if (_loading) {
      unawaited(_load());
    } else {
      _notify();
    }
  }

  @override
  void didUpdateWidget(covariant ChatImageViewerPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(widget.cache, oldWidget.cache)) {
      unawaited(_load());
    } else if (widget.active && !oldWidget.active) {
      _notify();
    }
  }

  void _notify() => scheduleMicrotask(() {
    if (mounted && widget.active) widget.onChanged(_saveSource, _zoomed);
  });

  void _onTransform() {
    final zoomed = _transform.value.getMaxScaleOnAxis() > 1.01;
    if (zoomed == _zoomed) return;
    setState(() => _zoomed = zoomed);
    _notify();
  }

  Future<void> _load({bool refresh = false}) async {
    final revision = ++_revision;
    setState(() {
      _loading = true;
      _provider = null;
      _saveSource = null;
    });
    _notify();
    ResolvedChatImage? image;
    try {
      final local = widget.item.localFile;
      if (local != null) {
        image = ResolvedChatImage(
          provider: FileImage(local.file!),
          saveSource: local,
        );
      } else {
        final source = await widget.item.resolveSource(refresh);
        // 解析期间可能切换作用域，旧来源不能写入新缓存。
        if (!mounted || revision != _revision) return;
        image = await resolveChatImage(
          source,
          widget.cache,
          refresh: refresh,
          onRevalidated: (updated) {
            if (!mounted || revision != _revision) return;
            setState(() {
              _provider = updated.provider;
              _saveSource = updated.saveSource;
            });
            _notify();
          },
        );
      }
    } catch (_) {
      // 单张解析失败不阻止左右切换；重试会同时重新解析来源与下载图片。
    }
    if (!mounted || revision != _revision) return;
    setState(() {
      _provider = image?.provider;
      _saveSource = image?.saveSource;
      _loading = false;
    });
    _notify();
  }

  void _decodeFailed(ImageProvider provider) {
    AppScope.read(context).binding.addPostFrameCallback((_) {
      if (!mounted || !identical(_provider, provider)) return;
      setState(() {
        _provider = null;
        _saveSource = null;
      });
      _notify();
    });
  }

  Widget _failure() => Center(
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          context.tr('图片加载失败'),
          style: const TextStyle(color: Colors.white70),
        ),
        const SizedBox(height: 8),
        TextButton.icon(
          key: const ValueKey('chat-image-viewer-retry'),
          onPressed: () => _load(refresh: true),
          icon: const Icon(Icons.refresh_rounded),
          label: Text(context.tr('重试')),
          style: TextButton.styleFrom(foregroundColor: Colors.white),
        ),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Center(
        child: SizedBox.square(
          dimension: 30,
          child: CircularProgressIndicator(strokeWidth: 2.4),
        ),
      );
    }
    final provider = _provider;
    if (provider == null) return _failure();
    final image = Image(
      image: provider,
      fit: BoxFit.contain,
      errorBuilder: (context, error, stackTrace) {
        _decodeFailed(provider);
        return _failure();
      },
    );
    return GestureDetector(
      onTap: widget.onToggle,
      onDoubleTapDown: (d) => anchor = d.localPosition,
      onDoubleTap: toggleZoom,
      child: InteractiveViewer(
        onInteractionStart: (_) => zoom.stop(),
        transformationController: _transform,
        minScale: 1,
        maxScale: 4,
        panEnabled: _zoomed,
        child: SizedBox.expand(
          child: widget.heroTag == null
              ? image
              : Hero(tag: widget.heroTag!, child: image),
        ),
      ),
    );
  }

  @override
  void dispose() {
    zoom.dispose();
    _transform.dispose();
    super.dispose();
  }
}
