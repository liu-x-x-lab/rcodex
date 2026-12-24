import 'dart:async';
import 'package:flutter/material.dart';
import 'dart:convert';
import '../../../features/workspace/state/drawio_host.dart';
import '../../../utils/view_controller.dart';
import 'package:webview_flutter/webview_flutter.dart';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/reply_html.dart';
import '../../../services/gateway_api.dart';
export '../../../services/gateway_api.dart' show GatewayApi;

typedef DrawioBundleFetcher = Future<String> Function();
typedef DrawioDownloadCallback = Future<void> Function(BuildContext context);
typedef DrawioWebViewBuilder =
    Widget Function(BuildContext context, String bundleHtml, String diagramXml);

class DrawioPageTab {
  const DrawioPageTab({required this.id, required this.name});
  final String id;
  final String name;
}

/// Draw.io 离线插件沙箱预览页：
/// - 从网关 `/user-plugins/drawio-viewer/file-viewers/drawio/bundle` 拉取官方离线渲染内核；
/// - 外层宿主壳通过 `<iframe sandbox="allow-scripts">` 隔离执行 `rcodex-file-viewer/v1` 握手协议；

class DrawioPreviewController extends ViewController {
  DrawioPreviewController({
    required this.title,
    required this.pathLabel,
    required this.diagramContent,
    required this.gatewayConfig,
    required this.gatewayApi,
    required this.bundleFetcher,
    required this.customView,
  });
  final String title;
  final String pathLabel;
  final String diagramContent;
  final AuthConfig? gatewayConfig;
  final GatewayApi gatewayApi;
  final DrawioBundleFetcher? bundleFetcher;
  final bool customView;
  WebViewController? controller;
  String? bundleHtml;
  bool showSource = false;
  bool isLoading = true;
  bool downloading = false;
  bool _didInit = false;
  String? errorMessage;
  String paperMode = 'paper';
  List<DrawioPageTab> pages = const [];
  int activePageIndex = 0;

  bool get withinBudget =>
      withinByteBudget(diagramContent, maxInteractiveHtmlPreviewBytes);

  void start(bool dark) {
    if (_didInit) return;
    _didInit = true;
    paperMode = dark ? 'dark' : 'paper';
    if (withinBudget) {
      unawaited(loadBundleAndInit(dark: dark));
    } else {
      isLoading = false;
    }
  }

  int _generation = 0;
  Future<void> loadBundleAndInit({required bool dark}) async {
    final generation = ++_generation;
    bool current() => mounted && generation == _generation;
    update(() {
      isLoading = true;
      errorMessage = null;
      controller = null;
      pages = const [];
      activePageIndex = 0;
    });

    try {
      String bundleHtml;
      if (bundleFetcher != null) {
        bundleHtml = await bundleFetcher!();
      } else if (gatewayConfig != null) {
        bundleHtml = await gatewayApi.fetchDrawioViewerBundle(gatewayConfig!);
      } else {
        throw Exception(AppText.current('当前缺少网关连接信息，无法加载 Draw.io 渲染插件，请查看源码。'));
      }
      if (!current()) return;
      this.bundleHtml = bundleHtml;

      if (customView) {
        update(() {
          isLoading = false;
        });
        return;
      }

      final hostHtml = buildDrawioHostShellHtml(
        bundleHtml: bundleHtml,
        diagramContent: diagramContent,
        fileName: title.trim().isNotEmpty ? title.trim() : pathLabel,
        extension: normalizedDrawioExtension(pathLabel),
        theme: dark ? 'dark' : 'light',
        paperMode: paperMode,
      );

      final controller = WebViewController();
      await controller.setJavaScriptMode(JavaScriptMode.unrestricted);
      await controller.setBackgroundColor(
        dark ? const Color(0xFF0E1013) : const Color(0xFFF1F3F6),
      );
      await controller.addJavaScriptChannel(
        'RcodexDrawioHost',
        onMessageReceived: (message) {
          if (current()) _handleHostMessage(message.message);
        },
      );
      await controller.setNavigationDelegate(
        NavigationDelegate(
          onNavigationRequest: (request) {
            final url = request.url.trim().toLowerCase();
            if (url == 'about:blank' ||
                url == 'about:srcdoc' ||
                url.startsWith('blob:') ||
                (request.isMainFrame && url.startsWith('data:text/html'))) {
              return NavigationDecision.navigate;
            }
            return NavigationDecision.prevent;
          },
          onWebResourceError: (error) {
            if (error.isForMainFrame == true && current()) {
              update(() {
                errorMessage = AppText.current('Draw.io 画布加载失败，可切换查看源码。');
                isLoading = false;
              });
            }
          },
        ),
      );
      if (!current()) return;
      await controller.loadHtmlString(hostHtml);
      if (!current()) return;
      update(() {
        this.controller = controller;
      });
    } catch (error) {
      if (!current()) return;
      update(() {
        errorMessage = error.toString().replaceFirst('Exception: ', '');
        isLoading = false;
      });
    }
  }

  void _handleHostMessage(String raw) {
    if (!mounted) return;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map<String, dynamic>) return;
      final type = decoded['type']?.toString();
      final payload = decoded['payload'];
      final payloadMap = payload is Map<String, dynamic>
          ? payload
          : (payload is Map ? payload.cast<String, dynamic>() : null);

      if (type == 'viewer:rendered') {
        final rawPages = payloadMap?['pages'];
        final parsedPages = <DrawioPageTab>[];
        if (rawPages is List) {
          for (var i = 0; i < rawPages.length; i++) {
            final item = rawPages[i];
            if (item is Map) {
              parsedPages.add(
                DrawioPageTab(
                  id: item['id']?.toString() ?? 'page-$i',
                  name:
                      item['name']?.toString() ??
                      (AppText.isCurrentEnglish
                          ? 'Page ${i + 1}'
                          : '第 ${i + 1} 页'),
                ),
              );
            }
          }
        }
        update(() {
          pages = parsedPages;
          activePageIndex =
              (payloadMap?['activePageIndex'] as num?)?.toInt() ?? 0;
          isLoading = false;
        });
      } else if (type == 'viewer:state') {
        update(() {
          activePageIndex =
              (payloadMap?['activePageIndex'] as num?)?.toInt() ??
              activePageIndex;
        });
      } else if (type == 'viewer:error') {
        update(() {
          errorMessage =
              payloadMap?['message']?.toString() ??
              AppText.current('Draw.io 解析渲染失败，可切换查看源码。');
          isLoading = false;
        });
      }
    } catch (_) {
      // 忽略异常宿主消息，保持界面稳定。
    }
  }

  Future<void> sendViewerCommand(
    String type,
    Map<String, Object?> payload,
  ) async {
    final controller = this.controller;
    if (controller == null) return;
    final encodedType = jsonEncode(type);
    final encodedPayload = jsonEncode(payload);
    await controller.runJavaScript(
      'window.__rcodexDrawioHostSend && window.__rcodexDrawioHostSend($encodedType, $encodedPayload);',
    );
  }

  void cyclePaperMode() {
    final next = switch (paperMode) {
      'paper' => 'grid',
      'grid' => 'dark',
      _ => 'paper',
    };
    update(() => paperMode = next);
    unawaited(sendViewerCommand('host:set-paper', {'paperMode': next}));
  }

  Future<void> handleDownload(Future<void> Function() onDownload) async {
    if (downloading) return;
    update(() => downloading = true);
    try {
      await onDownload();
    } finally {
      if (mounted) {
        update(() => downloading = false);
      }
    }
  }
}
