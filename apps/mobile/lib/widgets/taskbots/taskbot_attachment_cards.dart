import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/content_preview_kind.dart';
import '../../models/session_attachment.dart';
import '../../models/taskbot.dart';
import '../../screens/botgroup_html_preview_screen.dart';
import '../../features/taskbots/state/taskbot_access.dart';
import '../../models/attachment_file_cache_key.dart';
import '../../theme/app_theme_tokens.dart';
import '../../theme/app_window_layout.dart';
import '../chat_image_preview.dart';
import '../gateway_file_actions.dart';
import '../pending_image_strip.dart';
import 'changed_files_card.dart';

part 'taskbot_message_files.dart';

/// 小助手消息气泡附件区：图片支持原生圆角直显与全屏放大，文件按类型和体积提供预览或下载。
class TaskBotMessageAttachments extends StatelessWidget {
  const TaskBotMessageAttachments({
    super.key,
    required this.botId,
    required this.attachments,
    required this.gatewayConfig,
    this.namespaceId,
    this.gatewayApi = const GatewayApi(),
    this.alignEnd = false,
    this.htmlWebViewBuilder,
  });

  final String botId;
  final List<SessionAttachmentModel> attachments;
  final AuthConfig? gatewayConfig;
  final String? namespaceId;
  final GatewayApi gatewayApi;
  final bool alignEnd;
  final BotGroupHtmlWebViewBuilder? htmlWebViewBuilder;

  @override
  Widget build(BuildContext context) {
    if (attachments.isEmpty) return const SizedBox.shrink();

    final config = gatewayConfig;
    bool inlineImage(SessionAttachmentModel a) =>
        a.isImage &&
        !isSvgFilePath(a.originalName) &&
        !isDrawioFilePath(a.originalName);
    final connected = config != null && botId.trim().isNotEmpty;
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        crossAxisAlignment: alignEnd
            ? CrossAxisAlignment.end
            : CrossAxisAlignment.start,
        children: [
          if (connected)
            ChatImageGrid(
              alignEnd: alignEnd,
              sources: [
                for (final a in attachments.where(inlineImage))
                  buildTaskBotAttachmentImageSource(
                    config: config,
                    botId: botId,
                    attachment: a,
                    namespaceId: namespaceId,
                  ),
              ],
            ),
          for (final a in attachments)
            if (!connected || !inlineImage(a))
              _card(context, a, connected ? config : null),
        ],
      ),
    );
  }

  static final _binary = RegExp(
    r'\.(?:zip|gz|tgz|bz2|xz|tar|rar|7z|zst|pdf|docx?|xlsx?|pptx?|odt|ods|pages|numbers|key|apk|ipa|exe|msi|dmg|iso|so|dll|bin|dat|db|sqlite3?|jar|class|wasm|ttf|otf|woff2?|png|jpe?g|webp|gif|bmp|ico|heic|avif|tiff?|mp[34]|m4[av]|avi|mov|mkv|webm|wav|flac|ogg|aac)$',
    caseSensitive: false,
  );
  Widget _card(
    BuildContext context,
    SessionAttachmentModel a,
    AuthConfig? config,
  ) {
    final name = a.originalName;
    final kind = resolveTextFilePreviewKind(name);
    final budget = previewBudget(kind);
    final preview =
        config != null && a.size <= budget && !_binary.hasMatch(name);
    final t = context.appThemeTokens;
    final rich =
        preview &&
        kind != ContentPreviewKind.text &&
        kind != ContentPreviewKind.markdown;
    Future<void> download(BuildContext ctx) async {
      if (config == null) return;
      await downloadTaskBotOnce(
        '${config.baseUrl}/$namespaceId/$botId/attachments/${a.id}',
        () => downloadAndSaveRemoteFile(
          ctx,
          fileName: name,
          cacheKey: AttachmentFileCacheKey.forMessage(
            config: config,
            scope: AttachmentCacheScope.taskbot,
            targetId: botId,
            namespaceId: namespaceId,
            attachment: a,
          ),
          download: (c, p) => gatewayApi.downloadTaskBotAttachment(
            config,
            botId: botId,
            attachmentId: a.id,
            fileName: name,
            cancellation: c,
            onProgress: p,
          ),
        ),
      );
    }

    void open() {
      HapticFeedback.selectionClick();
      if (!preview) {
        download(context);
        return;
      }
      openRemoteTextDocumentPreview(
        context,
        fileName: name,
        filePath: name,
        gatewayConfig: config,
        taskBotId: botId,
        namespaceId: namespaceId,
        gatewayApi: gatewayApi,
        htmlWebViewBuilder: htmlWebViewBuilder,
        fetchDocument: () => gatewayApi.fetchTaskBotAttachmentText(
          config,
          botId: botId,
          attachmentId: a.id,
          fileName: name,
          maxBytes: budget,
        ),
        onFallbackDownload: () => download(context),
        onDownload: download,
      );
    }

    final meta = config == null
        ? a.readableSize
        : '${a.readableSize} · ${context.tr(preview ? "点击预览" : "下载保存")}';
    final body = InkWell(
      key: ValueKey('taskbot-msg-attachment-${a.id}'),
      onTap: config == null ? null : open,
      child: Container(
        constraints: const BoxConstraints(minHeight: 52),
        padding: const EdgeInsets.fromLTRB(10, 6, 12, 6),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Opacity(
              opacity: config == null ? 0.55 : 1,
              child: Container(
                width: 30,
                height: 30,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(8),
                  color: rich
                      ? Color.alphaBlend(t.infoSoft, t.surfaceSoft)
                      : t.surface,
                ),
                child: Icon(
                  preview
                      ? taskBotFileIcon(name)
                      : Icons.insert_drive_file_outlined,
                  size: 16,
                  color: rich
                      ? t.info
                      : preview
                      ? t.textPrimary
                      : t.textSecondary,
                ),
              ),
            ),
            const SizedBox(width: 8),
            Flexible(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    name,
                    overflow: TextOverflow.ellipsis,
                    maxLines: 1,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: preview ? FontWeight.w600 : FontWeight.w500,
                      color: t.textPrimary,
                    ),
                  ),
                  Text(
                    meta,
                    overflow: TextOverflow.ellipsis,
                    maxLines: 1,
                    style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w400,
                      fontFeatures: const [FontFeature.tabularFigures()],
                      color: preview ? t.textSecondary : t.textMuted,
                    ),
                  ),
                ],
              ),
            ),
            if (!preview && config != null) ...[
              const SizedBox(width: 8),
              Icon(Icons.download_rounded, size: 18, color: t.primary),
            ],
          ],
        ),
      ),
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: math.min(
            296.0,
            math.max(0.0, AppPaneMetricsScope.widthOf(context) - 64),
          ),
        ),
        child: Material(
          color: t.surfaceSoft,
          borderRadius: BorderRadius.circular(12),
          clipBehavior: Clip.antiAlias,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Flexible(child: body),
              if (preview) ...[
                Container(
                  width: 1,
                  height: 22,
                  color: t.border.withValues(alpha: .55),
                ),
                SizedBox.square(
                  dimension: 44,
                  child: IconButton(
                    tooltip: context.tr('下载'),
                    onPressed: () => download(context),
                    icon: Icon(
                      Icons.download_rounded,
                      size: 18,
                      color: t.textSecondary,
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// 小助手乐观发送气泡：支持附件上传中/发送中状态展示及失败后原地重试、退回草稿或放弃。
class TaskBotPendingUserMessageCard extends StatelessWidget {
  const TaskBotPendingUserMessageCard({
    super.key,
    required this.localId,
    required this.content,
    required this.attachmentNames,
    this.pendingImages = const [],
    this.uploadingAttachments = false,
    this.failed = false,
    this.errorMessage,
    this.onRetry,
    this.onEditToDraft,
    this.onDismiss,
  });

  final String localId;
  final String content;
  final List<String> attachmentNames;
  final List<PendingSessionAttachmentModel> pendingImages;
  final bool uploadingAttachments;
  final bool failed;
  final String? errorMessage;
  final VoidCallback? onRetry;
  final VoidCallback? onEditToDraft;
  final VoidCallback? onDismiss;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final bubbleColor = failed
        ? tokens.dangerSoft
        : Theme.of(context).brightness == Brightness.dark
        ? tokens.surfaceSoft
        : tokens.primarySoft;

    return Align(
      key: ValueKey('taskbot-pending-msg-$localId'),
      alignment: Alignment.centerRight,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: AppPaneMetricsScope.widthOf(context) * 0.82,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            if (content.trim().isNotEmpty)
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 10,
                ),
                decoration: BoxDecoration(
                  color: bubbleColor,
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Text(
                  content,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: tokens.textPrimary,
                    height: 1.48,
                  ),
                ),
              ),
            if (pendingImages.isNotEmpty)
              PendingImageStrip(images: pendingImages),
            if (attachmentNames.isNotEmpty) ...[
              if (content.trim().isNotEmpty) const SizedBox(height: 6),
              Wrap(
                alignment: WrapAlignment.end,
                spacing: 6,
                runSpacing: 4,
                children: [
                  for (final name in attachmentNames)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 4,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.surfaceSoft,
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            isSupportedSessionImageAttachment(name)
                                ? Icons.image_outlined
                                : Icons.attach_file_rounded,
                            size: 13,
                            color: tokens.textSecondary,
                          ),
                          const SizedBox(width: 4),
                          ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 160),
                            child: Text(
                              name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context).textTheme.labelSmall
                                  ?.copyWith(color: tokens.textSecondary),
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ],
            const SizedBox(height: 5),
            if (!failed)
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  SizedBox.square(
                    dimension: 11,
                    child: CircularProgressIndicator(
                      strokeWidth: 1.8,
                      color: tokens.primary,
                    ),
                  ),
                  const SizedBox(width: 6),
                  Text(
                    uploadingAttachments
                        ? context.tr('正在上传附件…')
                        : context.tr('发送中…'),
                    style: Theme.of(
                      context,
                    ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                  ),
                ],
              )
            else
              Wrap(
                alignment: WrapAlignment.end,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 8,
                runSpacing: 4,
                children: [
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.error_outline_rounded,
                        size: 14,
                        color: tokens.danger,
                      ),
                      const SizedBox(width: 4),
                      ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 180),
                        child: Text(
                          (errorMessage?.trim().isNotEmpty == true)
                              ? '${context.tr('发送失败')} · ${errorMessage!.trim()}'
                              : context.tr('发送失败'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: tokens.danger,
                                fontWeight: FontWeight.w600,
                              ),
                        ),
                      ),
                    ],
                  ),
                  if (onRetry != null)
                    TextButton(
                      key: ValueKey('taskbot-pending-retry-$localId'),
                      style: TextButton.styleFrom(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 2,
                        ),
                        minimumSize: Size.zero,
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      onPressed: onRetry,
                      child: Text(
                        context.tr('重试'),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: tokens.primary,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  if (onEditToDraft != null)
                    TextButton(
                      key: ValueKey('taskbot-pending-edit-$localId'),
                      style: TextButton.styleFrom(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                        minimumSize: Size.zero,
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      onPressed: onEditToDraft,
                      child: Text(
                        context.tr('编辑'),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: tokens.textSecondary,
                        ),
                      ),
                    ),
                  if (onDismiss != null)
                    IconButton(
                      key: ValueKey('taskbot-pending-dismiss-$localId'),
                      icon: Icon(
                        Icons.close_rounded,
                        size: 14,
                        color: tokens.textMuted,
                      ),
                      padding: EdgeInsets.zero,
                      constraints: const BoxConstraints.tightFor(
                        width: 24,
                        height: 24,
                      ),
                      onPressed: onDismiss,
                    ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}
