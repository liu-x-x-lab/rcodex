import 'dart:convert';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../models/agent_provider_config.dart';
import '../../../models/auth_config.dart';
import '../../../services/agent_provider_repository.dart';

import 'provider_draft_helpers.dart';

typedef ProviderEditRepository = AgentProviderRepository;
typedef ConfirmModelReplacement = Future<bool> Function();

class AgentProviderEditController extends ChangeNotifier {
  final AgentProviderType type;
  final String namespaceId;
  final AuthConfig config;
  final AgentProviderRepository repository;
  AgentProviderConfigModel? _provider;
  AgentProviderConfigModel? get currentProvider => _provider;
  bool _disposed = false;
  bool get _active => !_disposed;
  void change(VoidCallback update) {
    if (!_active) return;
    update();
    notifyListeners();
  }

  late final TextEditingController displayNameController;
  late final TextEditingController apiKeyController;
  late List<String> models;
  late Map<String, dynamic> _savedDraft;
  bool confirmingModels = false;
  bool showCapabilities = false;
  TextEditingController? providerNameController;
  TextEditingController? baseUrlController;
  TextEditingController? commandController;
  TextEditingController? homePathController;
  TextEditingController? defaultModelController;
  TextEditingController? modelProviderController;
  TextEditingController? sessionDirController;
  TextEditingController? approvedToolsController;
  TextEditingController? pluginsController;

  bool enabled = true;
  bool autoApprove = false;
  bool clearApiKey = false;
  String modelsSource = 'manual';
  String permissionMode = 'default';
  String thinkingLevel = 'medium';
  String trustMode = 'ask';
  String modelApi = 'auto';
  Map<String, dynamic> modelCompat = {};
  List<Map<String, dynamic>> modelDefinitions = [];
  bool saving = false;
  bool testing = false;
  bool refreshing = false;
  bool deleting = false;
  String? message;
  bool messageIsError = false;

  bool get busy =>
      !_active ||
      saving ||
      testing ||
      refreshing ||
      deleting ||
      confirmingModels;

  bool get requiresApiKey =>
      type != AgentProviderType.codex &&
      !type.usesCliDefaults &&
      (_provider?.requiresApiKey ?? type != AgentProviderType.deepSeekHarness);

  AgentProviderEditController({
    required this.type,
    required this.namespaceId,
    required this.config,
    required this.repository,
    AgentProviderConfigModel? provider,
  }) : _provider = provider {
    displayNameController = TextEditingController(
      text: provider?.displayName ?? agentProviderTypeLabel(type),
    );
    apiKeyController = TextEditingController();
    models = normalizeProviderModels(provider?.models ?? const []);
    modelsSource = provider?.modelsSource == 'remote' ? 'remote' : 'manual';
    defaultModelController = TextEditingController(
      text:
          provider?.defaultModel ??
          (type.allowEmptyDefault ? '' : models.firstOrNull ?? ''),
    );
    enabled = provider?.enabled ?? true;
    autoApprove = provider?.autoApprove ?? false;
    permissionMode = provider?.permissionMode ?? 'default';
    thinkingLevel = provider?.thinkingLevel ?? 'medium';
    trustMode = provider?.trustMode ?? 'ask';
    modelApi = provider?.modelApi ?? 'auto';
    modelCompat = Map<String, dynamic>.from(provider?.modelCompat ?? {});
    modelDefinitions = [
      for (final item in provider?.modelDefinitions ?? <Map<String, dynamic>>[])
        Map<String, dynamic>.from(jsonDecode(jsonEncode(item)) as Map),
    ];
    _initializeTypeControllers(provider);
    _savedDraft = draft().toJson();
    for (final controller in _controllers) {
      controller.addListener(_rebuildDraft);
    }
  }

  Iterable<TextEditingController> get _controllers => [
    displayNameController,
    apiKeyController,
    providerNameController,
    baseUrlController,
    commandController,
    homePathController,
    defaultModelController,
    modelProviderController,
    sessionDirController,
    approvedToolsController,
    pluginsController,
  ].whereType<TextEditingController>();

  void _rebuildDraft() {
    if (_active) notifyListeners();
  }

  bool get hasUnsavedChanges =>
      jsonEncode(draft().toJson()) != jsonEncode(_savedDraft);

  Future<bool> _confirmReplaceModels(ConfirmModelReplacement confirm) async {
    if (!hasUnsavedChanges) return true;
    if (confirmingModels) return false;
    change(() => confirmingModels = true);
    try {
      return await confirm();
    } finally {
      if (_active) change(() => confirmingModels = false);
    }
  }

  void _initializeTypeControllers(AgentProviderConfigModel? provider) {
    switch (type) {
      case AgentProviderType.codex:
      case AgentProviderType.antigravity:
      case AgentProviderType.devecoCode:
        break;
      case AgentProviderType.openAiCompatible:
        providerNameController = TextEditingController(
          text: provider?.providerName ?? '',
        );
        baseUrlController = TextEditingController(text: provider?.baseUrl);
      case AgentProviderType.claudeCode:
        baseUrlController = TextEditingController(text: provider?.baseUrl);
        commandController = TextEditingController(
          text: provider?.command ?? 'claude',
        );
        homePathController = TextEditingController(text: provider?.homePath);
      case AgentProviderType.piAgent:
        baseUrlController = TextEditingController(text: provider?.baseUrl);
        modelProviderController = TextEditingController(
          text: provider?.modelProvider ?? 'anthropic',
        );
        sessionDirController = TextEditingController(
          text: provider?.sessionDir,
        );
        approvedToolsController = TextEditingController(
          text: provider?.approvedTools.join('\n'),
        );
      case AgentProviderType.deepSeekHarness:
        baseUrlController = TextEditingController(text: provider?.baseUrl);
        commandController = TextEditingController(
          text: provider?.command ?? 'dsh',
        );
        homePathController = TextEditingController(text: provider?.homePath);
        pluginsController = TextEditingController(
          text: provider?.plugins.join('\n'),
        );
    }
  }

  @override
  void dispose() {
    _disposed = true;
    for (final controller in _controllers) {
      controller.removeListener(_rebuildDraft);
      controller.dispose();
    }
    super.dispose();
  }

  AgentProviderConfigDraft draft({
    String? model,
    List<Map<String, dynamic>>? definitions,
  }) {
    return AgentProviderConfigDraft(
      type: type,
      displayName: displayNameController.text,
      baseUrl: baseUrlController?.text ?? '',
      apiKey: requiresApiKey ? apiKeyController.text : '',
      clearApiKey: requiresApiKey && clearApiKey,
      models: models,
      modelsSource: modelsSource,
      providerName: providerNameController?.text ?? '',
      enabled: enabled,
      command: commandController?.text ?? '',
      homePath: homePathController?.text ?? '',
      defaultModel: model ?? defaultModelController?.text ?? '',
      permissionMode: permissionMode,
      autoApprove: autoApprove,
      modelProvider: modelProviderController?.text ?? '',
      modelApi: modelApi,
      modelCompat: modelCompat,
      modelDefinitions: definitions ?? modelDefinitions,
      thinkingLevel: thinkingLevel,
      sessionDir: sessionDirController?.text ?? '',
      trustMode: trustMode,
      approvedTools: _splitLines(approvedToolsController?.text ?? ''),
      plugins: _splitLines(pluginsController?.text ?? ''),
    );
  }

  Future<void> save() async {
    if (busy) {
      return;
    }
    if (displayNameController.text.trim().isEmpty) {
      change(() {
        messageIsError = true;
        message = AppText.current('请填写模型服务名称。');
      });
      return;
    }
    change(() {
      saving = true;
      message = null;
    });
    try {
      final current = _provider;
      // 以提交时的快照确认保存，保留等待回执期间产生的新输入。
      final sent = draft();
      final snapshot = sent.toJson()
        ..remove('apiKey')
        ..remove('clearApiKey');
      final saved = current == null
          ? await repository.create(namespaceId, config, sent)
          : await repository.update(namespaceId, config, current.id, sent);
      if (!_active) {
        return;
      }
      _provider = saved;
      if (apiKeyController.text == sent.apiKey) apiKeyController.clear();
      if (clearApiKey == sent.clearApiKey) clearApiKey = false;
      models = normalizeProviderModels(saved.models);
      modelsSource = saved.modelsSource == 'remote' ? 'remote' : 'manual';
      _savedDraft = {
        ...snapshot,
        'models': models,
        'modelsSource': modelsSource,
      };
      change(() {
        messageIsError = false;
        message = AppText.current('模型服务已保存。');
      });
    } catch (error) {
      _showError(error);
    } finally {
      if (_active) {
        change(() => saving = false);
      }
    }
  }

  Future<void> test(ConfirmModelReplacement confirm) async {
    final provider = _provider;
    if (busy || provider == null) {
      return;
    }
    change(() {
      testing = true;
      message = null;
    });
    try {
      final result = await repository.test(config, provider.id, draft());
      if (!_active) {
        return;
      }
      if (type != AgentProviderType.piAgent &&
          type.supportsModels &&
          result.models.isNotEmpty &&
          await _confirmReplaceModels(confirm)) {
        if (!_active) return;
        models = normalizeProviderModels(result.models);
        modelsSource = 'remote';
        if (!type.allowEmptyDefault &&
            defaultModelController!.text.trim().isEmpty &&
            models.isNotEmpty) {
          defaultModelController!.text = models.first;
        }
      }
      change(() {
        messageIsError = !result.ok;
        message = result.message?.trim().isNotEmpty == true
            ? result.message
            : AppText.current(result.ok ? '连接可用。' : '连接测试失败。');
        if (type.usesCliDefaults && message != null) {
          message = AppText.current(message!);
        }
      });
    } catch (error) {
      _showError(error);
    } finally {
      if (_active) {
        change(() => testing = false);
      }
    }
  }

  Future<void> refreshModels(ConfirmModelReplacement confirm) async {
    final provider = _provider;
    if (busy || provider == null) {
      return;
    }

    // 在首次等待前锁住刷新，避免确认窗口期间发起第二次请求。
    change(() => refreshing = true);
    try {
      if (!await _confirmReplaceModels(confirm) || !_active) return;
      message = null;
      final refreshed = await repository.refreshModels(
        namespaceId,
        config,
        provider.id,
      );
      if (!_active) {
        return;
      }
      _provider = refreshed;
      models = normalizeProviderModels(refreshed.models);
      modelsSource = refreshed.modelsSource == 'remote' ? 'remote' : 'manual';
      if (defaultModelController!.text.trim().isEmpty) {
        defaultModelController!.text =
            refreshed.defaultModel ??
            (type.allowEmptyDefault ? '' : models.firstOrNull ?? '');
      }
      _savedDraft = {
        ..._savedDraft,
        'models': models,
        'modelsSource': modelsSource,
        'defaultModel': refreshed.defaultModel ?? _savedDraft['defaultModel'],
      };
      change(() {
        messageIsError = false;
        message = AppText.current('模型列表已刷新。');
      });
    } catch (error) {
      _showError(error);
    } finally {
      if (_active) {
        change(() => refreshing = false);
      }
    }
  }

  Future<bool> delete() async {
    final provider = _provider;
    if (busy || provider == null) return false;
    change(() => deleting = true);
    try {
      await repository.delete(namespaceId, config, provider.id);
      return _active;
    } catch (error) {
      _showError(error);
      if (_active) {
        change(() => deleting = false);
      }
      return false;
    }
  }

  void _showError(Object error) {
    if (!_active) {
      return;
    }
    change(() {
      messageIsError = true;
      message = error.toString().replaceFirst('Exception: ', '');
    });
  }
}

List<String> _splitLines(String source) {
  return source
      .split(RegExp(r'[\r\n,]+'))
      .map((item) => item.trim())
      .where((item) => item.isNotEmpty)
      .toList(growable: false);
}
