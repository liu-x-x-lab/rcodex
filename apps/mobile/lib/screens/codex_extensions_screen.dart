import 'dart:async';

import 'package:flutter/material.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../theme/app_layout_tokens.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/usage_text.dart';
import '../models/auth_config.dart';
import '../models/extension_center.dart';
import '../features/extensions/state/codex_extensions_controller.dart';
import '../widgets/app_toast.dart';
import '../widgets/codex_extension_center/app_list_view.dart';
import '../widgets/codex_extension_center/extension_category_bar.dart';
import '../widgets/codex_extension_center/extension_list_states.dart';
import '../widgets/codex_extension_center/extension_source_selector.dart';
import '../widgets/codex_extension_center/hook_list_view.dart';
import '../widgets/codex_extension_center/mcp_list_view.dart';
import '../widgets/codex_extension_center/plugin_list_view.dart';
import '../widgets/codex_extension_center/runtime_extension_list_view.dart';
import '../widgets/codex_extension_center/skill_list_view.dart';
import '../widgets/settings_ui.dart';

part '../features/extensions/ui/codex_extensions_body.dart';

class CodexExtensionsScreen extends StatefulWidget {
  const CodexExtensionsScreen({
    super.key,
    required this.config,
    required this.workspacePath,
    this.gatewayApi = const ExtensionsApi(),
  });

  final AuthConfig config;
  final String workspacePath;
  final ExtensionsApi gatewayApi;

  @override
  State<CodexExtensionsScreen> createState() => _CodexExtensionsScreenState();
}

class _CodexExtensionsScreenState extends State<CodexExtensionsScreen> {
  late CodexExtensionsController _c;
  @override
  void initState() {
    super.initState();
    _bind();
  }

  void _bind() {
    _c = CodexExtensionsController(
      config: widget.config,
      workspacePath: widget.workspacePath,
      gatewayApi: widget.gatewayApi,
      onError: (msg) => AppToast.showError(context, msg),
      onSuccess: (msg) => AppToast.showSuccess(context, msg),
      onNotice: (msg) => AppToast.show(context, msg),
      open: (uri) => launchUrl(uri, mode: LaunchMode.externalApplication),
      confirmUninstall: (plugin) => showSettingsConfirmDialog(
        context: context,
        title: context.tr('卸载插件'),
        message: UsageText.confirmPluginUninstall(plugin.displayName),
        confirmLabel: context.tr('卸载'),
        destructive: true,
        icon: Icons.delete_outline_rounded,
      ),
    );
    unawaited(_c.loadSources());
  }

  @override
  void didUpdateWidget(CodexExtensionsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.workspacePath != widget.workspacePath ||
        oldWidget.gatewayApi != widget.gatewayApi ||
        oldWidget.config.baseUrl != widget.config.baseUrl ||
        oldWidget.config.username != widget.config.username ||
        oldWidget.config.token != widget.config.token ||
        oldWidget.config.activeRemoteNodeId !=
            widget.config.activeRemoteNodeId) {
      _c.dispose();
      _bind();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _c,
    builder: (context, _) => _body(context),
  );
  Widget _body(BuildContext context) {
    final compact = MediaQuery.sizeOf(context).width <= 380;
    const horizontalPadding = AppLayoutTokens.spaceLg;
    final categoryError = _c.currentCategoryError();

    return SettingsScaffold(
      appBar: AppFloatingAppBar(
        title: Text(context.tr('扩展能力')),
        actions: [
          IconButton(
            tooltip: context.tr('刷新'),
            onPressed: _c.sourcesLoading || _c.currentCategoryLoading()
                ? null
                : () => unawaited(_c.refresh()),
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: _buildBody(
        compact: compact,
        horizontalPadding: horizontalPadding,
        categoryError: categoryError,
      ),
    );
  }
}
