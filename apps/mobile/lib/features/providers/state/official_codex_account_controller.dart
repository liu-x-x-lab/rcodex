import 'dart:async';

import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/codex_official_account.dart';
import '../../../services/agent_provider_repository.dart';
import '../../../services/gateway_api_exception.dart';

import 'provider_quota_controller.dart';

typedef OfficialAccountRepository = AgentProviderRepository;

class OfficialCodexAccountController extends ChangeNotifier {
  OfficialCodexAccountController({
    required this.config,
    required this.providerId,
    required this.repository,
    required this.providerEnabled,
    required this.confirmRemoval,
  }) {
    _initAccount();
  }
  final AuthConfig config;
  final String providerId;
  final AgentProviderRepository repository;
  final bool providerEnabled;
  final Future<bool> Function(bool remove, String label) confirmRemoval;
  bool _disposed = false;
  bool get _active => !_disposed;
  void change(VoidCallback action) {
    if (!_active) return;
    action();
    notifyListeners();
  }

  Map<String, dynamic>? account;
  CodexOfficialAccountState? accountState;
  Map<String, dynamic>? login;
  Timer? _pollTimer;
  DateTime? _pollDeadline;
  final note = TextEditingController();
  String? editing;
  bool busy = false;
  bool get locked =>
      reading ||
      anyBusy ||
      !providerEnabled ||
      login != null ||
      editing != null;
  bool reading = false;
  int _accountSeq = 0;
  late ProviderQuotaSummaryController quota;
  bool togglingAutoFailover = false;
  String? switchingAccountId;
  String? clearingCooldownKey;
  String? error;

  bool get anyBusy =>
      busy ||
      quota.refreshing ||
      togglingAutoFailover ||
      switchingAccountId != null ||
      clearingCooldownKey != null;

  void _initAccount() {
    quota = ProviderQuotaSummaryController(
      config: config,
      loader: repository.fetchProviderQuotaSummary,
    )..addListener(_quotaChanged);
    if (providerEnabled) {
      unawaited(refresh());
      unawaited(quota.load());
    }
  }

  void _quotaChanged() => change(() {});

  @override
  void dispose() {
    _disposed = true;
    note.dispose();
    quota.dispose();
    _pollTimer?.cancel();
    super.dispose();
  }

  String _errorMessage(Object error, String fallback) {
    if (error is GatewayApiException && error.message.trim().isNotEmpty) {
      return AppText.current(error.message.trim());
    }
    final raw = error
        .toString()
        .replaceFirst(RegExp(r'^Exception:\s*'), '')
        .trim();
    if (raw.isNotEmpty && raw != 'Exception') {
      return AppText.current(raw);
    }
    return AppText.current(fallback);
  }

  Future<void> refresh() async {
    if (!_active || reading || !providerEnabled) return;
    final seq = ++_accountSeq;
    reading = true;
    try {
      final result = await repository.officialAccount(config, providerId);
      if (!_active || seq != _accountSeq) return;
      change(() {
        account = result;
        accountState = CodexOfficialAccountState.fromJson(result);
        error = null;
      });
      // 新增或重授时其他账号可能仍在线，不能用全局登录态判断本次授权完成。
      if (login != null &&
          (result.containsKey('pendingLogin')
              ? result['pendingLogin'] == null
              : result['loggedIn'] == true && login?['accountId'] == null)) {
        unawaited(quota.load(clearPrevious: true));
        _pollTimer?.cancel();
        change(() {
          login = null;
          _pollTimer = null;
          _pollDeadline = null;
        });
      }
    } catch (error) {
      if (_active && seq == _accountSeq && _pollTimer == null) {
        change(() => this.error = _errorMessage(error, '暂时无法读取账号状态，请重试。'));
      }
    } finally {
      if (_active && seq == _accountSeq) change(() => reading = false);
    }
  }

  Future<void> startLogin({String? accountId, bool add = false}) async {
    if (!_active || locked) return;
    final scope = quota;
    change(() {
      busy = true;
      error = null;
    });
    try {
      final authorization = add || accountId != null
          ? await repository.codexAccountAction(
              config,
              providerId,
              'login',
              accountId: accountId,
            )
          : await repository.startOfficialLogin(config, providerId);
      if (!_active || scope != quota) return;
      change(() => login = authorization);
      // 授权页面才轮询，单飞且最长十分钟；离开页面不再查询。
      _pollDeadline = DateTime.now().add(const Duration(minutes: 10));
      _pollTimer?.cancel();
      _pollTimer = Timer.periodic(const Duration(seconds: 3), (timer) {
        if (DateTime.now().isAfter(_pollDeadline!)) {
          timer.cancel();
          if (_active && scope == quota) {
            change(() {
              login = null;
              _pollTimer = null;
              _pollDeadline = null;
              error = AppText.current('授权已超时，请重新登录。');
            });
          }
          return;
        }
        unawaited(refresh());
      });
    } catch (error) {
      if (_active && scope == quota) {
        change(
          () => this.error = _errorMessage(error, '无法发起官方登录，请确认没有正在执行的任务后重试。'),
        );
      }
    } finally {
      if (_active && scope == quota) change(() => busy = false);
    }
  }

  Future<void> cancelLogin() async {
    final id = login?['loginId']?.toString();
    if (!_active || busy || id == null) return;
    change(() => busy = true);
    try {
      await repository.cancelOfficialLogin(config, providerId, id);
      _pollTimer?.cancel();
      if (_active) {
        change(() {
          login = null;
          _pollTimer = null;
        });
      }
    } catch (error) {
      if (_active) {
        change(() => this.error = _errorMessage(error, '取消授权失败，请稍后重试。'));
      }
    } finally {
      if (_active) change(() => busy = false);
    }
  }

  Future<void> changeAccount(
    String action, [
    CodexOfficialAccountSlot? slot,
  ]) async {
    final scope = quota;
    final labeling = action == 'label';
    if (!_active || reading || anyBusy || !providerEnabled || login != null) {
      return;
    }
    if (!labeling) {
      final remove = action == 'remove';
      final confirmed = await confirmRemoval(
        remove,
        slot?.effectiveLabel ?? account?['email']?.toString() ?? 'Codex',
      );
      if (!confirmed || !_active || scope != quota || locked) return;
    }
    change(() {
      busy = true;
      error = null;
    });
    try {
      if (slot == null) {
        await repository.logoutOfficialAccount(config, providerId);
      } else {
        await repository.codexAccountAction(
          config,
          providerId,
          action,
          accountId: slot.id,
          label: labeling ? note.text.trim() : null,
        );
      }
      if (!_active || scope != quota) return;
      change(() => editing = null);
      if (!labeling) unawaited(quota.load(clearPrevious: true));
      _accountSeq++;
      reading = false;
      await refresh();
    } catch (error) {
      if (_active && scope == quota) {
        change(() => this.error = _errorMessage(error, '账号操作失败，请重试。'));
      }
    } finally {
      if (_active && scope == quota) change(() => busy = false);
    }
  }

  Future<void> toggleAutoFailover(bool enabled) async {
    if (!_active || locked) return;
    change(() {
      togglingAutoFailover = true;
      error = null;
    });
    try {
      final result = await repository.setCodexAutoFailover(
        config,
        providerId,
        enabled,
      );
      if (!_active) return;
      change(() {
        account = result;
        accountState = CodexOfficialAccountState.fromJson(result);
      });
    } catch (error) {
      if (_active) {
        change(() => this.error = _errorMessage(error, '更新自动切号开关失败，请稍后重试。'));
      }
    } finally {
      if (_active) change(() => togglingAutoFailover = false);
    }
  }

  Future<void> switchAccount(String accountId) async {
    if (!_active || locked) return;
    final scope = quota;
    change(() {
      switchingAccountId = accountId;
      error = null;
    });
    try {
      final result = await repository.switchOfficialCodexAccount(
        config,
        providerId,
        accountId,
      );
      if (!_active || scope != quota) return;
      // 切换前发起的账号读取不能覆盖新生效账号。
      _accountSeq++;
      reading = false;
      unawaited(quota.load());
      if (result['accounts'] is List || result.containsKey('activeAccountId')) {
        change(() {
          account = result;
          accountState = CodexOfficialAccountState.fromJson(result);
        });
      } else {
        await refresh();
      }
    } catch (error) {
      if (_active && scope == quota) {
        change(() => this.error = _errorMessage(error, '切换账号失败，请稍后重试。'));
      }
    } finally {
      if (_active && scope == quota) {
        change(() => switchingAccountId = null);
      }
    }
  }

  Future<void> clearCooldown(String accountId, String scopeKey) async {
    final token = '$accountId:$scopeKey';
    if (!_active || locked) return;
    change(() {
      clearingCooldownKey = token;
      error = null;
    });
    try {
      final result = await repository.clearCodexCooldown(
        config,
        providerId,
        accountId,
        scopeKey: scopeKey,
      );
      if (!_active) return;
      if (result['accounts'] is List || result.containsKey('activeAccountId')) {
        change(() {
          account = result;
          accountState = CodexOfficialAccountState.fromJson(result);
        });
      } else {
        await refresh();
      }
    } catch (error) {
      if (_active) {
        change(() => this.error = _errorMessage(error, '解除冷却失败，请稍后重试。'));
      }
    } finally {
      if (_active) change(() => clearingCooldownKey = null);
    }
  }

  Future<void> openAuthorization(Future<bool> Function(Uri) open) async {
    final current = login;
    if (!_active || current == null) return;
    final uri = Uri.tryParse(current['verificationUrl']?.toString() ?? '');
    if (uri == null || uri.scheme != 'https' || uri.host != 'auth.openai.com') {
      return;
    }
    try {
      if (await open(uri)) return;
    } catch (_) {
      /* 外部浏览器不可用时，保留可复制的链接。 */
    }
    if (identical(login, current)) {
      change(() => error = AppText.current('无法打开授权页面，请在浏览器中完成授权。'));
    }
  }
}
