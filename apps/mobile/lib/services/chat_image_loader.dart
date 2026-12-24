import 'dart:async';
import 'dart:typed_data';

import 'package:crypto/crypto.dart' as crypto;
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

import '../models/chat_image.dart';
import 'chat_image_disk_index.dart';
import 'chat_image_save_service.dart';
import 'generated_image_cache_service.dart';
import 'relay_e2ee_http_client.dart';

part 'images/chat_image_fetch_helpers.dart';
part 'images/chat_image_source_loader.dart';

// 正文、悬浮缩略图和全屏预览共享进行中请求及内存结果，避免重复下载。
const _maxRetainedImages = 64;
const _maxRetainedBytes = 32 * 1024 * 1024;
const _memoryHotCacheTtl = Duration(minutes: 15);
const _revalidationCooldown = Duration(seconds: 3);
const maxChatImageDiskCacheBytes = 15 * 1024 * 1024;
const _maxChatImageDownloadBytes = 25 * 1024 * 1024;

final _resolved =
    <
      Object,
      ({
        ResolvedChatImage image,
        DateTime at,
        int bytes,
        String? etag,
        String? sha256,
        DateTime? revalidatedAt,
      })
    >{};
final _inFlight = <Object, Future<ResolvedChatImage?>>{};
final _revalidationInFlight = <Object, Future<void>>{};
var _retainedBytes = 0;

Future<ResolvedChatImage?> resolveChatImage(
  ChatImageSourceModel source,
  GeneratedImageCacheService cacheService, {
  bool refresh = false,
  void Function(ResolvedChatImage updated)? onRevalidated,
}) {
  final key = _chatImageCacheKey(source, cacheService);
  final cached = _resolved.remove(key);
  if (cached != null) {
    _retainedBytes -= cached.bytes;
    if (!refresh && DateTime.now().difference(cached.at) < _memoryHotCacheTtl) {
      _resolved[key] = cached;
      _retainedBytes += cached.bytes;
      return _inFlight[key] ??=
          () async {
            final provider = cached.image.provider;
            // 系统回收或容量淘汰后，不继续向缩略图返回已不存在的文件。
            if (provider is! FileImage || await provider.file.exists()) {
              if (source.revalidateWithEtag &&
                  source.uri != null &&
                  (cached.revalidatedAt == null ||
                      DateTime.now().difference(cached.revalidatedAt!) >=
                          _revalidationCooldown)) {
                unawaited(
                  _revalidateCachedImage(
                    key,
                    source,
                    cacheService,
                    cachedEtag: cached.etag,
                    cachedSha256: cached.sha256,
                    generation: cacheService.generation,
                    onRevalidated: onRevalidated,
                  ),
                );
              }
              return cached.image;
            }
            _resolved.remove(key);
            final loaded = await _loadChatImage(
              key,
              source,
              cacheService,
              onRevalidated: onRevalidated,
            );
            return loaded?.image;
          }().whenComplete(() {
            _inFlight.remove(key);
          });
    }
  }
  return _inFlight[key] ??=
      _loadChatImage(
            key,
            source,
            cacheService,
            refresh: refresh,
            onRevalidated: onRevalidated,
          )
          .then((result) {
            if (result != null) {
              _storeMemoryEntry(
                key,
                result.image,
                etag: result.etag,
                sha256: result.sha256,
                revalidatedAt: result.fromNetwork ? DateTime.now() : null,
              );
            }
            return result?.image;
          })
          .whenComplete(() {
            _inFlight.remove(key);
          });
}

void _storeMemoryEntry(
  Object key,
  ResolvedChatImage image, {
  String? etag,
  String? sha256,
  DateTime? revalidatedAt,
}) {
  final previous = _resolved.remove(key);
  if (previous != null) {
    _retainedBytes -= previous.bytes;
  }
  final bytes = image.provider is MemoryImage
      ? (image.provider as MemoryImage).bytes.length
      : 0;
  if (bytes <= _maxRetainedBytes) {
    _resolved[key] = (
      image: image,
      at: DateTime.now(),
      bytes: bytes,
      etag: etag,
      sha256: sha256,
      revalidatedAt: revalidatedAt,
    );
    _retainedBytes += bytes;
    while (_resolved.length > _maxRetainedImages ||
        _retainedBytes > _maxRetainedBytes) {
      _retainedBytes -= _resolved.remove(_resolved.keys.first)!.bytes;
    }
  }
}

Future<void> _revalidateCachedImage(
  Object key,
  ChatImageSourceModel source,
  GeneratedImageCacheService cacheService, {
  String? cachedEtag,
  String? cachedSha256,
  required int generation,
  void Function(ResolvedChatImage updated)? onRevalidated,
}) {
  final existing = _revalidationInFlight[key];
  if (existing != null) return existing;

  late final Future<void> task;
  task =
      () async {
        final diskEntry = cachedSha256 == null || cachedEtag == null
            ? await findChatImageOnDisk(source, cacheService)
            : null;
        final etagToSend = cachedEtag ?? diskEntry?.etag;
        final downloaded = await _downloadImageFromNetwork(
          source,
          ifNoneMatch: etagToSend,
        );
        if (downloaded == null || generation != cacheService.generation) return;

        if (downloaded.notModified) {
          final current = _resolved[key];
          if (current != null) {
            _resolved[key] = (
              image: current.image,
              at: DateTime.now(),
              bytes: current.bytes,
              etag: downloaded.etag ?? current.etag,
              sha256: current.sha256,
              revalidatedAt: DateTime.now(),
            );
          }
          return;
        }

        final newSha = crypto.sha256.convert(downloaded.bytes).toString();
        var oldSha = cachedSha256;
        if (oldSha == null && diskEntry != null) {
          try {
            oldSha = (await crypto.sha256.bind(diskEntry.file.openRead()).first)
                .toString();
          } catch (_) {}
        }

        final updated = await _buildAndPersistDownloadedImage(
          source,
          cacheService,
          bytes: downloaded.bytes,
          computedSha: newSha,
          mimeType: downloaded.mimeType,
          etag: downloaded.etag,
          suggestedFileName: _suggestedChatImageFileName(source),
          generation: generation,
        );
        if (generation != cacheService.generation) return;

        _storeMemoryEntry(
          key,
          updated.image,
          etag: updated.etag,
          sha256: newSha,
          revalidatedAt: DateTime.now(),
        );

        if (oldSha != newSha) {
          onRevalidated?.call(updated.image);
        }
      }().whenComplete(() {
        if (identical(_revalidationInFlight[key], task)) {
          _revalidationInFlight.remove(key);
        }
      });
  _revalidationInFlight[key] = task;
  return task;
}
