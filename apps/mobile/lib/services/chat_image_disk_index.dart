import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart' as crypto;

import '../models/chat_image.dart';
import 'generated_image_cache_service.dart';

/// 不把URL、令牌或请求头写入来源索引；凭据变化会生成不同的索引键。
String? chatImageDiskKey(ChatImageSourceModel source) {
  if (source.namespaceId?.isNotEmpty != true ||
      source.sessionId?.isNotEmpty != true ||
      source.uri == null) {
    return null;
  }
  final headers =
      source.headers.entries.map((e) => '${e.key}:${e.value}').toList()..sort();
  return 'source:${crypto.sha256.convert(utf8.encode(jsonEncode([source.uri.toString(), headers])))}';
}

Future<({File file, String mimeType, String? etag})?> findChatImageOnDisk(
  ChatImageSourceModel source,
  GeneratedImageCacheService cache,
) async {
  final key = chatImageDiskKey(source);
  if (key == null) return null;
  final entry = await cache.readMetadata(
    namespaceId: source.namespaceId!,
    sessionId: source.sessionId!,
    key: key,
  );
  if (entry == null) return null;
  final hash = entry['sha256'];
  final mime = entry['mimeType'];
  if (hash is! String || mime is! String) return null;
  final etag = entry['etag']?.toString().trim();
  final file = await cache.find(
    namespaceId: source.namespaceId!,
    sessionId: source.sessionId!,
    sha256Value: hash,
    mimeType: mime,
  );
  return file == null
      ? null
      : (
          file: file,
          mimeType: mime,
          etag: etag != null && etag.isNotEmpty ? etag : null,
        );
}

Future<File?> persistChatImageSource(
  ChatImageSourceModel source,
  GeneratedImageCacheService cache,
  List<int> bytes,
  String mimeType, {
  String? etag,
  int? expectedGeneration,
}) async {
  final generation = expectedGeneration ?? cache.generation;
  final key = chatImageDiskKey(source);
  if (key == null) return null;
  final hash = crypto.sha256.convert(bytes).toString();
  final file = await cache.putBytes(
    namespaceId: source.namespaceId!,
    sessionId: source.sessionId!,
    sha256Value: hash,
    mimeType: mimeType,
    bytes: bytes,
    expectedGeneration: generation,
  );
  final cleanEtag = etag?.trim();
  await cache.writeMetadata(
    namespaceId: source.namespaceId!,
    sessionId: source.sessionId!,
    key: key,
    value: {
      'sha256': hash,
      'mimeType': mimeType,
      if (cleanEtag != null && cleanEtag.isNotEmpty) 'etag': cleanEtag,
    },
    expectedGeneration: generation,
  );
  return file;
}
