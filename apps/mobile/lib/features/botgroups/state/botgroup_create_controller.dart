import 'dart:async';

import 'package:flutter/widgets.dart';

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/botgroup_creation.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../models/taskbot.dart';
import '../../../models/taskbot_creation.dart';
import '../../../models/workspace_roots.dart';
import '../../../models/session_provider_model_selection.dart';
import '../../../services/gateway_api.dart';
import 'botgroup_create_drafts.dart';

export 'botgroup_create_drafts.dart';

part 'botgroup_create_ai_helpers.dart';
part 'botgroup_create_manual.dart';
part 'botgroup_create_blueprint.dart';
part 'botgroup_create_selection.dart';

typedef BotGroupCreateApi = GatewayApi;

class BotGroupCreateController extends ChangeNotifier {
  BotGroupCreateController({
    required this.config,
    this.gatewayApi = const GatewayApi(),
    List<TaskBotModel> availableBots = const [],
    this.defaultWorkspaceRoot,
    this.loadModelCatalog,
    required this.onCreated,
    required this.onNotice,
    required this.onScrollToTop,
  }) : availableBots = List.of(availableBots) {
    aiPromptController.addListener(_onFieldChanged);
    aiGroupNameController.addListener(_onAiDraftEdited);
    templateSearchController.addListener(_onFieldChanged);
    templateGroupNameController.addListener(_onFieldChanged);
    manualNameController.addListener(_onFieldChanged);
    manualDescController.addListener(_onFieldChanged);
    manualGuidelinesController.addListener(_onFieldChanged);
    unawaited(_loadModels());
    if (availableBots.isEmpty && config != null) {
      unawaited(_loadAvailableBots());
    }
  }

  final AuthConfig? config;
  final GatewayApi gatewayApi;
  final String? defaultWorkspaceRoot;
  final Future<RuntimeModelCatalogModel> Function({bool forceRefresh})?
  loadModelCatalog;
  final ValueChanged<BotGroupCreateResult> onCreated;
  final ValueChanged<String> onNotice;
  final VoidCallback onScrollToTop;
  bool _disposed = false;
  bool get _active => !_disposed;

  // 写入草稿名称会同步触发文本监听，整次变更只在所有字段就绪后通知一次。
  bool _changing = false;
  void _change(VoidCallback apply) {
    if (_disposed) return;
    if (_changing) {
      apply();
      return;
    }
    _changing = true;
    try {
      apply();
    } finally {
      _changing = false;
    }
    if (!_disposed) notifyListeners();
  }

  final aiPromptController = TextEditingController();
  final aiGroupNameController = TextEditingController();
  final templateSearchController = TextEditingController();
  final templateGroupNameController = TextEditingController();
  final manualNameController = TextEditingController();
  final manualDescController = TextEditingController();
  final manualGuidelinesController = TextEditingController();

  BotGroupCreateMode mode = BotGroupCreateMode.ai;

  // 模型目录（AI 创建与模板新建成员共用默认模型）
  List<RuntimeModelProviderModel> catalogProviders = const [];
  bool loadingModelCatalog = true;
  String? selectedProvider;
  String? selectedProviderConfigId;
  String? selectedModel;
  String? _reasoningEffort;

  // 共享项目目录状态
  String workspacePath = '';
  bool pickingDirectory = false;

  // AI 创建状态
  BotGroupAiPhase aiPhase = BotGroupAiPhase.idle;
  bool aiPreferReuseExisting = true;
  String aiWorktreeMode = 'isolated';
  BotGroupAiDraftModel? _pendingAiDraft;
  List<String> aiWarnings = const [];
  List<BotGroupAiMemberDraftItem> aiMembers = const [];
  BotGroupAiDraftCancellation? _aiDraftCancellation;
  String? _aiClientRequestId;
  bool _aiLastCommitNeedsFreshIdOnEdit = false;

  // 模板建群状态
  bool _blueprintsLoadedOnce = false;
  bool loadingBlueprints = false;
  String? blueprintsError;
  String blueprintSourceFilter = 'all';
  List<OrgBlueprintSummaryModel> blueprints = const [];
  OrgBlueprintDetailResponse? selectedBlueprintDetail;
  String? loadingBlueprintDetailId;
  String templateReuseStrategy = 'reuse';
  String templateWorktreeMode = 'isolated';
  bool templateSubmitting = false;
  String? _templateClientRequestId;

  // 手动建群状态
  List<TaskBotModel> availableBots;
  late List<BotGroupManualMemberDraftItem> manualMembers = _buildManualMembers(
    availableBots,
  );
  bool loadingBots = false;
  String manualWorktreeMode = 'isolated';
  bool manualAdvancedExpanded = false;
  bool manualAutonomousEnabled = true;
  int manualMaxHops = 12;
  String? autoRouteProviderConfigId;
  String? autoRouteModel;
  bool manualSubmitting = false;

  String? errorMessage;

  bool get hasEnabledModel =>
      catalogProviders.any((item) => item.enabled && item.models.isNotEmpty);

  bool get _hasWorkspace => workspacePath.trim().isNotEmpty;

  bool get isSubmittingCommit =>
      aiPhase == BotGroupAiPhase.creating ||
      templateSubmitting ||
      manualSubmitting;

  bool get isBusy =>
      pickingDirectory ||
      aiPhase == BotGroupAiPhase.generating ||
      isSubmittingCommit ||
      loadingBlueprintDetailId != null;

  bool get hasUnsavedContent =>
      isBusy ||
      aiPromptController.text.trim().isNotEmpty ||
      _pendingAiDraft != null ||
      selectedBlueprintDetail != null ||
      manualNameController.text.trim().isNotEmpty ||
      manualDescController.text.trim().isNotEmpty ||
      manualGuidelinesController.text.trim().isNotEmpty ||
      manualMembers.any((m) => m.selected) ||
      workspacePath.trim().isNotEmpty;

  static List<BotGroupManualMemberDraftItem> _buildManualMembers(
    List<TaskBotModel> bots,
  ) {
    return bots
        .map(
          (bot) => BotGroupManualMemberDraftItem(
            bot: bot,
            selected: false,
            role: 'specialist',
            handle: bot.id,
            focus: bot.description.trim().length > 300
                ? bot.description.trim().substring(0, 300)
                : bot.description.trim(),
          ),
        )
        .toList(growable: false);
  }

  @override
  void dispose() {
    _disposed = true;
    _aiDraftCancellation?.cancel();
    aiPromptController.removeListener(_onFieldChanged);
    aiGroupNameController.removeListener(_onAiDraftEdited);
    templateSearchController.removeListener(_onFieldChanged);
    templateGroupNameController.removeListener(_onFieldChanged);
    manualNameController.removeListener(_onFieldChanged);
    manualDescController.removeListener(_onFieldChanged);
    manualGuidelinesController.removeListener(_onFieldChanged);
    aiPromptController.dispose();
    aiGroupNameController.dispose();
    templateSearchController.dispose();
    templateGroupNameController.dispose();
    manualNameController.dispose();
    manualDescController.dispose();
    manualGuidelinesController.dispose();
    for (final item in aiMembers) {
      item.dispose();
    }
    for (final item in manualMembers) {
      item.dispose();
    }
    super.dispose();
  }

  void _onFieldChanged() {
    if (_active) {
      _change(() {
        if (errorMessage != null) errorMessage = null;
      });
    }
  }

  void _onAiDraftEdited() {
    if (aiPhase == BotGroupAiPhase.commitFailed &&
        _aiLastCommitNeedsFreshIdOnEdit) {
      _aiClientRequestId = createBotGroupIdempotencyRequestId();
      _aiLastCommitNeedsFreshIdOnEdit = false;
    }
    _onFieldChanged();
  }

  Future<void> _loadModels() async {
    final config = this.config;
    if (config == null && loadModelCatalog == null) {
      if (_active) _change(() => loadingModelCatalog = false);
      return;
    }
    _change(() => loadingModelCatalog = true);
    try {
      final catalog = loadModelCatalog != null
          ? await loadModelCatalog!()
          : await gatewayApi.fetchRuntimeModels(config!);
      if (!_active) return;
      final enabled = catalog.providers.where(
        (item) => item.enabled && item.models.isNotEmpty,
      );
      _change(() {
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
          _reasoningEffort = defaultOption.defaultReasoningEffort;
        }
      });
    } catch (_) {
      if (_active) _change(() => loadingModelCatalog = false);
    }
  }

  Future<void> _loadAvailableBots() async {
    final config = this.config;
    if (config == null || loadingBots) return;
    _change(() => loadingBots = true);
    try {
      final bots = await gatewayApi.fetchTaskBots(config);
      if (!_active) return;
      final nextMembers = _buildManualMembers(bots);
      for (final old in manualMembers) {
        old.dispose();
      }
      _change(() {
        availableBots = bots;
        manualMembers = nextMembers;
        loadingBots = false;
      });
    } catch (_) {
      if (_active) _change(() => loadingBots = false);
    }
  }

  void switchMode(BotGroupCreateMode next) {
    if (!_active || isBusy) return;
    _change(() {
      mode = next;
      errorMessage = null;
    });
    if (next == BotGroupCreateMode.template) {
      unawaited(loadBlueprintsIfNeeded());
    }
  }

  String _cleanError(Object error) {
    final text = error.toString().replaceFirst('Exception: ', '').trim();
    return text.isEmpty ? AppText.current('操作失败，请稍后重试。') : text;
  }

  String _formatCommitError(Object error) {
    final base = _cleanError(error);
    if (error is BotGroupAiCommitException && error.rolledBack == false) {
      return '$base · ${AppText.current('部分智能体已创建，可在智能体列表查看')}';
    }
    return base;
  }

  void setAiPreferReuseExisting(bool value) =>
      _change(() => aiPreferReuseExisting = value);
  void setAiWorktreeMode(String value) => _change(() => aiWorktreeMode = value);
  void setBlueprintSourceFilter(String value) =>
      _change(() => blueprintSourceFilter = value);
  void setTemplateReuseStrategy(String value) =>
      _change(() => templateReuseStrategy = value);
  void setTemplateWorktreeMode(String value) =>
      _change(() => templateWorktreeMode = value);
  void setManualWorktreeMode(String value) =>
      _change(() => manualWorktreeMode = value);
  void setManualAutonomousEnabled(bool value) =>
      _change(() => manualAutonomousEnabled = value);
  void setManualMaxHops(int value) => _change(() => manualMaxHops = value);
  void editPrompt() => _change(() {
    aiPhase = BotGroupAiPhase.idle;
    errorMessage = null;
  });
  void resetFilters() => _change(() {
    templateSearchController.clear();
    blueprintSourceFilter = 'all';
  });
  void collapseBlueprint() => _change(() {
    selectedBlueprintDetail = null;
    errorMessage = null;
  });
  void clearAutoRoute() => _change(() {
    autoRouteProviderConfigId = null;
    autoRouteModel = null;
  });
  void toggleAdvanced() =>
      _change(() => manualAdvancedExpanded = !manualAdvancedExpanded);
}
