import 'dart:convert';
import 'package:crypto/crypto.dart' as crypto;

import '../di/service_registry.dart';
import '../models/auth_config.dart';
import '../models/chat_image.dart';
import '../models/session_file_link.dart';
import 'gateway_api.dart';
import 'generated_image_cache_service.dart';
import 'session_image_catalog.dart';

final _resolvingImageLinks = <String, Future<SessionFileLinkModel>>{};

String imageConnectionIdentity(AuthConfig config) => crypto.sha256
    .convert(
      utf8.encode(
        jsonEncode([
          config.baseUrl,
          config.lanBaseUrl,
          config.connectionMode.toString(),
          config.token,
        ]),
      ),
    )
    .toString();

/// 绝对路径仍由Gateway首次校验；校验后的相对路径落盘，离线重开也可使用图片缓存。
Future<SessionFileLinkModel> resolveSessionImageLink({
  required String source,
  required AuthConfig config,
  required String sessionId,
  String? namespaceId,
  GatewayApi api = const GatewayApi(),
  GeneratedImageCacheService? cache,
  bool refresh = false,
}) {
  final store = cache ?? ServiceRegistry.generatedImageCache;
  final generation = store.generation;
  final namespace = namespaceId ?? imageConnectionIdentity(config);
  // 旧索引遗漏工作目录，不能继续用于跨worktree图片；首次在线时重新校验。
  final key = 'link-v2:${imageConnectionIdentity(config)}:$source';
  final flightKey = '$namespace:$sessionId:${store.generation}:$key';
  return _resolvingImageLinks[flightKey] ??=
      () async {
        if (!refresh) {
          final saved = await store.readMetadata(
            namespaceId: namespace,
            sessionId: sessionId,
            key: key,
          );
          if (saved != null &&
              isSupportedChatImagePath(
                saved['relativePath']?.toString() ?? '',
              )) {
            return SessionFileLinkModel.fromJson(saved);
          }
        }
        final file = await api.resolveSessionFileLink(
          config,
          sessionId: sessionId,
          href: source,
        );
        if (!isSupportedChatImagePath(file.relativePath)) {
          throw const FormatException('该文件不是支持的图片格式。');
        }
        try {
          await store.writeMetadata(
            namespaceId: namespace,
            sessionId: sessionId,
            key: key,
            value: {
              'relativePath': file.relativePath,
              'displayName': file.displayName,
              'size': file.size,
              'modifiedAt': file.modifiedAt,
              if (file.worktreePath != null) 'worktreePath': file.worktreePath,
            },
            expectedGeneration: generation,
          );
        } catch (_) {
          /* 缓存索引写入失败不阻止当前预览。 */
        }
        return file;
      }().whenComplete(() {
        _resolvingImageLinks.remove(flightKey);
      });
}

Future<ChatImageSourceModel> resolveSessionImageSource({
  required SessionImageItem item,
  required AuthConfig config,
  required String namespaceId,
  required String sessionId,
  GatewayApi api = const GatewayApi(),
  GeneratedImageCacheService? cache,
  bool refresh = false,
}) async {
  if (item.generatedImage != null) {
    return ChatImageSourceModel.fromGeneratedImage(
      image: item.generatedImage!,
      namespaceId: namespaceId,
      sessionId: sessionId,
      config: config,
    );
  }
  var source = item.source;
  String? worktreePath;
  if (requiresSessionImageLinkResolution(source)) {
    final file = await resolveSessionImageLink(
      source: source,
      config: config,
      sessionId: sessionId,
      namespaceId: namespaceId,
      api: api,
      cache: cache,
      refresh: refresh,
    );
    source = file.relativePath;
    worktreePath = file.worktreePath;
  }
  return ChatImageSourceModel.fromSource(
    source: source,
    displayLabel: item.label,
    config: config,
    sessionId: sessionId,
    namespaceId: namespaceId,
    worktreePath: worktreePath,
  );
}
