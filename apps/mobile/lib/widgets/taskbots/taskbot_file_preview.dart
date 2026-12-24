part of '../gateway_file_actions.dart';

IconData taskBotFileIcon(String path) =>
    switch (resolveTextFilePreviewKind(path)) {
      ContentPreviewKind.html => Icons.web_asset_rounded,
      ContentPreviewKind.svg ||
      ContentPreviewKind.drawio ||
      ContentPreviewKind.mermaid => Icons.account_tree_outlined,
      _ =>
        RegExp(
              r'\.(png|jpe?g|gif|webp|bmp)$',
              caseSensitive: false,
            ).hasMatch(stripPreviewFilePathSuffix(path))
            ? Icons.image_outlined
            : Icons.description_outlined,
    };
int previewBudget(ContentPreviewKind kind) => switch (kind) {
  ContentPreviewKind.html ||
  ContentPreviewKind.svg ||
  ContentPreviewKind.drawio => maxInteractiveHtmlPreviewBytes,
  _ => 10 * 1024 * 1024,
};

final _downloads = <String>{};
Future<void> downloadTaskBotOnce(
  String key,
  Future<void> Function() action,
) async {
  if (!_downloads.add(key)) return;
  try {
    await action();
  } finally {
    _downloads.remove(key);
  }
}

Future<void> openTaskBotFileByHref(
  BuildContext context,
  String href, {
  required String botId,
  required AuthConfig? config,
  required GatewayApi gatewayApi,
  String? namespaceId,
  MarkdownSessionFileSaver? fileSaver,
  MarkdownSessionImagePreviewOpener? imagePreviewOpener,
  BotGroupHtmlWebViewBuilder? htmlWebViewBuilder,
  DrawioBundleFetcher? drawioBundleFetcher,
  DrawioWebViewBuilder? drawioWebViewBuilder,
  MarkdownExternalLinkOpener? externalLinkOpener,
  MarkdownExternalLinkFaviconBuilder? externalLinkFaviconBuilder,
}) async {
  if (!isCurrentRouteActive(context)) return;
  if (config == null) {
    AppToast.showError(context, context.tr('当前消息缺少连接配置，无法打开文件。'));
    return;
  }
  await _previewNavigationGate.run(() async {
    final loading = FilePreviewLoading(context);
    try {
      final file = await gatewayApi.resolveTaskBotFileLink(
        config,
        botId: botId,
        href: href,
      );
      if (!loading.isCurrent || !context.mounted) return;
      final kind = resolveRemoteFilePreviewKind(
        path: file.relativePath,
        displayName: file.displayName,
        isImage: file.isImage,
        isBinary: file.isBinary,
      );
      Future<void> download(BuildContext ctx) => downloadTaskBotOnce(
        '${config.baseUrl}/$namespaceId/$botId/${file.scope.wireValue}/${file.relativePath}',
        () => downloadAndSaveRemoteFile(
          ctx,
          fileName: file.effectiveLabel,
          saveFile: fileSaver == null
              ? null
              : (name, result) => fileSaver(name, result.file),
          download: (c, p) => gatewayApi.downloadTaskBotWorkspaceFile(
            config,
            botId: botId,
            scope: file.scope,
            path: file.relativePath,
            fileName: file.effectiveLabel,
            cancellation: c,
            onProgress: p,
          ),
        ),
      );
      if (kind == ContentPreviewKind.image) {
        if (!loading.finish() || !context.mounted) return;
        final source = buildTaskBotFileImageSource(
          config: config,
          botId: botId,
          scope: file.scope,
          entry: file.toFileEntry(),
          namespaceId: namespaceId,
        );
        if (imagePreviewOpener != null) {
          await imagePreviewOpener(source);
        } else {
          _pushRemoteImage(context, source);
        }
        return;
      }
      if (kind == ContentPreviewKind.binary ||
          file.size > previewBudget(kind)) {
        if (loading.finish() && context.mounted) unawaited(download(context));
        return;
      }
      try {
        final document = await gatewayApi.fetchTaskBotTextFile(
          config,
          botId: botId,
          scope: file.scope,
          path: file.relativePath,
        );
        if (!loading.finish() || !context.mounted) return;
        await openResolvedTextContentPreview(
          context,
          document: document,
          path: file.relativePath,
          displayTitle: file.effectiveLabel,
          gatewayConfig: config,
          taskBotId: botId,
          namespaceId: namespaceId,
          gatewayApi: gatewayApi,
          externalLinkOpener: externalLinkOpener,
          externalLinkFaviconBuilder: externalLinkFaviconBuilder,
          fileSaver: fileSaver,
          imagePreviewOpener: imagePreviewOpener,
          htmlWebViewBuilder: htmlWebViewBuilder,
          drawioBundleFetcher: drawioBundleFetcher,
          drawioWebViewBuilder: drawioWebViewBuilder,
          onDownload: download,
          onOversizeFallbackDownload: () => download(context),
        );
      } on SessionFilePreviewUnavailableException {
        if (loading.finish() && context.mounted) unawaited(download(context));
      }
    } catch (e) {
      if (loading.finish() && context.mounted) {
        AppToast.showError(
          context,
          e.toString().replaceFirst('Exception: ', ''),
        );
      }
    } finally {
      loading.close();
    }
  });
}
