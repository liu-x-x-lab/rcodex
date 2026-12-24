import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../services/gateway_api.dart';
import '../../shared/state/target_controller.dart';
export '../../../services/gateway_api.dart' show GatewayApi;
import 'package:webview_flutter/webview_flutter.dart';
import 'package:flutter/material.dart' show Colors;

class InlineVisualizationNavigationPolicy {
  const InlineVisualizationNavigationPolicy._();

  static bool allows(String url) {
    final uri = Uri.tryParse(url);
    if (uri == null) {
      return false;
    }
    if (uri.scheme == 'data') {
      return true;
    }
    return uri.scheme == 'about' && uri.path == 'blank';
  }
}

class InlineVisualizationController extends TargetController {
  InlineVisualizationController({
    required this.config,
    required this.gatewayApi,
    required this.sessionId,
    required this.file,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final String sessionId;
  WebViewController? webView;
  String? errorMessage;
  bool isLoading = true;
  int progress = 0;
  final String file;
  int _revision = 0;
  @override
  void onStart() {
    loadVisualization();
  }

  Future<void> loadVisualization() async {
    if (!active) return;
    final ticket = ++_revision;
    bool current() => active && ticket == _revision;
    change(() {
      webView = null;
      errorMessage = null;
      isLoading = true;
      progress = 0;
    });

    try {
      final document = await gatewayApi.fetchInlineVisualization(
        config,
        sessionId: sessionId,
        relativePath: file,
      );
      if (!current()) {
        return;
      }

      final controller = WebViewController();
      await controller.setJavaScriptMode(JavaScriptMode.unrestricted);
      await controller.setBackgroundColor(Colors.white);
      await controller.setNavigationDelegate(
        NavigationDelegate(
          onNavigationRequest: (request) =>
              InlineVisualizationNavigationPolicy.allows(request.url)
              ? NavigationDecision.navigate
              : NavigationDecision.prevent,
          onProgress: (progress) {
            if (current() && isLoading && progress != this.progress) {
              change(() => this.progress = progress);
            }
          },
          onPageFinished: (_) {
            if (current() && isLoading) {
              change(() {
                isLoading = false;
                progress = 100;
              });
            }
          },
          onWebResourceError: (error) {
            if (error.isForMainFrame == false || !current()) {
              return;
            }
            change(() {
              errorMessage = AppText.current('可视化页面加载失败。');
              isLoading = false;
            });
          },
        ),
      );
      if (!current()) return;
      await controller.loadHtmlString(document.html);
      if (!current()) {
        return;
      }
      change(() => webView = controller);
    } catch (error) {
      if (!current()) {
        return;
      }
      change(() {
        errorMessage = error.toString().replaceFirst(
          RegExp(r'^Exception:\s*'),
          '',
        );
        isLoading = false;
      });
    }
  }
}
