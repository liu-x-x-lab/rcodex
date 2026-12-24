import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_image.dart';
import 'package:remote_vibecoding_mobile/models/content_preview_kind.dart';
import 'package:remote_vibecoding_mobile/models/latex_math_parser.dart';
import 'package:remote_vibecoding_mobile/models/mermaid_svg_renderer.dart';
import 'package:remote_vibecoding_mobile/models/reply_html.dart';
import 'package:remote_vibecoding_mobile/models/session_file_link.dart';
import 'package:remote_vibecoding_mobile/models/taskbot_worklog.dart';
import 'package:remote_vibecoding_mobile/screens/botgroup_html_preview_screen.dart';
import 'package:remote_vibecoding_mobile/screens/drawio_preview_screen.dart';
import 'package:remote_vibecoding_mobile/screens/mermaid_preview_screen.dart';
import 'package:remote_vibecoding_mobile/screens/svg_preview_screen.dart';
import 'package:remote_vibecoding_mobile/screens/workspace_text_file_viewer_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/latex_math_view.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_message_content.dart';
import 'package:remote_vibecoding_mobile/widgets/reply_diagram_block.dart';

class _ThreeSurfaceTestGateway {
  _ThreeSurfaceTestGateway(this.server);

  final HttpServer server;
  String? lastResolvedBotId;
  String? lastResolvedHref;
  String? lastSessionId;
  String? lastFetchedPath;
  String? lastDownloadedPath;
  int bundleFetchCount = 0;

  final Map<String, ({String previewKind, String content, bool binary})> files =
      {
        'reports/demo.html': (
          previewKind: 'text',
          content:
              '<!doctype html><html><body><h1>Hi</h1><script>window.ok=1</script></body></html>',
          binary: false,
        ),
        'charts/arch.svg': (
          previewKind: 'text',
          content:
              '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><rect width="100" height="40"/></svg>',
          binary: false,
        ),
        'diagrams/flow.mmd': (
          previewKind: 'text',
          content: 'flowchart LR\n  A[Start] --> B[Done]',
          binary: false,
        ),
        'diagrams/sys.drawio.xml': (
          previewKind: 'text',
          content:
              '<mxfile><diagram id="p1" name="Main"><mxGraphModel><root/></mxGraphModel></diagram></mxfile>',
          binary: false,
        ),
        'docs/guide.md': (
          previewKind: 'text',
          content: '# Guide\n\nBody text.',
          binary: false,
        ),
        'src/app.dart': (
          previewKind: 'text',
          content: 'void main() {}',
          binary: false,
        ),
        'assets/photo.png': (
          previewKind: 'image',
          content: '',
          binary: false,
        ),
        'dist/archive.pdf': (
          previewKind: 'binary',
          content: '',
          binary: true,
        ),
      };

  static Future<_ThreeSurfaceTestGateway> start() async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final gw = _ThreeSurfaceTestGateway(server);
    unawaited(gw._serve());
    return gw;
  }

  AuthConfig get config => AuthConfig(
    baseUrl: 'http://${server.address.address}:${server.port}',
    username: 'admin',
    token: 'token-1',
  );

  String _normalizeHref(String href) {
    return stripPreviewFilePathSuffix(href)
        .replaceFirst(RegExp(r'^file://'), '')
        .replaceFirst(RegExp(r'^/data/workspace/'), '')
        .replaceFirst(RegExp(r'^/workspace/'), '')
        .replaceFirst(RegExp(r'^\./'), '');
  }

  Future<void> _serve() async {
    await for (final req in server) {
      final path = req.uri.path;
      req.response.headers.set(HttpHeaders.connectionHeader, 'close');

      if (path.startsWith('/taskbots/analyst-1/attachments/')) {
        expect(req.headers.value('authorization'), 'Bearer token-1');
        req.response.headers.chunkedTransferEncoding = true;
        req.response.add([65, 66]);
        await req.response.flush();
        req.response.add(switch (req.uri.pathSegments.last) {
          'att_nul' => [0],
          'att_bad' => [255],
          'att_big' => [67, 68],
          _ => [67],
        });
        await req.response.close();
        continue;
      }
      final tbResolve = RegExp(
        r'^/taskbots/([^/]+)/workspace-files/resolve$',
      ).firstMatch(path);
      if (tbResolve != null) {
        lastResolvedBotId = Uri.decodeComponent(tbResolve.group(1)!);
        lastResolvedHref = req.uri.queryParameters['href'] ?? '';
        final rel = _normalizeHref(lastResolvedHref!);
        if (rel == 'secrets.json') {
          await _json(req, 403, {'message': '访问被拒绝 403'});
          continue;
        }
        final entry = files[rel];
        if (entry == null) {
          await _json(req, HttpStatus.notFound, {'ok': false, 'message': '404'});
          continue;
        }
        await _json(req, HttpStatus.ok, {
          'ok': true,
          'file': {
            'scope': rel.startsWith('knowledge/') ? 'home' : 'workspace',
            'relativePath': rel,
            'displayName': rel.split('/').last,
            'size': rel == 'large.html'
                ? maxInteractiveHtmlPreviewBytes + 1
                : entry.content.length,
            'modifiedAt': '2026-12-10T00:00:00.000Z',
            'previewKind': entry.previewKind,
            'mimeType': 'text/plain',
          },
        });
        continue;
      }

      final tbContent = RegExp(
        r'^/taskbots/([^/]+)/workspace-files/content$',
      ).firstMatch(path);
      if (tbContent != null) {
        final rel = req.uri.queryParameters['path'] ?? '';
        lastFetchedPath = rel;
        final entry = files[rel];
        if (entry == null) {
          await _json(req, HttpStatus.notFound, {'ok': false});
          continue;
        }
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.contentType = ContentType.text;
        req.response.write(entry.content);
        await req.response.close();
        continue;
      }

      final tbDownload = RegExp(
        r'^/taskbots/([^/]+)/workspace-files/download$',
      ).firstMatch(path);
      if (tbDownload != null) {
        final rel = req.uri.queryParameters['path'] ?? '';
        lastDownloadedPath = rel;
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.contentType = ContentType.binary;
        req.response.add(const [1, 2, 3, 4]);
        await req.response.close();
        continue;
      }

      final sessResolve = RegExp(
        r'^/sessions/([^/]+)/files/resolve$',
      ).firstMatch(path);
      if (sessResolve != null) {
        lastSessionId = Uri.decodeComponent(sessResolve.group(1)!);
        lastResolvedHref = req.uri.queryParameters['href'] ?? '';
        final rel = _normalizeHref(lastResolvedHref!);
        final entry = files[rel]!;
        await _json(req, HttpStatus.ok, {
          'ok': true,
          'file': {
            'relativePath': rel,
            'displayName': rel.split('/').last,
            'size': entry.content.length,
            'modifiedAt': '2026-12-10T00:00:00.000Z',
          },
        });
        continue;
      }

      final sessContent = RegExp(
        r'^/sessions/([^/]+)/files/content$',
      ).firstMatch(path);
      if (sessContent != null) {
        lastSessionId = Uri.decodeComponent(sessContent.group(1)!);
        final rel = req.uri.queryParameters['path'] ?? '';
        lastFetchedPath = rel;
        final entry = files[rel]!;
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.contentType = ContentType.text;
        req.response.write(entry.content);
        await req.response.close();
        continue;
      }

      if (path == '/user-plugins/drawio-viewer/file-viewers/drawio/bundle') {
        bundleFetchCount += 1;
        final ifNoneMatch = req.headers.value(HttpHeaders.ifNoneMatchHeader);
        if (ifNoneMatch == '"drawio-etag-v1"') {
          req.response.statusCode = HttpStatus.notModified;
          await req.response.close();
          continue;
        }
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.set(HttpHeaders.etagHeader, '"drawio-etag-v1"');
        req.response.headers.contentType = ContentType.html;
        req.response.write('<!doctype html><html><body>bundle</body></html>');
        await req.response.close();
        continue;
      }

      final bgResolve = RegExp(
        r'^/botgroups/([^/]+)/files/resolve$',
      ).firstMatch(path);
      if (bgResolve != null) {
        lastResolvedHref = req.uri.queryParameters['href'] ?? '';
        final rel = _normalizeHref(lastResolvedHref!);
        final entry = files[rel]!;
        await _json(req, HttpStatus.ok, {
          'ok': true,
          'file': {
            'scope': 'workspace',
            'relativePath': rel,
            'displayName': rel.split('/').last,
            'size': entry.content.length,
            'modifiedAt': '2026-12-10T00:00:00.000Z',
            'previewKind': entry.previewKind,
            'mimeType': 'text/plain',
          },
        });
        continue;
      }

      final bgContent = RegExp(
        r'^/botgroups/([^/]+)/files/content$',
      ).firstMatch(path);
      if (bgContent != null) {
        final rel = req.uri.queryParameters['path'] ?? '';
        lastFetchedPath = rel;
        final entry = files[rel]!;
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.contentType = ContentType.text;
        req.response.write(entry.content);
        await req.response.close();
        continue;
      }

      await _json(req, HttpStatus.notFound, {'ok': false});
    }
  }

  Future<void> _json(
    HttpRequest req,
    int status,
    Map<String, dynamic> body,
  ) async {
    req.response.statusCode = status;
    req.response.headers.contentType = ContentType.json;
    req.response.write(jsonEncode(body));
    await req.response.close();
  }

  Future<void> close() => server.close(force: true);
}

Future<void> _waitForFinder(WidgetTester tester, Finder finder) async {
  for (var i = 0; i < 80; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 15)),
    );
    await tester.pump();
    if (finder.evaluate().isNotEmpty) {
      await tester.pumpAndSettle();
      return;
    }
  }
}

void main() {
  setUpAll(() {
    HttpOverrides.global = null;
  });

  test('智能体附件流按累计字节截断，拒绝 NUL 和无效 UTF-8', () async {
    final gw = await _ThreeSurfaceTestGateway.start();
    addTearDown(gw.close);
    Future<String> read(String id) async =>
        (await const GatewayApi().fetchTaskBotAttachmentText(
          gw.config,
          botId: 'analyst-1',
          attachmentId: id,
          fileName: 'demo.html',
          maxBytes: 3,
        )).markdown;
    expect(await read('att_ok'), 'ABC');
    for (final id in ['att_nul', 'att_bad', 'att_big']) {
      await expectLater(
        read(id),
        throwsA(isA<SessionFilePreviewUnavailableException>()),
      );
    }
  });
  group('文件类型路由与 TaskBot 解析单测', () {
    test('复合扩展名与后缀剥离路由判定准确', () {
      expect(
        resolveTextFilePreviewKind('arch.drawio.svg'),
        ContentPreviewKind.drawio,
      );
      expect(
        resolveTextFilePreviewKind('arch.drawio.xml#L12'),
        ContentPreviewKind.drawio,
      );
      expect(
        resolveTextFilePreviewKind('flow.DRAWIO:10:2'),
        ContentPreviewKind.drawio,
      );
      expect(resolveTextFilePreviewKind('logo.svg'), ContentPreviewKind.svg);
      expect(
        resolveTextFilePreviewKind('diagram.mmd'),
        ContentPreviewKind.mermaid,
      );
      expect(
        resolveTextFilePreviewKind('diagram.mermaid?v=1'),
        ContentPreviewKind.mermaid,
      );
      expect(resolveTextFilePreviewKind('page.htm'), ContentPreviewKind.html);
      expect(resolveTextFilePreviewKind('page.html'), ContentPreviewKind.html);
      expect(
        resolveTextFilePreviewKind('README.markdown'),
        ContentPreviewKind.markdown,
      );
      expect(resolveTextFilePreviewKind('main.dart'), ContentPreviewKind.text);
      expect(
        resolveRemoteFilePreviewKind(
          path: 'img.png',
          isImage: true,
          isBinary: false,
        ),
        ContentPreviewKind.image,
      );
      expect(
        resolveRemoteFilePreviewKind(
          path: 'app.apk',
          isImage: false,
          isBinary: true,
        ),
        ContentPreviewKind.binary,
      );
    });

    test('GatewayApi.resolveTaskBotFileLink 正确调用智能体文件解析端点', () async {
      final gw = await _ThreeSurfaceTestGateway.start();
      addTearDown(gw.close);
      gw.files['knowledge/report.html'] = (
        previewKind: 'text',
        content: '<html><body>ok</body></html>',
        binary: false,
      );
      const api = GatewayApi(requestTimeout: Duration(seconds: 2));
      final resolved = await api.resolveTaskBotFileLink(
        gw.config,
        botId: 'solo analyst',
        href: 'knowledge/report.html#L4',
      );
      expect(gw.lastResolvedBotId, 'solo analyst');
      expect(gw.lastResolvedHref, 'knowledge/report.html#L4');
      expect(resolved.scope, TaskBotFileScope.home);
      expect(resolved.relativePath, 'knowledge/report.html');
      expect(resolved.isTextPreviewable, isTrue);
    });

    testWidgets(
      'TaskBot 消息点击 HTML / SVG / Mermaid / Draw.io / MD / 图片 / 二进制分别路由',
      (tester) async {
        final gw = await tester.runAsync(_ThreeSurfaceTestGateway.start);
        addTearDown(() => tester.runAsync(gw!.close));
        const api = GatewayApi(requestTimeout: Duration(seconds: 2));
        ChatImageSourceModel? openedImage;
        String? savedName;

        Future<void> pumpMessage(String markdown) async {
          await tester.pumpWidget(
            MaterialApp(
              home: Scaffold(
                body: MarkdownMessageContent(
                  text: markdown,
                  foregroundColor: Colors.black,
                  codeBackgroundColor: Colors.grey.shade200,
                  quoteAccentColor: Colors.blue,
                  gatewayConfig: gw!.config,
                  taskBotId: 'analyst-1',
                  gatewayApi: api,
                  allowHtmlPreview: true,
                  htmlWebViewBuilder: (_, html) => Text('HTML:$html'),
                  drawioWebViewBuilder: (_, bundle, xml) =>
                      Text('DRAWIO:${xml.contains('<mxfile')}'),
                  imagePreviewOpener: (src) async {
                    openedImage = src;
                  },
                  fileSaver: (name, _) async {
                    savedName = name;
                    return true;
                  },
                ),
              ),
            ),
          );
        }

        for (final item in {
          'secrets.json': '403',
          'missing.html': '404',
        }.entries) {
          await pumpMessage('[受限](${item.key})');
          await tester.tap(find.text('受限'));
          await _waitForFinder(tester, find.textContaining(item.value));
          expect(find.textContaining(item.value), findsWidgets);
          expect(gw!.lastDownloadedPath, isNull);
          await tester.pump(const Duration(seconds: 4));
          await tester.pumpAndSettle();
        }
        gw!.files['large.html'] = gw.files['reports/demo.html']!;
        await pumpMessage('[大文件](large.html)');
        await tester.tap(find.text('大文件'));
        for (var i = 0; i < 80 && savedName == null; i++) {
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 15)),
          );
          await tester.pump();
        }
        expect(savedName, 'large.html');
        expect(gw.lastFetchedPath, isNull);
        savedName = null;
        await tester.pumpAndSettle();
        await tester.pump(const Duration(seconds: 4));
        // 1. HTML
        await pumpMessage('[demo.html](file:///data/workspace/reports/demo.html)');
        await tester.tap(find.text('demo.html'));
        await _waitForFinder(tester, find.byType(BotGroupHtmlPreviewScreen));
        expect(gw.lastResolvedBotId, 'analyst-1');
        expect(find.byType(BotGroupHtmlPreviewScreen), findsOneWidget);
        expect(find.textContaining('HTML:<!doctype html>'), findsOneWidget);
        await tester.pageBack();
        await tester.pumpAndSettle();

        // 2. SVG
        await pumpMessage('[arch.svg](charts/arch.svg)');
        await tester.tap(find.text('arch.svg'));
        await _waitForFinder(tester, find.byType(SvgPreviewScreen));
        expect(find.byType(SvgPreviewScreen), findsOneWidget);
        expect(find.byType(SvgPicture), findsOneWidget);
        await tester.pageBack();
        await tester.pumpAndSettle();

        // 3. Mermaid
        await pumpMessage('[flow.mmd](diagrams/flow.mmd)');
        await tester.tap(find.text('flow.mmd'));
        await _waitForFinder(tester, find.byType(MermaidPreviewScreen));
        expect(find.byType(MermaidPreviewScreen), findsOneWidget);
        expect(find.byType(SvgPicture), findsOneWidget);
        await tester.pageBack();
        await tester.pumpAndSettle();

        // 4. Draw.io（含真实拉取 bundle 并走 ETag 缓存复用）
        await pumpMessage('[sys.drawio.xml](diagrams/sys.drawio.xml)');
        await tester.tap(find.text('sys.drawio.xml'));
        await _waitForFinder(tester, find.text('DRAWIO:true'));
        expect(find.byType(DrawioPreviewScreen), findsOneWidget);
        expect(find.text('DRAWIO:true'), findsOneWidget);
        expect(gw.bundleFetchCount, 1);
        await tester.pageBack();
        await tester.pumpAndSettle();

        // 5. Markdown（主线统一由 WorkspaceTextFileViewerScreen 承载渲染预览与源码切换）
        await pumpMessage('[guide.md](docs/guide.md)');
        await tester.tap(find.text('guide.md'));
        await _waitForFinder(tester, find.byType(WorkspaceTextFileViewerScreen));
        expect(find.byType(WorkspaceTextFileViewerScreen), findsOneWidget);
        expect(find.text('Body text.'), findsOneWidget);
        await tester.pageBack();
        await tester.pumpAndSettle();

        // 6. Image
        await pumpMessage('请查看 [photo.png](assets/photo.png)');
        await tester.tap(find.text('photo.png'));
        for (var i = 0; i < 40 && openedImage == null; i++) {
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 15)),
          );
          await tester.pump();
        }
        expect(openedImage, isNotNull);
        expect(
          openedImage!.uri?.path,
          '/taskbots/analyst-1/workspace-files/download',
        );

        // 7. Binary fallback download
        await pumpMessage('[archive.pdf](dist/archive.pdf)');
        await tester.tap(find.text('archive.pdf'));
        for (var i = 0; i < 60 && savedName == null; i++) {
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 15)),
          );
          await tester.pump();
        }
        expect(gw.lastDownloadedPath, 'dist/archive.pdf');
        expect(savedName, 'archive.pdf');

        await tester.pumpWidget(const SizedBox());
        await tester.pump(const Duration(seconds: 4));
      },
    );

    testWidgets('Session 消息点击 SVG / Mermaid / Markdown 链接直接进入对应原生预览', (
      tester,
    ) async {
      final gw = await tester.runAsync(_ThreeSurfaceTestGateway.start);
      addTearDown(() => tester.runAsync(gw!.close));
      const api = GatewayApi(requestTimeout: Duration(seconds: 2));
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: MarkdownMessageContent(
              text:
                  '[图表](charts/arch.svg)\n\n[流程](diagrams/flow.mmd)\n\n[文档](docs/guide.md)\n\n[源码](src/app.dart)',
              foregroundColor: Colors.black,
              codeBackgroundColor: Colors.grey.shade200,
              quoteAccentColor: Colors.blue,
              gatewayConfig: gw!.config,
              sessionId: 'sess-1',
              gatewayApi: api,
              allowHtmlPreview: true,
            ),
          ),
        ),
      );

      await tester.tap(find.text('图表'));
      await _waitForFinder(tester, find.byType(SvgPreviewScreen));
      expect(gw.lastSessionId, 'sess-1');
      expect(find.byType(SvgPreviewScreen), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();

      await tester.tap(find.text('流程'));
      await _waitForFinder(tester, find.byType(MermaidPreviewScreen));
      expect(find.byType(MermaidPreviewScreen), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();

      await tester.tap(find.text('文档'));
      await _waitForFinder(tester, find.byType(WorkspaceTextFileViewerScreen));
      expect(find.byType(WorkspaceTextFileViewerScreen), findsOneWidget);
      expect(find.text('Body text.'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();

      await tester.tap(find.text('源码'));
      await _waitForFinder(tester, find.byType(WorkspaceTextFileViewerScreen));
      expect(find.byType(WorkspaceTextFileViewerScreen), findsOneWidget);

      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 4));
    });

    testWidgets('BotGroup 消息点击 SVG / Mermaid / Draw.io 链接直接进入对应原生预览', (
      tester,
    ) async {
      final gw = await tester.runAsync(_ThreeSurfaceTestGateway.start);
      addTearDown(() => tester.runAsync(gw!.close));
      const api = GatewayApi(requestTimeout: Duration(seconds: 2));
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: MarkdownMessageContent(
              text:
                  '[群SVG](charts/arch.svg)\n\n[群Mermaid](diagrams/flow.mmd)\n\n[群Drawio](diagrams/sys.drawio.xml)',
              foregroundColor: Colors.black,
              codeBackgroundColor: Colors.grey.shade200,
              quoteAccentColor: Colors.blue,
              gatewayConfig: gw!.config,
              botGroupId: 'bug',
              gatewayApi: api,
              allowHtmlPreview: true,
              drawioWebViewBuilder: (_, bundle, xml) =>
                  Text('BG_DRAWIO:${xml.contains('<mxfile')}'),
            ),
          ),
        ),
      );

      await tester.tap(find.text('群SVG'));
      await _waitForFinder(tester, find.byType(SvgPreviewScreen));
      expect(find.byType(SvgPreviewScreen), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();

      await tester.tap(find.text('群Mermaid'));
      await _waitForFinder(tester, find.byType(MermaidPreviewScreen));
      expect(find.byType(MermaidPreviewScreen), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();

      await tester.tap(find.text('群Drawio'));
      await _waitForFinder(tester, find.text('BG_DRAWIO:true'));
      expect(find.byType(DrawioPreviewScreen), findsOneWidget);

      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 4));
    });

    test('buildDrawioHostShellHtml 封装离线沙箱 iframe 与 Base64 载荷', () {
      const bundle = '<!doctype html><html><body>drawio-bundle</body></html>';
      const xml = '<mxfile><diagram>demo</diagram></mxfile>';
      final shell = buildDrawioHostShellHtml(
        bundleHtml: bundle,
        diagramContent: xml,
        fileName: 'arch.drawio.xml',
        extension: '.drawio.xml',
        theme: 'dark',
        paperMode: 'dark',
      );
      expect(shell, contains('sandbox="allow-scripts"'));
      expect(shell, contains('rcodex-file-viewer/v1'));
      expect(shell, contains(base64Encode(utf8.encode(bundle))));
      expect(shell, contains(base64Encode(utf8.encode(xml))));
    });
  });

  group('HTML / SVG / Mermaid / Draw.io 围栏触发与预算边界单测', () {
    test('HTML/HTM 片段与预算边界判定', () {
      expect(
        isPreviewableHtmlFence('htm', '<div class="card"><h2>OK</h2></div>'),
        isTrue,
      );
      expect(isPreviewableHtmlFence('html', 'plain text only'), isFalse);
      expect(
        isPreviewableHtmlFence('html', '<div>${'a' * (5 * 1024 * 1024)}</div>'),
        isFalse,
      );
      final wrapped = wrapHtmlFragmentForPreview('<p>Hello</p>', dark: true);
      expect(wrapped, contains('<!doctype html>'));
      expect(wrapped, contains('color-scheme:dark'));
      expect(wrapped, contains('<p>Hello</p>'));
    });

    test('SVG 与 Draw.io 围栏互斥及预算边界判定', () {
      const validSvg =
          '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
      const drawioXml = '<mxfile><diagram>x</diagram></mxfile>';
      const drawioSvg =
          '<svg content="&lt;mxfile&gt;&lt;/mxfile&gt;"><g/></svg>';

      expect(isPreviewableSvgFence('svg', validSvg), isTrue);
      expect(isPreviewableSvgFence('xml', validSvg), isTrue);
      expect(isPreviewableSvgFence('svg', drawioSvg), isFalse);
      expect(isPreviewableDrawioFence('svg', drawioSvg), isTrue);
      expect(isPreviewableDrawioFence('drawio', drawioXml), isTrue);
      expect(isPreviewableDrawioFence('xml', drawioXml), isTrue);
      expect(
        isPreviewableSvgFence('svg', '<svg>${'x' * (520 * 1024)}</svg>'),
        isFalse,
      );
    });

    test('Mermaid 离线渲染覆盖多图种与超限防护', () {
      final flow = renderMermaidToSvg(
        'flowchart TD\n  A[请求] -->|校验| B{通过?}\n  B -->|是| C((成功))\n  B -->|否| A',
        dark: true,
      );
      expect(flow.supported, isTrue);
      expect(flow.svg, contains('<svg'));
      expect(flow.svg, contains('请求'));

      final seq = renderMermaidToSvg(
        'sequenceDiagram\n  participant U as 用户\n  U->>GW: 发送\n  GW-->>U: 回执',
      );
      expect(seq.supported, isTrue);
      expect(seq.svg, contains('发送'));

      final pie = renderMermaidToSvg(
        'pie title 占比\n  "成功" : 80\n  "失败" : 20',
      );
      expect(pie.supported, isTrue);
      expect(pie.svg, contains('80.0%'));

      final state = renderMermaidToSvg(
        'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running : start',
      );
      expect(state.supported, isTrue);

      final cls = renderMermaidToSvg(
        'classDiagram\n  class Service {\n    +run()\n  }\n  Service --> Repo',
      );
      expect(cls.supported, isTrue);

      final unsupported = renderMermaidToSvg('unknownDiagram\n  foo -> bar');
      expect(unsupported.supported, isFalse);

      final huge = renderMermaidToSvg(
        'flowchart TD\n${List.generate(1600, (i) => '  N$i --> N${i + 1}').join('\n')}',
      );
      expect(huge.supported, isFalse);
    });

    testWidgets('闭合 HTM / SVG / Mermaid / Draw.io 围栏触发对应预览组件，未闭合保持代码块', (
      tester,
    ) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: MarkdownMessageContent(
                text: '''
```htm
<section><h3>卡片标题</h3></section>
```

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 30"><rect width="60" height="30"/></svg>
```

```mermaid
flowchart LR
  Start --> End
```

```drawio
<mxfile><diagram id="d1" name="架构">x</diagram></mxfile>
```
''',
                foregroundColor: Colors.black,
                codeBackgroundColor: Colors.grey.shade200,
                quoteAccentColor: Colors.blue,
                allowHtmlPreview: true,
                htmlWebViewBuilder: (_, html) => Text('HTML_FRAG:$html'),
                drawioBundleFetcher: () async => '<html>bundle</html>',
              ),
            ),
          ),
        ),
      );

      expect(find.byTooltip('网页预览'), findsOneWidget);
      expect(find.byTooltip('图表预览'), findsOneWidget);
      expect(find.byType(ReplyDiagramBlock), findsNWidgets(2));
      expect(find.byType(SvgPicture), findsNWidgets(2));

      await tester.tap(find.byTooltip('网页预览'));
      await tester.pumpAndSettle();
      expect(find.byType(BotGroupHtmlPreviewScreen), findsOneWidget);
      expect(find.textContaining('<h3>卡片标题</h3>'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();

      // 未闭合 SVG 围栏不得触发内联图预览
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: MarkdownMessageContent(
              text: '```svg\n<svg viewBox="0 0 10 10"></svg>',
              foregroundColor: Colors.black,
              codeBackgroundColor: Colors.grey.shade200,
              quoteAccentColor: Colors.blue,
            ),
          ),
        ),
      );
      expect(find.byType(ReplyDiagramBlock), findsNothing);
    });
  });

  group('LaTeX 行内/块级与货币防误判单测', () {
    test('parseLatexMath 解析分数、根式、上下标、希腊字母与矩阵', () {
      final frac = parseLatexMath(r'\frac{a_1^2 + \sqrt{b}}{\mathbb{R}}');
      expect(frac, isA<LatexFractionNode>());

      final mat = parseLatexMath(
        r'\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}',
      );
      expect(mat, isA<LatexMatrixNode>());
      expect((mat as LatexMatrixNode).rows.length, 2);
      expect(mat.leftDelimiter, '(');
    });

    testWidgets('行内/块级 LaTeX 正常渲染并隔离星号下划线，货币金额不被误判', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: MarkdownMessageContent(
                text: r'''
行内公式 $a_1 * b_2 + \frac{1}{2}$ 测试，以及 `code $x^2$` 原样保留。

价格是 $5 到 $10，区间 $50-$100，($20)+($30)，花费$50，节省$30，以及转义 \$x\$ 都不是公式。

$$
E = mc^2 + \sum_{i=1}^{n} x_i
$$

```latex
\sqrt{x^2 + y^2}
```
''',
                foregroundColor: Colors.black,
                codeBackgroundColor: Colors.grey.shade200,
                quoteAccentColor: Colors.blue,
              ),
            ),
          ),
        ),
      );

      // 1 个行内公式 + 2 个块级公式卡片（各含 1 个 LatexMathView）
      expect(find.byType(LatexMathBlockCard), findsNWidgets(2));
      expect(find.byType(LatexMathView), findsNWidgets(3));

      // 货币文本必须原样保留在普通文本中
      expect(find.textContaining(r'价格是 $5 到 $10'), findsOneWidget);
      expect(find.textContaining(r'区间 $50-$100'), findsOneWidget);
      expect(find.textContaining(r'code $x^2$'), findsOneWidget);
      expect(find.textContaining(r'花费$50，节省$30'), findsOneWidget);
    });

    testWidgets('流式未闭合的块级数学分隔符不吞噬后续正文', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: MarkdownMessageContent(
              text: r'$$' '\n' r'\frac{1}{2}' '\n\n普通后续段落',
              foregroundColor: Colors.black,
              codeBackgroundColor: Colors.grey.shade200,
              quoteAccentColor: Colors.blue,
            ),
          ),
        ),
      );

      expect(find.byType(LatexMathBlockCard), findsNothing);
      expect(find.textContaining('普通后续段落'), findsOneWidget);
    });
  });
}
