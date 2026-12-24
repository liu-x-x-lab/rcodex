import 'dart:async';
import 'dart:collection';
import 'package:flutter/painting.dart';

import '../di/service_registry.dart';
import '../models/auth_config.dart';
import 'chat_image_loader.dart';
import 'gateway_api.dart';
import 'generated_image_cache_service.dart';
import 'session_image_catalog.dart';
import 'session_image_source_resolver.dart';

typedef SessionImagePrefetch =
    Future<ResolvedChatImage?> Function(SessionImageItem item);

/// 队列只持有引用，最多两张原图同时下载；失败不在重建时无限重试。
class SessionImagePrefetcher {
  SessionImagePrefetcher({
    required this.load,
    required this.cache,
    this.maxPrefetchFiles,
    this.maxPrefetchBytes,
  });

  factory SessionImagePrefetcher.forSession({
    required AuthConfig config,
    required String namespaceId,
    required String sessionId,
    GatewayApi api = const GatewayApi(),
    GeneratedImageCacheService? cache,
    int? maxPrefetchFiles,
    int? maxPrefetchBytes,
  }) {
    final store = cache ?? ServiceRegistry.generatedImageCache;
    return SessionImagePrefetcher(
      cache: store,
      maxPrefetchFiles: maxPrefetchFiles,
      maxPrefetchBytes: maxPrefetchBytes,
      load: (item) async {
        final source = await resolveSessionImageSource(
          item: item,
          config: config,
          namespaceId: namespaceId,
          sessionId: sessionId,
          api: api,
          cache: store,
        );
        return resolveChatImage(source, store);
      },
    );
  }

  final SessionImagePrefetch load;
  final GeneratedImageCacheService cache;
  final int? maxPrefetchFiles;
  final int? maxPrefetchBytes;
  final _pending = Queue<SessionImageItem>();
  final _seen = <String>{};
  int _workers = 0;
  int _bytes = 0;
  int _files = 0;
  bool _active = true;
  bool _disposed = false;
  bool get budgetReached =>
      _bytes >= (maxPrefetchBytes ?? cache.maxBytes) ||
      _files >= (maxPrefetchFiles ?? cache.maxFiles);

  void update(List<SessionImageItem> images) {
    if (_disposed) return;
    for (final item in images) {
      final key = '${item.key}:${item.generatedImage?.sha256 ?? ''}';
      if (_seen.add(key)) _pending.add(item);
    }
    _start();
  }

  void setActive(bool active) {
    _active = active;
    _start();
  }

  void dispose() {
    _disposed = true;
    _pending.clear();
  }

  void _start() {
    while (!_disposed &&
        _active &&
        !budgetReached &&
        _workers < 2 &&
        _pending.isNotEmpty) {
      _workers++;
      unawaited(_run());
    }
  }

  Future<void> _run() async {
    try {
      while (!_disposed && _active && !budgetReached && _pending.isNotEmpty) {
        final item = _pending.removeFirst();
        try {
          final image = await load(item);
          if (_disposed) return;
          if (image != null) {
            final provider = image.provider;
            if (provider is FileImage) _bytes += await provider.file.length();
            if (provider is MemoryImage) _bytes += provider.bytes.length;
            _files++;
          }
        } catch (_) {
          /* 单张失败交给可见缩略图的点击重试，不阻断其它图片。 */
        }
        await Future<void>.delayed(const Duration(milliseconds: 16));
      }
    } finally {
      _workers--;
    }
  }
}
