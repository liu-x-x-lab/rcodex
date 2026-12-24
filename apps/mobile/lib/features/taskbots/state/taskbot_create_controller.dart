import 'dart:async';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../models/taskbot.dart';
import '../../../models/taskbot_creation.dart';
import '../../../services/gateway_api.dart';

part 'taskbot_create_submission.dart';

typedef TaskBotCreateApi = GatewayApi;

/// AI 创建智能体的局部状态机。
enum TaskBotAiDraftPhase { idle, generating, creating, commitFailed }

enum TaskBotCreateMode { ai, template, manual }

class TaskBotCreateController extends ChangeNotifier {
  final AuthConfig? auth;
  final GatewayApi gatewayApi;
  final Future<RuntimeModelCatalogModel> Function({bool forceRefresh})?
  loadModelCatalog;
  final ValueChanged<TaskBotCreateResult> onCreated;
  bool _disposed = false;
  bool get _active => !_disposed;
  void change(VoidCallback update) {
    if (!_active) return;
    update();
    notifyListeners();
  }

  TaskBotCreateController({
    required this.auth,
    required this.gatewayApi,
    required this.onCreated,
    this.loadModelCatalog,
  }) {
    aiPromptController.addListener(_onTextChanged);
    templateSearchController.addListener(_onTextChanged);
    manualNameController.addListener(_onTextChanged);
    unawaited(loadModels());
  }
  final aiPromptController = TextEditingController();
  final templateSearchController = TextEditingController();
  final manualNameController = TextEditingController();
  final manualDescController = TextEditingController();
  final manualIdentityController = TextEditingController();
  final manualSoulController = TextEditingController();

  TaskBotCreateMode mode = TaskBotCreateMode.ai;
  TaskBotAiDraftPhase aiPhase = TaskBotAiDraftPhase.idle;
  TaskBotAiDraftModel? pendingAiDraft;
  TaskBotAiDraftCancellation? _aiDraftCancellation;

  List<RuntimeModelProviderModel> catalogProviders = const [];
  bool loadingModelCatalog = false;
  String? selectedProvider;
  String? selectedProviderConfigId;
  String? selectedModel;
  String? reasoningEffort;

  String workspacePath = '';
  bool pickingDirectory = false;

  bool _templatesLoadedOnce = false;
  bool loadingTemplates = false;
  String? templatesError;
  String templateSourceFilter = 'all';
  List<RoleTemplateSummaryModel> templates = const [];
  RoleTemplateDetailModel? selectedTemplate;
  String? loadingTemplateDetailId;

  TaskBotAvatarConfig avatar = const TaskBotAvatarConfig();
  String? selectedTemplateSlug;
  String? selectedRoleTemplateId;
  String executionMode = 'plan-then-execute';
  String permissionMode = 'default';
  String worktreeMode = 'isolated';
  bool advancedExpanded = false;
  bool manualSubmitting = false;

  String? errorMessage;

  List<RuntimeModelProviderModel> get _enabledProviders => catalogProviders
      .where((item) => item.enabled && item.models.isNotEmpty)
      .toList(growable: false);

  bool get hasEnabledModel => _enabledProviders.isNotEmpty;

  bool get isBusy =>
      pickingDirectory ||
      aiPhase == TaskBotAiDraftPhase.generating ||
      aiPhase == TaskBotAiDraftPhase.creating ||
      manualSubmitting ||
      loadingTemplateDetailId != null;

  bool get hasUnsavedContent =>
      isBusy ||
      aiPromptController.text.trim().isNotEmpty ||
      manualNameController.text.trim().isNotEmpty ||
      manualDescController.text.trim().isNotEmpty ||
      manualIdentityController.text.trim().isNotEmpty ||
      manualSoulController.text.trim().isNotEmpty ||
      pendingAiDraft != null ||
      selectedTemplate != null ||
      workspacePath.trim().isNotEmpty;

  @override
  void dispose() {
    _disposed = true;
    _aiDraftCancellation?.cancel();
    aiPromptController.removeListener(_onTextChanged);
    templateSearchController.removeListener(_onTextChanged);
    manualNameController.removeListener(_onTextChanged);
    aiPromptController.dispose();
    templateSearchController.dispose();
    manualNameController.dispose();
    manualDescController.dispose();
    manualIdentityController.dispose();
    manualSoulController.dispose();
    super.dispose();
  }

  void _onTextChanged() {
    if (_active) notifyListeners();
  }

  Future<void> loadModels() async {
    if (!_active || loadingModelCatalog) return;
    final config = auth;
    if (config == null && loadModelCatalog == null) {
      if (_active) change(() => loadingModelCatalog = false);
      return;
    }
    change(() => loadingModelCatalog = true);
    try {
      final catalog = loadModelCatalog != null
          ? await loadModelCatalog!()
          : await gatewayApi.fetchRuntimeModels(config!);
      if (!_active) return;
      final enabled = catalog.providers
          .where((item) => item.enabled && item.models.isNotEmpty)
          .toList(growable: false);
      change(() {
        catalogProviders = catalog.providers;
        loadingModelCatalog = false;
        if (enabled.isNotEmpty && selectedModel == null) {
          final firstProvider = enabled.first;
          final defaultOption =
              firstProvider.defaultModelOption ?? firstProvider.models.first;
          selectedProvider = firstProvider.provider;
          selectedProviderConfigId =
              firstProvider.providerConfigId ?? firstProvider.provider;
          selectedModel = defaultOption.id;
          reasoningEffort = defaultOption.defaultReasoningEffort;
        }
      });
    } catch (_) {
      if (_active) change(() => loadingModelCatalog = false);
    }
  }

  RuntimeModelOptionModel? get selectedModelOption {
    final mid = selectedModel?.trim() ?? '';
    if (mid.isEmpty) return null;
    for (final p in _enabledProviders) {
      final key = p.providerConfigId ?? p.provider;
      if (selectedProviderConfigId == null || key == selectedProviderConfigId) {
        for (final m in p.models) {
          if (m.id == mid) return m;
        }
      }
    }
    return null;
  }

  Future<void> loadTemplatesIfNeeded({bool force = false}) async {
    final config = auth;
    if (config == null) return;
    if (!_active || loadingTemplates || (_templatesLoadedOnce && !force)) {
      return;
    }
    change(() {
      loadingTemplates = true;
      templatesError = null;
    });
    try {
      final list = await gatewayApi.fetchRoleTemplates(config);
      if (!_active) return;
      change(() {
        templates = list;
        _templatesLoadedOnce = true;
        loadingTemplates = false;
      });
    } catch (error) {
      if (!_active) return;
      change(() {
        loadingTemplates = false;
        templatesError = _cleanError(error);
      });
    }
  }

  bool get hasManualInputs =>
      manualNameController.text.trim().isNotEmpty ||
      manualDescController.text.trim().isNotEmpty ||
      manualIdentityController.text.trim().isNotEmpty ||
      manualSoulController.text.trim().isNotEmpty;

  Future<void> selectRoleTemplate(RoleTemplateSummaryModel summary) async {
    final config = auth;
    if (!_active || config == null || isBusy) return;
    change(() {
      loadingTemplateDetailId = summary.id;
      errorMessage = null;
    });
    try {
      final detail = await gatewayApi.fetchRoleTemplate(config, summary.id);
      if (!_active) return;
      change(() {
        loadingTemplateDetailId = null;
        selectedTemplate = detail;
        _applyTemplateToDraft(detail);
      });
    } catch (error) {
      if (!_active) return;
      change(() {
        loadingTemplateDetailId = null;
        errorMessage = _cleanError(error);
      });
    }
  }

  void _applyTemplateToDraft(RoleTemplateDetailModel detail) {
    avatar = detail.avatar;
    selectedRoleTemplateId = detail.id;
    selectedTemplateSlug = null;
    manualNameController.text = detail.name;
    manualDescController.text = detail.description;
    manualIdentityController.text = detail.identity;
    manualSoulController.text = detail.soul;
    executionMode = detail.executionMode;
    permissionMode = detail.permissionMode;
    worktreeMode = detail.worktreeMode;
  }

  void applyAiDraftToManual(TaskBotAiDraftModel draft) {
    manualNameController.text = draft.name;
    manualDescController.text = draft.description ?? '';
    manualIdentityController.text = draft.identity ?? '';
    manualSoulController.text = draft.soul ?? '';
    if (draft.avatar != null) {
      avatar = draft.avatar!;
    }
    selectedTemplateSlug = draft.template;
    selectedRoleTemplateId = null;
    if (draft.executionMode != null && draft.executionMode!.isNotEmpty) {
      executionMode = draft.executionMode!;
    }
  }

  String _cleanError(Object error) {
    final text = error.toString().replaceFirst('Exception: ', '').trim();
    return text.isEmpty ? AppText.current('操作失败，请稍后重试。') : text;
  }

  void switchMode(TaskBotCreateMode next) {
    if (!_active || isBusy) return;
    change(() {
      mode = next;
      errorMessage = null;
    });
    if (next == TaskBotCreateMode.template) unawaited(loadTemplatesIfNeeded());
  }

  void useGeneratedDraft() {
    if (!_active || isBusy) return;
    final draft = pendingAiDraft;
    if (draft != null) applyAiDraftToManual(draft);
    aiPhase = TaskBotAiDraftPhase.idle;
    switchMode(TaskBotCreateMode.manual);
  }

  Future<({List<String> roots, String root})> workspaceRoots(
    String fallback,
  ) async {
    try {
      final roots = await gatewayApi.fetchWorkspaceRoots(auth!);
      return (
        roots: roots.roots,
        root: roots.defaultRoot.trim().isEmpty ? fallback : roots.defaultRoot,
      );
    } catch (_) {
      return (roots: const <String>[], root: fallback);
    }
  }

  void selectModel(
    RuntimeModelProviderModel provider,
    RuntimeModelOptionModel model,
  ) {
    if (!_active || isBusy) return;
    change(() {
      selectedProvider = provider.provider;
      selectedProviderConfigId = provider.providerConfigId ?? provider.provider;
      selectedModel = model.id;
      if (model.supportedReasoningEfforts.isEmpty) {
        reasoningEffort = null;
      } else if (reasoningEffort == null ||
          !model.supportedReasoningEfforts.contains(reasoningEffort)) {
        reasoningEffort = model.defaultReasoningEffort;
      }
      errorMessage = null;
    });
  }
}
