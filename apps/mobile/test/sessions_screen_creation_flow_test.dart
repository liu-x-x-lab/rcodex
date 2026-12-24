import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/screens/sessions_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/widgets/session_conversation_pane.dart';

import 'support/composer_selection.dart';

Finder _key(String key) => find.byKey(ValueKey(key));
Future<void> _waitFor(WidgetTester tester, bool Function() ready) async {
  for (var i = 0; i < 100; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 15)),
    );
    await tester.pump(const Duration(milliseconds: 16));
    if (ready()) return;
  }
  expect(
    ready(),
    isTrue,
    reason: 'fixture flow did not reach the expected state',
  );
}

Future<void> _openDraft(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 500));
  await tester.tap(find.byTooltip('会话列表').first);
  await tester.pump(const Duration(milliseconds: 16));
  await tester.pump(const Duration(milliseconds: 400));
  await tester.tap(_key('session-drawer-create-session'));
  await _waitFor(
    tester,
    () => _key('session-create-prompt').evaluate().isNotEmpty,
  );
  await tester.pump(const Duration(milliseconds: 400));
}

void main() {
  testWidgets('真实新建入口发送才建会话，失败重试、草稿切换和前后台成功', (tester) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMessageHandler(
          'dev.flutter.pigeon.wakelock_plus_platform_interface.WakelockPlusApi.toggle',
          (_) async =>
              const StandardMessageCodec().encodeMessage(<Object?>[null]),
        );
    // 本文件使用仅监听 loopback 的 HTTP/WS fixture，验证真实 Screen/API 调用路径。
    final previousOverrides = HttpOverrides.current;
    HttpOverrides.global = null;
    final fixture = await tester.runAsync(_Fixture.start);
    Future<void> closeFixture() async {
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(milliseconds: 500));
      await tester.runAsync(fixture!.close);
      // HTTP/WS 的真实 I/O 与测试时钟交替排空，等待关闭握手并释放连接保活计时器。
      for (var i = 0; i < 3; i++) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 40)),
        );
        await tester.pump(const Duration(seconds: 11));
      }
      HttpOverrides.global = previousOverrides;
    }

    // testWidgets 会先检查遗留计时器，再执行 addTearDown；真实连接必须在测试体内释放。
    try {
      final namespace = GatewayNamespace(
        id: 'creation-fixture',
        name: 'Fixture',
        config: AuthConfig(
          baseUrl: fixture!.baseUrl,
          username: 'tester',
          token: 'fixture',
          connectionMode: GatewayConnectionMode.primaryOnly,
        ),
      );
      final storage = LocalStorageService();
      late StateSetter refresh;
      String? requestedId;
      var requestNumber = 0;
      await tester.pumpWidget(
        MaterialApp(
          home: StatefulBuilder(
            builder: (context, setState) {
              refresh = setState;
              return SessionsScreen(
                namespace: namespace,
                namespaceRepository: GatewayNamespaceRepository(
                  localStorageService: storage,
                ),
                storageService: storage,
                onNamespaceChanged: (_) {},
                requestedSessionId: requestedId,
                requestedSessionRequestId: requestNumber,
              );
            },
          ),
        ),
      );
      await _waitFor(
        tester,
        () =>
            _key('session-create-prompt').evaluate().isNotEmpty &&
            find.text('Fixture Provider').evaluate().isNotEmpty,
      );
      for (final size in const [Size(320,640), Size(760,780), Size(840,680), Size(390,844)]) {
        tester.view.physicalSize = size;
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));
        expect(tester.takeException(), isNull);
        expect(_key('session-create-prompt'), findsOneWidget);
      }
      final type = tester.getRect(_key('session-type-selector'));
      final controls = tester.getRect(_key('session-creation-controls'));
      final provider = tester.getRect(_key('session-provider-selector'));
      expect(type.center.dx, closeTo(controls.center.dx, 1));
      expect(type.bottom, lessThanOrEqualTo(controls.top));
      expect(provider.center.dy, closeTo(controls.center.dy, 1));
      final directory = tester.getRect(_key('session-create-workspace'));
      final runtime = tester.getRect(_key('session-creation-runtime-selector'));
      expect(directory.center.dy, closeTo(runtime.center.dy, 1));
      expect(directory.right, lessThanOrEqualTo(runtime.left));
      expect(
        directory.bottom,
        lessThan(tester.getRect(_key('session-create-prompt')).top),
      );
      expect(
        tester.widget(_key('session-provider-selector')),
        isA<TextButton>(),
      );
      expect(fixture.creations, isEmpty);
      expect(fixture.detailSubscriptions, isEmpty);
      final promptField = tester.widget<TextField>(
        _key('session-create-prompt'),
      );
      expect(promptField.minLines, 1);
      expect(promptField.maxLines, 8);
      expect(promptField.textInputAction, TextInputAction.newline);
      final emptyHeight = tester.getSize(_key('session-create-prompt')).height;
      await verifyComposerSelection(tester, _key('session-create-prompt'));
      await tester.enterText(_key('session-create-prompt'), '第一行\n第二行\n第三行');
      await tester.pump();
      expect(
        tester.getSize(_key('session-create-prompt')).height,
        greaterThan(emptyHeight),
      );
        // 换行后发送按钮应贴近底部，而非停在多行文本正中央。
        final promptRect = tester.getRect(_key('session-create-prompt'));
        final sendRect = tester.getRect(_key('session-create-send'));
        expect(sendRect.center.dy, greaterThan(promptRect.center.dy));
        expect((promptRect.bottom - sendRect.bottom).abs(), lessThanOrEqualTo(2));
      await tester.enterText(_key('session-create-prompt'), '');
      await tester.pump();
      await tester.tap(find.byTooltip('选择模型、速度和推理强度'));
      await _waitFor(
        tester,
        () => _key(
          'session-runtime-effort-stop-high',
        ).hitTestable().evaluate().isNotEmpty,
      );
      await tester.tap(_key('session-runtime-effort-stop-high'));
      await tester.pump();
      await tester.tapAt(const Offset(200, 100));
      await _waitFor(
        tester,
        () => _key('session-runtime-control-panel').evaluate().isEmpty,
      );
      expect(_key('session-runtime-control-panel'), findsNothing);
      const prompt = '  第一行\n    缩进和连续  空格  ';
      await tester.enterText(_key('session-create-prompt'), prompt);
      await tester.pump();
      expect(fixture.creations, isEmpty);
      await tester.tap(_key('session-create-send'));
      await _waitFor(
        tester,
        () => find.textContaining('fixture 创建失败').evaluate().isNotEmpty,
      );
      expect(
        tester
            .widget<TextField>(_key('session-create-prompt'))
            .controller!
            .text,
        prompt,
      );
      expect(fixture.creations.single['prompt'], prompt);
      expect(fixture.creations.single['model'], 'model-a');
      expect(fixture.creations.single['reasoningEffort'], 'high');

      fixture.sessions.add(_session('existing', '已有会话'));
      await tester.runAsync(() async {
        for (final socket in fixture.sockets) {
          socket.add(
            jsonEncode({
              'type': 'session-status',
              'sessionId': 'existing',
              'timestamp': '2026-10-29T01:00:00Z',
              'payload': {'session': fixture.sessions.last},
            }),
          );
        }
        await Future<void>.delayed(const Duration(milliseconds: 30));
      });
      await tester.pump();
      refresh(() {
        requestedId = 'existing';
        requestNumber++;
      });
      await _waitFor(
        tester,
        () => find.byType(SessionConversationPane).evaluate().isNotEmpty,
      );
      final hapticCalls = <String>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, (call) async {
            if (call.method == 'HapticFeedback.vibrate') {
              hapticCalls.add(call.arguments?.toString() ?? 'default');
            }
            return null;
          });
      addTearDown(
        () => TestDefaultBinaryMessengerBinding
            .instance
            .defaultBinaryMessenger
            .setMockMethodCallHandler(SystemChannels.platform, null),
      );
      await tester.tap(find.byTooltip('会话列表').first);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(hapticCalls, ['HapticFeedbackType.lightImpact']);
      // 重复同态回调不双震
      final hostScaffold = tester.widget<Scaffold>(find.byType(Scaffold).first);
      hostScaffold.onDrawerChanged?.call(true);
      expect(hapticCalls, ['HapticFeedbackType.lightImpact']);
      // 点右侧遮罩关闭抽屉触发 selectionClick，再次同态回调不双震
      await tester.tapAt(const Offset(380, 400));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(hapticCalls, [
        'HapticFeedbackType.lightImpact',
        'HapticFeedbackType.selectionClick',
      ]);
      hostScaffold.onDrawerChanged?.call(false);
      expect(hapticCalls, [
        'HapticFeedbackType.lightImpact',
        'HapticFeedbackType.selectionClick',
      ]);
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, null);

      await _openDraft(tester);
      expect(
        tester
            .widget<TextField>(_key('session-create-prompt'))
            .controller!
            .text,
        prompt,
      );
      final pending = Completer<void>();
      fixture.nextCreation = pending.future;
      await tester.tap(_key('session-create-send'));
      await tester.tap(_key('session-create-send'));
      await _waitFor(tester, () => fixture.creations.length == 2);
      expect(fixture.creations, hasLength(2));
      refresh(() {
        requestedId = 'existing';
        requestNumber++;
      });
      await _waitFor(
        tester,
        () => find.byType(SessionConversationPane).evaluate().isNotEmpty,
      );
      pending.complete();
      await _waitFor(
        tester,
        () => fixture.sessions.any((s) => s['id'] == 'created-2'),
      );
      await tester.pump(const Duration(milliseconds: 100));
      expect(
        tester
            .widget<SessionConversationPane>(
              find.byType(SessionConversationPane),
            )
            .initialSession
            .id,
        'existing',
      );

      await _openDraft(tester);
      expect(
        tester
            .widget<TextField>(_key('session-create-prompt'))
            .controller!
            .text,
        isEmpty,
      );
      await tester.tap(find.byTooltip('选择模型、速度和推理强度'));
      await _waitFor(
        tester,
        () => _key(
          'session-runtime-effort-stop-low',
        ).hitTestable().evaluate().isNotEmpty,
      );
      await tester.tap(_key('session-runtime-effort-stop-low'));
      await tester.pump();
      await tester.tapAt(const Offset(200, 100));
      await _waitFor(
        tester,
        () => _key('session-runtime-control-panel').evaluate().isEmpty,
      );
      await tester.enterText(_key('session-create-prompt'), '前台创建');
      await tester.pump();
      await tester.tap(_key('session-create-send'));
      await _waitFor(
        tester,
        () =>
            find.byType(SessionConversationPane).evaluate().isNotEmpty &&
            tester
                    .widget<SessionConversationPane>(
                      find.byType(SessionConversationPane),
                    )
                    .initialSession
                    .id ==
                'created-3',
      );
      await _waitFor(
        tester,
        () => _key('session-creation-pane').evaluate().isEmpty,
      );
      expect(fixture.creations, hasLength(3));
      expect(
        fixture.detailSubscriptions.every(
          (id) => id == 'existing' || id == 'created-3',
        ),
        isTrue,
      );
      await _openDraft(tester);
      await tester.tap(_key('session-provider-selector'));
      final antigravityOption = _key('session-provider-option-antigravity');
      await _waitFor(
        tester,
        () => antigravityOption.hitTestable().evaluate().isNotEmpty,
      );
      await tester.tap(antigravityOption);
      await _waitFor(
        tester,
        () => find.text('Antigravity Fixture').evaluate().isNotEmpty,
      );
      await tester.pump(const Duration(milliseconds: 400));
      await tester.tap(find.byTooltip('选择模型、速度和推理强度'));
      await _waitFor(
        tester,
        () => _key(
          'session-runtime-model-panel',
        ).hitTestable().evaluate().isNotEmpty,
      );
      await tester.ensureVisible(find.text('Agy Model'));
      await tester.pumpAndSettle();
      final agyModelRow = find.ancestor(
        of: find.text('Agy Model'),
        matching: find.byType(InkWell),
      );
      expect(agyModelRow, findsOneWidget);
      await tester.tap(agyModelRow);
      await _waitFor(
        tester,
        () => _key(
          'session-runtime-effort-stop-high',
        ).hitTestable().evaluate().isNotEmpty,
      );
      await tester.tap(_key('session-runtime-effort-stop-high'));
      await tester.pump();
      await tester.tapAt(const Offset(200, 100));
      await _waitFor(
        tester,
        () => _key('session-runtime-control-panel').evaluate().isEmpty,
      );
      await tester.enterText(_key('session-create-prompt'), '使用 CLI 默认模型');
      await tester.pump();
      await tester.tap(_key('session-create-send'));
      await _waitFor(tester, () => fixture.creations.length == 4);
      final antigravityRequest = fixture.creations.last;
      expect(antigravityRequest['provider'], 'antigravity');
      expect(antigravityRequest['providerConfigId'], 'antigravity');
      expect(antigravityRequest['model'], 'agy-model');
      expect(antigravityRequest['reasoningEffort'], 'high');
      expect(antigravityRequest['permissionMode'], 'ask');
      expect(antigravityRequest['serviceTier'], isNull);
      await _waitFor(
        tester,
        () => _key('session-creation-pane').evaluate().isEmpty,
      );
      expect(tester.takeException(), isNull);
    } finally {
      await closeFixture();
    }
  });
}

Map<String, dynamic> _session(String id, String prompt) => {
  'id': id,
  'provider': 'codex',
  'providerConfigId': 'provider-a',
  'sessionType': 'development',
  'title': prompt,
  'prompt': prompt,
  'workspacePath': '/fixture',
  'status': 'completed',
  'command': 'fixture',
  'args': <String>[],
  'modelLabel': 'model-a',
  'modelOverride': 'model-a',
  'reasoningEffort': 'high',
  'createdAt': '2026-10-29T01:00:00Z',
  'lastUpdatedAt': '2026-10-29T01:00:00Z',
};

class _Fixture {
  _Fixture(this.server);
  final HttpServer server;
  final creations = <Map<String, dynamic>>[];
  final sessions = <Map<String, dynamic>>[];
  final detailSubscriptions = <String>[];
  final sockets = <WebSocket>[];
  Future<void>? nextCreation;
  String get baseUrl => 'http://127.0.0.1:${server.port}';
  static Future<_Fixture> start() async {
    final fixture = _Fixture(
      await HttpServer.bind(InternetAddress.loopbackIPv4, 0),
    );
    fixture.server.listen(fixture.handle);
    return fixture;
  }

  Future<void> close() async {
    for (final socket in sockets) {
      await socket.close();
    }
    await server.close(force: true);
  }

  Future<void> handle(HttpRequest request) async {
    if (WebSocketTransformer.isUpgradeRequest(request)) {
      final id = request.uri.queryParameters['sessionId'];
      if (id != null && id.isNotEmpty) detailSubscriptions.add(id);
      final socket = await WebSocketTransformer.upgrade(request);
      sockets.add(socket);
      socket.listen((_) {});
      return;
    }
    final path = request.uri.path;
    Object body = <String, dynamic>{};
    var status = 200;
    if (path == '/sessions' && request.method == 'POST') {
      final payload =
          jsonDecode(await utf8.decoder.bind(request).join())
              as Map<String, dynamic>;
      creations.add(payload);
      if (creations.length == 1) {
        status = 503;
        body = {'message': 'fixture 创建失败', 'error': 'fixture 创建失败'};
      } else {
        final pending = nextCreation;
        nextCreation = null;
        if (pending != null) await pending;
        final session = _session(
          'created-${creations.length}',
          payload['prompt'] as String,
        );
        if (payload['provider'] == 'antigravity') {
          session
            ..['provider'] = 'antigravity'
            ..['providerConfigId'] = 'antigravity'
            ..remove('modelLabel')
            ..remove('modelOverride')
            ..remove('reasoningEffort');
        }
        sessions.add(session);
        status = 201;
        body = {'session': session};
      }
    } else if (path == '/sessions') {
      body = {
        'items': request.uri.queryParameters['visibility'] == 'hidden'
            ? []
            : sessions,
        'hasMore': false,
        'nextCursor': null,
      };
    } else if (path == '/providers') {
      body = {
        'providers': [
          {
            'id': 'provider-a',
            'type': 'openai-compatible',
            'sessionProvider': 'codex',
            'displayName': 'Fixture Provider',
            'enabled': true,
            'hasApiKey': true,
            'models': ['model-a'],
            'defaultModel': 'model-a',
            'modelsSource': 'manual',
          },
          {
            'id': 'antigravity',
            'type': 'antigravity',
            'sessionProvider': 'antigravity',
            'displayName': 'Antigravity Fixture',
            'enabled': true,
            'hasApiKey': false,
            'models': <String>[],
          },
        ],
      };
    } else if (path == '/models') {
      body = {
        'providers': [
          {
            'provider': 'codex',
            'providerConfigId': 'provider-a',
            'label': 'Fixture Provider',
            'defaultModel': 'model-a',
            'models': [
              {
                'id': 'model-a',
                'label': 'Model A',
                'source': 'codex',
                'supportedReasoningEfforts': ['low', 'high'],
              },
            ],
          },
          {
            'provider': 'antigravity',
            'providerConfigId': 'antigravity',
            'providerType': 'antigravity',
            'label': 'Antigravity Fixture',
            'capabilities': {
              'sessionTypes': ['development'],
              'actions': {
                'continue': true,
                'interrupt': true,
                'updateRuntimeConfig': true,
              },
              'runtimeConfig': {
                'model': true,
                'reasoningEffort': true,
                'serviceTier': false,
                'permissionModes': ['ask', 'auto', 'full'],
              },
              'features': {
                'contextUsage': true,
              },
            },
            'models': [
              {
                'id': 'agy-model',
                'label': 'Agy Model',
                'source': 'config',
                'supportedReasoningEfforts': ['low', 'high'],
                'reasoning': {
                  'status': 'supported',
                  'source': 'antigravity-acp',
                  'efforts': [
                    {'id': 'low', 'label': 'low'},
                    {'id': 'high', 'label': 'high'},
                  ],
                },
              },
            ],
          },
        ],
      };
    } else if (path == '/filesystem/roots') {
      body = {
        'roots': ['/fixture'],
        'defaultRoot': '/fixture',
      };
    } else if (RegExp(r'^/sessions/[^/]+$').hasMatch(path)) {
      final id = path.split('/').last;
      body = {'session': sessions.firstWhere((s) => s['id'] == id)};
    } else if (path.endsWith('/events')) {
      body = {'events': [], 'hasMore': false, 'nextBefore': null};
    } else if (path.endsWith('/timeline')) {
      body = {'items': [], 'hasMore': false, 'nextBefore': null};
    } else if (path.endsWith('/agent-presets')) {
      body = {'presets': []};
    }
    request.response.persistentConnection = false;
    request.response.statusCode = status;
    request.response.headers.contentType = ContentType.json;
    request.response.write(jsonEncode(body));
    await request.response.close();
  }
}
