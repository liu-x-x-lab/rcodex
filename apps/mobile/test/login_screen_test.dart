import 'package:flutter/material.dart';
import 'package:remote_vibecoding_mobile/widgets/login/startup_stage.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/screens/login_screen.dart';
import 'package:remote_vibecoding_mobile/services/auth_service.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/services/token_input_parser.dart';

const _captchaSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="56" viewBox="0 0 180 56"><text x="20" y="36">3 + 4 = ?</text></svg>';

void main() {
  test('extractAccessToken 支持纯令牌、直登 URL、CLI 导出和 Bearer 头', () {
    final plain = extractAccessToken('  tok_plain_123  ');
    expect(plain.token, 'tok_plain_123');
    expect(plain.extracted, isFalse);
    expect(plain.baseUrl, isNull);

    final fromUrl = extractAccessToken(
      'https://relay.rcodex.org/gw-1234567890abcdef/console/#token=tok_relay_789&next=1',
    );
    expect(fromUrl.token, 'tok_relay_789');
    expect(fromUrl.extracted, isTrue);
    expect(fromUrl.baseUrl, 'https://relay.rcodex.org/gw-1234567890abcdef');

    final fromLocalUrl = extractAccessToken(
      'http://192.168.1.50:8787/#token=tok_lan_456',
    );
    expect(fromLocalUrl.token, 'tok_lan_456');
    expect(fromLocalUrl.extracted, isTrue);
    expect(fromLocalUrl.baseUrl, 'http://192.168.1.50:8787');

    final fromCli = extractAccessToken(
      "export GATEWAY_AUTH_TOKEN='tok_cli_001'\n",
    );
    expect(fromCli.token, 'tok_cli_001');
    expect(fromCli.extracted, isTrue);
    expect(fromCli.baseUrl, isNull);

    final fromBearer = extractAccessToken('Authorization: Bearer tok_b_002');
    expect(fromBearer.token, 'tok_b_002');
    expect(fromBearer.extracted, isTrue);
  });

  for (final targeted in [false, true]) {
    testWidgets('冷启动等待并发窗口，恢复时不重放 $targeted', (tester) async {
      final stage = find.byKey(const ValueKey('app-shell-loading'));
      await tester.pumpWidget(
        MaterialApp(
          home: StartupStage(
            ready: true,
            login: true,
            hasRequest: () => targeted,
            child: LoginScreen(
              storageService: _FakeStorageService(),
              authService: _FakeAuthService(),
              onLoginSuccess: (_) {},
            ),
          ),
        ),
      );
      await tester.pump(Duration(milliseconds: targeted ? 219 : 549));
      expect(stage, findsOneWidget);
      await tester.pump(const Duration(milliseconds: 2));
      await tester.pump(const Duration(milliseconds: 285));
      expect(stage, findsNothing);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();
      expect(stage, findsNothing);
      expect(find.text('rCodex'), findsOneWidget);
    });
  }

  testWidgets('展开表单后折叠屏键盘收放保留输入焦点与内容', (tester) async {
    addTearDown(tester.view.resetViewInsets);
    await _pumpLoginScreen(tester, authService: _FakeAuthService());
    final token = find.byKey(const ValueKey('login-token-field'));
    await tester.enterText(token, 'example');
    final focus = FocusManager.instance.primaryFocus;
    tester.view.viewInsets = const FakeViewPadding(bottom: 250);
    await tester.pumpAndSettle();
    expect(FocusManager.instance.primaryFocus, same(focus));
    expect(find.byKey(const ValueKey('login-try-demo-btn')), findsNothing);
    tester.view.resetViewInsets();
    await tester.pumpAndSettle();
    expect(FocusManager.instance.primaryFocus, same(focus));
    expect(tester.widget<TextFormField>(token).controller!.text, 'example');
    await tester.tap(find.text('扫码登录'));
    await tester.pumpAndSettle();
    expect(find.text('手动连接服务器'), findsOneWidget);
  });

  testWidgets('首次登录默认展示扫码卡与访问令牌入口，且零验证码请求', (tester) async {
    final authService = _FakeAuthService();

    await _pumpLoginScreen(tester, authService: authService, manual: false);

    expect(find.byKey(const ValueKey('login-hero')), findsOneWidget);
    expect(find.byKey(const ValueKey('login-surface')), findsNothing);
    expect(
      find.byKey(const ValueKey('login-scan-primary-card')),
      findsOneWidget,
    );
    expect(find.text('rCodex'), findsOneWidget);
    expect(find.byKey(const ValueKey('login-token-field')), findsNothing);
    await tester.tap(find.text('手动连接服务器'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('login-token-field')), findsOneWidget);
    expect(find.byKey(const ValueKey('login-password-field')), findsNothing);
    expect(find.text('连接你的开发空间，随时继续当前任务。'), findsNothing);
    expect(authService.fetchCaptchaCount, 0);
  });

  testWidgets('粘贴直登 URL 可自动识别 Gateway 地址与 Access Token 并提交登录', (tester) async {
    final authService = _FakeAuthService();
    final storageService = _FakeStorageService();
    AuthConfig? result;

    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.getData') {
          return const <String, dynamic>{
            'text':
                'https://relay.rcodex.org/gw-1234567890abcdef/#token=tok_smart_123',
          };
        }
        return null;
      },
    );
    addTearDown(() {
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      );
    });

    await _pumpLoginScreen(
      tester,
      authService: authService,
      storageService: storageService,
      onLoginSuccess: (config) => result = config,
    );

    await _tapButtonByKey(tester, const ValueKey('login-token-paste-btn'));

    expect(find.text('已从链接识别网关地址与令牌'), findsOneWidget);
    await _tapButtonByKey(tester, const ValueKey('login-submit-btn'));

    expect(
      authService.lastTokenLoginBaseUrl,
      'https://relay.rcodex.org/gw-1234567890abcdef',
    );
    expect(authService.lastTokenLoginToken, 'tok_smart_123');
    expect(result?.token, 'tok_smart_123');
    expect(storageService.savedConfigs, hasLength(1));
  });

  testWidgets('令牌无效 401 保持令牌模式并提示错误，不触发验证码请求', (tester) async {
    final authService = _FakeAuthService(
      tokenLoginError: const GatewayApiException(
        statusCode: 401,
        code: 'invalid_token',
        message: '访问令牌无效，请确认后重试',
      ),
    );

    await _pumpLoginScreen(tester, authService: authService);

    await tester.enterText(
      find.byKey(const ValueKey('login-token-field')),
      'bad_token',
    );
    await _tapButtonByKey(tester, const ValueKey('login-submit-btn'));

    expect(find.text('访问令牌无效，请确认后重试'), findsOneWidget);
    expect(find.byKey(const ValueKey('login-token-field')), findsOneWidget);
    expect(authService.fetchCaptchaCount, 0);
  });

  testWidgets('令牌限流 429 展示倒计时并在归零后恢复按钮', (tester) async {
    final authService = _FakeAuthService(
      tokenLoginError: const GatewayApiException(
        statusCode: 429,
        code: 'rate_limited',
        message: '尝试过于频繁，请 2 秒后重试',
        retryAfterSec: 2,
      ),
    );

    await _pumpLoginScreen(tester, authService: authService);

    await tester.enterText(
      find.byKey(const ValueKey('login-token-field')),
      'bad_token',
    );
    await _tapButtonByKey(tester, const ValueKey('login-submit-btn'));

    expect(
      find.byKey(const ValueKey('login-rate-limit-message')),
      findsOneWidget,
    );
    expect(find.text('请 2 秒后重试'), findsOneWidget);

    await tester.pump(const Duration(seconds: 2));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('login-rate-limit-message')),
      findsNothing,
    );
    expect(find.text('登录并进入'), findsOneWidget);
  });

  testWidgets('老版本 Gateway 404 展示引导卡并可一键切换账号密码模式', (tester) async {
    final authService = _FakeAuthService(
      tokenLoginError: const GatewayApiException(
        statusCode: 404,
        code: 'token_login_unsupported',
        message: '当前网关版本较旧，暂不支持令牌登录',
      ),
    );

    await _pumpLoginScreen(tester, authService: authService);

    await tester.enterText(
      find.byKey(const ValueKey('login-token-field')),
      'tok_old_gateway',
    );
    await _tapButtonByKey(tester, const ValueKey('login-submit-btn'));

    expect(
      find.byKey(const ValueKey('login-token-unsupported-card')),
      findsOneWidget,
    );
    expect(find.textContaining('404'), findsNothing);

    await _tapButtonByKey(
      tester,
      const ValueKey('login-fallback-password-btn'),
    );

    expect(find.byKey(const ValueKey('login-password-field')), findsOneWidget);
    expect(authService.fetchCaptchaCount, 1);
  });

  testWidgets('切换账号密码模式支持 HTTPS、带端口与完整 Relay 地址且保留圆角实体表面', (tester) async {
    final authService = _FakeAuthService();

    await _pumpLoginScreen(tester, authService: authService);

    final addressField = tester.widget<TextField>(
      find.descendant(
        of: find.widgetWithText(TextFormField, 'Gateway 地址'),
        matching: find.byType(TextField),
      ),
    );
    expect(addressField.decoration?.enabledBorder, isA<OutlineInputBorder>());
    expect(addressField.decoration?.focusedBorder, isA<OutlineInputBorder>());
    expect(addressField.decoration?.filled, isTrue);
    expect(addressField.decoration?.enabledBorder?.borderSide.width, 1);
    expect(find.text('端口'), findsNothing);

    await _tapButtonByKey(tester, const ValueKey('login-mode-toggle-btn'));
    expect(authService.fetchCaptchaCount, 1);

    await tester.enterText(
      find.widgetWithText(TextFormField, 'Gateway 地址'),
      'https://code.rcodex.org',
    );
    await _waitForCaptchaReload(tester);
    await tester.enterText(
      find.byKey(const ValueKey('login-password-field')),
      'password',
    );
    await tester.enterText(find.byKey(const Key('captcha-answer-field')), '7');
    await _tapButtonByKey(tester, const ValueKey('login-submit-btn'));
    expect(authService.lastLoginBaseUrl, 'https://code.rcodex.org');

    await tester.enterText(
      find.widgetWithText(TextFormField, 'Gateway 地址'),
      'https://code.rcodex.org:8443',
    );
    await _waitForCaptchaReload(tester);
    await tester.enterText(find.byKey(const Key('captcha-answer-field')), '7');
    await _tapButtonByKey(tester, const ValueKey('login-submit-btn'));
    expect(authService.lastLoginBaseUrl, 'https://code.rcodex.org:8443');

    await tester.enterText(
      find.widgetWithText(TextFormField, 'Gateway 地址'),
      'relay.rcodex.org/gw-1234567890abcdef',
    );
    await _waitForCaptchaReload(tester);
    await tester.enterText(find.byKey(const Key('captcha-answer-field')), '7');
    await _tapButtonByKey(tester, const ValueKey('login-submit-btn'));
    expect(
      authService.lastCaptchaBaseUrl,
      'https://relay.rcodex.org/gw-1234567890abcdef',
    );
    expect(
      authService.lastLoginBaseUrl,
      'https://relay.rcodex.org/gw-1234567890abcdef',
    );
  });

  testWidgets('密码模式登录失败后会刷新一次性验证码', (tester) async {
    final authService = _FakeAuthService(shouldFailLogin: true);

    await _pumpLoginScreen(tester, authService: authService);
    await _tapButtonByKey(tester, const ValueKey('login-mode-toggle-btn'));

    await tester.enterText(
      find.byKey(const ValueKey('login-password-field')),
      'wrong-password',
    );
    await tester.enterText(find.byKey(const Key('captcha-answer-field')), '7');
    await _tapButtonByKey(tester, const ValueKey('login-submit-btn'));

    expect(authService.fetchCaptchaCount, 2);
    expect(find.text('账号或密码错误'), findsOneWidget);
  });

  testWidgets('添加空间 settingsFlow 使用精简 AppBar 与令牌直连且不覆盖本地配置', (tester) async {
    final authService = _FakeAuthService();
    final storageService = _FakeStorageService();
    AuthConfig? result;

    await _pumpLoginScreen(
      tester,
      authService: authService,
      storageService: storageService,
      persistAuthConfig: false,
      settingsFlow: true,
      onLoginSuccess: (config) => result = config,
    );

    expect(find.text('连接网关'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('settings-flow-scan-button')),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('login-hero')), findsNothing);
    expect(find.byKey(const ValueKey('login-scan-primary-card')), findsNothing);
    expect(find.text('连接并保存'), findsOneWidget);

    await tester.enterText(
      find.byKey(const ValueKey('login-token-field')),
      'tok_space_added',
    );
    await _tapButtonByKey(tester, const ValueKey('login-submit-btn'));

    expect(result?.token, 'tok_space_added');
    expect(storageService.savedConfigs, isEmpty);
  });

  testWidgets('320dp 窄屏下令牌登录页无横向或纵向布局溢出', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });

    await _pumpLoginScreen(
      tester,
      authService: _FakeAuthService(),
      manual: false,
    );

    expect(tester.takeException(), isNull);
    expect(
      find.byKey(const ValueKey('login-scan-primary-card')),
      findsOneWidget,
    );
    await tester.tap(find.text('手动连接服务器'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('login-submit-btn')), findsOneWidget);
  });
}

Future<void> _pumpLoginScreen(
  WidgetTester tester, {
  required _FakeAuthService authService,
  _FakeStorageService? storageService,
  bool persistAuthConfig = true,
  bool manual = true,
  bool settingsFlow = false,
  ValueChanged<AuthConfig>? onLoginSuccess,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      home: LoginScreen(
        storageService: storageService ?? _FakeStorageService(),
        authService: authService,
        persistAuthConfig: persistAuthConfig,
        settingsFlow: settingsFlow,
        onLoginSuccess: onLoginSuccess ?? (_) {},
      ),
    ),
  );
  await tester.pumpAndSettle();
  if (manual && !settingsFlow) {
    await tester.tap(find.text('手动连接服务器'));
    await tester.pumpAndSettle();
  }
}

Future<void> _tapButtonByKey(WidgetTester tester, Key key) async {
  final finder = find.byKey(key);
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

Future<void> _waitForCaptchaReload(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 500));
  await tester.pumpAndSettle();
}

class _FakeAuthService extends AuthService {
  _FakeAuthService({this.shouldFailLogin = false, this.tokenLoginError});

  final bool shouldFailLogin;
  final Object? tokenLoginError;
  String? lastLoginBaseUrl;
  String? lastCaptchaBaseUrl;
  String? lastCaptchaId;
  String? lastCaptchaAnswer;
  String? lastTokenLoginBaseUrl;
  String? lastTokenLoginToken;
  int fetchCaptchaCount = 0;

  @override
  Future<AuthCaptchaChallenge> fetchCaptcha(String baseUrl) async {
    fetchCaptchaCount += 1;
    lastCaptchaBaseUrl = baseUrl;
    return AuthCaptchaChallenge(
      captchaId: 'captcha-$fetchCaptchaCount',
      imageSvg: _captchaSvg,
      expiresInSeconds: 120,
    );
  }

  @override
  Future<AuthConfig> tokenLogin({
    required String baseUrl,
    required String token,
  }) async {
    lastTokenLoginBaseUrl = baseUrl;
    lastTokenLoginToken = token;
    if (tokenLoginError != null) {
      throw tokenLoginError!;
    }
    return AuthConfig(baseUrl: baseUrl, username: 'admin', token: token);
  }

  @override
  Future<AuthConfig> login({
    required String baseUrl,
    required String username,
    required String password,
    required String captchaId,
    required String captchaAnswer,
  }) async {
    lastLoginBaseUrl = baseUrl;
    lastCaptchaId = captchaId;
    lastCaptchaAnswer = captchaAnswer;
    if (shouldFailLogin) {
      throw Exception('账号或密码错误');
    }
    return AuthConfig(baseUrl: baseUrl, username: username, token: 'token');
  }
}

class _FakeStorageService extends LocalStorageService {
  final List<AuthConfig> savedConfigs = [];

  @override
  Future<void> saveAuthConfig(AuthConfig config) async {
    savedConfigs.add(config);
  }
}
