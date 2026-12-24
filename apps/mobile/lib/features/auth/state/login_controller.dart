export '../../../services/auth_service.dart' show AuthService;
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../build_config.dart';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/gateway_connection_qr.dart';
import '../../../services/auth_service.dart';
import '../../../services/demo/demo_mode_config.dart';
import '../../../services/gateway_api_exception.dart';
import '../../../services/gateway_endpoint.dart';
import '../../../services/local_storage_service.dart';
import '../../../services/token_input_parser.dart';

part 'login_challenge.dart';

enum AuthMode { token, password }

class LoginController extends ChangeNotifier {
  LoginController({
    required this.authService,
    required this.storageService,
    required this.onLoginSuccess,
    this.settingsFlow = false,
    this.persistAuthConfig = true,
    required this.validate,
    required this.unfocus,
    required this.notice,
  }) {
    gatewayAddressController = TextEditingController(
      text: BuildConfig.defaultGatewayUrl,
    );
    usernameController.addListener(_updateDemoMatch);
    passwordController.addListener(_updateDemoMatch);
  }
  final AuthService authService;
  final LocalStorageService storageService;
  final ValueChanged<AuthConfig> onLoginSuccess;
  final bool settingsFlow, persistAuthConfig;
  final bool Function() validate;
  final VoidCallback unfocus;
  final ValueChanged<String> notice;
  bool _disposed = false;
  bool get mounted => !_disposed;
  int _captchaRevision = 0, _probeRevision = 0;
  void _change(VoidCallback action) {
    if (!mounted) return;
    action();
    notifyListeners();
  }

  static bool hasToken(String? value) =>
      extractAccessToken(value ?? '').token.isNotEmpty;
  static const addressLimit = GatewayEndpoint.maxUserInputLength;
  static String normalize(String address) =>
      GatewayEndpoint.normalizeUserInput(address);
  void toggleToken() => _change(() => showToken = !showToken);
  void togglePassword() => _change(() => showPassword = !showPassword);
  late final TextEditingController gatewayAddressController;
  final tokenController = TextEditingController();
  final usernameController = TextEditingController(text: 'admin');
  final passwordController = TextEditingController();
  final captchaController = TextEditingController();

  Timer? _captchaReloadTimer;
  Timer? _cooldownTimer;
  AuthMode mode = AuthMode.token;
  bool showToken = false;
  bool showPassword = false;
  bool submitting = false;
  bool checkingConnection = false;
  bool loadingCaptcha = false;
  bool _captchaLoadedOnce = false;
  bool tokenUnsupported = false;
  int cooldownSec = 0;

  AuthCaptchaChallenge? captchaChallenge;
  String? _captchaBaseUrl;
  String? errorMessage;
  String? connectionMessage;

  bool _demoMatch = false;
  bool get demoPassword =>
      !settingsFlow && mode == AuthMode.password && _demoMatch;

  void _updateDemoMatch() {
    final matches = DemoModeConfig.matchesDemoCredentials(
      username: usernameController.text,
      password: passwordController.text,
    );
    // 仅在进入或退出演示账密时刷新，避免逐字重建表单。
    if (matches != _demoMatch) _change(() => _demoMatch = matches);
  }

  @override
  void dispose() {
    _disposed = true;
    _captchaReloadTimer?.cancel();
    _cooldownTimer?.cancel();
    gatewayAddressController.dispose();
    tokenController.dispose();
    usernameController.dispose();
    passwordController.dispose();
    captchaController.dispose();
    super.dispose();
  }

  String? get _safeAddress {
    try {
      return gatewayBaseUrl;
    } on FormatException {
      return null;
    }
  }

  String get gatewayBaseUrl =>
      GatewayEndpoint.normalizeUserInput(gatewayAddressController.text);

  Future<void> pasteTokenFromClipboard() async {
    if (!mounted || submitting) return;
    final previous = tokenController.text;
    final data = await Clipboard.getData(Clipboard.kTextPlain);
    if (!mounted ||
        submitting ||
        mode != AuthMode.token ||
        tokenController.text != previous) {
      return;
    }
    final raw = data?.text ?? '';
    if (raw.trim().isEmpty) {
      notice(AppText.current('剪贴板为空'));
      return;
    }

    final parsed = extractAccessToken(raw);
    var filledAddress = false;
    _change(() {
      tokenUnsupported = false;
      errorMessage = null;
      tokenController.text = parsed.token;
      final currentAddr = gatewayAddressController.text.trim();
      final isDefaultAddr =
          currentAddr.isEmpty ||
          currentAddr == BuildConfig.defaultGatewayUrl.trim();
      if (parsed.baseUrl != null && isDefaultAddr) {
        _invalidatePending();
        gatewayAddressController.text = parsed.baseUrl!;
        filledAddress = true;
      }
      if (filledAddress) {
        connectionMessage = AppText.current('已从链接识别网关地址与令牌');
      } else if (parsed.extracted) {
        connectionMessage = AppText.current('已自动提取令牌');
      } else {
        connectionMessage = null;
      }
    });
  }

  void enterDemoMode() {
    if (!mounted || submitting || settingsFlow) return;
    // 演示入口不消费密码模式正在加载的验证码。
    unfocus();
    _change(() {
      tokenUnsupported = false;
      errorMessage = null;
      connectionMessage = null;
    });
    onLoginSuccess(DemoModeConfig.createDemoAuthConfig());
  }

  Future<void> submit() async {
    if (!mounted || submitting || cooldownSec > 0) return;
    if (!settingsFlow) {
      if (mode == AuthMode.token &&
          DemoModeConfig.matchesDemoToken(tokenController.text)) {
        enterDemoMode();
        return;
      }
      if (demoPassword) {
        enterDemoMode();
        return;
      }
    }
    if (loadingCaptcha && mode == AuthMode.password) return;
    if (!validate()) {
      return;
    }

    if (mode == AuthMode.token) {
      await _submitTokenLogin();
      return;
    }
    await _submitPasswordLogin();
  }

  Future<void> _submitTokenLogin() async {
    final parsed = extractAccessToken(tokenController.text);
    if (parsed.token != tokenController.text) {
      tokenController.text = parsed.token;
    }
    final cleanToken = parsed.token.trim();
    if (cleanToken.isEmpty) {
      _change(() {
        errorMessage = AppText.current('请输入访问令牌');
        connectionMessage = null;
      });
      return;
    }

    await _authenticate(
      () => authService.tokenLogin(baseUrl: gatewayBaseUrl, token: cleanToken),
      token: true,
    );
  }

  Future<void> _submitPasswordLogin() async {
    if (captchaChallenge == null || _captchaBaseUrl != gatewayBaseUrl) {
      await loadCaptcha();
      if (mounted &&
          mode == AuthMode.password &&
          captchaChallenge != null &&
          _captchaBaseUrl == _safeAddress) {
        _change(() => errorMessage = AppText.current('验证码已刷新，请重新输入后登录。'));
      }
      return;
    }
    await _authenticate(
      () => authService.login(
        baseUrl: gatewayBaseUrl,
        username: usernameController.text,
        password: passwordController.text,
        captchaId: captchaChallenge!.captchaId,
        captchaAnswer: captchaController.text,
      ),
      password: true,
    );
  }

  Future<void> applyScan(GatewayConnectionQrPayload payload) async {
    if (!mounted || submitting) return;
    gatewayAddressController.text = payload.baseUrl;
    final name = payload.username?.trim();
    if (name != null && name.isNotEmpty) usernameController.text = name;
    _clearCaptcha();
    await _authenticate(() => authService.qrLogin(payload));
  }

  Future<void> _authenticate(
    Future<AuthConfig> Function() request, {
    bool token = false,
    bool password = false,
  }) async {
    if (!mounted || submitting) return;
    _invalidatePending();
    _change(() {
      submitting = true;
      tokenUnsupported = false;
      errorMessage = null;
      connectionMessage = null;
    });
    try {
      final config = await request();
      if (!mounted) return;
      if (persistAuthConfig) await storageService.saveAuthConfig(config);
      if (mounted) onLoginSuccess(config);
    } catch (error) {
      if (!mounted) return;
      if (error is GatewayApiException) {
        if (token &&
            (error.statusCode == 404 ||
                error.code == 'token_login_unsupported')) {
          _change(() => tokenUnsupported = true);
          return;
        }
        if ((token || password) &&
            (error.statusCode == 429 || error.code == 'rate_limited')) {
          _startCooldown(error.retryAfterSec ?? 60);
          return;
        }
      }
      _change(
        () => errorMessage = error is GatewayApiException
            ? error.message
            : error.toString().replaceFirst('Exception: ', ''),
      );
      if (mode == AuthMode.password) await loadCaptcha(clearError: false);
    } finally {
      if (mounted) _change(() => submitting = false);
    }
  }

  Future<void> checkConnection() async {
    if (!mounted || checkingConnection || submitting) return;
    final revision = ++_probeRevision;
    if (gatewayAddressController.text.trim().isEmpty) {
      _change(() {
        errorMessage = AppText.current('请先填写 Gateway 地址，再执行连接自检。');
        connectionMessage = null;
      });
      return;
    }

    _change(() {
      checkingConnection = true;
      tokenUnsupported = false;
      errorMessage = null;
      connectionMessage = null;
    });

    try {
      final message = await authService.checkGateway(gatewayBaseUrl);
      if (!mounted || revision != _probeRevision) {
        return;
      }
      _change(() {
        connectionMessage = message;
      });
      if (mode == AuthMode.password) {
        await loadCaptcha();
      }
    } catch (error) {
      if (!mounted || revision != _probeRevision) {
        return;
      }
      _change(() {
        errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted && revision == _probeRevision) {
        _change(() {
          checkingConnection = false;
        });
      }
    }
  }
}
