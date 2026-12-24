import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../models/auth_config.dart';
import '../../../models/gateway_protocol_capabilities.dart';
import '../../../models/provider_capabilities.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../models/session_type.dart';
import '../../../models/workspace_roots.dart';
import '../../../models/session_provider_selection.dart';
import '../../../constants/default_paths.dart';
import '../../../features/session_detail/state/session_runtime_config_draft.dart';
import '../../../services/gateway_api.dart';
import '../../../services/agent_provider_repository.dart';
import '../../../services/local_storage_service.dart';
import '../../../services/session_provider_preference_service.dart';

abstract class SessionCreationSettings extends ChangeNotifier {
  SessionCreationSettings({
    required this.api,
    required this.config,
    required this.namespaceId,
    required this.storageService,
    required this.agentProviderRepository,
    required this.isCurrent,
  }) : preferences = SessionProviderPreferenceService(
         storageService: storageService,
       );
  final GatewayApi api;
  final AuthConfig config;
  final String namespaceId;
  final LocalStorageService storageService;
  final SessionProviderPreferenceService preferences;
  final AgentProviderRepository agentProviderRepository;
  final bool Function() isCurrent;
  bool _disposed = false;
  bool get active => !_disposed && isCurrent();
  int _preferencesRequest = 0;
  bool typeChosen = false;
  bool providerChosen = false;
  String workspace = defaultWorkspacePath;
  int _catalogRequest = 0;
  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  @protected
  void change(VoidCallback update) {
    if (!active) return;
    update();
    notifyListeners();
  }

  bool creating = false;
  bool importing = false;
  List<String> workspaceRoots = const [defaultWorkspacePath];
  int _workspaceRootsRequest = 0;
  String selectedProvider = 'codex';
  String? selectedProviderConfigId;
  // 当前 Provider 已加载的模型目录（≤256 项），仅用于提交前判断所选模型是否需要选推理强度。
  List<RuntimeModelOptionModel> selectedProviderModels = const [];
  int newSessionRuntimeGeneration = 0;
  String? selectedAgentPreset;
  ProviderCapabilitiesModel selectedProviderCapabilities =
      ProviderCapabilitiesModel.fallback(sessionProvider: 'codex');
  bool providerSelectionReady = false;
  SessionType selectedSessionType = SessionType.development;
  AssistantSessionCapabilityModel assistantSessionCapability =
      const AssistantSessionCapabilityModel.unsupported();
  bool loadingSessionCreationPreferences = true;
  String defaultWorkspaceRoot = defaultWorkspacePath;
  bool sessionCreateDraftInitialized = false;
  bool _creationMetadataLoaded = false;
  SessionRuntimeConfigDraft newSessionRuntimeConfig =
      const SessionRuntimeConfigDraft();
  Future<void> loadWorkspaceRoots({String? confirmedPath}) async {
    if (!active) return;
    final request = ++_workspaceRootsRequest;
    WorkspaceRootsModel roots;
    try {
      roots = await api.fetchWorkspaceRoots(config);
    } catch (_) {
      if (confirmedPath != null) return;
      roots = WorkspaceRootsModel.fallback();
    }
    if (!active || request != _workspaceRootsRequest) {
      return;
    }
    // 旧网关有时返回诊断兜底列表；它不能覆盖选择器刚确认的授权。
    if (confirmedPath != null && !roots.coversPath(confirmedPath)) return;
    applyWorkspaceRoots(roots, updateDefaultPath: confirmedPath == null);
  }

  Future<void> ensureCreationMetadataLoaded() async {
    if (!active || _creationMetadataLoaded) return;
    _creationMetadataLoaded = true;
    await Future.wait([
      loadWorkspaceRoots(),
      loadSessionCreationPreferences(fetchRemote: true),
    ]);
  }

  Future<void> loadSessionCreationPreferences({bool fetchRemote = true}) async {
    if (!active) return;
    final request = ++_preferencesRequest;
    try {
      final (storedType, storedProviderConfigId, capabilities) = await (
        storageService.loadLastSessionType(),
        preferences.load(namespaceId, config),
        fetchRemote
            ? api.fetchProtocolCapabilities(config)
            : Future<GatewayProtocolCapabilitiesModel?>.value(),
      ).wait;
      if (!active || request != _preferencesRequest) return;
      final assistantCapability =
          capabilities?.assistantSessions ??
          const AssistantSessionCapabilityModel.unsupported();
      change(() {
        assistantSessionCapability = assistantCapability;

        if (!typeChosen && !creating) {
          final previousType = selectedSessionType;
          selectedSessionType =
              storedType == SessionType.assistant &&
                  assistantCapability.supported
              ? SessionType.assistant
              : SessionType.development;

          if (previousType != selectedSessionType) {
            providerSelectionReady = false;
            newSessionRuntimeGeneration++;
          }
        }
        if (!providerChosen &&
            !creating &&
            selectedProviderConfigId != storedProviderConfigId) {
          selectedProviderConfigId = storedProviderConfigId;
          providerSelectionReady = false;
          newSessionRuntimeGeneration++;
        }
      });
    } catch (_) {
      // 保留已有选择，远端能力缺失时使用初始的安全默认值。
    } finally {
      if (active && request == _preferencesRequest) {
        change(() => loadingSessionCreationPreferences = false);
      }
    }
  }

  bool get creatingAssistantSession =>
      selectedSessionType == SessionType.assistant;

  String get assistantUnavailableReason {
    return switch (assistantSessionCapability.reason) {
      'codex_version_too_old' => '当前 Codex 版本不支持日常助手，请升级后再试。',
      'codex_version_unknown' => '暂时无法确认 Codex 版本，不能创建日常助手。',
      _ => '当前 Gateway 暂不支持日常助手。',
    };
  }

  void selectSessionType(SessionType sessionType) {
    if (!active ||
        creating ||
        (sessionType == SessionType.assistant &&
            !assistantSessionCapability.supported)) {
      return;
    }
    change(() {
      typeChosen = true;
      selectedSessionType = sessionType;
      newSessionRuntimeGeneration += 1;
      providerSelectionReady = false;
      if (sessionType == SessionType.assistant) {
        selectedAgentPreset = null;
        newSessionRuntimeConfig = SessionRuntimeConfigDraft(
          model: newSessionRuntimeConfig.model,
          reasoningEffort: newSessionRuntimeConfig.reasoningEffort,
          serviceTier: newSessionRuntimeConfig.serviceTier,
        );
      }
    });
    unawaited(storageService.saveLastSessionType(sessionType));
  }

  void selectSessionProvider(SessionProviderSelection selection) {
    if (!active || creating) return;
    providerChosen = true;
    sessionCreateDraftInitialized = true;
    final providerChanged =
        selectedProviderConfigId != selection.providerConfigId ||
        selectedProvider != selection.provider;
    final selectionReady = selection.capabilities.supportsSessionType(
      selectedSessionType.wireValue,
    );
    if (!providerChanged &&
        selection.modelSelection == null &&
        identical(selectedProviderCapabilities, selection.capabilities) &&
        providerSelectionReady == selectionReady &&
        ((newSessionRuntimeConfig.model?.trim().isNotEmpty ?? false) ||
            (selection.defaultModel?.trim().isEmpty ?? true))) {
      return;
    }
    change(() {
      selectedProvider = selection.provider;
      selectedProviderConfigId = selection.providerConfigId;
      if (providerChanged) selectedProviderModels = const [];
      selectedProviderCapabilities = selection.capabilities;
      providerSelectionReady = selectionReady;
      if (providerChanged) {
        newSessionRuntimeGeneration += 1;
        selectedAgentPreset = null;
        newSessionRuntimeConfig = filterRuntimeConfigForCapabilities(
          newSessionRuntimeConfig.forNewSession(),
          selection.capabilities,
        );
      }
      newSessionRuntimeConfig = filterRuntimeConfigForCapabilities(
        newSessionRuntimeConfig.withDefaultModel(selection.defaultModel),
        selection.capabilities,
      );
      final picked = selection.modelSelection;
      if (picked != null) {
        selectedProviderModels = picked.provider.models;
        newSessionRuntimeConfig = filterRuntimeConfigForCapabilities(
          SessionRuntimeConfigDraft(
            model: picked.model.id,
            reasoningEffort: picked.reasoningEffort,
            serviceTier: providerChanged
                ? null
                : normalizeServiceTierForModel(
                    newSessionRuntimeConfig.serviceTier,
                    picked.model,
                  ),
            permissionMode: newSessionRuntimeConfig.permissionMode,
          ),
          selection.capabilities,
        );
      }
    });
    if (!providerChanged) return;
    unawaited(
      preferences.save(namespaceId, config, selection.providerConfigId),
    );
  }

  void setSessionProviderSelectionReady(bool ready) {
    final effectiveReady =
        ready &&
        selectedProviderCapabilities.supportsSessionType(
          selectedSessionType.wireValue,
        );
    if (providerSelectionReady == effectiveReady || !active) {
      return;
    }
    change(() => providerSelectionReady = effectiveReady);
  }

  SessionRuntimeConfigDraft filterRuntimeConfigForCapabilities(
    SessionRuntimeConfigDraft config,
    ProviderCapabilitiesModel capabilities,
  ) {
    final permissionModes = capabilities.runtimeConfig.permissionModes;
    final permissionMode = config.permissionMode?.trim().toLowerCase();
    return SessionRuntimeConfigDraft(
      model: capabilities.runtimeConfig.model ? config.model : null,
      reasoningEffort: capabilities.runtimeConfig.reasoningEffort
          ? config.reasoningEffort
          : null,
      serviceTier: capabilities.runtimeConfig.serviceTier
          ? config.serviceTier
          : null,
      permissionMode: permissionModes.isEmpty
          ? null
          : permissionModes.contains(permissionMode)
          ? permissionMode
          : permissionModes.first,
    );
  }

  void applyWorkspaceRoots(
    WorkspaceRootsModel roots, {
    required bool updateDefaultPath,
  }) {
    final uniqueRoots = {
      ...roots.roots,
      roots.defaultRoot,
    }.where((root) => root.trim().isNotEmpty).toList();
    final defaultRoot = roots.defaultRoot.trim().isEmpty
        ? defaultWorkspacePath
        : roots.defaultRoot;
    final nextRoots = uniqueRoots.isEmpty ? <String>[defaultRoot] : uniqueRoots;
    final currentWorkspace = workspace;
    change(() {
      defaultWorkspaceRoot = defaultRoot;
      workspaceRoots = nextRoots;
      // 只替换空值或旧版硬编码默认值，避免覆盖用户从某个会话分组进入时带入的目录。
      if (updateDefaultPath &&
          (currentWorkspace.trim().isEmpty ||
              currentWorkspace == defaultWorkspacePath)) {
        workspace = defaultRoot;
      }
    });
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
    final runtimeGeneration = newSessionRuntimeGeneration;
    if (!active) return null;
    final request = ++_catalogRequest;
    final catalog = await agentProviderRepository.loadModelCatalog(
      config,
      forceRefresh: forceRefresh,
    );
    final selected = catalog.providerConfig(
      providerConfigId,
      fallbackProvider: provider,
    );
    if (active &&
        request == _catalogRequest &&
        runtimeGeneration == newSessionRuntimeGeneration &&
        selected != null &&
        provider == selectedProvider &&
        (providerConfigId?.trim() ?? '') ==
            (selectedProviderConfigId?.trim() ?? '')) {
      change(() {
        selectedProviderModels = selected.models;
        selectedProviderCapabilities = selected.capabilities;
        newSessionRuntimeConfig = filterRuntimeConfigForCapabilities(
          newSessionRuntimeConfig,
          selected.capabilities,
        );
      });
    }
    return selected;
  }
}
