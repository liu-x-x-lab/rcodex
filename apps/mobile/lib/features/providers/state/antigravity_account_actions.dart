part of 'antigravity_account_controller.dart';

extension AntigravityAccountActions on AntigravityAccountController {
  Future<void> saveSingleLabel() async {
    if (anyBusy || !providerEnabled) return;
    change(() {
      busy = true;
      _error = null;
      notice = null;
    });
    try {
      final result = await repository.updateAntigravityAccountLabel(
        config,
        providerId,
        singleLabelController.text.trim(),
      );
      if (!_active) return;
      final saved = result['accountLabel']?.toString().trim() ?? '';
      change(() {
        singleLabelController.text = saved;
        state = state?.copyWith(accountLabel: saved);
        notice = AppText.current('账号备注已保存');
      });
      _changed();
    } catch (error) {
      if (_active) {
        change(() => _error = _errorMessage(error, '保存账号备注失败，请重试。'));
      }
    } finally {
      if (_active) change(() => busy = false);
    }
  }

  Future<void> saveRowLabel(String accountId) async {
    if (anyBusy || !providerEnabled) return;
    final nextLabel = rowLabelController.text.trim();
    change(() {
      busy = true;
      _error = null;
      notice = null;
    });
    try {
      await repository.updateAntigravityAccountLabel(
        config,
        providerId,
        nextLabel,
        accountId: accountId,
      );
      if (!_active) return;
      change(() {
        final current = state;
        if (current != null) {
          state = current.copyWith(
            accounts: current.accounts
                .map(
                  (acc) => acc.id == accountId
                      ? acc.copyWith(label: nextLabel, accountLabel: nextLabel)
                      : acc,
                )
                .toList(growable: false),
          );
        }
        editingLabelAccountId = null;
        notice = AppText.current('账号备注已保存');
      });
      _changed();
    } catch (error) {
      if (_active) {
        change(() => _error = _errorMessage(error, '保存账号备注失败，请重试。'));
      }
    } finally {
      if (_active) change(() => busy = false);
    }
  }

  Future<void> switchAccount(String accountId) async {
    if (anyBusy || !providerEnabled) return;
    change(() {
      switchingAccountId = accountId;
      _error = null;
      busyWarning = null;
      notice = null;
    });
    try {
      final raw = await repository.switchAntigravityAccount(
        config,
        providerId,
        accountId,
      );
      if (!_active) return;
      if (raw['accounts'] is List || raw['activeAccountId'] != null) {
        change(() {
          _applyStateJson(raw);
          notice = AppText.current('已切换当前 Antigravity 账号');
        });
      } else {
        await _read(forceRefresh: true);
        if (_active) {
          change(() => notice = AppText.current('已切换当前 Antigravity 账号'));
        }
      }
      _changed();
    } catch (error) {
      if (!_active) return;
      change(() {
        if (_isRuntimeBusyError(error)) {
          busyWarning = AppText.current(
            'Antigravity CLI 正在执行对话或工具调用，已保留当前生效账号，请等待任务结束后再切换。',
          );
        } else {
          _error = _errorMessage(error, '切换账号失败，请稍后重试');
        }
      });
    } finally {
      if (_active) change(() => switchingAccountId = null);
    }
  }

  Future<void> refreshQuotas({String? accountId}) async {
    if (anyBusy || !providerEnabled) return;
    change(() {
      refreshingQuotaTarget = accountId ?? '__all__';
      _error = null;
      busyWarning = null;
      notice = null;
    });
    try {
      final raw = await repository.refreshAntigravityQuotas(
        config,
        providerId,
        accountId: accountId,
      );
      if (!_active) return;
      if (raw['accounts'] is List || raw['loggedIn'] != null) {
        change(() {
          _applyStateJson(raw);
          notice = AppText.current(
            accountId != null ? '已刷新该账号额度' : '已刷新全部账号额度',
          );
        });
      } else {
        await _read(forceRefresh: true);
        if (_active) {
          change(
            () => notice = AppText.current(
              accountId != null ? '已刷新该账号额度' : '已刷新全部账号额度',
            ),
          );
        }
      }
    } catch (error) {
      if (!_active) return;
      change(() {
        if (_isRuntimeBusyError(error)) {
          busyWarning = AppText.current(
            'Antigravity CLI 正在执行任务，部分额度探针暂被占用，请稍后再试。',
          );
        } else {
          _error = _errorMessage(error, '刷新额度失败，请稍后重试');
        }
      });
    } finally {
      if (_active) change(() => refreshingQuotaTarget = null);
    }
  }

  Future<void> removeAccount(AntigravityAccountItem target) async {
    if (anyBusy || !providerEnabled) return;
    change(() {
      busy = true;
      _error = null;
      busyWarning = null;
      notice = null;
    });
    try {
      final raw = await repository.removeAntigravityAccount(
        config,
        providerId,
        target.id,
      );
      if (!_active) return;
      if (raw['accounts'] is List || raw.containsKey('activeAccountId')) {
        change(() {
          _applyStateJson(raw);
          notice = AppText.current('已移除账号');
        });
      } else {
        await _read(forceRefresh: true);
        if (_active) {
          change(() => notice = AppText.current('已移除账号'));
        }
      }
      _changed();
    } catch (error) {
      if (!_active) return;
      change(() {
        if (_isRuntimeBusyError(error)) {
          busyWarning = AppText.current(
            'Antigravity CLI 正在执行任务，请结束当前任务后再移除账号。',
          );
        } else {
          _error = _errorMessage(error, '移除账号失败，请稍后重试');
        }
      });
    } finally {
      if (_active) change(() => busy = false);
    }
  }

  Future<void> toggleAutoFailover(bool enabled) async {
    if (anyBusy || !providerEnabled) return;
    change(() {
      togglingAutoFailover = true;
      _error = null;
      notice = null;
    });
    try {
      final raw = await repository.setAntigravityAutoFailover(
        config,
        providerId,
        enabled,
      );
      if (!_active) return;
      change(() {
        _applyStateJson(raw);
        notice = AppText.current(enabled ? '已开启额度受限自动切号' : '已关闭额度受限自动切号');
      });
    } catch (error) {
      if (_active) {
        change(() => _error = _errorMessage(error, '更新自动切号开关失败，请稍后重试'));
      }
    } finally {
      if (_active) change(() => togglingAutoFailover = false);
    }
  }

  Future<void> clearCooldown(String accountId, String scopeKey) async {
    final token = '$accountId:$scopeKey';
    if (anyBusy || !providerEnabled) return;
    change(() {
      clearingCooldownKey = token;
      _error = null;
      notice = null;
    });
    try {
      final raw = await repository.clearAntigravityCooldown(
        config,
        providerId,
        accountId,
        scopeKey: scopeKey,
      );
      if (!_active) return;
      if (raw['accounts'] is List || raw.containsKey('activeAccountId')) {
        change(() {
          _applyStateJson(raw);
          notice = AppText.current('已解除该账号冷却状态');
        });
      } else {
        await _read(forceRefresh: false);
        if (_active) {
          change(() => notice = AppText.current('已解除该账号冷却状态'));
        }
      }
      _changed();
    } catch (error) {
      if (_active) {
        change(() => _error = _errorMessage(error, '解除冷却失败，请稍后重试'));
      }
    } finally {
      if (_active) change(() => clearingCooldownKey = null);
    }
  }
}
