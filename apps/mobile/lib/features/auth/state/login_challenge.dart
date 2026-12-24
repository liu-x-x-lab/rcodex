part of 'login_controller.dart';

/// 验证码与冷却倒计时共用登录页生命周期，定时器由主控制器统一释放。
extension LoginChallenge on LoginController {
  void _clearCaptcha() {
    captchaChallenge = null;
    _captchaBaseUrl = null;
    captchaController.clear();
  }

  void _startCooldown(int seconds) {
    _cooldownTimer?.cancel();
    _change(() {
      cooldownSec = seconds > 0 ? seconds : 60;
      tokenUnsupported = false;
      errorMessage = null;
    });
    _cooldownTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      _change(() {
        if (cooldownSec <= 1) {
          cooldownSec = 0;
          timer.cancel();
        } else {
          cooldownSec -= 1;
        }
      });
    });
  }

  void switchAuthMode(AuthMode target) {
    if (!mounted || submitting || mode == target) return;
    _change(() {
      mode = target;
      _invalidatePending();
      tokenUnsupported = false;
      errorMessage = null;
      connectionMessage = null;
    });
    if (target == AuthMode.password &&
        (!_captchaLoadedOnce || _captchaBaseUrl != _safeAddress)) {
      unawaited(loadCaptcha(clearError: false));
    }
  }

  void _invalidatePending() {
    _captchaRevision++;
    _probeRevision++;
    _captchaReloadTimer?.cancel();
    loadingCaptcha = false;
    checkingConnection = false;
  }

  void scheduleCaptchaReload() {
    if (!mounted) return;
    _invalidatePending();
    connectionMessage = null;
    if (mode != AuthMode.password) {
      _change(_clearCaptcha);
      return;
    }
    _change(_clearCaptcha);

    if (gatewayAddressController.text.trim().isEmpty) {
      return;
    }
    _captchaReloadTimer = Timer(const Duration(milliseconds: 450), () {
      if (mounted && !submitting && mode == AuthMode.password) {
        unawaited(loadCaptcha(clearError: false));
      }
    });
  }

  void refreshCaptchaNow({bool clearError = true}) {
    if (!mounted || submitting) return;
    _captchaReloadTimer?.cancel();
    _change(_clearCaptcha);
    if (mode == AuthMode.password) {
      unawaited(loadCaptcha(clearError: clearError));
    }
  }

  Future<void> loadCaptcha({bool clearError = true}) async {
    if (!mounted || mode != AuthMode.password) return;
    _captchaReloadTimer?.cancel();
    // 即使地址相同，也仅接纳最后一次刷新的验证码。
    final revision = ++_captchaRevision;
    _change(() {
      loadingCaptcha = true;
      if (clearError) {
        errorMessage = null;
      }
    });

    try {
      final requestBaseUrl = gatewayBaseUrl;
      final challenge = await authService.fetchCaptcha(requestBaseUrl);
      if (!mounted ||
          revision != _captchaRevision ||
          requestBaseUrl != _safeAddress) {
        return;
      }
      _change(() {
        captchaChallenge = challenge;
        _captchaBaseUrl = requestBaseUrl;
        _captchaLoadedOnce = true;
        captchaController.clear();
      });
    } catch (error) {
      if (!mounted || revision != _captchaRevision) {
        return;
      }
      _change(() {
        captchaChallenge = null;
        _captchaBaseUrl = null;
        if (clearError && !demoPassword) {
          errorMessage = error.toString().replaceFirst('Exception: ', '');
        }
      });
    } finally {
      if (mounted && revision == _captchaRevision) {
        _change(() {
          loadingCaptcha = false;
        });
      }
    }
  }
}
