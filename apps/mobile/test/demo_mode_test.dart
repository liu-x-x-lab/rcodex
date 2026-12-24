import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/screens/app_shell.dart';
import 'package:remote_vibecoding_mobile/screens/login_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/captcha_challenge_panel.dart';
import 'package:remote_vibecoding_mobile/services/auth_service.dart';
import 'package:remote_vibecoding_mobile/services/demo/demo_http_helpers.dart';
import 'package:remote_vibecoding_mobile/services/demo/demo_mode_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_resolver.dart';
import 'package:remote_vibecoding_mobile/services/gateway_endpoint.dart';
import 'package:remote_vibecoding_mobile/services/gateway_socket.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/services/p2p_tunnel_service.dart';
import 'package:remote_vibecoding_mobile/services/relay_e2ee_http_client.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    AppText.setLocalePreset(AppLocalePreset.zh);
    AppText.setResolvedLocale(const Locale('zh'));
    DemoModeConfig.setDemoActive(false);
    ServiceRegistry.demoGatewayEngine.reset();
  });

  tearDown(() {
    DemoModeConfig.setDemoActive(false);
    ServiceRegistry.demoGatewayEngine.reset();
    AppText.setLocalePreset(AppLocalePreset.system);
    AppText.setResolvedLocale(const Locale('zh'));
  });

  test('演示模式首条纯图先隐藏暂存，接收附件后正式显示', () async {
    final client = RelayE2eeHttpClient(inner: _FailingHttpClient());
    addTearDown(client.close);
    Uri url(String path) =>
        Uri.parse('${DemoModeConfig.demoBaseUrl}/sessions$path');
    String sessionId(http.Response response) =>
        ((jsonDecode(response.body) as Map)['session'] as Map)['id'] as String;
    Future<String> create() async {
      final r = await client.post(
        url(''),
        body: jsonEncode({
          'deferFirstTurn': true,
          'clientRequestId': 'x',
          'prompt': '',
        }),
      );
      return sessionId(r);
    }

    final id = await create();
    expect(await create(), id);
    expect((await client.get(url(''))).body, isNot(contains(id)));
    final request = http.MultipartRequest(
      'POST',
      url('/$id/attachments'),
    )..files.add(http.MultipartFile.fromBytes('files', [1], filename: 'a.png'));
    final upload = await http.Response.fromStream(await client.send(request));
    expect(upload.statusCode, 201);
    final files = ((jsonDecode(upload.body) as Map)['attachments'] as List)
        .cast<Map>();
    expect(files.single['originalName'], 'a.png');
    final turn = await client.post(
      url('/$id/turns'),
      body: jsonEncode({'prompt': '', 'attachments': files}),
    );
    expect(sessionId(turn), id);
    expect((await client.get(url(''))).body, contains(id));
  });

  test('底层 HTTP / Resolver / P2P 对 demo://local 完全短路且 0 真实请求', () async {
    final inner = _FailingHttpClient();
    final client = RelayE2eeHttpClient(inner: inner);

    final routes = <String>[
      '/healthz',
      '/protocol',
      '/models',
      '/providers',
      '/providers/usage-summary',
      '/account/profile',
      '/diagnostics',
      '/api/usage/summary?period=today',
      '/filesystem/roots',
      '/sessions',
      '/sessions/demo-sess-dev/events',
      '/sessions/demo-sess-dev/approvals',
      '/sessions/demo-sess-dev/changes',
      '/botgroups',
      '/botgroups/demo-grp-1/timeline',
      '/taskbots',
      '/taskbots/demo-bot-release/chat',
      '/schedules',
    ];

    for (final route in routes) {
      final res = await client.get(
        Uri.parse('${DemoModeConfig.demoBaseUrl}$route'),
      );
      expect(res.statusCode, 200, reason: 'Expected HTTP 200 on $route');
      expect(() => jsonDecode(res.body), returnsNormally, reason: route);
    }

    for (final date in ['2026-02-31', '2999-01-01', '2020-02-29']) {
      final response = await client.get(
        Uri.parse(
          '${DemoModeConfig.demoBaseUrl}/api/usage/summary?period=date&date=$date',
        ),
      );
      final body = jsonDecode(response.body) as Map<String, dynamic>;
      if (date == '2020-02-29') {
        expect(body['selectedDate'], date);
        expect(body['trend'], hasLength(24));
      } else {
        expect(response.statusCode, 400);
        expect(body['error'], 'invalid_usage_date');
      }
    }
    final blocked = await client.post(
      Uri.parse('${DemoModeConfig.demoBaseUrl}/runtimes/codex/update'),
      body: '{}',
    );
    expect(blocked.statusCode, 400);
    final blockedBody = jsonDecode(blocked.body) as Map<String, dynamic>;
    expect(blockedBody['error'], 'demo_mode_unsupported');

    expect(inner.calls, 0);

    final demoConfig = DemoModeConfig.createDemoAuthConfig();
    expect(demoConfig.isDemo, isTrue);
    expect(
      GatewayEndpoint.normalizeBaseUri('demo://local'),
      Uri(scheme: 'demo', host: 'local'),
    );

    final resolved = await const GatewayConnectionResolver().resolve(
      demoConfig,
    );
    expect(resolved.isDemo, isTrue);
    expect(resolved.baseUrl, DemoModeConfig.demoBaseUrl);
    expect(P2pTunnelService.supportsAutoTunnel(demoConfig), isFalse);
  });

  test('GatewaySocket 与 DemoGatewayEngine 流式回复、审批确认、协作群回话、定时任务状态闭环', () async {
    final inner = _FailingHttpClient();
    final client = RelayE2eeHttpClient(inner: inner);
    final demoConfig = DemoModeConfig.createDemoAuthConfig();
    final socket = GatewaySocket();
    final events = <GatewayEvent>[];
    final sub = socket
        .connect(demoConfig, sessionId: 'demo-sess-dev')
        .listen(events.add);
    addTearDown(() async {
      await sub.cancel();
      socket.dispose();
    });
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(socket.isConnected, isTrue);

    final continueRes = await client.post(
      Uri.parse(
        '${DemoModeConfig.demoBaseUrl}/sessions/demo-sess-dev/continue',
      ),
      headers: const {'content-type': 'application/json'},
      body: jsonEncode(<String, dynamic>{'prompt': '请补充单测'}),
    );
    expect(continueRes.statusCode, 200);

    await Future<void>.delayed(const Duration(milliseconds: 780));
    expect(
      events.any(
        (e) =>
            e.type == 'session-output' &&
            e.payload?['eventType'] == 'turn/started',
      ),
      isTrue,
    );
    expect(
      events.any(
        (e) =>
            e.type == 'session-output' &&
            e.payload?['eventType'] == 'item/agentMessage/delta',
      ),
      isTrue,
    );
    expect(
      events.any(
        (e) =>
            e.type == 'session-output' &&
            e.payload?['eventType'] == 'turn/completed',
      ),
      isTrue,
    );

    final eventsRes = await client.get(
      Uri.parse('${DemoModeConfig.demoBaseUrl}/sessions/demo-sess-dev/events'),
    );
    final eventsJson = jsonDecode(eventsRes.body) as Map<String, dynamic>;
    final eventList = eventsJson['events'] as List<dynamic>;
    expect(eventList.any((item) => item.toString().contains('请补充单测')), isTrue);

    final resolveRes = await client.post(
      Uri.parse(
        '${DemoModeConfig.demoBaseUrl}/sessions/demo-sess-dev/approvals/demo-appr-1/resolve',
      ),
      headers: const {'content-type': 'application/json'},
      body: jsonEncode(<String, dynamic>{'decision': 'approve'}),
    );
    expect(resolveRes.statusCode, 200);
    expect(events.any((e) => e.type == 'approval-resolved'), isTrue);

    final groupPostRes = await client.post(
      Uri.parse('${DemoModeConfig.demoBaseUrl}/botgroups/demo-grp-1/messages'),
      headers: const {'content-type': 'application/json'},
      body: jsonEncode(<String, dynamic>{'content': '@alex 请检查发布项'}),
    );
    expect(groupPostRes.statusCode, 201);
    await Future<void>.delayed(const Duration(milliseconds: 420));

    final timelineRes = await client.get(
      Uri.parse('${DemoModeConfig.demoBaseUrl}/botgroups/demo-grp-1/timeline'),
    );
    final timelineJson = jsonDecode(timelineRes.body) as Map<String, dynamic>;
    final messages = timelineJson['messages'] as List<dynamic>;
    expect(messages.any((m) => m.toString().contains('请检查发布项')), isTrue);
    expect(messages.length, greaterThanOrEqualTo(5));

    final pauseRes = await client.post(
      Uri.parse(
        '${DemoModeConfig.demoBaseUrl}/schedules/sched-daily-digest/pause',
      ),
      body: '{}',
    );
    expect(pauseRes.statusCode, 200);
    final pausedSchedule =
        (jsonDecode(pauseRes.body) as Map<String, dynamic>)['schedule']
            as Map<String, dynamic>;
    expect(pausedSchedule['status'], 'paused');

    final resumeRes = await client.post(
      Uri.parse(
        '${DemoModeConfig.demoBaseUrl}/schedules/sched-daily-digest/resume',
      ),
      body: '{}',
    );
    expect(resumeRes.statusCode, 200);
    final resumedSchedule =
        (jsonDecode(resumeRes.body) as Map<String, dynamic>)['schedule']
            as Map<String, dynamic>;
    expect(resumedSchedule['status'], 'active');
    expect(inner.calls, 0);
  });

  test('英文语言下零中文残留且严禁出现内部研发词', () async {
    AppText.setLocalePreset(AppLocalePreset.en);
    AppText.setResolvedLocale(const Locale('en'));

    final client = RelayE2eeHttpClient(inner: _FailingHttpClient());
    final cjkPattern = RegExp(r'[\u4e00-\u9fff]');
    final forbiddenTerms = <String>['mock', 'placeholder', 'testflight', '占位'];

    final endpoints = <String>[
      '/sessions',
      '/sessions/demo-sess-dev/events',
      '/sessions/demo-sess-assistant/events',
      '/sessions/demo-sess-done/events',
      '/sessions/demo-sess-dev/approvals',
      '/botgroups',
      '/botgroups/demo-grp-1/timeline',
      '/taskbots',
      '/taskbots/demo-bot-release/chat',
      '/schedules',
      '/diagnostics',
    ];

    for (final path in endpoints) {
      final res = await client.get(
        Uri.parse('${DemoModeConfig.demoBaseUrl}$path'),
      );
      expect(res.statusCode, 200);
      expect(
        cjkPattern.hasMatch(res.body),
        isFalse,
        reason: 'Found CJK in $path',
      );
      final lower = res.body.toLowerCase();
      for (final word in forbiddenTerms) {
        expect(lower.contains(word), isFalse, reason: 'Found "$word" in $path');
      }
    }

    final keys = <String>[
      '体验演示模式',
      '演示模式',
      '退出演示',
      '已退出演示模式',
      '演示空间',
      '演示',
      '连接网关',
      '本地离线体验',
      '退出演示并连接网关',
      '演示模式下暂不可用，连接网关后即可使用',
    ];
    for (final key in keys) {
      final enText = AppText.current(key);
      expect(
        cjkPattern.hasMatch(enText),
        isFalse,
        reason: 'Missing or CJK English translation for "$key" -> "$enText"',
      );
    }
    expect(demoUnavailableMessage(english: true).contains(cjkPattern), isFalse);
  });

  testWidgets('375×667 首屏完整显示演示入口', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(375, 667);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        home: LoginScreen(
          storageService: _FakeStorageService(),
          authService: _FakeAuthService(),
          onLoginSuccess: (_) {},
        ),
      ),
    );
    await tester.pumpAndSettle();
    final entry = find.byKey(const ValueKey('login-try-demo-btn'));
    final rect = tester.getRect(entry);
    expect(rect.top, greaterThanOrEqualTo(0));
    expect(rect.bottom, lessThanOrEqualTo(667));
    expect(entry.hitTestable(), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('验证码挂起时演示账密即时解锁，按钮和回车均无需新请求', (tester) async {
    final auth = _FakeAuthService()
      ..pending = Completer<AuthCaptchaChallenge>();
    final results = <AuthConfig>[];
    await tester.pumpWidget(
      MaterialApp(
        home: LoginScreen(
          storageService: _FakeStorageService(),
          authService: auth,
          onLoginSuccess: results.add,
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('手动连接服务器'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('账号密码'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    final password = find.byKey(const ValueKey('login-password-field'));
    final submit = find.byKey(const ValueKey('login-submit-btn'));
    expect(auth.captchaCount, 1);
    expect(tester.widget<FilledButton>(submit).onPressed, isNull);
    await tester.enterText(
      find.byKey(const ValueKey('login-username-field')),
      'demo',
    );
    await tester.enterText(password, 'rcodex-demo');
    await tester.pump();
    expect(find.byType(CaptchaChallengePanel), findsNothing);
    expect(tester.widget<FilledButton>(submit).onPressed, isNotNull);
    await tester.ensureVisible(submit);
    await tester.tap(submit);
    expect(results.single.isDemo, isTrue);
    await tester.enterText(password, 'other');
    await tester.pump();
    expect(find.byType(CaptchaChallengePanel), findsOneWidget);
    expect(tester.widget<FilledButton>(submit).onPressed, isNull);
    await tester.enterText(password, 'rcodex-demo');
    await tester.pump();
    await tester.testTextInput.receiveAction(TextInputAction.done);
    expect(results.length, 2);
    expect(results.last.isDemo, isTrue);
    expect(auth.captchaCount, 1);
    expect(auth.passwordLoginCount, 0);
    expect(auth.tokenLoginCount, 0);
  });

  testWidgets('登录页入口 A 仅在主登录展示，入口 B 令牌与账密免网络免验证码进入演示', (tester) async {
    final authService = _FakeAuthService();
    final storageService = _FakeStorageService();
    AuthConfig? loggedIn;

    await tester.pumpWidget(
      MaterialApp(
        home: LoginScreen(
          storageService: storageService,
          authService: authService,
          onLoginSuccess: (config) => loggedIn = config,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('login-try-demo-btn')), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('login-try-demo-btn')));
    await tester.pumpAndSettle();
    expect(loggedIn?.isDemo, isTrue);
    expect(storageService.savedConfigs, isEmpty);

    await tester.tap(find.text('手动连接服务器'));
    await tester.pumpAndSettle();
    // 入口 B1：令牌框输入 rcodex-demo
    loggedIn = null;
    await tester.enterText(
      find.byKey(const ValueKey('login-token-field')),
      'rcodex-demo',
    );
    await tester.tap(find.byKey(const ValueKey('login-submit-btn')));
    await tester.pumpAndSettle();
    expect(loggedIn?.isDemo, isTrue);
    expect(authService.tokenLoginCount, 0);

    // 入口 B2：账密模式输入 demo / rcodex-demo（断网无验证码）
    loggedIn = null;
    final switchBtn = find.text('账号密码');
    await tester.ensureVisible(switchBtn);
    await tester.pumpAndSettle();
    await tester.tap(switchBtn);
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey('login-username-field')),
      'demo',
    );
    await tester.enterText(
      find.byKey(const ValueKey('login-password-field')),
      'rcodex-demo',
    );
    await tester.tap(find.byKey(const ValueKey('login-submit-btn')));
    await tester.pumpAndSettle();
    expect(loggedIn?.isDemo, isTrue);
    expect(authService.passwordLoginCount, 0);

    // settingsFlow=true 时不展示 Try Demo 胶囊
    await tester.pumpWidget(
      MaterialApp(
        home: LoginScreen(
          storageService: storageService,
          authService: authService,
          settingsFlow: true,
          onLoginSuccess: (_) {},
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('login-try-demo-btn')), findsNothing);
  });

  testWidgets('AppShell 进入与退出演示模式全程 0 SharedPreferences 落盘', (tester) async {
    SharedPreferences.setMockInitialValues(<String, Object>{});

    await tester.pumpWidget(
      MaterialApp(
        home: AppShell(
          sessionsBuilder: (namespace, _, _) => Scaffold(
            body: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text('NS:${namespace.id}:${namespace.isDemo}'),
                TextButton(
                  key: const ValueKey('test-exit-demo-btn'),
                  onPressed: DemoModeConfig.requestExitDemo,
                  child: const Text('Exit'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('login-try-demo-btn')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('login-try-demo-btn')));
    await tester.pumpAndSettle();

    expect(find.text('NS:ns_demo_local:true'), findsOneWidget);
    expect(DemoModeConfig.isDemoActive, isTrue);

    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('gateway_namespaces_v1'), isNull);
    expect(prefs.getString('auth_config_v1'), isNull);

    await tester.tap(find.byKey(const ValueKey('test-exit-demo-btn')));
    await tester.pumpAndSettle();

    expect(DemoModeConfig.isDemoActive, isFalse);
    expect(find.byKey(const ValueKey('login-try-demo-btn')), findsOneWidget);
  });
}

class _FailingHttpClient extends http.BaseClient {
  int calls = 0;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    calls += 1;
    throw StateError('Unexpected real network request: ${request.url}');
  }
}

class _FakeAuthService extends AuthService {
  Completer<AuthCaptchaChallenge>? pending;
  int captchaCount = 0;
  int tokenLoginCount = 0;
  int passwordLoginCount = 0;

  @override
  Future<AuthCaptchaChallenge> fetchCaptcha(String baseUrl) async {
    captchaCount++;
    if (pending != null) return pending!.future;
    throw Exception('offline');
  }

  @override
  Future<AuthConfig> tokenLogin({
    required String baseUrl,
    required String token,
  }) async {
    tokenLoginCount += 1;
    throw StateError('tokenLogin should not be called in demo mode');
  }

  @override
  Future<AuthConfig> login({
    required String baseUrl,
    required String username,
    required String password,
    required String captchaId,
    required String captchaAnswer,
  }) async {
    passwordLoginCount += 1;
    throw StateError('login should not be called in demo mode');
  }
}

class _FakeStorageService extends LocalStorageService {
  final List<AuthConfig> savedConfigs = <AuthConfig>[];

  @override
  Future<void> saveAuthConfig(AuthConfig config) async {
    savedConfigs.add(config);
  }
}
