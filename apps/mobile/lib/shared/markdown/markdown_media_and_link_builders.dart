part of 'markdown_message_content_view.dart';

extension _MarkdownMedia on MarkdownMessageContent {
  Future<void> _openBotGroupFile(
    BuildContext context,
    String groupId,
    String href,
  ) async {
    final config = gatewayConfig;
    if (config == null) {
      AppToast.showError(context, context.tr('当前消息缺少连接配置，无法打开文件。'));
      return;
    }

    BotGroupResolvedFileModel file;
    try {
      file = await gatewayApi.resolveBotGroupFileLink(
        config,
        groupId: groupId,
        href: href,
      );
    } catch (error) {
      if (context.mounted) {
        AppToast.showError(context, _errorMessage(error));
      }
      return;
    }

    if (!context.mounted) return;
    final previewKind = resolveRemoteFilePreviewKind(
      path: file.relativePath,
      displayName: file.displayName,
      isImage: file.isImage,
      isBinary: file.isBinary,
    );
    if (previewKind == ContentPreviewKind.image) {
      final source = buildBotGroupFileImageSource(
        config: config,
        groupId: groupId,
        scope: file.scope,
        entry: file.toFileEntry(),
        namespaceId: namespaceId,
      );
      await _openImagePreview(context, source);
      return;
    }

    if (previewKind == ContentPreviewKind.binary ||
        _exceedsRichPreviewSize(previewKind, file.size)) {
      unawaited(_downloadBotGroupFile(context, config, groupId, file));
      return;
    }

    try {
      final document = await gatewayApi.fetchBotGroupTextFile(
        config,
        groupId: groupId,
        scope: file.scope,
        path: file.relativePath,
      );
      if (!context.mounted) return;
      await _openResolvedTextPreview(
        context,
        document: document,
        path: file.relativePath,
        displayTitle: file.effectiveLabel,
        config: config,
        onDownload: (downloadContext) =>
            _downloadBotGroupFile(downloadContext, config, groupId, file),
        onOversizeFallbackDownload: () =>
            _downloadBotGroupFile(context, config, groupId, file),
      );
    } on SessionFilePreviewUnavailableException {
      if (!context.mounted) return;
      unawaited(_downloadBotGroupFile(context, config, groupId, file));
    } catch (error) {
      if (context.mounted) {
        AppToast.showError(context, _errorMessage(error));
      }
    }
  }

  bool _exceedsRichPreviewSize(ContentPreviewKind kind, int size) {
    return switch (kind) {
      ContentPreviewKind.html ||
      ContentPreviewKind.svg ||
      ContentPreviewKind.drawio => size > maxInteractiveHtmlPreviewBytes,
      _ => false,
    };
  }

  Future<void> _openResolvedTextPreview(
    BuildContext context, {
    required RemoteDocumentModel document,
    required String path,
    required String displayTitle,
    required AuthConfig config,
    required Future<void> Function(BuildContext context) onDownload,
    required Future<void> Function() onOversizeFallbackDownload,
  }) {
    return openResolvedTextContentPreview(
      context,
      document: document,
      path: path,
      displayTitle: displayTitle,
      gatewayConfig: config,
      sessionId: sessionId,
      botGroupId: botGroupId,
      taskBotId: taskBotId,
      namespaceId: namespaceId,
      gatewayApi: gatewayApi,
      allowHtmlPreview: allowHtmlPreview,
      externalLinkOpener: externalLinkOpener,
      externalLinkFaviconBuilder: externalLinkFaviconBuilder,
      fileSaver: fileSaver,
      imagePreviewOpener: imagePreviewOpener,
      htmlWebViewBuilder: htmlWebViewBuilder,
      drawioBundleFetcher: drawioBundleFetcher,
      drawioWebViewBuilder: drawioWebViewBuilder,
      onDownload: onDownload,
      onOversizeFallbackDownload: onOversizeFallbackDownload,
    );
  }

  Future<void> _openImagePreview(
    BuildContext context,
    ChatImageSourceModel source,
  ) async {
    final opener = imagePreviewOpener;
    if (opener != null) {
      await opener(source);
      return;
    }
    if (!context.mounted) return;
    unawaited(
      AppRouter.pushPage<void>(
        context,
        (_) => ChatImageViewerScreen(source: source),
      ),
    );
  }

  Future<void> _openSessionFile(BuildContext context, String href) async {
    final config = gatewayConfig;
    final normalizedSessionId = sessionId?.trim() ?? '';
    if (config == null || normalizedSessionId.isEmpty) {
      AppToast.showError(context, context.tr('当前消息缺少会话连接信息，无法打开本地文件。'));
      return;
    }

    SessionFileLinkModel file;
    try {
      file = await gatewayApi.resolveSessionFileLink(
        config,
        sessionId: normalizedSessionId,
        href: href,
      );
    } catch (error) {
      if (context.mounted) {
        AppToast.showError(context, _errorMessage(error));
      }
      return;
    }

    if (!context.mounted) return;
    try {
      final previewKind = resolveRemoteFilePreviewKind(
        path: file.relativePath,
        displayName: file.displayName,
        isImage: isSupportedChatImagePath(file.relativePath),
      );
      if (previewKind == ContentPreviewKind.image) {
        final source = ChatImageSourceModel.fromSource(
          source: file.relativePath,
          displayLabel: file.displayName,
          config: config,
          sessionId: normalizedSessionId,
          namespaceId: namespaceId,
        );
        await _openImagePreview(context, source);
        return;
      }

      if (_exceedsRichPreviewSize(previewKind, file.size)) {
        unawaited(
          _downloadSessionFile(context, config, normalizedSessionId, file),
        );
        return;
      }

      final document = await gatewayApi.fetchSessionTextFile(
        config,
        sessionId: normalizedSessionId,
        path: file.relativePath,
      );
      if (!context.mounted) {
        return;
      }
      await _openResolvedTextPreview(
        context,
        document: document,
        path: file.relativePath,
        displayTitle: file.displayName,
        config: config,
        onDownload: (downloadContext) => _downloadSessionFile(
          downloadContext,
          config,
          normalizedSessionId,
          file,
        ),
        onOversizeFallbackDownload: () =>
            _downloadSessionFile(context, config, normalizedSessionId, file),
      );
    } on SessionFilePreviewUnavailableException {
      if (!context.mounted) {
        return;
      }
      unawaited(
        _downloadSessionFile(context, config, normalizedSessionId, file),
      );
    } catch (error) {
      if (context.mounted) {
        AppToast.showError(context, _errorMessage(error));
      }
    }
  }
}

class _MarkdownLinkBuilder extends MarkdownElementBuilder {
  _MarkdownLinkBuilder({
    required this.iconBudget,
    required this.onOpen,
    this.faviconBuilder,
  });

  final MarkdownLinkIconBudget iconBudget;
  final Future<void> Function(String href) onOpen;
  final MarkdownExternalLinkFaviconBuilder? faviconBuilder;

  @override
  void visitElementBefore(md.Element element) {
    final children = element.children;
    if (children == null || children.length <= 1) {
      return;
    }

    // flutter_markdown 的行内自定义 builder 只替换第一个子节点。
    // 中文与英文混排的链接标签常被 Markdown 拆成多个 Text 节点，若不先
    // 合并，胶囊后面会残留第二段可点击文字，形成重复链接。
    final label = element.textContent;
    children
      ..clear()
      ..add(md.Text(label));
  }

  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    final href = element.attributes['href']?.trim() ?? '';
    final link = MarkdownExternalLinkModel.tryParse(
      href,
      iconBudget: iconBudget,
    );
    if (link == null) {
      final local = isSessionLocalFileHref(href);
      if (!local && Uri.tryParse(href)?.scheme != 'mailto') return null;
      final label = element.textContent.trim();
      return Text.rich(
        WidgetSpan(
          alignment: PlaceholderAlignment.middle,
          child: MarkdownLocalFileLink(
            href: href,
            label: label.isEmpty ? href : label,
            style: parentStyle,
            onTap: () => unawaited(onOpen(href)),
          ),
        ),
      );
    }
    final rawLabel = element.textContent.trim();
    final label = rawLabel.isEmpty ? link.host : rawLabel;
    return Text.rich(
      WidgetSpan(
        alignment: PlaceholderAlignment.middle,
        child: MarkdownExternalLinkChip(
          key: ValueKey('markdown-external-link-${link.uri}'),
          link: link,
          label: label,
          faviconBuilder: faviconBuilder,
          onTap: () => unawaited(onOpen(href)),
        ),
      ),
    );
  }
}

class MarkdownLocalFileLink extends StatelessWidget {
  const MarkdownLocalFileLink({
    super.key,
    required this.href,
    required this.label,
    required this.style,
    required this.onTap,
  });
  final String href, label;
  final TextStyle? style;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final info = context.appThemeTokens.info;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final mail = Uri.tryParse(href)?.scheme == 'mailto';
    return Semantics(
      link: true,
      button: true,
      label: mail ? label : "${context.tr('打开文件')} $label",
      child: Tooltip(
        message: isSupportedChatImagePath(href) ? inlineName(href) : href,
        child: Material(
          color: info.withValues(alpha: dark ? 0.12 : .08),
          borderRadius: BorderRadius.circular(6),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            splashColor: info.withValues(alpha: .16),
            highlightColor: info.withValues(alpha: dark ? 0.20 : .14),
            onTap: () {
              HapticFeedback.selectionClick();
              onTap();
            },
            child: Container(
              constraints: BoxConstraints(
                maxWidth: (AppPaneMetricsScope.widthOf(context) - 76).clamp(
                  120.0,
                  360.0,
                ),
              ),
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    mail ? Icons.email_outlined : taskBotFileIcon(href),
                    size: 13,
                    color: info.withValues(alpha: .88),
                  ),
                  const SizedBox(width: 4),
                  Flexible(
                    child: Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: (style ?? const TextStyle(fontSize: 13.5))
                          .copyWith(
                            fontWeight: FontWeight.w500,
                            height: 1.28,
                            color: info,
                            decoration: TextDecoration.underline,
                            decorationColor: info.withValues(alpha: .42),
                          ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
