import '../features/providers/state/antigravity_account_controller.dart';
import '../theme/app_density_tokens.dart';
import 'dart:async';

import 'codex_memory_settings_screen.dart';

import 'package:flutter/material.dart';
import '../features/providers/state/provider_draft_helpers.dart'
    show sameProviderConnection;
import '../widgets/app_floating_app_bar.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/settings_scaffold.dart';

import '../l10n/app_text.dart';
import '../models/agent_provider_config.dart';
import '../models/auth_config.dart';
import '../widgets/official_codex_account_panel.dart';
import '../widgets/antigravity_account_panel.dart';
import '../widgets/provider_model_list_editor.dart';
import '../widgets/pi_model_settings.dart';
import '../widgets/pi_model_edit_dialog.dart';
import '../widgets/provider_model_capabilities_panel.dart';
import '../widgets/settings_ui.dart';

import '../features/providers/state/agent_provider_edit_controller.dart';
import '../routing/app_router.dart';
import '../di/app_scope.dart';

part '../features/providers/ui/agent_provider_edit_sections.dart';
part '../features/providers/ui/agent_provider_pi_editor.dart';

class AgentProviderEditScreen extends StatefulWidget {
  const AgentProviderEditScreen({
    super.key,
    required this.namespaceId,
    required this.config,
    required this.repository,
    required this.type,
    this.provider,
  });

  final String namespaceId;
  final AuthConfig config;
  final ProviderEditRepository repository;
  final AgentProviderType type;
  final AgentProviderConfigModel? provider;

  @override
  State<AgentProviderEditScreen> createState() =>
      _AgentProviderEditScreenState();
}

class _AgentProviderEditScreenState extends State<AgentProviderEditScreen> {
  late AgentProviderEditController _c;
  AgentProviderConfigModel? get _provider => _c.currentProvider;
  // 账号与模型状态由同一页面监听，避免子面板重复请求及跨网关串错。
  AntigravityAccountController? _account;
  void _attachAccount() {
    if (_c.type != AgentProviderType.antigravity || _provider == null) return;
    _account = AntigravityAccountController(
      config: widget.config,
      providerId: _provider!.id,
      repository: widget.repository,
      providerEnabled: _provider!.enabled,
    );
    unawaited(_account!.refresh(forceRefresh: false));
  }

  String _normalize(String? text) =>
      (text ?? '').trim().replaceAll(RegExp(r'[。.!！?？\s]+$'), '');
  bool _network(String? text) => RegExp(
    r'超时|断开连接|无法连接网关|网关不可达|timed? ?out|unreachable|connection refused',
    caseSensitive: false,
  ).hasMatch(text ?? '');
  String? get _error => _c.messageIsError ? _c.message : null;
  bool get _sameError =>
      _error != null &&
      _normalize(_error) == _normalize(_account?.errorMessage);
  String? get _mergedError => _account == null
      ? null
      : _sameError || _network(_error)
      ? _error
      : _network(_account?.errorMessage)
      ? _account?.errorMessage
      : null;
  Widget _banner(String error) {
    final tokens = context.appThemeTokens;
    final busy = _c.busy || _account!.anyBusy;
    return Container(
      margin: EdgeInsets.only(
        bottom: context.appDensityTokens.compact ? 10 : 14,
      ),
      padding: const EdgeInsets.fromLTRB(12, 8, 6, 8),
      decoration: BoxDecoration(
        color: Color.alphaBlend(tokens.dangerSoft, tokens.pageBackground),
        borderRadius: BorderRadius.circular(
          context.appDensityTokens.controlRadius,
        ),
      ),
      child: Row(
        children: [
          Icon(Icons.error_outline_rounded, size: 17, color: tokens.danger),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              error,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 12.5,
                height: 1.35,
                color: tokens.danger,
              ),
            ),
          ),
          const SizedBox(width: 6),
          TextButton(
            style: TextButton.styleFrom(
              minimumSize: const Size(44, 44),
              foregroundColor: tokens.danger,
              padding: const EdgeInsets.symmetric(horizontal: 10),
            ),
            onPressed: busy
                ? null
                : () async {
                    await Future.wait([
                      _account!.refresh(),
                      _c.refreshModels(_confirmReplaceModels),
                    ]);
                  },
            child: busy
                ? SizedBox.square(
                    dimension: 14,
                    child: CircularProgressIndicator(
                      strokeWidth: 1.8,
                      color: tokens.danger,
                    ),
                  )
                : Text(AppText.current('重试')),
          ),
        ],
      ),
    );
  }

  bool _allowPop = false;
  AgentProviderEditController _create() => AgentProviderEditController(
    type: widget.type,
    config: widget.config,
    namespaceId: widget.namespaceId,
    repository: widget.repository,
    provider: widget.provider,
  );
  @override
  void initState() {
    super.initState();
    _c = _create();
    _attachAccount();
  }

  @override
  void didUpdateWidget(AgentProviderEditScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.type != widget.type ||
        oldWidget.provider?.id != widget.provider?.id ||
        oldWidget.namespaceId != widget.namespaceId ||
        !sameProviderConnection(oldWidget.config, widget.config)) {
      _account?.dispose();
      _account = null;
      _c.dispose();
      _allowPop = false;
      _c = _create();
      _attachAccount();
    }
  }

  @override
  void dispose() {
    _account?.dispose();
    _account = null;
    _c.dispose();
    super.dispose();
  }

  Future<bool> _confirmReplaceModels() => showSettingsConfirmDialog(
    context: context,
    title: AppText.current('替换模型列表'),
    message: AppText.current('模型列表将被替换，其他未保存修改会保留。刷新使用已保存的服务地址和密钥。'),
    confirmLabel: AppText.current('替换模型'),
    icon: Icons.refresh_rounded,
  );
  Future<void> _confirmLeave() async {
    if (_c.saving || _c.testing || _c.refreshing || _c.deleting) return;
    final current = _c;
    final leave = await showSettingsConfirmDialog(
      context: context,
      title: AppText.current('放弃未保存修改'),
      message: AppText.current('当前修改尚未保存，确定返回吗？'),
      confirmLabel: AppText.current('放弃修改'),
    );
    if (!mounted || !identical(current, _c) || !leave) return;
    setState(() => _allowPop = true);
    AppScope.read(context).binding.addPostFrameCallback((_) {
      if (mounted && identical(current, _c)) Navigator.of(context).pop();
    });
  }

  Future<void> _delete() async {
    final current = _c;
    if (current.busy) return;
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: AppText.current('删除模型服务'),
      message: AppText.current('删除后，新会话将不能再使用这个模型服务。'),
      confirmLabel: AppText.current('删除'),
      destructive: true,
      icon: Icons.delete_outline_rounded,
    );

    if (!confirmed || !mounted || !identical(current, _c)) return;
    if (await current.delete() && mounted && identical(current, _c)) {
      Navigator.of(context).pop(true);
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([_c, _account]),
    builder: (context, _) => _buildPage(context),
  );
  Widget _buildPage(BuildContext context) {
    final busy = _c.busy;
    return PopScope(
      canPop: _allowPop || (!busy && !_c.hasUnsavedChanges),
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_confirmLeave());
      },
      child: SettingsScaffold(
        scrollBodyBehindAppBar: true,
        appBar: AppFloatingAppBar(
          title: Text(
            _provider == null
                ? AppText.current('新增模型服务')
                : _c.displayNameController.text,
          ),
          actions: [
            FilledButton(
              key: const ValueKey('save-agent-provider-button'),
              onPressed: busy ? null : () => unawaited(_c.save()),
              child: Text(AppText.current(_c.saving ? '保存中...' : '保存')),
            ),
          ],
        ),
        body: SettingsPageBody(
          children: [
            if (_mergedError case final error?) _banner(error),
            SettingsSectionLabel(AppText.current('基本信息')),
            SettingsPanel(
              children: [
                _enabledSwitch(),
                _field(
                  key: 'agent-provider-display-name-field',
                  controller: _c.displayNameController,
                  label: AppText.current('显示名称'),
                ),
                ..._typeFields(),
              ],
            ),
            if (_c.type.supportsModels) ...[
              const SettingsSectionGap(),
              ProviderModelListEditor(
                key: const ValueKey('agent-provider-models-field'),
                models: _c.models,
                enabled: !busy,
                allowEmptyDefault: _c.type.allowEmptyDefault,
                defaultModel: _c.defaultModelController?.text,
                onDefaultChanged: _c.defaultModelController == null
                    ? null
                    : (value) {
                        _c.defaultModelController!.text = value;
                      },
                onChanged: (models) => _c.change(() {
                  _c.models = models;
                  _c.modelsSource = 'manual';
                }),
                onEdit: _c.type == AgentProviderType.piAgent
                    ? _editPiModel
                    : null,
                refreshAction: IconButton(
                  key: const ValueKey('refresh-agent-provider-models-button'),
                  tooltip: AppText.current('刷新模型'),
                  constraints: const BoxConstraints(
                    minWidth: 44,
                    minHeight: 44,
                  ),
                  onPressed: busy || _provider == null
                      ? null
                      : () =>
                            unawaited(_c.refreshModels(_confirmReplaceModels)),
                  icon: _c.refreshing && !_c.confirmingModels
                      ? SizedBox.square(
                          dimension: 18,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Theme.of(context).colorScheme.onPrimary,
                          ),
                        )
                      : const Icon(Icons.refresh_rounded),
                ),
                beforeModels: [
                  if (_c.requiresApiKey) ...[
                    _field(
                      key: 'agent-provider-api-key-field',
                      controller: _c.apiKeyController,
                      label: 'API Key',
                      obscureText: true,
                      helperText: _provider?.hasApiKey == true
                          ? AppText.current('已保存密钥，留空会继续使用。')
                          : null,
                    ),
                    if (_provider?.hasApiKey == true)
                      SettingsSwitchRow(
                        icon: Icons.key_off_outlined,
                        title: AppText.current('清除已保存密钥'),
                        value: _c.clearApiKey,
                        onChanged: busy
                            ? null
                            : (value) =>
                                  _c.change(() => _c.clearApiKey = value),
                      ),
                  ],
                ],
              ),
            ],
            if (_provider != null &&
                _provider!.capabilities.features.memory) ...[
              const SettingsSectionGap(),
              SettingsSectionLabel(AppText.current('记忆与能力')),
              SettingsPanel(
                children: [
                  SettingsActionRow(
                    key: const ValueKey('agent-provider-memory'),
                    icon: Icons.psychology_alt_outlined,
                    title: AppText.current('会话记忆'),
                    subtitle: AppText.current(
                      _provider!.enabled ? '管理该服务的会话记忆' : '服务已停用',
                    ),
                    onTap: !_provider!.enabled || busy
                        ? null
                        : () => AppRouter.pushPage<void>(
                            context,
                            (_) => CodexMemorySettingsScreen(
                              config: widget.config,
                              providerId: _provider!.id,
                              providerName: _provider!.displayName,
                            ),
                          ),
                  ),
                ],
              ),
            ],
            if (_advancedFields().isNotEmpty) ...[
              const SettingsSectionGap(),
              SettingsDisclosure(
                key: const ValueKey('agent-provider-advanced-settings'),
                title: Text(AppText.current('高级设置')),
                maintainState: true,
                children: _advancedFields(),
              ),
            ],
            if (_c.message != null &&
                (_mergedError == null ||
                    (!_sameError && !_network(_error)))) ...[
              const SettingsSectionGap(),
              SettingsNotice(
                message: _c.message!,
                tone: _c.messageIsError
                    ? SettingsNoticeTone.danger
                    : SettingsNoticeTone.success,
              ),
            ],
            const SizedBox(height: 18),
            Wrap(
              spacing: 10,
              runSpacing: 10,
              children: [
                FilledButton.tonalIcon(
                  key: const ValueKey('test-agent-provider-button'),
                  onPressed: busy || _provider == null
                      ? null
                      : () => unawaited(_c.test(_confirmReplaceModels)),
                  icon: _c.testing && !_c.confirmingModels
                      ? SizedBox.square(
                          dimension: 16,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Theme.of(context).colorScheme.onPrimary,
                          ),
                        )
                      : const Icon(Icons.network_check_rounded),
                  label: Text(AppText.current(_c.testing ? '测试中...' : '测试连接')),
                ),
              ],
            ),
            if (_provider != null && _c.type.supportsModels) ...[
              const SettingsSectionGap(),
              SettingsDisclosure(
                key: const ValueKey('agent-provider-model-capabilities'),
                title: Text(AppText.current('模型能力')),
                onExpansionChanged: (value) =>
                    _c.change(() => _c.showCapabilities = value),
                children: [
                  if (_c.showCapabilities)
                    ProviderModelCapabilitiesPanel(
                      providerConfigId: _provider!.id,
                      models: _c.models,
                      loadCatalog: () =>
                          widget.repository.loadModelCatalog(widget.config),
                    ),
                ],
              ),
            ],
            if (_provider != null) ...[
              const SettingsSectionGap(),
              TextButton(
                key: const ValueKey('delete-agent-provider-button'),
                style: TextButton.styleFrom(
                  minimumSize: const Size(44, 50),
                  maximumSize: Size.infinite,
                  foregroundColor: context.appThemeTokens.danger,
                  backgroundColor: context.appThemeTokens.surface,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(18),
                  ),
                ),
                onPressed: busy ? null : () => unawaited(_delete()),
                child: Text(AppText.current('删除模型服务')),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
