import 'dart:convert';
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/inline_image_loader.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/shared/markdown/inline_media.dart';
import 'package:remote_vibecoding_mobile/widgets/inline_image_gallery.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Loader extends InlineImageLoader {
  _Loader()
    : super(
        const GatewayApi(),
        const AuthConfig(
          baseUrl: 'https://test.invalid',
          username: 'x',
          token: 'x',
        ),
        'ns',
        'group',
        null,
        null,
      );
  final widths = <int>[];
  int resolves = 0;
  @override
  Future<Map<String, dynamic>> resolve(String href, MediaJob job) async {
    resolves++;
    return {'size': 4194304, 'imageWidth': 720, 'imageHeight': 450};
  }

  @override
  Future<InlineBytes> read(
    Map<String, dynamic> file,
    String href,
    int width,
    MediaJob job,
  ) async {
    widths.add(width);
    return (
      bytes: base64Decode(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      ),
      thumb: width != 0,
      gif: true,
      size: 4194304,
      mime: 'image/png',
    );
  }
}

void main() {
  test('原位去重、句内底聚及保护代码与半截链接', () {
    expect(
      inlineMedia(
        '![图](a.jpg)\n[b](b.gif)\n对比 [A](./a.jpg) 和 [C](file:///x/c.png?size=2)',
      ),
      [
        ['a.jpg', 'b.gif'],
        '对比 [a.jpg](<./a.jpg>) 和 [c.png](<file:///x/c.png>)',
        ['file:///x/c.png'],
      ],
    );
    const s =
        '`[a](b.png)`\n~~~\n![a](b.jpg)\n~~~\n[a](a.svg) [a](https://a/b.png) [a](data:a.png) ![a](b.jpg';
    expect(inlineMedia(s), [s]);
    expect(
      inlineMedia(List.generate(14, (i) => '[图]($i.png)').join('\n')).first,
      hasLength(12),
    );
  });
  test('限四并发，离屏取消等待任务', () async {
    final jobs = List.generate(8, (_) => MediaJob());
    final gate = Completer<void>();
    var calls = 0;
    final requests = jobs
        .map(
          (j) => j
              .run(() async {
                calls++;
                await gate.future;
              })
              .catchError((Object e) {
                expect(e, isA<InlineImageFailure>());
              }),
        )
        .toList();
    expect(calls, 4);
    jobs.last.cancel();
    gate.complete();
    await Future.wait(requests);
    expect(calls, 7);
  });
  testWidgets('蜂窝关闭仅解析，原地加载缩略图，查看原图才读取原文件', (t) async {
    SharedPreferences.setMockInitialValues({});
    final deps = AppDependencies.live();
    final settings = deps.appearanceSettings;
    expect(await settings.loadAutoLoadImagesOnCellular(), isTrue);
    await settings.saveAutoLoadImagesOnCellular(false);
    expect(await settings.loadAutoLoadImagesOnCellular(), isFalse);
    const channel = MethodChannel('rcodex/network');
    final messenger = t.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (_) async => true);
    addTearDown(() async {
      messenger.setMockMethodCallHandler(channel, null);
      await settings.saveAutoLoadImagesOnCellular(true);
    });
    final loader = _Loader();
    await t.pumpWidget(
      AppScope(
        dependencies: deps,
        child: MaterialApp(
          home: Scaffold(
            body: InlineGallery(
              loader: loader,
              items: const ['a.gif'],
              openFile: (_) {},
            ),
          ),
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(loader.resolves, 1);
    expect(loader.widths, isEmpty);
    await t.tap(find.text('点击预览'));
    await t.pumpAndSettle();
    expect(loader.widths, [720]);
    await t.tap(find.text('GIF'));
    await t.pumpAndSettle();
    expect(loader.widths, [720]);
    await t.tap(find.textContaining('查看原图'));
    await t.pumpAndSettle();
    expect(loader.widths, [720, 0]);
    expect(find.text('已显示原图'), findsOneWidget);
  });
  testWidgets('320 宽宫格只加载四格', (t) async {
    t.view.physicalSize = const Size(320, 600);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final loader = _Loader();
    await t.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: InlineGallery(
            loader: loader,
            items: List.generate(6, (i) => '$i.jpg'),
            openFile: (_) {},
          ),
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(loader.widths, [360, 360, 360, 360]);
    expect(find.text('+2'), findsOneWidget);
  });
}
