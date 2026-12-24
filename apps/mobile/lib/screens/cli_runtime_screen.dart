import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/usage_text.dart';
import '../models/auth_config.dart';
import '../models/runtime_settings.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_button_style.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_toast.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';
import '../features/settings/state/cli_runtime_controller.dart';
part '../features/settings/ui/cli_runtime_cards.dart';
part '../features/settings/ui/cli_runtime_panels.dart';

/// 设置页「运行环境」独立子页：统一管理 ACP 并发上限与受管 CLI 安装/更新状态。
class CliRuntimeScreen extends StatefulWidget {
  const CliRuntimeScreen({
    super.key,
    required this.config,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final GatewayApi gatewayApi;

  @override
  State<CliRuntimeScreen> createState() => _CliRuntimeScreenState();
}

class _CliRuntimeScreenState extends State<CliRuntimeScreen> {
  static const _presetValues = [8, 16, 24, 32];

  late CliRuntimeController _c;
  void _bind() {
    _c = CliRuntimeController(
      config: widget.config,
      gatewayApi: widget.gatewayApi,
      success: (v) => AppToast.showSuccess(context, v),
      failure: (v) => AppToast.showError(context, v),
    );
    if (!widget.config.isDemo) _c.loadAll();
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(covariant CliRuntimeScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.config != widget.config ||
        oldWidget.gatewayApi != widget.gatewayApi) {
      _c.dispose();
      _bind();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Future<void> _confirmRuntime(
    ManagedRuntimeStatusModel runtime, {
    required bool isUpdate,
  }) async {
    final controller = _c;
    if (_c.mutatingRuntimeIds.contains(runtime.id)) return;

    if (isUpdate && runtime.requiresCodexRestartConfirm) {
      final confirmed = await showSettingsConfirmDialog(
        context: context,
        title: context.tr('更新 Codex CLI'),
        message: context.tr('更新期间会暂停并重启正在运行的 Codex 原生进程，确定继续更新吗？'),
        confirmLabel: context.tr('继续更新'),
        icon: Icons.system_update_alt_rounded,
      );
      if (!confirmed || !mounted) return;
    }
    if (controller == _c) {
      await controller.installOrUpdateRuntime(runtime, isUpdate: isUpdate);
    }
  }

  @override
  Widget build(BuildContext context) =>
      ListenableBuilder(listenable: _c, builder: _content);
  Widget _content(BuildContext context, Widget? child) {
    final loadingAll =
        _c.loadingSettings &&
        _c.loadingRuntimes &&
        _c.runtimes.isEmpty &&
        _c.runtimeSettings == null;
    if (widget.config.isDemo) {
      return SettingsScaffold(
        scrollBodyBehindAppBar: true,
        appBar: AppFloatingAppBar(title: Text(context.tr('运行环境'))),
        body: SettingsDemoUnavailableState(
          message: demoUnavailableMessage(),
          actionLabel: context.tr('连接空间'),
          onAction: () {
            Navigator.of(context).popUntil((route) => route.isFirst);
            DemoModeConfig.requestExitDemo();
          },
        ),
      );
    }
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('运行环境')),
        actions: [
          IconButton(
            key: const ValueKey('cli-runtime-check-updates-button'),
            tooltip: context.tr('检查更新'),
            onPressed: _c.checkingUpdates || _c.loadingRuntimes
                ? null
                : () => unawaited(_c.loadRuntimes(checkUpdate: true)),
            icon: _c.checkingUpdates
                ? const SizedBox.square(
                    dimension: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: loadingAll
          ? SettingsLoadingState(label: context.tr('正在加载运行环境状态…'))
          : SettingsPageBody(
              onRefresh: () => _c.loadAll(checkUpdate: false),
              children: [
                SettingsSectionLabel(context.tr('并发任务上限')),
                _buildConcurrencyPanel(context),
                const SettingsSectionGap(),
                SettingsSectionLabel(context.tr('内置工具引擎')),
                _buildRuntimesPanel(context),
              ],
            ),
    );
  }
}
