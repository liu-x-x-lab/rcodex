import '../routing/app_router.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';
import '../l10n/app_text.dart';
import '../models/reply_html.dart';
import '../utils/navigation_guard.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_scaffold.dart';

final AsyncActionGate _replyPreviewGate = AsyncActionGate();

Future<void> openReplyPreview(BuildContext context, String source) async {
  if (!withinHtmlBudget(source) || !isCurrentRouteActive(context)) return;
  await _replyPreviewGate.run(() async {
    if (!isCurrentRouteActive(context)) return;
    final html = buildReplyPreviewHtml(
      source,
      dark: Theme.of(context).brightness == Brightness.dark,
      english: AppText.isCurrentEnglish,
    );
    unawaited(
      AppRouter.pushPage<void>(context, (_) => ReplyPreviewScreen(html: html)),
    );
  });
}

class ReplyPreviewScreen extends StatefulWidget {
  const ReplyPreviewScreen({super.key, required this.html});
  final String html;
  @override
  State<ReplyPreviewScreen> createState() => _ReplyPreviewScreenState();
}

class _ReplyPreviewScreenState extends State<ReplyPreviewScreen> {
  WebViewController? _controller;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final controller = WebViewController();
      // 只运行本地固定的排版脚本。模型页面位于空 sandbox 的内层，不注册原生桥也不传 baseUrl。
      await controller.setJavaScriptMode(JavaScriptMode.unrestricted);
      await controller.setNavigationDelegate(
        NavigationDelegate(
          onNavigationRequest: (request) {
            final url = request.url.toLowerCase();
            final initial =
                request.isMainFrame &&
                _controller == null &&
                url.startsWith('data:text/html');
            return url == 'about:blank' || url == 'about:srcdoc' || initial
                ? NavigationDecision.navigate
                : NavigationDecision.prevent;
          },
          onWebResourceError: (error) {
            if (mounted && error.isForMainFrame == true) {
              setState(() => _failed = true);
            }
          },
        ),
      );
      if (!mounted) return;
      await controller.loadHtmlString(widget.html);
      if (mounted) setState(() => _controller = controller);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) => AppFloatingScaffold(
    appBar: AppFloatingAppBar(title: Text(context.tr('网页预览'))),
    body: SafeArea(
      child: _failed
          ? Center(child: Text(context.tr('无法预览此网页，请查看源码。')))
          : _controller == null
          ? const Center(child: CircularProgressIndicator())
          : WebViewWidget(controller: _controller!),
    ),
  );
}
