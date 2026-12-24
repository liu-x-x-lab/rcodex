import 'dart:async';
import 'package:flutter/material.dart';
import '../../../utils/view_controller.dart';
import '../../../l10n/app_text.dart';
import '../../../l10n/domains/usage_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/runtime_settings.dart';
import '../../../services/gateway_api.dart';
export '../../../services/gateway_api.dart' show GatewayApi;
export '../../../services/demo/demo_http_helpers.dart'
    show demoUnavailableMessage;
export '../../../services/demo/demo_mode_config.dart' show DemoModeConfig;

class CliRuntimeController extends ViewController {
  CliRuntimeController({
    required this.config,
    required this.gatewayApi,
    required this.success,
    required this.failure,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final ValueChanged<String> success;
  final ValueChanged<String> failure;
  final TextEditingController concurrencyController = TextEditingController();
  bool loadingSettings = true;
  bool savingSettings = false;
  String? settingsError;
  SystemRuntimeSettingsModel? runtimeSettings;

  bool loadingRuntimes = true;
  bool checkingUpdates = false;
  String? runtimesError;
  List<ManagedRuntimeStatusModel> runtimes = const [];
  final Set<String> mutatingRuntimeIds = <String>{};

  @override
  void dispose() {
    concurrencyController.dispose();
    super.dispose();
  }

  Future<void> loadAll({bool checkUpdate = false}) async {
    await Future.wait([
      _loadConcurrencySettings(),
      loadRuntimes(checkUpdate: checkUpdate),
    ]);
  }

  int _settingsSeq = 0, _runtimeSeq = 0;
  Future<void> _loadConcurrencySettings() async {
    if (savingSettings) return;
    final seq = ++_settingsSeq;
    final draft = concurrencyController.text;

    update(() {
      loadingSettings = true;
      settingsError = null;
    });
    try {
      final settings = await gatewayApi.fetchSystemRuntimeSettings(config);
      if (!mounted || seq != _settingsSeq) return;
      update(() {
        final lastSaved = runtimeSettings?.acpMaxProcesses.toString();
        runtimeSettings = settings;
        // 后台刷新只更新未编辑的并发值。
        if (concurrencyController.text == draft && draft == (lastSaved ?? "")) {
          concurrencyController.text = '${settings.acpMaxProcesses}';
        }
        loadingSettings = false;
      });
    } catch (error) {
      if (!mounted || seq != _settingsSeq) return;
      update(() {
        settingsError = _friendlyError(error);
        loadingSettings = false;
      });
    }
  }

  Future<void> loadRuntimes({bool checkUpdate = false}) async {
    final seq = ++_runtimeSeq;
    update(() {
      if (checkUpdate) {
        checkingUpdates = true;
      } else {
        loadingRuntimes = true;
      }
      runtimesError = null;
    });
    try {
      final items = await gatewayApi.fetchRuntimes(
        config,
        checkUpdate: checkUpdate,
      );
      if (!mounted || seq != _runtimeSeq) return;
      update(() {
        runtimes = items;
        loadingRuntimes = false;
        checkingUpdates = false;
      });
    } catch (error) {
      if (!mounted || seq != _runtimeSeq) return;
      update(() {
        runtimesError = _friendlyError(error);
        loadingRuntimes = false;
        checkingUpdates = false;
      });
    }
  }

  String _friendlyError(Object error) {
    final raw = error.toString().trim();
    if (raw.startsWith('Exception: ')) {
      return raw.substring('Exception: '.length).trim();
    }
    return raw;
  }

  Future<void> saveConcurrency() async {
    if (savingSettings) return;
    final bounds =
        runtimeSettings ??
        const SystemRuntimeSettingsModel(acpMaxProcesses: 16);
    final parsed = int.tryParse(concurrencyController.text.trim());
    if (parsed == null ||
        parsed < bounds.minAcpMaxProcesses ||
        parsed > bounds.maxAcpMaxProcesses) {
      failure(
        AppText.current(
          '请输入 ${bounds.minAcpMaxProcesses} 到 ${bounds.maxAcpMaxProcesses} 之间的整数',
        ),
      );
      return;
    }

    final submitted = concurrencyController.text;
    _settingsSeq++;
    loadingSettings = false;
    update(() => savingSettings = true);
    try {
      final updated = await gatewayApi.updateSystemRuntimeSettings(
        config,
        acpMaxProcesses: parsed,
      );
      if (!mounted) return;
      update(() {
        runtimeSettings = updated;
        if (concurrencyController.text == submitted) {
          concurrencyController.text = '${updated.acpMaxProcesses}';
        }
        settingsError = null;
        savingSettings = false;
      });
      success(UsageText.acpConcurrencySaved(updated.acpMaxProcesses));
    } catch (error) {
      if (!mounted) return;
      update(() => savingSettings = false);
      failure(_friendlyError(error));
    }
  }

  Future<void> installOrUpdateRuntime(
    ManagedRuntimeStatusModel runtime, {
    required bool isUpdate,
  }) async {
    if (mutatingRuntimeIds.contains(runtime.id)) return;

    update(() => mutatingRuntimeIds.add(runtime.id));
    try {
      final updated = isUpdate
          ? await gatewayApi.updateRuntime(config, runtime.id)
          : await gatewayApi.installRuntime(config, runtime.id);
      if (!mounted) return;
      update(() {
        // 防止安装前开始的检查更新请求覆盖安装回执。
        _runtimeSeq++;
        checkingUpdates = false;
        loadingRuntimes = false;
        runtimes = runtimes
            .map((item) => item.id == updated.id ? updated : item)
            .toList(growable: false);
        mutatingRuntimeIds.remove(runtime.id);
      });
      success(
        AppText.current(
          isUpdate
              ? '${updated.label} 已更新${updated.version != null ? ' (${updated.version})' : ''}'
              : '${updated.label} 安装完成',
        ),
      );
    } catch (error) {
      if (!mounted) return;
      update(() => mutatingRuntimeIds.remove(runtime.id));
      failure(_friendlyError(error));
    }
  }
}
