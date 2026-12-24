import 'dart:async';

import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../models/antigravity_account.dart';
import '../../../models/auth_config.dart';
import '../../../services/agent_provider_repository.dart';
import '../../../services/gateway_api_exception.dart';

part 'antigravity_account_actions.dart';

typedef AntigravityRepository = AgentProviderRepository;

class AntigravityAccountController extends ChangeNotifier {
  AntigravityAccountController({
    required this.config,
    required this.providerId,
    required this.repository,
    this.providerEnabled = true,
    this.onAccountChanged,
  });
  final AuthConfig config;
  final String providerId;
  final AgentProviderRepository repository;
  final bool providerEnabled;
  final VoidCallback? onAccountChanged;
  bool _disposed = false;
  bool get _active => !_disposed;
  String? get errorMessage => _error;
  void reportError(String message) => change(() => _error = message);
  void _changed() {
    if (_active) onAccountChanged?.call();
  }

  void change(VoidCallback fn) {
    if (!_active) return;
    fn();
    notifyListeners();
  }

  Future<void> refresh({bool forceRefresh = true}) async {
    if (anyBusy || !providerEnabled) return;
    await _read(forceRefresh: forceRefresh);
  }

  final TextEditingController codeController = TextEditingController();
  final TextEditingController pendingLabelController = TextEditingController();
  final TextEditingController singleLabelController = TextEditingController();
  final TextEditingController rowLabelController = TextEditingController();

  AntigravityAccountState? state;
  AntigravityPendingLogin? pendingLogin;
  String? pendingTargetLabel;
  String? editingLabelAccountId;
  String? switchingAccountId;
  String? refreshingQuotaTarget;
  String? clearingCooldownKey;
  bool togglingAutoFailover = false;
  bool busy = false;
  bool _reading = false;
  String? _error;
  String? busyWarning;
  String? notice;

  bool get anyBusy =>
      !_active ||
      _reading ||
      busy ||
      switchingAccountId != null ||
      refreshingQuotaTarget != null ||
      togglingAutoFailover ||
      clearingCooldownKey != null;

  @override
  void dispose() {
    _disposed = true;
    codeController.dispose();
    pendingLabelController.dispose();
    singleLabelController.dispose();
    rowLabelController.dispose();
    super.dispose();
  }

  bool _isRuntimeBusyError(Object error) {
    if (error is GatewayApiException) {
      if (error.code == 'antigravity_runtime_busy') return true;
      if (error.statusCode == 409 &&
          RegExp(
            r'busy|正在执行任务',
            caseSensitive: false,
          ).hasMatch(error.message)) {
        return true;
      }
    }
    return RegExp(
      r'antigravity_runtime_busy',
      caseSensitive: false,
    ).hasMatch(error.toString());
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

  void _applyStateJson(Map<String, dynamic> raw, {bool clearNotice = false}) {
    final next = AntigravityAccountState.fromJson(raw);
    final keepLabel =
        state != null &&
        state?.activeAccountId == next.activeAccountId &&
        singleLabelController.text != (state?.accountLabel ?? '');
    state = next;
    pendingLogin = next.pendingLogin;
    if (!keepLabel) singleLabelController.text = next.accountLabel ?? '';
    if (next.pendingLogin == null) {
      pendingTargetLabel = null;
      codeController.clear();
      pendingLabelController.clear();
    }
    _error = null;
    busyWarning = null;
    if (clearNotice) notice = null;
  }

  Future<void> _read({bool forceRefresh = true}) async {
    if (!_active || _reading || !providerEnabled) return;
    change(() => _reading = true);
    try {
      final raw = await repository.antigravityAccount(
        config,
        providerId,
        forceRefresh: forceRefresh,
      );
      if (!_active) return;
      change(() => _applyStateJson(raw, clearNotice: true));
    } catch (error) {
      if (_active) {
        change(() => _error = _errorMessage(error, '暂时无法读取账号状态，请重试。'));
      }
    } finally {
      change(() => _reading = false);
    }
  }

  Future<void> startLogin({
    String mode = 'active',
    String? accountId,
    String? initialLabel,
    String? targetLabel,
  }) async {
    if (anyBusy || !providerEnabled || pendingLogin != null) return;
    change(() {
      busy = true;
      _error = null;
      busyWarning = null;
      notice = null;
    });
    try {
      final raw = await repository.startAntigravityLogin(
        config,
        providerId,
        mode: mode,
        accountId: accountId,
      );
      final parsed = AntigravityPendingLogin.tryParse({
        ...raw,
        'mode': raw['mode'] ?? mode,
        if ((raw['accountId']?.toString().trim().isEmpty ?? true) &&
            (accountId?.trim().isNotEmpty ?? false))
          'accountId': accountId!.trim(),
      });
      if (parsed == null) {
        throw Exception('Antigravity 授权失败，请重试。');
      }
      if (!_active) return;
      change(() {
        pendingLogin = parsed;
        pendingTargetLabel = targetLabel?.trim();
        codeController.clear();
        pendingLabelController.text = initialLabel?.trim() ?? '';
      });
    } catch (error) {
      if (!_active) return;
      change(() {
        if (_isRuntimeBusyError(error)) {
          busyWarning = AppText.current(
            'Antigravity CLI 正在执行任务，请先等待或中止当前任务后再修改登录状态。',
          );
        } else {
          _error = _errorMessage(error, '无法发起授权登录，请确认没有正在执行的任务后重试。');
        }
      });
    } finally {
      if (_active) change(() => busy = false);
    }
  }

  Future<void> submitCode() async {
    final pending = pendingLogin;
    if (pending == null || anyBusy || !providerEnabled) return;
    final code = codeController.text.trim();
    if (code.isEmpty) {
      change(() => _error = AppText.current('请粘贴完整的授权码或授权落地页链接。'));
      return;
    }
    final labelToSave = pendingLabelController.text.trim();
    change(() {
      busy = true;
      _error = null;
      busyWarning = null;
      notice = null;
    });
    try {
      await repository.submitAntigravityLoginCode(
        config,
        providerId,
        pending.loginId,
        code,
        accountLabel: labelToSave.isEmpty ? null : labelToSave,
      );
      if (!_active) return;
      change(() {
        pendingLogin = null;
        pendingTargetLabel = null;
        codeController.clear();
        pendingLabelController.clear();
      });
      await _read(forceRefresh: true);
      if (_active) {
        change(() => notice = AppText.current('Antigravity 账号已登录'));
        _changed();
      }
    } catch (error) {
      if (!_active) return;
      change(() {
        if (_isRuntimeBusyError(error)) {
          busyWarning = AppText.current(
            'Antigravity CLI 正在执行任务，请结束当前任务后再提交授权。',
          );
        } else {
          pendingLogin = null;
          pendingTargetLabel = null;
          codeController.clear();
          pendingLabelController.clear();
          _error = _errorMessage(error, '授权验证失败，请重新发起授权。');
        }
      });
    } finally {
      if (_active) change(() => busy = false);
    }
  }

  Future<void> cancelLogin() async {
    final loginId = pendingLogin?.loginId;
    if (loginId == null || anyBusy) return;
    change(() => busy = true);
    try {
      await repository.cancelAntigravityLogin(
        config,
        providerId,
        loginId: loginId,
      );
      if (!_active) return;
      change(() {
        pendingLogin = null;
        pendingTargetLabel = null;
        codeController.clear();
        pendingLabelController.clear();
        _error = null;
      });
    } catch (error) {
      if (_active) {
        change(() => _error = _errorMessage(error, '取消授权失败，请稍后重试。'));
      }
    } finally {
      if (_active) change(() => busy = false);
    }
  }

  Future<void> logout([AntigravityAccountItem? target]) async {
    if (anyBusy || !providerEnabled) return;
    change(() {
      busy = true;
      _error = null;
      busyWarning = null;
      notice = null;
    });
    try {
      await repository.logoutAntigravityAccount(
        config,
        providerId,
        accountId: target?.id,
      );
      await _read(forceRefresh: true);
      if (_active) _changed();
    } catch (error) {
      if (!_active) return;
      change(() {
        if (_isRuntimeBusyError(error)) {
          busyWarning = AppText.current(
            'Antigravity CLI 正在执行任务，请结束当前任务后再退出登录。',
          );
        } else {
          _error = _errorMessage(error, '退出失败，请结束当前任务后重试。');
        }
      });
    } finally {
      if (_active) change(() => busy = false);
    }
  }
}
