import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_webhook_sheet.dart';

void main() {
  final previousOverrides = HttpOverrides.current;
  setUpAll(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    HttpOverrides.global = null;
  });
  tearDownAll(() => HttpOverrides.global = previousOverrides);

  testWidgets('测试回调使用当前 URL，清空或输入无效地址时不会发送', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(800, 1200);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final requests = <Object?>[];
    final routes = <String>[];
    final server = (await tester.runAsync(() async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      server.listen((request) async {
        routes.add('${request.method} ${request.uri.path}');
        final response = switch (request.uri.path) {
          '/taskbots/bot' => {
            'bot': {
              'id': 'bot',
              'webhook': {'url': 'https://old.example/hooks'},
            },
          },
          '/taskbots/bot/webhook/test' => {'ok': true},
          _ => throw StateError('Unexpected request: ${request.uri}'),
        };
        if (request.method == 'POST') {
          requests.add(jsonDecode(await utf8.decoder.bind(request).join()));
        }
        request.response.headers.contentType = ContentType.json;
        request.response.headers.set(HttpHeaders.connectionHeader, 'close');
        request.response.write(jsonEncode(response));
        await request.response.close();
      });
      return server;
    }))!;
    addTearDown(() => tester.runAsync(() => server.close(force: true)));

    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      username: 'test',
      token: 'test',
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => showTaskBotWebhookSheet(
                context,
                config: config,
                botId: 'bot',
                api: const GatewayApi(),
              ),
              child: const Text('Open'),
            ),
          ),
        ),
      ),
    );

    Future<void> waitFor(Finder finder) async {
      for (var i = 0; i < 60 && finder.evaluate().isEmpty; i++) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 20)),
        );
        await tester.pump(const Duration(milliseconds: 16));
      }
      expect(finder, findsOneWidget);
    }

    await tester.runAsync(() async {
      await tester.tap(find.text('Open'));
      await tester.pump();
    });
    final url = find.widgetWithText(TextField, '回调地址');
    await waitFor(url);
    await tester.pumpAndSettle();

    final button = find.widgetWithText(OutlinedButton, '测试回调');
    Future<void> edit(String value) async {
      await tester.ensureVisible(url);
      await tester.enterText(url, value);
      tester.testTextInput.hide();
      await tester.pumpAndSettle();
      await tester.ensureVisible(button);
    }

    await edit('');
    expect(tester.widget<OutlinedButton>(button).onPressed, isNull);
    await edit('invalid-url');
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(find.text('请输入有效的 HTTP 或 HTTPS 回调地址。'), findsOneWidget);
    expect(requests, isEmpty);

    await edit(' https://new.example/hooks ');
    await tester.runAsync(() => tester.tap(button));
    await waitFor(find.text('回调发送成功', skipOffstage: false));
    expect(requests, [
      {'url': 'https://new.example/hooks'},
    ]);
    expect(routes, ['GET /taskbots/bot', 'POST /taskbots/bot/webhook/test']);
  });
}
