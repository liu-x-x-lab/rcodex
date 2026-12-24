import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/services/attachment_file_cache_service.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/chat_image.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/models/session_attachment.dart';
import 'package:remote_vibecoding_mobile/models/session_file_link.dart';
import 'package:remote_vibecoding_mobile/screens/workspace_text_file_viewer_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_service.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_workflow_cards.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_image_preview.dart';
import 'package:remote_vibecoding_mobile/widgets/pending_image_strip.dart';
import 'package:remote_vibecoding_mobile/widgets/session_input_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/changed_files_card.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_attachment_cards.dart';

final png = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
);
Widget app(Widget child) => MaterialApp(
  theme: ThemeData.dark(),
  home: Scaffold(
    body: Center(child: SizedBox(width: 320, child: child)),
  ),
);
final tapTarget = find.byKey(const ValueKey('chat-image-preview'));
Future<void> settle(WidgetTester tester) async {
  await tester.pumpAndSettle();
  final context = tester.element(find.byType(Scaffold).last);
  await tester.runAsync(
    () => Future.wait([
      for (final image in tester.widgetList<Image>(find.byType(Image)))
        precacheImage(image.image, context, onError: (_, _) {}),
    ]),
  );
  await tester.pumpAndSettle();
}

// Widget 测试使用虚拟时钟，显式模拟未命中，避免等待真实磁盘。
class _CacheMiss extends AttachmentFileCacheService {
  final keys = <AttachmentFileCacheKey>[];
  @override
  Future<File?> find(AttachmentFileCacheKey key) async {
    keys.add(key);
    return null;
  }
}

class _Downloads extends SessionFileDownloadService {
  final names = <String>[];
  @override
  Future<DownloadedSessionFile> download({
    required Uri uri,
    required Map<String, String> headers,
    required String fileName,
    required String Function(http.Response) errorMessage,
    SessionFileDownloadCancellation? cancellation,
    void Function(int, int?)? onProgress,
  }) async {
    names.add(fileName);
    throw SessionFileDownloadCancelled();
  }
}

class _Environment extends GatewayApiEnvironment {
  @override
  final _Downloads fileDownloads = _Downloads();
}

class _AttachmentApi extends GatewayApi {
  final _env = _Environment();
  @override
  _Environment get environment => _env;

  final reads = <String>[];
  @override
  Future<RemoteDocumentModel> fetchTaskBotAttachmentText(
    AuthConfig config, {
    required String botId,
    required String attachmentId,
    required String fileName,
    required int maxBytes,
  }) async {
    reads.add(fileName);
    if (fileName == 'bad.txt') {
      throw const SessionFilePreviewUnavailableException('binary');
    }
    return RemoteDocumentModel(
      title: fileName,
      markdown: fileName.endsWith('.md') ? '# Hello' : '<html>Hi</html>',
      sourceUrl: '',
    );
  }
}

void main() {
  testWidgets('内联及筛选结果点击打开，独立复制不触发预览', (t) async {
    String? copied;
    final messenger = t.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        copied = (call.arguments as Map)['text'] as String;
      }
      return null;
    });
    addTearDown(
      () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
    );
    final opened = <String>[];
    for (final count in [1, 8]) {
      await t.pumpWidget(
        app(
          ChangedFilesCard(
            key: ValueKey(count),
            files: List.generate(count, (i) => 'src/f$i.md'),
            onOpenFile: (_, path) => opened.add(path),
          ),
        ),
      );
      await t.tap(find.text('改动文件'));
      await t.pumpAndSettle();
      if (count > 5) {
        await t.enterText(find.byType(TextField), 'f0');
        await t.pumpAndSettle();
      }
      opened.clear();
      copied = null;
      await t.tap(find.byTooltip('复制路径'));
      await t.pump();
      await t.pump(const Duration(milliseconds: 200));
      expect(copied, 'src/f0.md');
      expect(opened, isEmpty);
      expect(find.byIcon(Icons.check_rounded), findsOneWidget);
      await t.tap(find.byIcon(Icons.chevron_right_rounded));
      expect(opened, ['src/f0.md']);
      await t.pumpWidget(const SizedBox());
      await t.pump(const Duration(seconds: 3));
    }
  });
  testWidgets('HTML 和 Markdown 附件可预览并保留下载，超限与二进制只下载', (t) async {
    final api = _AttachmentApi();
    final cache = _CacheMiss();
    SessionAttachmentModel file(String name, int size) =>
        SessionAttachmentModel(
          id: name,
          originalName: name,
          mimeType: 'application/octet-stream',
          size: size,
          kind: 'file',
          relativePath: name,
          absolutePath: '',
        );
    await t.pumpWidget(
      AppScope(
        dependencies: AppDependencies(attachmentFileCache: cache),
        child: app(
          TaskBotMessageAttachments(
            botId: 'bot',
            alignEnd: true,
            gatewayApi: api,
            gatewayConfig: const AuthConfig(
              baseUrl: 'https://example.org',
              username: 'user',
              token: 'token',
            ),
            attachments: [
              file('a.html', 0),
              file('b.md', 30),
              file('c.svg', 5242881),
              file('d.zip', 1),
              file('e.txt', 10485761),
              file('bad.txt', 0),
            ],
            htmlWebViewBuilder: (_, html) => Text('HTML:$html'),
          ),
        ),
      ),
    );
    expect(find.byTooltip('下载'), findsNWidgets(3));
    expect(find.textContaining('下载保存'), findsNWidgets(3));
    await t.tap(find.text('a.html'));
    await t.pumpAndSettle();
    expect(find.text('HTML:<html>Hi</html>'), findsOneWidget);
    await t.pageBack();
    await t.pumpAndSettle();
    await t.tap(find.text('b.md'));
    await t.pumpAndSettle();
    expect(find.byType(WorkspaceTextFileViewerScreen), findsOneWidget);
    await t.pageBack();
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('下载').first);
    await t.pumpAndSettle();
    for (final name in ['c.svg', 'd.zip', 'e.txt', 'bad.txt']) {
      await t.tap(find.text(name));
      await t.pumpAndSettle();
    }
    expect(api.reads, ['a.html', 'b.md', 'bad.txt']);
    expect(
      cache.keys.map((k) => k.attachmentId),
      api.environment.fileDownloads.names,
    );
    expect(
      cache.keys.every(
        (k) => k.scope == AttachmentCacheScope.taskbot && k.targetId == 'bot',
      ),
      isTrue,
    );
    expect(api.environment.fileDownloads.names, [
      'a.html',
      'c.svg',
      'd.zip',
      'e.txt',
      'bad.txt',
    ]);
  });

  testWidgets('零改动隐藏，五条原位展开，长列表懒加载并支持清空筛选', (t) async {
    Future<void> mount(int count) => t.pumpWidget(
      app(
        ChangedFilesCard(
          key: ValueKey(count),
          files: List.generate(count, (i) => 'src/feature/file$i.dart'),
        ),
      ),
    );
    await mount(0);
    expect(find.text('改动文件'), findsNothing);
    await mount(5);
    await t.tap(find.text('改动文件'));
    await t.pumpAndSettle();
    expect(find.byIcon(Icons.copy_rounded), findsNWidgets(5));
    await mount(200);
    await t.tap(find.text('改动文件'));
    await t.pumpAndSettle();
    expect(find.byIcon(Icons.copy_rounded).evaluate().length, lessThan(30));
    await t.enterText(find.byType(TextField), 'FILE199');
    await t.pump();
    expect(find.byIcon(Icons.copy_rounded), findsOneWidget);
    await t.enterText(find.byType(TextField), 'missing');
    await t.pump();
    expect(find.text('没有匹配的文件'), findsOneWidget);
    await t.tap(find.byTooltip('清空筛选'));
    await t.pumpAndSettle();
    expect(find.text('改动文件 · 200'), findsOneWidget);
  });
  testWidgets('四图田字格点击第3张进入画廊，双击放大时不下滑关闭', (t) async {
    final sources = List.generate(
      4,
      (i) => ChatImageSourceModel(
        originalSource: '$i.png',
        displayLabel: '$i',
        uri: null,
        bytes: png,
      ),
    );
    for (final n in [2, 3, 5, 4]) {
      await t.pumpWidget(
        app(
          ChatImageGrid(
            sources: List.generate(n, (i) => sources[i % 4]),
            alignEnd: true,
          ),
        ),
      );
      await settle(t);
      expect(tapTarget, findsNWidgets(n));
      expect(
        t
            .getTopRight(
              tapTarget.at(
                n == 4
                    ? 1
                    : n == 5
                    ? 2
                    : n - 1,
              ),
            )
            .dx,
        closeTo(560, 0.1),
      );
    }
    expect(t.getTopLeft(tapTarget.at(2)).dx, t.getTopLeft(tapTarget.first).dx);
    await t.tap(tapTarget.at(2));
    await settle(t);
    expect(find.text('3 / 4'), findsOneWidget);
    final view = find.byType(InteractiveViewer).hitTestable().first;
    Future<void> twice() async {
      await t.tap(view);
      await t.pump(const Duration(milliseconds: 80));
      await t.tap(view);
      await t.pumpAndSettle();
    }

    await twice();
    expect(
      t
          .widget<InteractiveViewer>(view)
          .transformationController!
          .value
          .getMaxScaleOnAxis(),
      closeTo(2.5, 0.01),
    );
    await t.drag(view, const Offset(0, 150));
    await t.pumpAndSettle();
    expect(find.byType(ChatImageViewerScreen), findsOneWidget);
    await twice();
    await t.tap(view);
    await t.pump(const Duration(milliseconds: 400));
    await t.pumpAndSettle();
    expect(find.byType(AppBar), findsNothing);
    await t.drag(view, const Offset(0, 150));
    await t.pumpAndSettle();
    expect(find.byType(ChatImageViewerScreen), findsNothing);
  });
  testWidgets('常规图完整显示，长图顶部对齐，宽图有提示', (t) async {
    for (final (w, h) in [(90, 120), (40, 200), (300, 60)]) {
      final bytes = await t.runAsync(() async {
        final recorder = ui.PictureRecorder();
        ui.Canvas(recorder).drawColor(Colors.red, BlendMode.src);
        final picture = recorder.endRecording();
        final image = await picture.toImage(w, h);
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        image.dispose();
        picture.dispose();
        return data!.buffer.asUint8List();
      });
      await t.pumpWidget(
        app(
          ChatImagePreview(
            source: ChatImageSourceModel(
              originalSource: '$w.png',
              displayLabel: '$w',
              uri: null,
              bytes: bytes,
            ),
          ),
        ),
      );
      await settle(t);
      final image = t.widget<Image>(find.byType(Image));
      if (w == 90) {
        expect(image.fit, BoxFit.contain);
        expect(t.getSize(tapTarget).aspectRatio, closeTo(.75, .01));
      }
      if (w == 40) {
        expect(image.alignment, Alignment.topCenter);
        expect(t.getSize(tapTarget), const Size(148, 260));
        expect(find.text('长图'), findsOneWidget);
      }
      if (w == 300) expect(find.text('宽图'), findsOneWidget);
    }
  });
  testWidgets('群附件缺少消息群号时沿用当前群', (t) async {
    final msg = BotGroupMessageModel.fromJson({
      'seq': 1,
      'senderType': 'user',
      'kind': 'chat',
      'attachments': [
        {'id': 'pic', 'kind': 'image', 'originalName': 'a.png'},
      ],
    });
    await t.pumpWidget(
      app(
        BotGroupMessageCard(
          message: msg,
          groupId: 'outer',
          gatewayConfig: AuthConfig(
            baseUrl: 'http://localhost:9876',
            username: 'test',
            token: 'test',
          ),
        ),
      ),
    );
    expect(
      t
          .widget<ChatImagePreview>(find.byType(ChatImagePreview))
          .source
          .uri
          ?.path,
      '/botgroups/outer/attachments/pic',
    );
    await t.pumpWidget(const SizedBox.shrink());
    await t.pump(const Duration(seconds: 31));
  });
  testWidgets('普通图片失败后点击原位重试', (t) async {
    var calls = 0;
    await http.runWithClient(
      () async {
        await t.pumpWidget(
          app(
            ChatImagePreview(
              source: ChatImageSourceModel(
                originalSource: 'retry-normal',
                displayLabel: 'png',
                uri: Uri.parse('https://example.org/retry-normal.png'),
              ),
            ),
          ),
        );
        for (var i = 0; i < 8; i++) {
          await t.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 10)),
          );
          await t.pump();
        }
        await t.pump();
        expect(t.widget<InkWell>(tapTarget).onTap, isNotNull);
        await t.tap(tapTarget);
        for (var i = 0; i < 8; i++) {
          await t.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 10)),
          );
          await t.pump();
        }
        expect(find.byType(ChatImageViewerScreen), findsNothing);
        expect(calls, 2);
      },
      () => MockClient((req) async {
        calls++;
        return http.Response('', 503);
      }),
    );
  });
  testWidgets('待发图片与移除互不误触，单图无页码', (t) async {
    final dir = await t.runAsync(
      () => Directory.current.createTemp('preview-test-'),
    );
    addTearDown(() async {
      await t.runAsync(() => dir!.delete(recursive: true));
    });
    final file = File('${dir!.path}/a.png');
    await t.runAsync(() => file.writeAsBytes(png));
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    var removed = 0;
    await t.pumpWidget(
      app(
        SessionInputBar(
          controller: controller,
          enabled: true,
          submitting: false,
          actionLabel: '发送',
          onSubmit: () {},
          pendingAttachments: [
            PendingSessionAttachmentModel(
              name: 'a.png',
              path: file.path,
              size: png.length,
            ),
          ],
          onRemoveAttachment: (_) => removed++,
        ),
      ),
    );
    for (var i = 0; i < 8; i++) {
      await t.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 15)),
      );
      await t.pump(const Duration(milliseconds: 80));
    }
    expect(t.getSize(find.byType(PendingImageTile)), const Size.square(52));
    await t.tap(find.byType(PendingImageTile));
    for (var i = 0; i < 8; i++) {
      await t.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 15)),
      );
      await t.pump(const Duration(milliseconds: 80));
    }
    expect(find.byType(ChatImageViewerScreen), findsOneWidget);
    expect(removed, 0);
    expect(find.text('1 / 1'), findsNothing);
    await t.pageBack();
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('移除附件'));
    await t.pump();
    expect(removed, 1);
  });
}
