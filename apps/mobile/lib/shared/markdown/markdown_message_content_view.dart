import 'dart:async';
import 'inline_media.dart';
import '../../services/inline_image_loader.dart';
import '../../widgets/inline_image_gallery.dart';

import 'package:flutter/material.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
import 'package:markdown/markdown.dart' as md;
import 'package:url_launcher/url_launcher.dart';

import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/botgroup.dart';
import '../../models/chat_image.dart';
import '../../models/content_preview_kind.dart';
import '../../models/markdown_external_link.dart';
import '../../models/remote_document.dart';
import '../../models/reply_html.dart';
import '../../models/session_file_link.dart';
import '../../theme/app_theme_tokens.dart';
import '../../theme/app_window_layout.dart';
import 'package:flutter/services.dart';
import '../../screens/botgroup_html_preview_screen.dart';
import '../../screens/drawio_preview_screen.dart';

import '../../utils/navigation_guard.dart';
import '../../widgets/botgroups/botgroup_file_actions.dart';
import '../../widgets/gateway_file_actions.dart';
import '../../widgets/remote_content_preview_navigator.dart';
import '../../widgets/session_file_download_dialog.dart';
import '../../widgets/app_toast.dart';
import '../../widgets/chat_image_preview.dart';
import '../../widgets/markdown_external_link_chip.dart';
import '../../widgets/resolved_markdown_image.dart';
import '../../widgets/rich_reply_body.dart';

import '../../routing/app_router.dart';
import '../../data/markdown_file_access.dart';
export '../../data/markdown_file_access.dart' show MarkdownSessionFileSaver;

part 'markdown_media_and_link_builders.dart';
part 'markdown_code_block_builder.dart';

typedef MarkdownExternalLinkOpener = Future<void> Function(Uri uri);
typedef MarkdownSessionImagePreviewOpener =
    Future<void> Function(ChatImageSourceModel source);

/// 会话里的助手消息 Markdown 渲染器。
/// 正文不执行 HTML，完整网页仅在已完成的助手消息中显示独立预览入口。
class MarkdownMessageContent extends StatelessWidget {
  const MarkdownMessageContent({
    super.key,
    required this.text,
    required this.foregroundColor,
    required this.codeBackgroundColor,
    required this.quoteAccentColor,
    this.gatewayConfig,
    this.sessionId,
    this.botGroupId,
    this.taskBotId,
    this.groupImageSessionId,
    this.namespaceId,
    this.gatewayApi = const MarkdownGatewayApi(),
    this.externalLinkOpener,
    this.externalLinkFaviconBuilder,
    this.fileSaver,
    this.imagePreviewOpener,
    this.htmlWebViewBuilder,
    this.drawioBundleFetcher,
    this.drawioWebViewBuilder,
    this.codeFontFamily = 'JetBrainsMono',
    this.codeFontFamilyFallback = const ['monospace'],
    this.allowHtmlPreview = false,
    this.extraInlineSyntaxes = const [],
    this.extraBuilders = const {},
    this.syntaxCacheKey,
    this.selectable = true,
  });

  final String text;
  final Color foregroundColor;
  final Color codeBackgroundColor;
  final Color quoteAccentColor;
  final AuthConfig? gatewayConfig;
  final String? sessionId;
  final String? botGroupId;
  final String? taskBotId;
  final String? groupImageSessionId;
  final String? namespaceId;
  final MarkdownGatewayApi gatewayApi;
  final MarkdownExternalLinkOpener? externalLinkOpener;
  final MarkdownExternalLinkFaviconBuilder? externalLinkFaviconBuilder;
  final MarkdownSessionFileSaver? fileSaver;
  final MarkdownSessionImagePreviewOpener? imagePreviewOpener;
  final BotGroupHtmlWebViewBuilder? htmlWebViewBuilder;
  final DrawioBundleFetcher? drawioBundleFetcher;
  final DrawioWebViewBuilder? drawioWebViewBuilder;
  final String codeFontFamily;
  final List<String>? codeFontFamilyFallback;
  final bool allowHtmlPreview;
  final List<md.InlineSyntax> extraInlineSyntaxes;
  final Map<String, MarkdownElementBuilder> extraBuilders;
  final String? syntaxCacheKey;
  final bool selectable;

  // 产物芯片与正文共用群文件解析、预览和防重复导航。
  Future<void> openGroupArtifact(BuildContext context, String path) async {
    final id = botGroupId?.trim() ?? '';
    if (id.isEmpty || path.isEmpty) return;
    await _fileNavigationGate.run(() async {
      if (isCurrentRouteActive(context)) {
        await _openBotGroupFile(context, id, path);
      }
    });
  }

  Future<void> _openLink(BuildContext context, String? href) async {
    if (href == null || href.trim().isEmpty) {
      return;
    }

    final normalizedHref = href.trim();
    if (!isCurrentRouteActive(context)) {
      return;
    }
    if (isSessionLocalFileHref(normalizedHref)) {
      final normalizedGroupId = botGroupId?.trim() ?? '';
      final normalizedBotId = taskBotId?.trim() ?? '';
      // 同一时间只允许一条本地文件解析与预览入栈链路执行，防止连点重复打开预览页。
      await _fileNavigationGate.run(() async {
        if (!isCurrentRouteActive(context)) return;
        if (normalizedGroupId.isNotEmpty) {
          await _openBotGroupFile(context, normalizedGroupId, normalizedHref);
        } else if (normalizedBotId.isNotEmpty) {
          await openTaskBotFileByHref(
            context,
            normalizedHref,
            botId: normalizedBotId,
            config: gatewayConfig,
            gatewayApi: gatewayApi,
            namespaceId: namespaceId,
            fileSaver: fileSaver,
            imagePreviewOpener: imagePreviewOpener,
            htmlWebViewBuilder: htmlWebViewBuilder,
            drawioBundleFetcher: drawioBundleFetcher,
            drawioWebViewBuilder: drawioWebViewBuilder,
            externalLinkOpener: externalLinkOpener,
            externalLinkFaviconBuilder: externalLinkFaviconBuilder,
          );
        } else {
          await _openSessionFile(context, normalizedHref);
        }
      });
      return;
    }

    final uri = Uri.tryParse(normalizedHref);
    if (uri == null ||
        !const {'http', 'https', 'mailto'}.contains(uri.scheme)) {
      return;
    }

    await ExternalLaunchDeduplicator.shared.run(
      uri,
      externalLinkOpener ?? _launchExternalLink,
    );
  }

  static Future<void> _launchExternalLink(Uri uri) async {
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  static final AsyncActionGate _fileNavigationGate = AsyncActionGate();
  static final _activeFileDownloads = <String>{};

  Future<void> _downloadBotGroupFile(
    BuildContext context,
    AuthConfig config,
    String groupId,
    BotGroupResolvedFileModel file,
  ) {
    final key =
        '${config.baseUrl}/botgroup/$groupId/${file.scope.wireValue}/${file.relativePath}';
    return _downloadWithDeduplication(
      context,
      dedupKey: key,
      fileName: file.effectiveLabel,
      download: (cancellation, onProgress) => gatewayApi.downloadBotGroupFile(
        config,
        groupId: groupId,
        scope: file.scope,
        path: file.relativePath,
        fileName: file.effectiveLabel,
        cancellation: cancellation,
        onProgress: onProgress,
      ),
    );
  }

  Future<void> _downloadSessionFile(
    BuildContext context,
    AuthConfig config,
    String normalizedSessionId,
    SessionFileLinkModel file,
  ) {
    final key = '${config.baseUrl}/$normalizedSessionId/${file.relativePath}';
    return _downloadWithDeduplication(
      context,
      dedupKey: key,
      fileName: file.displayName,
      download: (cancellation, onProgress) => gatewayApi.downloadSessionFile(
        config,
        sessionId: normalizedSessionId,
        path: file.relativePath,
        cancellation: cancellation,
        onProgress: onProgress,
      ),
    );
  }

  Future<void> _downloadWithDeduplication(
    BuildContext context, {
    required String dedupKey,
    required String fileName,
    required Future<DownloadedSessionFile> Function(
      SessionFileDownloadCancellation cancellation,
      void Function(int received, int? total) onProgress,
    )
    download,
  }) async {
    if (!_activeFileDownloads.add(dedupKey)) return;
    SessionFileDownloadResult? result;
    try {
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
      final saved = await (fileSaver ?? saveMarkdownFile)(
        fileName.trim().isEmpty ? 'download' : fileName.trim(),
        downloaded.file,
      );
      if (saved && context.mounted) {
        AppToast.showSuccess(context, context.tr('文件已保存。'));
      }
    } catch (error) {
      if (context.mounted) {
        AppToast.showError(context, _errorMessage(error));
      }
    } finally {
      _activeFileDownloads.remove(dedupKey);
      await result?.download?.dispose();
    }
  }

  String _errorMessage(Object error) {
    return error.toString().replaceFirst('Exception: ', '');
  }

  @override
  Widget build(BuildContext context) {
    final config = gatewayConfig;
    if (config != null &&
        ((botGroupId ?? '').isNotEmpty || (taskBotId ?? '').isNotEmpty)) {
      final blocks = inlineMedia(text);
      if (blocks.any((b) => b is List<String>)) {
        final loader = InlineImageLoader(
          gatewayApi,
          config,
          namespaceId,
          botGroupId,
          taskBotId,
          groupImageSessionId,
        );
        return Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final block in blocks)
              if (block is String)
                _body(context, block)
              else
                InlineGallery(
                  loader: loader,
                  items: block as List<String>,
                  openFile: (href) => _openLink(context, href),
                ),
          ],
        );
      }
    }
    return _body(context, text);
  }

  Widget _body(BuildContext context, String text) {
    final theme = Theme.of(context);
    final iconBudget = MarkdownLinkIconBudget();
    final styleSheet = _messageStyle(theme);

    // 正文消息默认按气泡宽度正常换行，避免整段回复被包进横向滚动容器后
    // 在手机上必须左右拖动才能阅读。可读性优先于保留超宽内容的原始布局。
    return RichReplyBody(
      allowHtmlPreview: allowHtmlPreview,
      gatewayConfig: gatewayConfig,
      gatewayApi: gatewayApi,
      htmlWebViewBuilder: htmlWebViewBuilder,
      drawioBundleFetcher: drawioBundleFetcher,
      ink: foregroundColor,
      paper: theme.colorScheme.surface,
      text: text,
      styleSheet: styleSheet,
      onTapLink: (text, href, title) => _openLink(context, href),
      extraInlineSyntaxes: extraInlineSyntaxes,
      syntaxCacheKey: syntaxCacheKey,
      selectable: selectable,
      builders: {
        ...extraBuilders,
        'rc-link': _MarkdownLinkBuilder(
          iconBudget: iconBudget,
          faviconBuilder: externalLinkFaviconBuilder,
          onOpen: (href) => _openLink(context, href),
        ),
      },
      sizedImageBuilder: (image) {
        final rawSource = image.uri.toString();
        final label =
            (image.alt?.trim().isNotEmpty == true ? image.alt : image.title)
                ?.trim();
        final config = gatewayConfig;
        final normalizedSessionId = sessionId?.trim() ?? '';
        final normalizedGroupId = botGroupId?.trim() ?? '';
        final normalizedTaskBotId = taskBotId?.trim() ?? '';
        // 本地图片仅由白名单分块加载，避免回落到原图下载绕过蜂窝设置。
        if (config != null &&
            (normalizedGroupId.isNotEmpty || normalizedTaskBotId.isNotEmpty) &&
            (image.uri.scheme == 'file' || !image.uri.hasScheme)) {
          return Text(inlineName(rawSource));
        }
        if (botGroupId != null && !image.uri.hasScheme) {
          final source = ChatImageSourceModel.groupGenerated(
            source: rawSource,
            sessionId: groupImageSessionId,
            groupId: botGroupId!,
            config: config,
            namespaceId: namespaceId,
            label: label,
          );
          if (source == null) return Text(context.tr('图片无法预览'));
          return ChatImagePreview(source: source);
        }
        if (requiresSessionImageLinkResolution(rawSource) && config != null) {
          if (normalizedSessionId.isNotEmpty) {
            return ResolvedMarkdownImage(
              source: rawSource,
              displayLabel: label ?? '',
              gatewayConfig: config,
              sessionId: normalizedSessionId,
              namespaceId: namespaceId,
              gatewayApi: gatewayApi,
            );
          }
          if (normalizedGroupId.isNotEmpty || normalizedTaskBotId.isNotEmpty) {
            return ResolvedScopedMarkdownImage(
              source: rawSource,
              displayLabel: label ?? '',
              gatewayConfig: config,
              botGroupId: normalizedGroupId,
              taskBotId: normalizedTaskBotId,
              namespaceId: namespaceId,
              gatewayApi: gatewayApi,
            );
          }
        }
        return ChatImagePreview(
          source: ChatImageSourceModel.fromSource(
            source: rawSource,
            displayLabel: label,
            config: gatewayConfig,
            sessionId: sessionId,
            namespaceId: namespaceId,
          ),
        );
      },
    );
  }
}
