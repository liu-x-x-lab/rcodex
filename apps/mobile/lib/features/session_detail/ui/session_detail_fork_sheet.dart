import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../models/remote_session.dart';
import '../state/session_runtime_config_controller.dart';
import '../../../widgets/session_runtime_config_sheet.dart';
import '../../../widgets/session_permission_selector.dart';
import '../../../widgets/session_runtime_quick_selector.dart';
import '../../../models/session_token_usage.dart';

Future<SessionRuntimeConfigResult?> chooseSessionRebuild(
  BuildContext context,
  RemoteSessionModel session,
  SessionRuntimeConfigController runtime,
) {
  return showSessionRuntimeConfigSheet(
    context: context,
    initialConfig: SessionRuntimeConfigDraft(
      model: session.modelOverride ?? session.modelLabel,
      reasoningEffort: session.reasoningEffort,
      serviceTier: session.serviceTier,
      permissionMode: session.permissionMode,
    ),
    provider: session.provider,
    loadAvailableModels: () => runtime.loadRuntimeModelOptions(
      session.provider,
      providerConfigId: session.providerConfigId,
    ),
    loadProviderCatalog: () => runtime.loadRuntimeModelProvider(
      session.provider,
      providerConfigId: session.providerConfigId,
    ),
    title: context.tr('会话运行配置'),
    primaryLabel: runtime.providerCapabilities.actions.canUpdateRuntimeConfig
        ? context.trCompact('应用到后续轮次')
        : null,
    secondaryLabel: runtime.providerCapabilities.actions.canRebuild
        ? context.trCompact('按此配置重建')
        : null,
    capabilities: runtime.providerCapabilities,
    preservePermissionMode:
        !session.isAssistant &&
        runtime.providerCapabilities.runtimeConfig.permissionModes.isNotEmpty,
  );
}

class SessionRuntimeControls {
  SessionRuntimeControls(
    this._runtime,
    this._session,
    this._modelLabelText,
    this._tokenUsage,
    this._forkingSession,
    this._updateRuntimeConfig,
  );
  final SessionRuntimeConfigController _runtime;
  final RemoteSessionModel _session;
  final String _modelLabelText;
  final SessionTokenUsageModel? _tokenUsage;
  final bool _forkingSession;
  final Future<void> Function(
    SessionRuntimeConfigDraft, {
    bool showConfirmation,
    String? confirmationMessage,
  })
  _updateRuntimeConfig;
  Widget? get config =>
      !_runtime.supportsAnyRuntimeConfig &&
          !_runtime.providerCapabilities.features.contextUsage
      ? null
      : SessionRuntimeQuickSelector(
          unifiedPanel: true,
          providerHint: _session.provider,
          startWithModels: true,
          providerConfigId: _session.providerConfigId,
          modelLabel: _modelLabelText,
          selectedModel: _session.modelOverride,
          effectiveModel: _session.effectiveModelLabel,
          reasoningEffort: _session.reasoningEffort,
          serviceTier: _session.serviceTier,
          permissionMode: _runtime.permissionModeForRequest,
          includePermissionMode:
              !_session.isAssistant &&
              _runtime
                  .providerCapabilities
                  .runtimeConfig
                  .permissionModes
                  .isNotEmpty,
          supportsModel: _runtime.providerCapabilities.runtimeConfig.model,
          supportsReasoningEffort:
              _runtime.providerCapabilities.runtimeConfig.reasoningEffort,
          allowUnsetReasoning: _session.isAssistant,
          supportsServiceTier:
              _runtime.providerCapabilities.runtimeConfig.serviceTier,
          showContextUsage: _runtime.providerCapabilities.features.contextUsage,
          contextUsedTokens: _runtime.providerCapabilities.features.contextUsage
              ? _tokenUsage?.lastEventTokens
              : null,
          contextWindowTokens:
              _runtime.providerCapabilities.features.contextUsage
              ? _tokenUsage?.modelContextWindow ?? 0
              : 0,
          enabled:
              _runtime.providerBindingAllowsExecution &&
              _runtime.providerCapabilities.actions.canUpdateRuntimeConfig &&
              !_runtime.updatingRuntimeConfig &&
              !_forkingSession,
          loadAvailableModels: () => _runtime.loadRuntimeModelOptions(
            _session.provider,
            providerConfigId: _session.providerConfigId,
          ),
          loadProviderCatalog: () => _runtime.loadRuntimeModelProvider(
            _session.provider,
            providerConfigId: _session.providerConfigId,
          ),
          onRefreshCatalog: () => _runtime.loadRuntimeModelProvider(
            _session.provider,
            providerConfigId: _session.providerConfigId,
            forceRefresh: true,
          ),
          onSelected: (config) =>
              _updateRuntimeConfig(config, showConfirmation: false),
        );
  Widget? permission(BuildContext context) =>
      _session.isAssistant ||
          _runtime.providerCapabilities.runtimeConfig.permissionModes.isEmpty
      ? null
      : SessionPermissionQuickSelector(
          permissionMode: _session.permissionMode,
          enabled:
              _runtime.providerBindingAllowsExecution &&
              _runtime.providerCapabilities.actions.canUpdateRuntimeConfig &&
              !_runtime.updatingRuntimeConfig &&
              !_forkingSession,
          supported: true,
          appliesNextTurn: true,
          allowedModes:
              _runtime.providerCapabilities.runtimeConfig.permissionModes,
          onSelected: (permissionMode) => _updateRuntimeConfig(
            SessionRuntimeConfigDraft(
              model: _session.modelOverride,
              reasoningEffort: _session.reasoningEffort,
              serviceTier: _session.serviceTier,
              permissionMode: permissionMode,
            ),
            confirmationMessage: context.tr('将在下一轮任务生效'),
          ),
        );
}
