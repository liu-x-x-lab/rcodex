import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/auth/state/login_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/auth_service.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';

class _Auth extends AuthService {
  final requests = <Completer<AuthCaptchaChallenge>>[];
  final result = Completer<AuthConfig>();
  final probe = Completer<String>();
  int submits = 0;
  @override
  Future<AuthCaptchaChallenge> fetchCaptcha(String baseUrl) {
    final gate = Completer<AuthCaptchaChallenge>();
    requests.add(gate);
    return gate.future;
  }

  @override
  Future<AuthConfig> tokenLogin({
    required String baseUrl,
    required String token,
  }) {
    submits++;
    return result.future;
  }

  @override
  Future<String> checkGateway(String baseUrl) => probe.future;
}

class _Storage extends LocalStorageService {
  int writes = 0;
  @override
  Future<void> saveAuthConfig(AuthConfig config) async {
    writes++;
  }
}

LoginController _create(_Auth auth, {_Storage? storage}) => LoginController(
  authService: auth,
  storageService: storage ?? _Storage(),
  onLoginSuccess: (_) => fail('过期回执'),
  validate: () => true,
  unfocus: () {},
  notice: fail,
)..gatewayAddressController.text = 'https://example.com';
void main() {
  testWidgets('切入密码才请求，连续编辑防抖，旧验证码失败不覆盖新结果', (tester) async {
    final auth = _Auth(), c = _create(auth);
    expect(auth.requests, isEmpty);
    c.switchAuthMode(AuthMode.password);
    expect(auth.requests, hasLength(1));
    c.scheduleCaptchaReload();
    await tester.pump(const Duration(milliseconds: 300));
    c.scheduleCaptchaReload();
    await tester.pump(const Duration(milliseconds: 449));
    expect(auth.requests, hasLength(1));
    await tester.pump(const Duration(milliseconds: 1));
    expect(auth.requests, hasLength(2));
    auth.requests.last.complete(
      const AuthCaptchaChallenge(
        captchaId: 'new',
        imageSvg: '',
        expiresInSeconds: 60,
      ),
    );
    await tester.pump();
    auth.requests.first.completeError(Exception('expired'));
    await tester.pump();
    expect(c.captchaChallenge?.captchaId, 'new');
    expect(c.errorMessage, isNull);
    c.scheduleCaptchaReload();
    c.dispose();
    await tester.pump(const Duration(seconds: 1));
    expect(auth.requests, hasLength(2));
  });
  testWidgets('限流期间拒绝重复提交，销毁取消倒计时', (tester) async {
    final auth = _Auth(),
        c = _create(auth)..tokenController.text = 'test-token';
    final first = c.submit();
    await c.submit();
    auth.result.completeError(
      const GatewayApiException(
        message: 'slow',
        statusCode: 429,
        retryAfterSec: 3,
      ),
    );
    await first;
    expect(c.cooldownSec, 3);
    await tester.pump(const Duration(seconds: 1));
    expect(c.cooldownSec, 2);
    await c.submit();
    expect(auth.submits, 1);
    c.dispose();
    await tester.pump(const Duration(seconds: 4));
    expect(c.cooldownSec, 2);
  });
  test('探测后改地址丢弃旧结果，离页后登录成功不写配置', () async {
    final auth = _Auth(),
        storage = _Storage(),
        c = _create(auth, storage: storage);
    final checking = c.checkConnection();
    c.gatewayAddressController.text = 'https://other.example.com';
    c.scheduleCaptchaReload();
    auth.probe.complete('旧地址');
    await checking;
    expect(c.connectionMessage, isNull);
    c.tokenController.text = 'test-token';
    final pending = c.submit();
    c.dispose();
    auth.result.complete(
      const AuthConfig(
        baseUrl: 'https://example.com',
        username: 'a',
        token: 't',
      ),
    );
    await pending;
    expect(storage.writes, 0);
  });
}
