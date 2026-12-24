import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../features/session_detail/state/preview_access.dart';
import '../l10n/app_text.dart';
import '../models/chat_image.dart';
import 'app_toast.dart';
import 'chat_image_viewer_page.dart';

export 'chat_image_viewer_page.dart' show ChatImageViewerItem;

class ChatImageViewerScreen extends StatefulWidget {
  const ChatImageViewerScreen({
    super.key,
    required this.source,
    this.initialProvider,
    this.initialSaveSource,
    this.cacheService,
    this.saveService,
    this.items,
    this.heroTag,
    this.initialIndex = 0,
    this.onPageChanged,
  });

  final ChatImageSourceModel source;
  final ImageProvider? initialProvider;
  final ChatImageSaveSource? initialSaveSource;
  final GeneratedImageCacheService? cacheService;
  final ChatImageSaver? saveService;
  final List<ChatImageViewerItem>? items;
  final int initialIndex;
  final Object? heroTag;
  final ValueChanged<int>? onPageChanged;

  @override
  State<ChatImageViewerScreen> createState() => _ChatImageViewerScreenState();
}

class _ChatImageViewerScreenState extends State<ChatImageViewerScreen> {
  bool _showBar = true;
  Offset? _start;
  int _pointers = 0;
  double _drag = 0;
  bool _saving = false;
  ChatImageSaveSource? _saveSource;
  bool _zoomed = false;
  late final List<ChatImageViewerItem> _items;
  late final PageController _pages;
  late int _index;

  ChatImageSourceModel get source => widget.source;
  ChatImageSaver get _saveService =>
      widget.saveService ?? ChatImageSaveService();

  @override
  void initState() {
    super.initState();
    _items = widget.items?.isNotEmpty == true
        ? List.unmodifiable(widget.items!)
        : [
            ChatImageViewerItem(
              key: source.originalSource,
              resolveSource: (_) async => source,
            ),
          ];
    _index = widget.initialIndex.clamp(0, _items.length - 1);
    _pages = PageController(initialPage: _index);
    _saveSource = widget.initialSaveSource;
  }

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final cache = widget.cacheService ?? AppScope.of(context).generatedImageCache;
    return Scaffold(
      backgroundColor: Colors.black,
      extendBodyBehindAppBar: true,
      appBar: !_showBar
          ? null
          : AppBar(
              backgroundColor: Colors.black,
              foregroundColor: Colors.white,
              title: _items.length == 1
                  ? null
                  : Semantics(
                      label: context.tr('图片预览'),
                      child: Text(
                        '${_index + 1} / ${_items.length}',
                        style: const TextStyle(
                          fontFeatures: [FontFeature.tabularFigures()],
                        ),
                        key: const ValueKey('chat-image-page-indicator'),
                      ),
                    ),
              actions: [
                if (_saving)
                  const Padding(
                    padding: EdgeInsets.symmetric(horizontal: 16),
                    child: Center(
                      child: SizedBox.square(
                        key: ValueKey('chat-image-save-progress'),
                        dimension: 20,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      ),
                    ),
                  )
                else
                  IconButton(
                    key: const ValueKey('chat-image-save-button'),
                    tooltip: context.tr('保存到相册'),
                    onPressed: _saveSource == null ? null : _saveImage,
                    icon: const Icon(Icons.download_rounded),
                  ),
              ],
            ),
      // 被动观察单指下滑，不和 PageView、InteractiveViewer 竞争手势。
      body: Listener(
        onPointerDown: (e) {
          _pointers++;
          _start = _pointers == 1 && !_zoomed ? e.position : null;
          if (_drag != 0) setState(() => _drag = 0);
        },
        onPointerMove: (e) {
          if (_start == null || _zoomed) return;
          final d = e.position - _start!;
          if (d.dx.abs() > 18 && d.dx.abs() > d.dy.abs()) {
            _start = null;
            if (_drag != 0) setState(() => _drag = 0);
            return;
          }
          final y = d.dy > 12 && d.dy > 2 * d.dx.abs() ? d.dy : 0.0;
          if (y != _drag) setState(() => _drag = y);
        },
        onPointerCancel: (_) {
          _pointers--;
          _start = null;
          setState(() => _drag = 0);
        },
        onPointerUp: (_) {
          _pointers--;
          final dismiss = _start != null && !_zoomed && _drag > 88;
          _start = null;
          if (_drag != 0) setState(() => _drag = 0);
          if (dismiss) Navigator.maybePop(context);
        },
        child: Transform.translate(
          offset: Offset(0, _drag),
          child: Opacity(
            opacity: (1 - _drag / 600).clamp(0.4, 1.0),
            child: PageView.builder(
              key: const ValueKey('chat-image-pages'),
              controller: _pages,
              itemCount: _items.length,
              // 原始比例时横滑翻页；放大后将拖动留给当前图片。
              physics: _zoomed ? const NeverScrollableScrollPhysics() : null,
              onPageChanged: (index) {
                setState(() {
                  _index = index;
                  _saveSource = null;
                  _zoomed = false;
                });
                widget.onPageChanged?.call(index);
              },
              itemBuilder: (context, index) => ChatImageViewerPage(
                key: ValueKey(_items[index].key),
                item: _items[index],
                heroTag: index == widget.initialIndex ? widget.heroTag : null,
                active: index == _index,
                onToggle: () => setState(() => _showBar = !_showBar),
                cache: cache,
                initialProvider: index == widget.initialIndex
                    ? widget.initialProvider
                    : null,
                initialSaveSource: index == widget.initialIndex
                    ? widget.initialSaveSource
                    : null,
                onChanged: (saveSource, zoomed) {
                  if (!mounted || index != _index) return;
                  if (identical(_saveSource, saveSource) && _zoomed == zoomed) {
                    return;
                  }
                  setState(() {
                    _saveSource = saveSource;
                    _zoomed = zoomed;
                  });
                },
              ),
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _saveImage() async {
    final saveSource = _saveSource;
    if (_saving || saveSource == null) {
      return;
    }
    setState(() => _saving = true);
    try {
      await _saveService.save(saveSource);
      if (!mounted) {
        return;
      }
      _showMessage(context.tr('已保存到相册'));
    } on ChatImageSaveException catch (error) {
      if (!mounted) {
        return;
      }
      _showMessage(_failureMessage(error.failure));
    } finally {
      if (mounted) {
        setState(() => _saving = false);
      }
    }
  }

  String _failureMessage(ChatImageSaveFailure failure) {
    return switch (failure) {
      ChatImageSaveFailure.permissionDenied => context.tr('未获得相册写入权限，请授权后重试'),
      ChatImageSaveFailure.permissionPermanentlyDenied => context.tr(
        '相册权限已关闭，请在系统设置中允许后重试',
      ),
      ChatImageSaveFailure.imageTooLarge => context.tr('图片过大，无法保存到相册'),
      ChatImageSaveFailure.imageUnavailable ||
      ChatImageSaveFailure.invalidImage => context.tr('图片不可用，无法保存'),
      ChatImageSaveFailure.unsupportedPlatform => context.tr('当前设备不支持保存到相册'),
      ChatImageSaveFailure.saveFailed => context.tr('图片保存失败，请重试'),
    };
  }

  void _showMessage(String message) {
    AppToast.show(context, message);
  }
}
