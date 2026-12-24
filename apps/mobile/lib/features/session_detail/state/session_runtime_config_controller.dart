import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../models/remote_session.dart';
import '../../../models/auth_config.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../models/provider_capabilities.dart';
import '../../../services/agent_provider_repository.dart';
import '../../../services/agent_provider_binding_issue.dart';
import '../../../services/gateway_api.dart';
import './session_runtime_config_draft.dart';

export '../../../services/agent_provider_binding_issue.dart'
    show AgentProviderBindingIssue;

enum SessionProviderBindingState {
  legacy,
  checking,
  available,
  missing,
  disabled,
  unavailable,
}

class SessionRuntimeConfigController extends ChangeNotifier {
  SessionRuntimeConfigController(
    this._gatewayApi,
    this._agentProviderRepository,
    this.current,
    this.namespaceId,
    this.config, {
    this.useRepositoryCache = true,
  });
  final GatewayApi _gatewayApi;
  final AgentProviderRepository _agentProviderRepository;
  final RemoteSessionModel Function() current;
  RemoteSessionModel get _session => current();
  final String namespaceId;
  final AuthConfig config;
  final bool useRepositoryCache;
  bool _disposed = false;
  bool get mounted => !_disposed;
  void _change(VoidCallback change) {
    if (!mounted) return;
    change();
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _modelCatalog = null;
    super.dispose();
  }

  Future<RuntimeModelCatalogModel>? _modelCatalog;
  DateTime? _modelCatalogStarted;
  bool catalogHandoff = false;
  bool updatingRuntimeConfig = false;
  bool updatingMemoryMode = false;
  SessionProviderBindingState providerBindingState =
      SessionProviderBindingState.legacy;
  AgentProviderBindingIssue providerBindingIssue =
      AgentProviderBindingIssue.unknown;
  String? _checkedProviderConfigId;
  String? _checkedSessionProvider;
  int _providerBindingGeneration = 0;
  ProviderCapabilitiesModel providerCapabilities =
      ProviderCapabilitiesModel.fallback(sessionProvider: 'codex');
  bool get providerBindingAllowsExecution =>
      providerBindingState == SessionProviderBindingState.legacy ||
      providerBindingState == SessionProviderBindingState.available;

  void resetProviderBindingState(RemoteSessionModel session) {
    if (!mounted) return;
    _modelCatalog = null;
    catalogHandoff = false;
    final providerConfigId = session.providerConfigId?.trim() ?? '';
    final sessionProvider = session.provider.trim();
    _providerBindingGeneration += 1;
    _checkedProviderConfigId = providerConfigId.isEmpty
        ? null
        : providerConfigId;
    providerBindingState = providerConfigId.isEmpty
        ? SessionProviderBindingState.legacy
        : SessionProviderBindingState.checking;
    providerBindingIssue = AgentProviderBindingIssue.unknown;
    _checkedSessionProvider = sessionProvider;
    providerCapabilities = ProviderCapabilitiesModel.fallback(
      sessionProvider: sessionProvider,
    );
  }

  void syncProviderBindingStateForSession(RemoteSessionModel session) {
    final providerConfigId = session.providerConfigId?.trim() ?? '';
    if (providerConfigId == (_checkedProviderConfigId ?? '') &&
        session.provider.trim() == (_checkedSessionProvider ?? '')) {
      return;
    }
    _change(() => resetProviderBindingState(session));
    unawaited(refreshProviderBindingState());
  }

  Future<void> refreshProviderBindingState({bool forceRefresh = false}) async {
    if (!mounted) return;
    final providerConfigId = _session.providerConfigId?.trim() ?? '';
    if (providerConfigId.isEmpty) {
      if (providerBindingState != SessionProviderBindingState.legacy &&
          mounted) {
        _change(() => resetProviderBindingState(_session));
      }
      if (supportsAnyRuntimeConfig) readModelCatalog().ignore();
      return;
    }

    final generation = ++_providerBindingGeneration;
    if (_checkedProviderConfigId != providerConfigId) {
      if (mounted) {
        _change(() {
          _checkedProviderConfigId = providerConfigId;
          providerBindingState = SessionProviderBindingState.checking;
        });
      }
    }

    try {
      final result = await _agentProviderRepository.loadBinding(
        namespaceId,
        config,
        providerConfigId,
        forceRefresh: forceRefresh,
      );
      if (!mounted ||
          generation != _providerBindingGeneration ||
          _session.providerConfigId?.trim() != providerConfigId) {
        return;
      }
      _change(() {
        final provider = result.provider;
        if (provider != null) {
          providerCapabilities = provider.capabilities;
        }
        providerBindingIssue = AgentProviderBindingIssue.unknown;
        providerBindingState = switch (result.state) {
          AgentProviderBindingState.available =>
            SessionProviderBindingState.available,
          AgentProviderBindingState.missing =>
            SessionProviderBindingState.missing,
          AgentProviderBindingState.disabled =>
            SessionProviderBindingState.disabled,
        };
      });
      if ((providerBindingAllowsExecution && supportsAnyRuntimeConfig) ||
          providerBindingState == SessionProviderBindingState.missing) {
        readModelCatalog().ignore();
      }
    } catch (error) {
      if (!mounted ||
          generation != _providerBindingGeneration ||
          _session.providerConfigId?.trim() != providerConfigId) {
        return;
      }
      // Provider 查询失败不触碰已经加载的会话历史，只暂停可能串配置的新执行。
      _change(() {
        providerBindingIssue = classifyAgentProviderBindingIssue(error);
        providerBindingState = SessionProviderBindingState.unavailable;
      });
    }
  }

  String? get permissionModeForRequest {
    if (_session.isAssistant) {
      return null;
    }
    final modes = providerCapabilities.runtimeConfig.permissionModes;
    if (modes.isEmpty) {
      return null;
    }
    final current = _session.permissionMode?.trim().toLowerCase();
    return modes.contains(current) ? current : modes.first;
  }

  bool get supportsAnyRuntimeConfig {
    final runtime = providerCapabilities.runtimeConfig;
    return runtime.model ||
        runtime.reasoningEffort ||
        runtime.serviceTier ||
        runtime.permissionModes.isNotEmpty;
  }

  SessionRuntimeConfigDraft filterRuntimeConfigForProvider(
    SessionRuntimeConfigDraft config,
  ) {
    final runtime = providerCapabilities.runtimeConfig;
    final permissionMode = config.permissionMode?.trim().toLowerCase();
    return SessionRuntimeConfigDraft(
      model: runtime.model ? config.model : null,
      reasoningEffort: runtime.reasoningEffort ? config.reasoningEffort : null,
      serviceTier: runtime.serviceTier ? config.serviceTier : null,
      permissionMode: _session.isAssistant || runtime.permissionModes.isEmpty
          ? null
          : runtime.permissionModes.contains(permissionMode)
          ? permissionMode
          : runtime.permissionModes.first,
    );
  }

  Future<List<RuntimeModelOptionModel>> loadRuntimeModelOptions(
    String provider, {
    String? providerConfigId,
    bool forceRefresh = false,
  }) async {
    final selected = await loadRuntimeModelProvider(
      provider,
      providerConfigId: providerConfigId,
      forceRefresh: forceRefresh,
    );
    return selected?.models ?? const [];
  }

  Future<RuntimeModelProviderModel?> loadRuntimeModelProvider(
    String provider, {
    String? providerConfigId,
    bool forceRefresh = false,
  }) async {
    final request = readModelCatalog(forceRefresh: forceRefresh);
    final catalog = await request;
    if (!identical(request, _modelCatalog)) return null;
    final selected = catalog.providerConfig(
      providerConfigId,
      fallbackProvider: provider,
    );
    if (mounted &&
        selected != null &&
        provider == _session.provider &&
        (providerConfigId?.trim() ?? '') ==
            (_session.providerConfigId?.trim() ?? '')) {
      _change(() => providerCapabilities = selected.capabilities);
    }
    return selected;
  }

  Future<RuntimeModelCatalogModel> readModelCatalog({
    bool forceRefresh = false,
  }) {
    if (!mounted) return Future.error(StateError("disposed"));
    if (!forceRefresh) {
      final now = DateTime.now();
      if (_modelCatalog != null &&
          now.difference(_modelCatalogStarted!) < const Duration(seconds: 30)) {
        return _modelCatalog!;
      }
    }
    _modelCatalogStarted = DateTime.now();
    final request = _modelCatalog = useRepositoryCache
        ? _agentProviderRepository.loadModelCatalog(
            config,
            forceRefresh: forceRefresh,
          )
        : _gatewayApi.fetchRuntimeModels(config);
    request.then<void>(
      (catalog) {
        if (!mounted || !identical(_modelCatalog, request)) return;
        final supported = catalog.providers.any(
          (p) => p.capabilities.actions.canHandoff,
        );
        if (catalogHandoff != supported) {
          _change(() => catalogHandoff = supported);
        }
      },
      onError: (Object _, StackTrace _) {
        if (identical(_modelCatalog, request)) _modelCatalog = null;
      },
    );
    return request;
  }

  bool rebuilding = false;
  Future<RemoteSessionModel?> save(
    SessionRuntimeConfigDraft draft, {
    bool rebuild = false,
    bool clearMissing = true,
  }) async {
    if (!mounted ||
        rebuilding ||
        updatingRuntimeConfig ||
        !providerBindingAllowsExecution) {
      return null;
    }
    final actions = providerCapabilities.actions;
    if (rebuild ? !actions.canRebuild : !actions.canUpdateRuntimeConfig) {
      return null;
    }
    final filteredConfig = filterRuntimeConfigForProvider(draft);
    final id = _session.id;
    _change(() {
      rebuilding = rebuild;
      updatingRuntimeConfig = !rebuild;
    });
    try {
      final session = rebuild
          ? await _gatewayApi.forkSession(
              config,
              sessionId: _session.id,
              model: filteredConfig.model,
              reasoningEffort: filteredConfig.reasoningEffort,
              clearReasoningEffort:
                  clearMissing && filteredConfig.reasoningEffort == null,
              serviceTier: filteredConfig.serviceTier,
              permissionMode: filteredConfig.permissionMode,
            )
          : await _gatewayApi.updateSessionRuntimeConfig(
              config,
              sessionId: _session.id,
              model: filteredConfig.model,
              reasoningEffort: filteredConfig.reasoningEffort,
              serviceTier: filteredConfig.serviceTier,
              permissionMode: filteredConfig.permissionMode,
            );

      return mounted && id == _session.id ? session : null;
    } finally {
      _change(() {
        rebuilding = false;
        updatingRuntimeConfig = false;
      });
    }
  }

  Future<RemoteSessionModel?> saveMemory(bool enabled) async {
    if (!mounted || updatingMemoryMode) return null;
    _change(() => updatingMemoryMode = true);
    try {
      final session = await _gatewayApi.updateSessionMemoryMode(
        config,
        sessionId: _session.id,
        enabled: enabled,
      );

      return mounted && session.id == _session.id ? session : null;
    } finally {
      _change(() => updatingMemoryMode = false);
    }
  }
}
