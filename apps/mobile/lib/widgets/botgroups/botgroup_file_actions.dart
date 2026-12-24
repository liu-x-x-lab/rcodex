import 'dart:async';

import 'package:flutter/material.dart';

import '../../di/app_scope.dart';
import '../../models/attachment_file_cache_key.dart';
import '../../features/botgroups/state/group_access.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/botgroup.dart';
import '../../models/chat_image.dart';
import '../../models/session_attachment.dart';
import '../app_toast.dart';
import '../session_file_download_dialog.dart';

/// 为研发群消息图片附件构造带 Gateway 鉴权头与空间/群隔离键的图片源模型（不可变附件，磁盘命中即零请求）。
ChatImageSourceModel buildBotGroupAttachmentImageSource({
  required AuthConfig config,
  required String groupId,
  required SessionAttachmentModel attachment,
  String? namespaceId,
}) => ChatImageSourceModel.fromBotGroupAttachment(
  config: config,
  groupId: groupId,
  attachment: attachment,
  namespaceId: namespaceId,
);

/// 为研发群文件目录中的图片文件构造带 Gateway 鉴权头与空间/群隔离键的图片源模型（可被覆盖，走 ETag/304 弱校验）。
ChatImageSourceModel buildBotGroupFileImageSource({
  required AuthConfig config,
  required String groupId,
  required BotGroupFileScope scope,
  required BotGroupFileEntryModel entry,
  String? namespaceId,
}) {
  final cleanGroupId = groupId.trim();
  final encodedGroupId = Uri.encodeComponent(cleanGroupId);
  return ChatImageSourceModel(
    originalSource:
        'botgroup-file://$cleanGroupId/${scope.wireValue}/${entry.path}',
    displayLabel: entry.effectiveLabel,
    uri: GatewayEndpoint.buildHttpUri(
      config,
      '/botgroups/$encodedGroupId/files/download',
      queryParameters: {
        'scope': scope.wireValue,
        'path': entry.path,
        'inline': '1',
      },
    ),
    headers: {'Authorization': 'Bearer ${config.token}'},
    namespaceId: ChatImageSourceModel.resolveGatewayIsolationKey(
      config,
      namespaceId: namespaceId,
    ),
    sessionId: 'botgroup:$cleanGroupId:${scope.wireValue}',
    revalidateWithEtag: true,
  );
}

/// 统一带进度弹窗的文件下载与原生保存流程，并确保临时文件释放。
Future<void> downloadAndSaveBotGroupBinary(
  BuildContext context, {
  required String fileName,
  AttachmentFileCacheKey? cacheKey,
  required Future<DownloadedSessionFile> Function(
    SessionFileDownloadCancellation cancellation,
    void Function(int received, int? total) onProgress,
  )
  download,
  Future<bool> Function(String fileName, DownloadedSessionFile downloaded)?
  saveFile,
}) async {
  SessionFileDownloadResult? result;
  try {
    final cache = AppScope.read(context).attachmentFileCache;
    final epoch = cache.generation;
    final resolvedName = fileName.trim().isEmpty ? 'download' : fileName.trim();
    Future<bool> save(DownloadedSessionFile file) => saveFile != null
        ? saveFile(resolvedName, file)
        : cacheKey == null
        ? SessionFileSaveService().save(resolvedName, file.file)
        : SessionFileSaveService().saveAttachment(resolvedName, file.file);
    if (cacheKey != null) {
      final cached = await cache.find(cacheKey).catchError((Object _) => null);
      if (!context.mounted) return;
      if (cached != null) {
        try {
          final saved = await save(DownloadedSessionFile(cached));
          if (saved && context.mounted) {
            AppToast.showSuccess(context, context.tr('文件已保存。'));
          }
          return;
        } catch (_) {
          // 系统可随时回收私有缓存；仅源文件消失时才回源，导出权限等错误仍提示用户。
          if (await cached.exists()) rethrow;
        }
      }
    }
    if (!context.mounted) return;
    result = await showDialog<SessionFileDownloadResult>(
      context: context,
      barrierDismissible: false,
      builder: (_) =>
          SessionFileDownloadDialog(fileName: fileName, download: download),
    );
    final error = result?.error;
    if (error != null) throw error;
    final downloaded = result?.download;
    if (downloaded == null || !context.mounted) return;
    if (cacheKey != null) {
      try {
        await cache.putFile(
          cacheKey,
          downloaded.file,
          expectedGeneration: epoch,
        );
      } catch (_) {
        // 落盘失败仍用本次下载文件导出。
      }
    }
    if (!context.mounted) return;
    final saved = await save(downloaded);
    if (saved && context.mounted) {
      AppToast.showSuccess(context, context.tr('文件已保存。'));
    }
  } catch (error) {
    if (context.mounted) {
      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    }
  } finally {
    await result?.download?.dispose();
  }
}
