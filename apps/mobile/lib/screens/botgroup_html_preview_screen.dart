import '../features/workspace/state/botgroup_html_preview_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../l10n/app_text.dart';
import '../models/reply_html.dart';
import '../models/session_file_link.dart';
import '../utils/navigation_guard.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_scaffold.dart';
import '../widgets/code_document_view.dart';

const int maxBotGroupHtmlPreviewBytes = maxInteractiveHtmlPreviewBytes;

bool isBotGroupHtmlFilePath(String pathOrName) {
  final clean = stripFilePathSuffix(pathOrName).toLowerCase();
  return clean.endsWith('.html') || clean.endsWith('.htm');
}

bool isWithinBotGroupHtmlPreviewBudget(String htmlContent) {
  if (htmlContent.isEmpty) return false;
  if (htmlContent.length <= maxBotGroupHtmlPreviewBytes ~/ 3) return true;
  return utf8.encode(htmlContent).length <= maxBotGroupHtmlPreviewBytes;
}

class BotGroupHtmlNavigationPolicy {
  const BotGroupHtmlNavigationPolicy._();

  static bool isInternalDocumentUrl(String url, {required bool isMainFrame}) {
    final normalized = url.trim().toLowerCase();
    if (normalized == 'about:blank' || normalized == 'about:srcdoc') {
      return true;
    }
    return isMainFrame && normalized.startsWith('data:text/html');
  }

  static Uri? tryExternalBrowserUri(String url) {
    final uri = Uri.tryParse(url.trim());
    if (uri == null) return null;
    final scheme = uri.scheme.toLowerCase();
    if (scheme == 'http' || scheme == 'https') {
      return uri;
    }
    return null;
  }
}

typedef BotGroupHtmlExternalLinkOpener = Future<void> Function(Uri uri);
typedef BotGroupHtmlWebViewBuilder =
    Widget Function(BuildContext context, String htmlContent);

typedef BotGroupHtmlDownloadCallback =
    Future<void> Function(BuildContext context);

/// 群内交互式 HTML 视觉稿沙箱预览页：
/// - 仅通过 `loadHtmlString` 载入本地字符串，不传 baseUrl、不挂载原生桥、不携带网关凭据；
/// - 允许页面自身交互脚本运行，点击 http/https 外链时交由系统外部浏览器打开；
/// - 支持预览 / 源码切换与本地下载，体积上限 5 MB。
class BotGroupHtmlPreviewScreen extends StatefulWidget {
  const BotGroupHtmlPreviewScreen({
    super.key,
    required this.title,
    required this.pathLabel,
    required this.htmlContent,
    this.onDownload,
    this.externalLinkOpener,
    this.webViewBuilder,
    this.wrapFragment = false,
    this.allowStaticSandboxToggle = true,
    this.initialStaticSandbox = false,
  });

  final String title;
  final String pathLabel;
  final String htmlContent;
  final BotGroupHtmlDownloadCallback? onDownload;
  final BotGroupHtmlExternalLinkOpener? externalLinkOpener;
  final BotGroupHtmlWebViewBuilder? webViewBuilder;
  final bool wrapFragment;
  final bool allowStaticSandboxToggle;
  final bool initialStaticSandbox;

  @override
  State<BotGroupHtmlPreviewScreen> createState() =>
      _BotGroupHtmlPreviewScreenState();
}

class _BotGroupHtmlPreviewScreenState extends State<BotGroupHtmlPreviewScreen>
    with
        TargetControllerState<
          BotGroupHtmlPreviewScreen,
          BotGroupHtmlPreviewController
        > {
  BotGroupHtmlPreviewController get c => controller;
  @override
  Object identityOf(BotGroupHtmlPreviewScreen page) => (
    page.pathLabel,
    page.htmlContent,
    page.initialStaticSandbox,
    page.wrapFragment,
    page.webViewBuilder == null,
    page.allowStaticSandboxToggle,
  );
  @override
  BotGroupHtmlPreviewController createController() =>
      BotGroupHtmlPreviewController(staticSandbox: widget.initialStaticSandbox);
  Future<void> _handleDownload() async {
    final callback = widget.onDownload;
    if (callback != null) await c.download(() => callback(context));
  }

  final ExternalLaunchDeduplicator _externalLaunchDedup =
      ExternalLaunchDeduplicator();
  WebViewController? _controller;
  bool get _withinBudget =>
      isWithinBotGroupHtmlPreviewBudget(widget.htmlContent);

  bool get _canUseStaticSandbox =>
      widget.allowStaticSandboxToggle && withinHtmlBudget(widget.htmlContent);

  String _resolvedHtmlPayload(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    final wrapped = widget.wrapFragment
        ? wrapHtmlFragmentForPreview(widget.htmlContent, dark: dark)
        : widget.htmlContent;
    if (c.staticSandbox && withinHtmlBudget(wrapped)) {
      return buildReplyPreviewHtml(
        wrapped,
        dark: dark,
        english: AppText.isCurrentEnglish,
      );
    }
    return wrapped;
  }

  @override
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _ensurePage();
  }

  BotGroupHtmlPreviewController? _started;
  void _ensurePage() {
    if (identical(_started, c)) return;
    _started = c;
    if (widget.webViewBuilder == null && _withinBudget) {
      unawaited(_initWebView());
    } else {
      c.isLoading = false;
    }
  }

  @override
  void didUpdateWidget(BotGroupHtmlPreviewScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    _ensurePage();
  }

  static Future<void> _launchExternalBrowser(Uri uri) async {
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  Future<void> _initWebView() async {
    final c = this.c;
    _controller = null;
    final revision = c.startPage();
    try {
      final controller = WebViewController();
      await controller.setJavaScriptMode(JavaScriptMode.unrestricted);
      await controller.setBackgroundColor(Colors.white);
      await controller.setNavigationDelegate(
        NavigationDelegate(
          onNavigationRequest: (request) {
            if (!c.accepts(revision)) return NavigationDecision.prevent;
            if (BotGroupHtmlNavigationPolicy.isInternalDocumentUrl(
              request.url,
              isMainFrame: request.isMainFrame,
            )) {
              return NavigationDecision.navigate;
            }
            final externalUri =
                BotGroupHtmlNavigationPolicy.tryExternalBrowserUri(request.url);
            if (externalUri != null && request.isMainFrame) {
              unawaited(
                _externalLaunchDedup.run(
                  externalUri,
                  widget.externalLinkOpener ?? _launchExternalBrowser,
                ),
              );
            }
            return NavigationDecision.prevent;
          },

          onProgress: (value) => c.updateProgress(revision, value),
          onPageFinished: (_) => c.finish(revision),
          onWebResourceError: (error) {
            if (error.isForMainFrame != false) c.finish(revision, error: true);
          },
        ),
      );
      if (!mounted || !c.accepts(revision)) return;
      final payload = _resolvedHtmlPayload(context);
      await controller.loadHtmlString(payload);
      if (!mounted || !c.accepts(revision)) return;
      c.change(() => _controller = controller);
    } catch (_) {
      c.finish(revision, error: true);
    }
  }

  @override
  Widget buildPage(BuildContext context, BotGroupHtmlPreviewController c) {
    final displayTitle = widget.title.trim().isNotEmpty
        ? widget.title.trim()
        : widget.pathLabel.replaceAll('\\', '/').split('/').last;

    return AppFloatingScaffold(
      appBar: AppFloatingAppBar(
        title: Text(displayTitle, overflow: TextOverflow.ellipsis),
        actions: [
          IconButton(
            tooltip: c.showSource ? context.tr('预览') : context.tr('源码'),
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            onPressed: () => c.toggleSource(),
            icon: Icon(
              c.showSource ? Icons.visibility_outlined : Icons.code_rounded,
            ),
          ),
          if (!c.showSource &&
              _canUseStaticSandbox &&
              widget.webViewBuilder == null)
            IconButton(
              tooltip: c.staticSandbox
                  ? context.tr('切换交互预览')
                  : context.tr('切换静态沙箱'),
              onPressed: c.isLoading
                  ? null
                  : () {
                      c.change(() => c.staticSandbox = !c.staticSandbox);
                      unawaited(_initWebView());
                    },
              icon: Icon(
                c.staticSandbox ? Icons.shield_rounded : Icons.shield_outlined,
              ),
            ),
          if (!c.showSource && _withinBudget && widget.webViewBuilder == null)
            IconButton(
              tooltip: context.tr('重新加载'),
              onPressed: c.isLoading ? null : () => unawaited(_initWebView()),
              icon: const Icon(Icons.refresh_rounded),
            ),
          if (widget.onDownload != null)
            IconButton(
              tooltip: context.tr('下载到本地'),
              onPressed: c.downloading
                  ? null
                  : () => unawaited(_handleDownload()),
              icon: c.downloading
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.download_outlined),
            ),
        ],
      ),
      body: SafeArea(top: false, child: _buildBody(context)),
    );
  }

  Widget _buildBody(BuildContext context) {
    if (c.showSource) {
      return CodeDocumentView(
        content: widget.htmlContent,
        path: widget.pathLabel,
      );
    }

    if (!_withinBudget) {
      return _buildNoticeState(
        context,
        icon: Icons.insert_drive_file_outlined,
        message: context.tr('该 HTML 文件超过 5 MB 预览上限，请查看源码或下载到本地打开。'),
      );
    }

    final customBuilder = widget.webViewBuilder;
    if (customBuilder != null) {
      return customBuilder(context, widget.htmlContent);
    }

    if (c.failed) {
      return _buildNoticeState(
        context,
        icon: Icons.web_asset_off_rounded,
        message: context.tr('无法在线预览此网页，可切换源码或下载查看。'),
      );
    }

    final controller = _controller;
    return Column(
      children: [
        if (c.isLoading)
          LinearProgressIndicator(
            value: c.progress > 0 && c.progress < 100 ? c.progress / 100 : null,
            minHeight: 2,
          ),
        Expanded(
          child: controller == null
              ? const Center(child: CircularProgressIndicator())
              : WebViewWidget(controller: controller),
        ),
      ],
    );
  }

  Widget _buildNoticeState(
    BuildContext context, {
    required IconData icon,
    required String message,
  }) {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 360),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                icon,
                size: 42,
                color: Theme.of(context).colorScheme.outline,
              ),
              const SizedBox(height: 12),
              Text(
                message,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyMedium,
              ),
              const SizedBox(height: 16),
              Wrap(
                spacing: 10,
                runSpacing: 8,
                alignment: WrapAlignment.center,
                children: [
                  OutlinedButton.icon(
                    onPressed: () => c.sourceOnly(),
                    icon: const Icon(Icons.code_rounded, size: 18),
                    label: Text(context.tr('源码')),
                  ),
                  if (widget.onDownload != null)
                    FilledButton.icon(
                      onPressed: c.downloading
                          ? null
                          : () => unawaited(_handleDownload()),
                      icon: const Icon(Icons.download_outlined, size: 18),
                      label: Text(context.tr('下载')),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
