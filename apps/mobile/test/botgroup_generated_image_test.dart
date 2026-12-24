import 'package:remote_vibecoding_mobile/widgets/inline_image_gallery.dart';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/chat_image.dart';
import 'package:remote_vibecoding_mobile/services/chat_image_loader.dart';
import 'package:remote_vibecoding_mobile/services/generated_image_cache_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_image_preview.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_workflow_cards.dart';

void main() {
  final config = AuthConfig(
    baseUrl: 'http://localhost:9876',
    username: 'test',
    token: 'test',
  );
  final bytes = [1, 2, 3];
  final hash = sha256.convert(bytes);
  final path = '.rcodex/generated-images/s-1/$hash.png';
  ChatImageSourceModel? source(String? id, String file) =>
      ChatImageSourceModel.groupGenerated(
        source: file,
        sessionId: id,
        groupId: 'group',
        config: config,
      );

  test('缺少消息会话、目录不匹配和路径越界均不构造图片请求', () {
    expect(source(null, path), isNull);
    expect(source('s-2', path), isNull);
    for (final invalid in [
      '../$path',
      '/$path',
      '$path?x',
      'file:///$path',
      path.replaceFirst('$hash', '../x'),
    ]) {
      expect(source('s-1', invalid), isNull);
    }
  });

  test('历史采集文件名不参与内容校验，切换群后重新请求', () async {
    final oldPath = path.replaceFirst(
      '$hash.png',
      'run-1-frame.05-0123456789.jpeg',
    );
    final old = source('s-1', oldPath)!;
    expect(old.sha256, isNull);
    expect(old.mimeType, 'image/jpeg');
    expect(source('s-2', oldPath), isNull);
    expect(source('s-1', oldPath.replaceFirst('0123456789', '123')), isNull);
    final dir = await Directory.systemTemp.createTemp('group-image');
    addTearDown(() => dir.delete(recursive: true));
    final cache = GeneratedImageCacheService(
      rootDirectoryProvider: () async => dir,
    );
    var calls = 0;
    await http.runWithClient(
      () async {
        expect(await resolveChatImage(old, cache), isNotNull);
        final other = ChatImageSourceModel.groupGenerated(
          source: oldPath,
          sessionId: 's-1',
          groupId: 'other',
          config: config,
        )!;
        expect(await resolveChatImage(other, cache), isNotNull);
        expect(calls, 2);
      },
      () => MockClient((req) async {
        calls++;
        expect(req.url.queryParameters['path'], oldPath);
        return http.Response.bytes(bytes, 200);
      }),
    );
  });

  test('历史会话 404 后回查同群工作区，403 不回退，错误内容不缓存', () async {
    final dir = await Directory.systemTemp.createTemp('group-image');
    addTearDown(() => dir.delete(recursive: true));
    final cache = GeneratedImageCacheService(
      rootDirectoryProvider: () async => dir,
    );
    final image = source('s-1', path)!;
    var status = 403;
    var requests = 0;
    var damaged = true;
    await http.runWithClient(
      () async {
        expect(await resolveChatImage(image, cache), isNull);
        expect(requests, 1);
        status = 404;
        expect(await resolveChatImage(image, cache), isNull);
        damaged = false;
        expect(await resolveChatImage(image, cache), isNotNull);
        expect(await resolveChatImage(image, cache), isNotNull);
        expect(requests, 5);
      },
      () => MockClient((req) async {
        requests++;
        expect(req.headers['Authorization'], 'Bearer test');
        expect(req.url.queryParameters['path'], path);
        if (req.url.path == '/botgroups/group/sessions/s-1/images') {
          return http.Response('', status);
        }
        expect(req.url.path, '/botgroups/group/files/download');
        expect(req.url.queryParameters['scope'], 'workspace');
        return http.Response.bytes(damaged ? [4, 5] : bytes, 200);
      }),
    );
  });

  testWidgets('群进度及终答绑定本条会话，外链保留，跨会话图片不加载', (tester) async {
    for (final kind in ['bot_progress', 'chat']) {
      final msg = BotGroupMessageModel.fromJson({
        'seq': 41,
        'groupId': 'group',
        'senderType': 'bot',
        'senderName': '助手',
        'kind': kind,
        'meta': {'sessionId': 's-1'},
        'content':
            '![生成图片 1]($path)\n\n![外链](https://example.org/a.png)\n\n![其他会话](${path.replaceFirst("s-1", "s-2")})',
      });
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: SingleChildScrollView(
              child: BotGroupMessageCard(message: msg, gatewayConfig: config),
            ),
          ),
        ),
      );
      final previews = tester
          .widgetList<ChatImagePreview>(find.byType(ChatImagePreview))
          .toList();
      expect(previews, hasLength(1));
      final gallery = tester
          .widgetList<InlineGallery>(find.byType(InlineGallery))
          .toList();
      expect(gallery, hasLength(2));
      expect(gallery.first.loader.session, 's-1');
      expect(gallery.first.loader.group, 'group');
      expect(gallery.first.items, [path]);

      expect(previews.last.source.uri?.host, 'example.org');
      expect(previews.last.source.headers, isEmpty);
      await tester.pumpAndSettle();
      expect(find.text('图片不可用'), findsOneWidget);
    }
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds: 31));
  });
}
