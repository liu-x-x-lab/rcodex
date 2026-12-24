import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/botgroup.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../models/taskbot.dart';
import '../../../models/workspace_roots.dart';
import '../../../services/gateway_api.dart';
import 'botgroup_create_drafts.dart';

part 'botgroup_editor_members.dart';

typedef BotGroupEditorApi = GatewayApi;

class BotGroupEditorController extends ChangeNotifier {
  final BotGroupModel? initialGroup;
  final AuthConfig? config;
  final GatewayApi gatewayApi;
  bool _disposed = false;
  bool get _active => !_disposed;

  void _change(VoidCallback apply) {
    if (_disposed) return;
    apply();
    notifyListeners();
  }

  bool get hasChanges =>
      _fields != _initialFields || _memberSnapshot != _initialMembers;

  late final TextEditingController nameController;
  late final TextEditingController descController;
  late final TextEditingController workspaceController;
  late final TextEditingController guidelinesController;
  late List<BotGroupManualMemberDraftItem> members;

  String worktreeMode = 'isolated';
  bool autonomousEnabled = true;
  int maxAutonomousHops = 12;
  bool pickingDir = false;
  bool loadingBots = false;
  bool submitting = false;
  String? validationError;
  String? autoRouteProviderConfigId;
  String? autoRouteModel;
  bool loadingAutoRouteMeta = false;
  List<RuntimeModelProviderModel> catalogProviders = const [];
  BotGroupGlobalSettingsModel? globalSettings;

  late final String _initialFields;
  late String _initialMembers;
  Timer? _undoTimer;
  VoidCallback? undo;
  String? notice;
  // 只在初始化和退出时比较，避免每次输入专长都扫描整个成员列表。
  String get _fields => jsonEncode([
    nameController.text,
    workspaceController.text,
    worktreeMode,
    descController.text,
    autonomousEnabled,
    maxAutonomousHops,
    guidelinesController.text,
    autoRouteProviderConfigId,
    autoRouteModel,
  ]);
  String get _memberSnapshot => jsonEncode([
    for (final m in members)
      if (m.selected) [m.bot.id, m.role, m.focusController.text],
  ]);

  bool get hasWorkspace => workspaceController.text.trim().isNotEmpty;

  BotGroupEditorController({
    required List<TaskBotModel> availableBots,
    this.initialGroup,
    this.config,
    this.gatewayApi = const GatewayApi(),
  }) {
    final g = initialGroup;
    nameController = TextEditingController(text: g?.name ?? '');
    descController = TextEditingController(text: g?.description ?? '');
    workspaceController = TextEditingController(text: g?.workspacePath ?? '');
    guidelinesController = TextEditingController(
      text: g?.orchestration.guidelines ?? '',
    );
    worktreeMode = g?.worktreeMode == 'direct' ? 'direct' : 'isolated';

    nameController.addListener(handleFieldEdited);
    workspaceController.addListener(_handleWorkspaceEdited);

    autonomousEnabled = g?.orchestration.autonomousEnabled ?? true;
    maxAutonomousHops = (g?.orchestration.maxAutonomousHops ?? 12).clamp(1, 30);
    autoRouteProviderConfigId = g?.orchestration.autoRouteProviderConfigId;
    autoRouteModel = g?.orchestration.autoRouteModel;

    members = _buildMemberDrafts(availableBots);
    _initialFields = _fields;
    _initialMembers = _memberSnapshot;
    descController.addListener(handleFieldEdited);
    guidelinesController.addListener(handleFieldEdited);
    if (availableBots.isEmpty && config != null) {
      unawaited(_loadMissingBots());
    }
    unawaited(_loadAutoRouteOptions());
  }

  void handleFieldEdited() {
    if (validationError != null && _active) {
      _change(() => validationError = null);
    }
  }

  void _handleWorkspaceEdited() {
    if (!_active) return;
    _change(() {
      if (validationError != null) validationError = null;
    });
  }

  Future<void> _loadMissingBots() async {
    final config = this.config;
    if (config == null || loadingBots) return;
    _change(() => loadingBots = true);
    try {
      final bots = await gatewayApi.fetchTaskBots(config);
      if (!_active || bots.isEmpty) {
        if (_active) _change(() => loadingBots = false);
        return;
      }
      final nextDrafts = _buildMemberDrafts(bots);
      for (final old in members) {
        old.dispose();
      }
      _change(() {
        members = nextDrafts;
        _initialMembers = _memberSnapshot;
        loadingBots = false;
        if (validationError != null) validationError = null;
      });
    } catch (_) {
      if (_active) _change(() => loadingBots = false);
    }
  }

  Future<void> _loadAutoRouteOptions() async {
    final config = this.config;
    if (config == null) return;
    loadingAutoRouteMeta = true;
    try {
      // 并发启动时立即绑定两个错误处理器，避免设置先失败产生未捕获异常。
      final catalogFuture = gatewayApi
          .fetchRuntimeModels(config)
          .catchError((_) => const RuntimeModelCatalogModel(providers: []));
      final settingsFuture = gatewayApi
          .fetchBotGroupSettings(config)
          .catchError((_) => const BotGroupGlobalSettingsModel());
      final catalog = await catalogFuture;
      final settings = await settingsFuture;
      if (!_active) return;
      _change(() {
        catalogProviders = catalog.providers;
        globalSettings = settings;
        loadingAutoRouteMeta = false;
      });
    } catch (_) {
      if (_active) _change(() => loadingAutoRouteMeta = false);
    }
  }

  void updateOptions({String? mode, bool? autonomous, int? hops}) {
    if (submitting) return;
    _change(() {
      validationError = null;
      if (mode != null) worktreeMode = mode;
      if (autonomous != null) autonomousEnabled = autonomous;
      if (hops != null) maxAutonomousHops = hops.clamp(1, 30);
    });
  }

  void setRouteModel(String? provider, String? model) {
    if (submitting) return;
    _change(() {
      validationError = null;
      autoRouteProviderConfigId = provider;
      autoRouteModel = model;
    });
  }

  Future<void> pickWorkspace(
    Future<String?> Function(AuthConfig, List<String>, String) open,
  ) async {
    final config = this.config;
    if (!_active || config == null || pickingDir || submitting) return;
    _change(() => pickingDir = true);
    var allowedRoots = const <String>[];
    var defaultRoot = '';
    try {
      final rootsResp = await gatewayApi.fetchWorkspaceRoots(config);
      allowedRoots = rootsResp.roots;
      defaultRoot = rootsResp.defaultRoot;
    } catch (_) {
      // 根目录接口失败时退回手动路径或默认路径，仍允许直接打开目录浏览器。
    }
    if (!_active) return;
    try {
      final picked = await open(config, allowedRoots, defaultRoot);
      if (_active && picked != null && picked.trim().isNotEmpty) {
        workspaceController.text = picked;
      }
    } finally {
      if (_active) _change(() => pickingDir = false);
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _undoTimer?.cancel();
    nameController.removeListener(handleFieldEdited);
    workspaceController.removeListener(_handleWorkspaceEdited);
    nameController.dispose();
    descController.dispose();
    workspaceController.dispose();
    guidelinesController.dispose();
    for (final m in members) {
      m.dispose();
    }
    super.dispose();
  }

  String _formatSubmitError(Object error) {
    final raw = error.toString().trim();
    if (raw.startsWith('Exception: ')) {
      return raw.substring('Exception: '.length).trim();
    }
    return raw.isEmpty ? AppText.current('保存失败，请稍后重试') : raw;
  }

  Future<Object?> submit([
    Future<BotGroupModel> Function(Map<String, dynamic>)? onSubmit,
  ]) async {
    if (!_active || submitting || loadingBots || pickingDir) return null;
    final name = nameController.text.trim();
    if (name.isEmpty) {
      _change(() => validationError = AppText.current('请填写协作群名称'));
      return null;
    }
    if (members.isEmpty) {
      _change(() => validationError = AppText.current('暂无可用小助手，请先创建至少一个小助手。'));
      return null;
    }
    final selected = members.where((m) => m.selected).toList();
    if (selected.isEmpty) {
      _change(() => validationError = AppText.current('请至少选择 1 位群成员'));
      return null;
    }

    // 兜底保障成员列表中恰好 1 名 lead，防止极端异常状态下提交被后端拒收。
    final leads = selected.where((m) => m.role == 'lead').toList();
    if (leads.isEmpty) {
      selected.first.role = 'lead';
    } else if (leads.length > 1) {
      for (var i = 1; i < leads.length; i++) {
        leads[i].role = hasWorkspace
            ? (leads[i].preservedWritableRole ?? 'dev')
            : 'specialist';
      }
    }

    final workspaceRaw = workspaceController.text;
    final workspaceTrimmed = workspaceRaw.trim();
    final payload = <String, dynamic>{
      'name': name,
      'description': descController.text.trim(),
      if (workspaceTrimmed.isNotEmpty)
        'workspacePath': WorkspaceRootsModel.workspaceInputPath(workspaceRaw)
      else if (initialGroup != null)
        'workspacePath': null,
      if (workspaceTrimmed.isNotEmpty) 'worktreeMode': worktreeMode,
      'members': selected
          .map(
            (m) => {
              'botId': m.bot.id,
              'role': m.role,
              'handle': m.handle.trim().isEmpty ? m.bot.id : m.handle.trim(),
              if (m.focusController.text.trim().isNotEmpty ||
                  initialGroup != null)
                'focus': m.focusController.text.trim(),
            },
          )
          .toList(growable: false),
      'orchestration': {
        'autonomousEnabled': autonomousEnabled,
        'maxAutonomousHops': maxAutonomousHops,
        if (guidelinesController.text.trim().isNotEmpty || initialGroup != null)
          'guidelines': guidelinesController.text.trim(),
        'autoRouteProviderConfigId':
            (autoRouteProviderConfigId?.trim().isNotEmpty ?? false)
            ? autoRouteProviderConfigId!.trim()
            : null,
        'autoRouteModel':
            (autoRouteProviderConfigId?.trim().isNotEmpty ?? false) &&
                (autoRouteModel?.trim().isNotEmpty ?? false)
            ? autoRouteModel!.trim()
            : null,
      },
    };

    _change(() {
      submitting = true;
      validationError = null;
    });
    try {
      if (onSubmit == null) return payload;
      final savedGroup = await onSubmit(payload);
      return _active ? savedGroup : null;
    } catch (error) {
      if (!_active) return null;
      _change(() {
        submitting = false;
        validationError = _formatSubmitError(error);
      });

      return null;
    }
  }
}
