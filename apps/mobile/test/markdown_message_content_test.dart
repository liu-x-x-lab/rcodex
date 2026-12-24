import 'dart:async';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'support/code_reader_test_support.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/chat_image.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/models/session_file_link.dart';
import 'package:remote_vibecoding_mobile/models/taskbot_worklog.dart';
import 'package:remote_vibecoding_mobile/screens/botgroup_html_preview_screen.dart';
import 'package:remote_vibecoding_mobile/utils/navigation_guard.dart';
import 'package:remote_vibecoding_mobile/screens/workspace_text_file_viewer_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_service.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_image_preview.dart';
import 'package:remote_vibecoding_mobile/widgets/code_document_view.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_external_link_chip.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_message_content.dart';

void main() {
  testWidgets('SelectionArea 内文件链接独立响应，后续纯文本不继承点击手势', (t) async {
    final api = _FakeTaskBotFileGatewayApi();
    Uri? mail;
    for (final href in [
      'file:///tmp/report.md',
      'src/report.md',
      'notes.md#L10-L20',
      'app.ts:10-20',
      'demo.html?v=1',
    ]) {
      expect(isSessionLocalFileHref(href), isTrue);
      api.resolvedHref = null;
      await t.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SelectionArea(
              child: MarkdownMessageContent(
                text: '[查看]($href) 后续正文\n\n[联系](mailto:user@example.org)',
                selectable: false,
                foregroundColor: Colors.black,
                codeBackgroundColor: Colors.grey,
                quoteAccentColor: Colors.blue,
                gatewayConfig: _config,
                taskBotId: 'bot',
                gatewayApi: api,
                externalLinkOpener: (uri) async {
                  mail = uri;
                },
                htmlWebViewBuilder: (_, html) => Text('网页内容:$html'),
              ),
            ),
          ),
        ),
      );
      final link = find.text('查看');
      await t.tapAt(t.getCenter(link) + const Offset(60, 0));
      await t.pump();
      expect(api.resolvedHref, isNull);
      await t.tap(link);
      await t.pumpAndSettle();
      expect(api.resolvedHref, href);
      if (href.startsWith('demo')) {
        expect(find.textContaining('网页内容:'), findsOneWidget);
      }
      await t.pageBack();
      await t.pumpAndSettle();
    }
    await t.tap(find.text('联系'));
    await t.pump();
    expect(mail?.scheme, 'mailto');
  });

  setUpAll(() async {
    // 单例的串行队列需在真实事件循环初始化，不能遗留在上一用例的虚拟时钟中。
    await ServiceRegistry.generatedImageCache.readMetadata(
      namespaceId: 'markdown-tests',
      sessionId: 'initialization',
      key: 'initialization',
    );
  });

  testWidgets('MarkdownMessageContent 正常渲染基础 Markdown 内容', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '# 标题\n\n正文 **重点**',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
          ),
        ),
      ),
    );

    expect(find.text('标题'), findsOneWidget);
    expect(find.textContaining('正文'), findsOneWidget);
  });

  testWidgets('MarkdownMessageContent 默认使用内置 JetBrainsMono 等宽代码字体', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '`print(1)`',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
          ),
        ),
      ),
    );

    final markdown = tester.widget<MarkdownMessageContent>(
      find.byType(MarkdownMessageContent),
    );
    expect(markdown.codeFontFamily, 'JetBrainsMono');
    expect(markdown.codeFontFamilyFallback, const ['monospace']);
  });

  testWidgets('MarkdownMessageContent 渲染 Markdown 图片', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '![结果图](images/result.png)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: const AuthConfig(
              baseUrl: 'https://code.example.com',
              username: 'admin',
              token: 'token-1',
            ),
            sessionId: 'session-1',
          ),
        ),
      ),
    );

    expect(find.byType(ChatImagePreview), findsOneWidget);
  });

  testWidgets('Markdown 绝对路径图片先通过 Gateway 解析后预览', (tester) async {
    // 索引会落盘，隔离缓存以保证每次都验证首次 Gateway 解析。
    final cacheRoot = Directory.systemTemp.createTempSync(
      'markdown-image-test-',
    );
    addTearDown(() => cacheRoot.deleteSync(recursive: true));
    await IOOverrides.runZoned(() async {
      final api = _FakeSessionFileGatewayApi();
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: MarkdownMessageContent(
              text: '![战绩图](/workspace/reports/dota-result.PNG)',
              foregroundColor: Colors.black,
              codeBackgroundColor: Colors.grey,
              quoteAccentColor: Colors.blue,
              gatewayConfig: _config,
              sessionId: 'session-1',
              namespaceId: 'space-1',
              gatewayApi: api,
            ),
          ),
        ),
      );

      // 磁盘 IO 使用真实事件循环；只 pump 两帧无法等待索引读写完成。
      for (
        var attempt = 0;
        attempt < 100 && find.byType(ChatImagePreview).evaluate().isEmpty;
        attempt++
      ) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 20)),
        );
        await tester.pump();
      }

      expect(api.resolvedHref, '/workspace/reports/dota-result.PNG');
      final preview = tester.widget<ChatImagePreview>(
        find.byType(ChatImagePreview),
      );
      expect(preview.source.displayLabel, '战绩图');
      expect(
        preview.source.uri.toString(),
        'https://code.example.com/sessions/session-1/images?path=reports%2Fdota-result.PNG',
      );
    }, getSystemTempDirectory: () => cacheRoot);
  });

  testWidgets('Markdown Base64 Data URL 直接渲染内存图片', (tester) async {
    const pngBase64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '![内联图](data:image/png;base64,$pngBase64)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            sessionId: 'session-1',
          ),
        ),
      ),
    );

    final preview = tester.widget<ChatImagePreview>(
      find.byType(ChatImagePreview),
    );
    expect(preview.source.bytes, isNotEmpty);
    expect(preview.source.mimeType, 'image/png');
  });

  testWidgets('本地绝对路径通过 Gateway 进入只读文件页', (tester) async {
    final api = _FakeSessionFileGatewayApi();
    var externalOpenCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[本地文件](/workspace/lib/main.dart:12)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            sessionId: 'session-1',
            gatewayApi: api,
            externalLinkOpener: (uri) async {
              externalOpenCount += 1;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('本地文件'));
    await settleCodeReader(tester);

    expect(api.resolvedHref, '/workspace/lib/main.dart:12');
    expect(api.previewedPath, 'lib/main.dart');
    expect(externalOpenCount, 0);
    expect(find.byType(WorkspaceTextFileViewerScreen), findsOneWidget);
    expect(find.text('void main() {}'), findsOneWidget);
  });

  testWidgets('HTTP 链接保持交给系统外部打开', (tester) async {
    Uri? openedUri;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[官网](https://example.com/docs)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            externalLinkOpener: (uri) async {
              openedUri = uri;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('官网'));
    await tester.pump();
    expect(openedUri, Uri.parse('https://example.com/docs'));
  });

  testWidgets('外部链接显示站点胶囊与 favicon 并保持点击行为', (tester) async {
    Uri? openedUri;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[OpenAI 文档](https://www.openai.com/docs)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            externalLinkOpener: (uri) async {
              openedUri = uri;
            },
            externalLinkFaviconBuilder: (context, uri) => ColoredBox(
              key: ValueKey('fake-favicon-${uri.host}'),
              color: Colors.green,
            ),
          ),
        ),
      ),
    );

    expect(find.byType(MarkdownExternalLinkChip), findsOneWidget);
    expect(find.text('OpenAI 文档'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('fake-favicon-www.openai.com')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('markdown-link-fallback-openai.com')),
      findsOneWidget,
    );

    await tester.tap(find.byType(MarkdownExternalLinkChip));
    await tester.pump();
    expect(openedUri, Uri.parse('https://www.openai.com/docs'));
  });

  testWidgets('外部链接胶囊不会保留被拆分的重复链接文本', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text:
                '[下载 **rCodex 测试 APK**](https://dl.rcodex.org/rcodex/test.apk)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            externalLinkFaviconBuilder: (context, uri) => const SizedBox(),
          ),
        ),
      ),
    );

    expect(find.byType(MarkdownExternalLinkChip), findsOneWidget);
    expect(find.text('下载 rCodex 测试 APK'), findsOneWidget);
    final renderedOccurrences = <String>[
      ...tester
          .widgetList<RichText>(find.byType(RichText))
          .map((widget) => widget.text.toPlainText()),
      ...tester
          .widgetList<SelectableText>(find.byType(SelectableText))
          .map((widget) => widget.data ?? widget.textSpan?.toPlainText() ?? ''),
    ].where((value) => value.contains('rCodex 测试 APK'));
    expect(renderedOccurrences, hasLength(1));
  });

  testWidgets('每条 Markdown 消息最多加载 12 个唯一站点 favicon', (tester) async {
    final links = List.generate(
      13,
      (index) => '[站点 $index](https://docs-$index.example.com/page)',
    ).join(' ');
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: MarkdownMessageContent(
              text: links,
              foregroundColor: Colors.black,
              codeBackgroundColor: Colors.grey,
              quoteAccentColor: Colors.blue,
              externalLinkFaviconBuilder: (context, uri) => const SizedBox(),
            ),
          ),
        ),
      ),
    );

    expect(find.byType(MarkdownExternalLinkChip), findsNWidgets(13));
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget.key is ValueKey<String> &&
            (widget.key! as ValueKey<String>).value.startsWith(
              'markdown-link-favicon-',
            ),
      ),
      findsNWidgets(12),
    );
  });

  testWidgets('不安全站点使用通用图标且长链接在窄屏不溢出', (tester) async {
    await tester.binding.setSurfaceSize(const Size(320, 700));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Padding(
            padding: const EdgeInsets.all(20),
            child: MarkdownMessageContent(
              text:
                  '[这是一个用于验证窄屏省略效果的非常非常长的内部参考链接标题](http://gateway.local/reference)',
              foregroundColor: Colors.black,
              codeBackgroundColor: Colors.grey,
              quoteAccentColor: Colors.blue,
              externalLinkFaviconBuilder: (context, uri) => const SizedBox(),
            ),
          ),
        ),
      ),
    );

    expect(find.byType(MarkdownExternalLinkChip), findsOneWidget);
    expect(
      find.byKey(const ValueKey('markdown-link-fallback-gateway.local')),
      findsOneWidget,
    );
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget.key is ValueKey<String> &&
            (widget.key! as ValueKey<String>).value.startsWith(
              'markdown-link-favicon-',
            ),
      ),
      findsNothing,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('缺少会话配置时本地路径不会交给外部应用', (tester) async {
    var externalOpenCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[本地文件](/workspace/lib/main.dart)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            externalLinkOpener: (uri) async {
              externalOpenCount += 1;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('本地文件'));
    await tester.pump();
    expect(externalOpenCount, 0);
    expect(find.byKey(const ValueKey('app-toast')), findsOneWidget);
    await tester.pump(AppToast.errorDuration);
  });

  testWidgets('不可预览文件通过 Gateway 下载并保存单个文件', (tester) async {
    final api = _FakeSessionFileGatewayApi(previewUnavailable: true);
    String? savedName;
    File? savedFile;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[压缩包](dist/archive.zip)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            sessionId: 'session-1',
            gatewayApi: api,
            fileSaver: (fileName, file) async {
              savedName = fileName;
              savedFile = file;
              return true;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('压缩包'));
    await tester.pumpAndSettle();
    expect(api.downloadedPath, 'dist/archive.zip');
    expect(savedName, 'archive.zip');
    expect(savedFile?.path, 'fake-download.zip');
    await tester.pump(AppToast.defaultDuration);
  });

  testWidgets('本地图片链接直接进入图片预览且不会触发文件保存', (tester) async {
    final api = _FakeSessionFileGatewayApi();
    ChatImageSourceModel? previewSource;
    var saveCalls = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[查看 Dota 2 战绩效果图](/workspace/reports/dota-result.PNG)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            sessionId: 'session-1',
            namespaceId: 'space-1',
            gatewayApi: api,
            imagePreviewOpener: (source) async {
              previewSource = source;
            },
            fileSaver: (fileName, bytes) async {
              saveCalls += 1;
              return true;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('查看 Dota 2 战绩效果图'));
    await tester.pumpAndSettle();

    expect(api.resolvedHref, '/workspace/reports/dota-result.PNG');
    expect(api.previewedPath, isNull);
    expect(api.downloadedPath, isNull);
    expect(saveCalls, 0);
    expect(previewSource, isNotNull);
    expect(previewSource!.displayLabel, 'dota-result.PNG');
    expect(previewSource!.namespaceId, 'space-1');
    expect(
      previewSource!.uri.toString(),
      'https://code.example.com/sessions/session-1/images?path=reports%2Fdota-result.PNG',
    );
    expect(previewSource!.headers, {'Authorization': 'Bearer token-1'});
  });

  testWidgets('协作群消息传入 botGroupId 后点击本地文本文件走群文件接口，不再报缺少会话连接信息', (
    tester,
  ) async {
    final api = _FakeBotGroupFileGatewayApi();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[交互流逻辑](file:///data/repo/apps/console/src/lib/flow.ts)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            botGroupId: 'product-design-studio',
            gatewayApi: api,
          ),
        ),
      ),
    );

    await tester.tap(find.text('交互流逻辑'));
    await settleCodeReader(tester);

    expect(api.resolvedGroupId, 'product-design-studio');
    expect(
      api.resolvedHref,
      'file:///data/repo/apps/console/src/lib/flow.ts',
    );
    expect(api.fetchedScope, BotGroupFileScope.workspace);
    expect(find.text('当前消息缺少会话连接信息，无法打开本地文件。'), findsNothing);
    expect(find.byType(WorkspaceTextFileViewerScreen), findsOneWidget);
    expect(find.text('export const ok = true;'), findsOneWidget);
  });

  testWidgets('协作群消息点击 HTML 视觉稿进入沙箱预览页并支持源码切换与下载', (
    tester,
  ) async {
    final api = _FakeBotGroupFileGatewayApi();
    String? savedName;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text:
                '[botgroup-interaction-flow-prototype.html](file:///data/deliverables/botgroup-interaction-flow-prototype.html)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            botGroupId: 'product-design-studio',
            gatewayApi: api,
            htmlWebViewBuilder: (_, html) => Container(
              key: const ValueKey('fake-html-webview'),
              child: Text('RENDERED:${html.contains('<script>')}'),
            ),
            fileSaver: (fileName, file) async {
              savedName = fileName;
              return true;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('botgroup-interaction-flow-prototype.html'));
    await tester.pumpAndSettle();

    expect(api.fetchedScope, BotGroupFileScope.deliverables);
    expect(find.byType(BotGroupHtmlPreviewScreen), findsOneWidget);
    expect(find.byKey(const ValueKey('fake-html-webview')), findsOneWidget);
    expect(find.text('RENDERED:true'), findsOneWidget);

    await tester.tap(find.byTooltip('源码'));
    await settleCodeReader(tester);
    expect(find.textContaining('<h1>Flow</h1>'), findsOneWidget);

    await tester.tap(find.byIcon(Icons.download_outlined));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(api.downloadedPath, 'botgroup-interaction-flow-prototype.html');
    expect(savedName, 'botgroup-interaction-flow-prototype.html');
    await tester.pump(const Duration(seconds: 3));
  });

  testWidgets('协作群消息点击二进制文件或超限 HTML 直接降级下载', (tester) async {
    final api = _FakeBotGroupFileGatewayApi();
    String? savedName;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[设计文档](file:///data/deliverables/spec.pdf)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            botGroupId: 'product-design-studio',
            gatewayApi: api,
            fileSaver: (fileName, file) async {
              savedName = fileName;
              return true;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('设计文档'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));

    expect(api.downloadedPath, 'spec.pdf');
    expect(savedName, 'spec.pdf');
    await tester.pump(const Duration(seconds: 3));
  });

  test('BotGroupHtmlNavigationPolicy 仅放行内部空白页，外部 HTTP 链接交由系统浏览器并阻断危险协议', () {
    expect(
      BotGroupHtmlNavigationPolicy.isInternalDocumentUrl(
        'about:blank',
        isMainFrame: true,
      ),
      isTrue,
    );
    expect(
      BotGroupHtmlNavigationPolicy.tryExternalBrowserUri(
        'https://example.com/guide',
      ),
      Uri.parse('https://example.com/guide'),
    );
    expect(
      BotGroupHtmlNavigationPolicy.tryExternalBrowserUri('file:///etc/passwd'),
      isNull,
    );
    expect(
      BotGroupHtmlNavigationPolicy.tryExternalBrowserUri('javascript:alert(1)'),
      isNull,
    );
  });

  testWidgets('快速连点外部网页链接在冷却窗口内只触发一次外链打开', (tester) async {
    ExternalLaunchDeduplicator.shared.reset();
    var openCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[重复点击测试](https://example.com/dedup-check)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            externalLinkOpener: (_) async {
              openCount += 1;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('重复点击测试'));
    await tester.tap(find.text('重复点击测试'));
    await tester.pump();

    expect(openCount, 1);
  });

  testWidgets('异步拉取 HTML 预览未结束前连点不会重复发起请求或压入双层预览页', (tester) async {
    final gate = Completer<RemoteDocumentModel>();
    final api = _DelayedHtmlBotGroupFileGatewayApi(gate);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[预览报告](file:///data/deliverables/report.html)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            botGroupId: 'product-design-studio',
            gatewayApi: api,
            htmlWebViewBuilder: (_, html) => Container(
              key: const ValueKey('dedup-html-webview'),
              child: Text(html),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('预览报告'));
    await tester.pump();
    // 仍在异步解析/拉取期间再次连点
    await tester.tap(find.text('预览报告'));
    await tester.pump();

    expect(api.resolveCalls, 1);

    gate.complete(
      const RemoteDocumentModel(
        title: 'report.html',
        markdown: '<!doctype html><html><body><p>OK</p></body></html>',
        sourceUrl: 'botgroup://product-design-studio/deliverables/report.html',
      ),
    );
    await tester.pumpAndSettle();

    expect(api.fetchCalls, 1);
    expect(find.byType(BotGroupHtmlPreviewScreen), findsOneWidget);

    Navigator.of(
      tester.element(find.byType(BotGroupHtmlPreviewScreen)),
    ).pop();
    await tester.pumpAndSettle();
    expect(find.byType(BotGroupHtmlPreviewScreen), findsNothing);
  });

  testWidgets('协作群消息点击 .md 链接默认进入 Markdown 渲染预览并支持源码切换与下载', (
    tester,
  ) async {
    final api = _FakeBotGroupFileGatewayApi();
    String? savedName;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text:
                '[cross-group-dispatcher-prd.md](file:///data/deliverables/cross-group-dispatcher-prd.md#overview)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            botGroupId: 'product-design-studio',
            gatewayApi: api,
            fileSaver: (fileName, _) async {
              savedName = fileName;
              return true;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('cross-group-dispatcher-prd.md'));
    await tester.pumpAndSettle();

    expect(find.byType(WorkspaceTextFileViewerScreen), findsOneWidget);
    expect(find.byType(CodeDocumentView), findsNothing);
    expect(find.text('跨群调度 PRD'), findsOneWidget);
    expect(find.text('核心方案说明'), findsOneWidget);
    expect(find.byTooltip('源码'), findsOneWidget);

    await tester.tap(find.byTooltip('源码'));
    await settleCodeReader(tester);
    expect(find.byType(CodeDocumentView), findsOneWidget);
    expect(find.textContaining('# 跨群调度 PRD'), findsOneWidget);

    await tester.tap(find.byTooltip('下载到本地'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(api.downloadedPath, 'cross-group-dispatcher-prd.md');
    expect(savedName, 'cross-group-dispatcher-prd.md');
    await tester.pump(const Duration(seconds: 3));
  });

  testWidgets('普通会话消息点击 .markdown 链接默认进入 Markdown 渲染预览并支持切换源码', (
    tester,
  ) async {
    final api = _FakeSessionFileGatewayApi();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[设计文档](/workspace/docs/GUIDE.markdown:8)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            sessionId: 'session-1',
            gatewayApi: api,
          ),
        ),
      ),
    );

    await tester.tap(find.text('设计文档'));
    await tester.pumpAndSettle();

    expect(api.previewedPath, 'docs/GUIDE.markdown');
    expect(find.byType(WorkspaceTextFileViewerScreen), findsOneWidget);
    expect(find.byType(CodeDocumentView), findsNothing);
    expect(find.text('使用指南'), findsOneWidget);
    expect(find.text('渲染预览已生效。'), findsOneWidget);

    await tester.tap(find.byTooltip('源码'));
    await settleCodeReader(tester);
    expect(find.byType(CodeDocumentView), findsOneWidget);
    expect(find.textContaining('# 使用指南'), findsOneWidget);
  });

  testWidgets('智能体单聊消息点击图片 file:// 链接触发 resolveTaskBotFileLink 并带 inline=1 进图片预览', (
    tester,
  ) async {
    final api = _FakeTaskBotFileGatewayApi();
    ChatImageSourceModel? openedImage;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '请查看 [走势图](file:///tmp/outputs/chart.png)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            taskBotId: 'bot-analyst',
            namespaceId: 'ns-1',
            gatewayApi: api,
            imagePreviewOpener: (source) async {
              openedImage = source;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('chart.png'));
    await tester.pump(const Duration(seconds: 31));
    await tester.pumpAndSettle();

    expect(api.resolvedBotId, 'bot-analyst');
    expect(api.resolvedHref, 'file:///tmp/outputs/chart.png');
    expect(openedImage, isNotNull);
    expect(openedImage!.uri, isNotNull);
    expect(openedImage!.uri!.path, '/taskbots/bot-analyst/workspace-files/download');
    expect(openedImage!.uri!.queryParameters['scope'], 'home');
    expect(openedImage!.uri!.queryParameters['path'], 'outputs/chart.png');
    expect(openedImage!.uri!.queryParameters['inline'], '1');
  });

  testWidgets('智能体单聊消息点击 Markdown file:// 链接进入文本预览并支持下载', (
    tester,
  ) async {
    final api = _FakeTaskBotFileGatewayApi();
    String? savedName;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text: '[分析报告](file:///tmp/outputs/report.md)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            taskBotId: 'bot-analyst',
            gatewayApi: api,
            fileSaver: (fileName, _) async {
              savedName = fileName;
              return true;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('分析报告'));
    await tester.pumpAndSettle();

    expect(api.resolvedBotId, 'bot-analyst');
    expect(api.fetchedScope, TaskBotFileScope.workspace);
    expect(find.byType(WorkspaceTextFileViewerScreen), findsOneWidget);
    expect(find.text('阶段报告'), findsOneWidget);

    await tester.tap(find.byTooltip('下载到本地'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(api.downloadedPath, 'outputs/report.md');
    expect(savedName, 'report.md');
    await tester.pump(const Duration(seconds: 3));
  });

  testWidgets('智能体单聊消息点击二进制 file:// 链接直接触发下载并支持 415 预览降级', (
    tester,
  ) async {
    final api = _FakeTaskBotFileGatewayApi();
    String? savedName;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MarkdownMessageContent(
            text:
                '[明细表](file:///tmp/outputs/data.xlsx)\n\n[受限文本](file:///tmp/outputs/blob.txt)',
            foregroundColor: Colors.black,
            codeBackgroundColor: Colors.grey,
            quoteAccentColor: Colors.blue,
            gatewayConfig: _config,
            taskBotId: 'bot-analyst',
            gatewayApi: api,
            fileSaver: (fileName, _) async {
              savedName = fileName;
              return true;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('明细表'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(api.downloadedPath, 'outputs/data.xlsx');
    expect(savedName, 'data.xlsx');
    await tester.pump(const Duration(seconds: 3));

    await tester.tap(find.text('受限文本'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(api.downloadedPath, 'outputs/blob.txt');
    expect(savedName, 'blob.txt');
    await tester.pump(const Duration(seconds: 3));
  });
}

const _config = AuthConfig(
  baseUrl: 'https://code.example.com',
  username: 'admin',
  token: 'token-1',
);

class _FakeSessionFileGatewayApi extends GatewayApi {
  _FakeSessionFileGatewayApi({this.previewUnavailable = false});

  final bool previewUnavailable;
  String? resolvedHref;
  String? previewedPath;
  String? downloadedPath;

  @override
  Future<SessionFileLinkModel> resolveSessionFileLink(
    AuthConfig config, {
    required String sessionId,
    required String href,
  }) async {
    resolvedHref = href;
    final rawPath = href.contains('archive.zip')
        ? 'dist/archive.zip'
        : href.toLowerCase().contains('dota-result.png')
        ? 'reports/dota-result.PNG'
        : href.toLowerCase().contains('guide.markdown')
        ? 'docs/GUIDE.markdown'
        : 'lib/main.dart';
    return SessionFileLinkModel(
      relativePath: rawPath,
      displayName: rawPath.split('/').last,
      size: 16,
      modifiedAt: '2026-07-26T08:00:00.000Z',
      line: 12,
    );
  }

  @override
  Future<RemoteDocumentModel> fetchSessionTextFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
  }) async {
    previewedPath = path;
    if (previewUnavailable) {
      throw const SessionFilePreviewUnavailableException('无法预览');
    }
    if (path.toLowerCase().endsWith('.markdown')) {
      return const RemoteDocumentModel(
        title: 'GUIDE.markdown',
        markdown: '# 使用指南\n\n渲染预览已生效。',
        sourceUrl: 'workspace://docs/GUIDE.markdown',
      );
    }
    return const RemoteDocumentModel(
      title: 'main.dart',
      markdown: 'void main() {}',
      sourceUrl: 'workspace://lib/main.dart',
    );
  }

  @override
  Future<DownloadedSessionFile> downloadSessionFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
    SessionFileDownloadCancellation? cancellation,
    void Function(int received, int? total)? onProgress,
  }) async {
    downloadedPath = path;
    return DownloadedSessionFile(File('fake-download.zip'));
  }
}

class _DelayedHtmlBotGroupFileGatewayApi extends _FakeBotGroupFileGatewayApi {
  _DelayedHtmlBotGroupFileGatewayApi(this.completer);

  final Completer<RemoteDocumentModel> completer;
  int resolveCalls = 0;
  int fetchCalls = 0;

  @override
  Future<BotGroupResolvedFileModel> resolveBotGroupFileLink(
    AuthConfig config, {
    required String groupId,
    required String href,
  }) async {
    resolveCalls += 1;
    return BotGroupResolvedFileModel(
      scope: BotGroupFileScope.deliverables,
      relativePath: 'report.html',
      displayName: 'report.html',
      size: 64,
      modifiedAt: '2026-12-06T09:00:00.000Z',
      previewKind: 'text',
      mimeType: 'text/html; charset=utf-8',
    );
  }

  @override
  Future<RemoteDocumentModel> fetchBotGroupTextFile(
    AuthConfig config, {
    required String groupId,
    required BotGroupFileScope scope,
    required String path,
  }) {
    fetchCalls += 1;
    return completer.future;
  }
}

class _FakeBotGroupFileGatewayApi extends GatewayApi {
  String? resolvedGroupId;
  String? resolvedHref;
  BotGroupFileScope? fetchedScope;
  String? downloadedPath;

  @override
  Future<BotGroupResolvedFileModel> resolveBotGroupFileLink(
    AuthConfig config, {
    required String groupId,
    required String href,
  }) async {
    resolvedGroupId = groupId;
    resolvedHref = href;
    if (href.contains('.md')) {
      return const BotGroupResolvedFileModel(
        scope: BotGroupFileScope.deliverables,
        relativePath: 'cross-group-dispatcher-prd.md',
        displayName: 'cross-group-dispatcher-prd.md',
        size: 128,
        modifiedAt: '2026-12-06T09:00:00.000Z',
        previewKind: 'text',
        mimeType: 'text/markdown; charset=utf-8',
      );
    }
    if (href.endsWith('.html')) {
      return const BotGroupResolvedFileModel(
        scope: BotGroupFileScope.deliverables,
        relativePath: 'botgroup-interaction-flow-prototype.html',
        displayName: 'botgroup-interaction-flow-prototype.html',
        size: 128,
        modifiedAt: '2026-12-06T09:00:00.000Z',
        previewKind: 'text',
        mimeType: 'text/plain; charset=utf-8',
      );
    }
    if (href.endsWith('.pdf')) {
      return const BotGroupResolvedFileModel(
        scope: BotGroupFileScope.deliverables,
        relativePath: 'spec.pdf',
        displayName: 'spec.pdf',
        size: 2048,
        modifiedAt: '2026-12-06T09:00:00.000Z',
        previewKind: 'binary',
        mimeType: 'application/octet-stream',
      );
    }
    return const BotGroupResolvedFileModel(
      scope: BotGroupFileScope.workspace,
      relativePath: 'apps/console/src/lib/flow.ts',
      displayName: 'flow.ts',
      size: 64,
      modifiedAt: '2026-12-06T09:00:00.000Z',
      previewKind: 'text',
      mimeType: 'text/plain; charset=utf-8',
    );
  }

  @override
  Future<RemoteDocumentModel> fetchBotGroupTextFile(
    AuthConfig config, {
    required String groupId,
    required BotGroupFileScope scope,
    required String path,
  }) async {
    fetchedScope = scope;
    if (path.endsWith('.md')) {
      return const RemoteDocumentModel(
        title: 'cross-group-dispatcher-prd.md',
        markdown: '# 跨群调度 PRD\n\n核心方案说明',
        sourceUrl:
            'botgroup://product-design-studio/deliverables/cross-group-dispatcher-prd.md',
      );
    }
    if (path.endsWith('.html')) {
      return const RemoteDocumentModel(
        title: 'botgroup-interaction-flow-prototype.html',
        markdown: '<!doctype html><html><body><h1>Flow</h1><script>1+1</script></body></html>',
        sourceUrl: 'botgroup://product-design-studio/deliverables/botgroup-interaction-flow-prototype.html',
      );
    }
    return const RemoteDocumentModel(
      title: 'flow.ts',
      markdown: 'export const ok = true;',
      sourceUrl: 'botgroup://product-design-studio/workspace/apps/console/src/lib/flow.ts',
    );
  }

  @override
  Future<DownloadedSessionFile> downloadBotGroupFile(
    AuthConfig config, {
    required String groupId,
    required BotGroupFileScope scope,
    required String path,
    String? fileName,
    SessionFileDownloadCancellation? cancellation,
    void Function(int received, int? total)? onProgress,
  }) async {
    downloadedPath = path;
    return DownloadedSessionFile(File('fake-group-file'));
  }
}

class _FakeTaskBotFileGatewayApi extends GatewayApi {
  String? resolvedBotId;
  String? resolvedHref;
  TaskBotFileScope? fetchedScope;
  String? downloadedPath;

  @override
  Future<TaskBotResolvedFileModel> resolveTaskBotFileLink(
    AuthConfig config, {
    required String botId,
    required String href,
  }) async {
    resolvedBotId = botId;
    resolvedHref = href;
    if (href.startsWith('demo.html')) {
      return const TaskBotResolvedFileModel(
        scope: TaskBotFileScope.workspace,
        relativePath: 'demo.html',
        displayName: 'demo.html',
        size: 20,
        modifiedAt: '',
        previewKind: 'text',
        mimeType: 'text/html',
      );
    }
    if (href.endsWith('.png')) {
      return const TaskBotResolvedFileModel(
        scope: TaskBotFileScope.home,
        relativePath: 'outputs/chart.png',
        displayName: 'chart.png',
        size: 512,
        modifiedAt: '2026-12-15T06:00:00.000Z',
        previewKind: 'image',
        mimeType: 'image/png',
      );
    }
    if (href.endsWith('.xlsx')) {
      return const TaskBotResolvedFileModel(
        scope: TaskBotFileScope.home,
        relativePath: 'outputs/data.xlsx',
        displayName: 'data.xlsx',
        size: 2048,
        modifiedAt: '2026-12-15T06:00:00.000Z',
        previewKind: 'binary',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
    }
    if (href.endsWith('blob.txt')) {
      return const TaskBotResolvedFileModel(
        scope: TaskBotFileScope.workspace,
        relativePath: 'outputs/blob.txt',
        displayName: 'blob.txt',
        size: 1024,
        modifiedAt: '2026-12-15T06:00:00.000Z',
        previewKind: 'text',
        mimeType: 'text/plain',
      );
    }
    return const TaskBotResolvedFileModel(
      scope: TaskBotFileScope.workspace,
      relativePath: 'outputs/report.md',
      displayName: 'report.md',
      size: 256,
      modifiedAt: '2026-12-15T06:00:00.000Z',
      previewKind: 'text',
      mimeType: 'text/markdown; charset=utf-8',
    );
  }

  @override
  Future<RemoteDocumentModel> fetchTaskBotTextFile(
    AuthConfig config, {
    required String botId,
    required TaskBotFileScope scope,
    required String path,
  }) async {
    fetchedScope = scope;
    if (path.endsWith('blob.txt')) {
      throw const SessionFilePreviewUnavailableException('该文件为二进制或媒体文件');
    }
    return const RemoteDocumentModel(
      title: 'report.md',
      markdown: '# 阶段报告\n\n分析完成。',
      sourceUrl: 'taskbot://bot-analyst/workspace/outputs/report.md',
    );
  }

  @override
  Future<DownloadedSessionFile> downloadTaskBotWorkspaceFile(
    AuthConfig config, {
    required String botId,
    required TaskBotFileScope scope,
    required String path,
    String? fileName,
    SessionFileDownloadCancellation? cancellation,
    void Function(int received, int? total)? onProgress,
  }) async {
    downloadedPath = path;
    return DownloadedSessionFile(File('fake-taskbot-file'));
  }
}
