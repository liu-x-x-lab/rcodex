import 'dart:async';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../models/taskbot_creation.dart';
import '../../../screens/botgroup_settings_screen.dart';
import '../../../screens/directory_picker_screen.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_dialog.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/taskbots/taskbot_create_mode_views.dart';

import '../../../routing/app_router.dart';
import '../state/taskbot_create_controller.dart';

/// 移动端新建智能体弹窗入口（支持 AI 创建 / 从模板 / 手动创建三种方式）。
Future<TaskBotCreateResult?> showTaskBotCreateSheet(
  BuildContext context, {
  required AuthConfig? config,
  TaskBotCreateApi gatewayApi = const TaskBotCreateApi(),
  String? defaultWorkspaceRoot,
  Future<RuntimeModelCatalogModel> Function({bool forceRefresh})?
  loadModelCatalog,
}) {
  return showAppModalBottomSheet<TaskBotCreateResult>(
    context: context,
    isScrollControlled: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.formManagerSheetMaxHeightRatio,
    builder: (_) => TaskBotCreateSheet(
      config: config,
      gatewayApi: gatewayApi,
      defaultWorkspaceRoot: defaultWorkspaceRoot,
      loadModelCatalog: loadModelCatalog,
    ),
  );
}

class TaskBotCreateSheet extends StatefulWidget {
  const TaskBotCreateSheet({
    super.key,
    required this.config,
    this.gatewayApi = const TaskBotCreateApi(),
    this.defaultWorkspaceRoot,
    this.loadModelCatalog,
  });

  final AuthConfig? config;
  final TaskBotCreateApi gatewayApi;
  final String? defaultWorkspaceRoot;
  final Future<RuntimeModelCatalogModel> Function({bool forceRefresh})?
  loadModelCatalog;

  @override
  State<TaskBotCreateSheet> createState() => _TaskBotCreateSheetState();
}

class _TaskBotCreateSheetState extends State<TaskBotCreateSheet> {
  late final _c = TaskBotCreateController(
    auth: widget.config,
    gatewayApi: widget.gatewayApi,
    loadModelCatalog: widget.loadModelCatalog,
    onCreated: (result) => Navigator.of(context).pop(result),
  );
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  String? get _resolvedModelSummary {
    if ((_c.selectedModel ?? '').trim().isEmpty) return null;
    return describeBotGroupRouteModel(
      catalogProviders: _c.catalogProviders,
      providerConfigId: _c.selectedProviderConfigId ?? _c.selectedProvider,
      model: _c.selectedModel,
      emptyLabel: '',
    );
  }

  Future<void> _pickModel() async {
    if (_c.isBusy || !_c.hasEnabledModel) return;
    final picked = await showBotGroupModelPickerSheet(
      context: context,
      catalogProviders: _c.catalogProviders,
      selectedProviderConfigId:
          _c.selectedProviderConfigId ?? _c.selectedProvider,
      selectedModel: _c.selectedModel,
    );
    if (picked == null || !mounted) return;
    _c.selectModel(picked.provider, picked.model);
  }

  Future<void> _pickWorkspace() async {
    final config = widget.config;
    if (config == null || _c.pickingDirectory || _c.isBusy) return;
    _c.change(() => _c.pickingDirectory = true);

    final roots = await _c.workspaceRoots(widget.defaultWorkspaceRoot ?? '');
    if (!mounted) return;
    final defaultRoot = roots.root;
    final allowedRoots = roots.roots;
    try {
      final picked = await AppRouter.openDirectoryPicker(
        context,
        (_) => DirectoryPickerScreen(
          config: config,
          gatewayApi: widget.gatewayApi,
          initialPath: _c.workspacePath.trim().isNotEmpty
              ? _c.workspacePath
              : defaultRoot,
          allowedRoots: allowedRoots,
          defaultRoot: defaultRoot,
        ),
      );
      if (picked != null && picked.trim().isNotEmpty && mounted) {
        _c.change(() {
          _c.workspacePath = picked.trim();
          _c.errorMessage = null;
        });
      }
    } finally {
      if (mounted) _c.change(() => _c.pickingDirectory = false);
    }
  }

  Future<void> _selectRoleTemplate(RoleTemplateSummaryModel summary) async {
    if (_c.hasManualInputs && _c.selectedTemplate?.id != summary.id) {
      final confirmed = await showAppConfirmDialog(
        context,
        title: context.tr('应用角色模板？'),
        message: context.tr('将使用模板默认配置覆盖当前已填表单内容。'),
        confirmLabel: context.tr('替换配置'),
        cancelLabel: context.tr('取消'),
      );
      if (!confirmed || !mounted) return;
    }
    await _c.selectRoleTemplate(summary);
  }

  Future<void> _pickManualAvatar() async {
    if (_c.isBusy) return;
    final picked = await showTaskBotDraftAvatarPickerSheet(
      context,
      config: widget.config,
      initialAvatar: _c.avatar,
      gatewayApi: widget.gatewayApi,
    );
    if (picked != null && mounted) {
      _c.change(() => _c.avatar = picked);
    }
  }

  Future<void> _requestClose() async {
    if (!_c.hasUnsavedContent) {
      Navigator.of(context).pop();
      return;
    }
    final discard = await showAppConfirmDialog(
      context,
      title: context.tr('放弃当前新建内容？'),
      message: context.tr('当前已填写或生成中的配置尚未保存，退出后将丢失。'),
      confirmLabel: context.tr('放弃'),
      cancelLabel: context.tr('继续编辑'),
      destructive: true,
    );
    if (!discard || !mounted) return;
    _c.cancelAiGeneration();
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _c,
    builder: (context, _) => _body(context),
  );
  Widget _body(BuildContext context) {
    final tokens = context.appThemeTokens;
    final body = PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        unawaited(_requestClose());
      },
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    context.tr('新建智能体'),
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      color: tokens.textPrimary,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                IconButton(
                  key: const ValueKey('taskbot-create-close'),
                  tooltip: context.tr('关闭'),
                  onPressed: () => unawaited(_requestClose()),
                  icon: Icon(Icons.close_rounded, color: tokens.textMuted),
                ),
              ],
            ),
            if (_c.errorMessage != null) ...[
              Container(
                key: const ValueKey('taskbot-create-error-banner'),
                margin: const EdgeInsets.only(bottom: 10),
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 9,
                ),
                decoration: BoxDecoration(
                  color: tokens.dangerSoft,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(
                    color: tokens.danger.withValues(alpha: 0.4),
                    width: 0.8,
                  ),
                ),
                child: Row(
                  children: [
                    Icon(
                      Icons.error_outline_rounded,
                      size: 16,
                      color: tokens.danger,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        _c.errorMessage!,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: tokens.danger,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
            Container(
              padding: const EdgeInsets.all(3),
              decoration: BoxDecoration(
                color: tokens.surfaceSoft,
                borderRadius: BorderRadius.circular(999),
              ),
              child: Row(
                children: [
                  for (final entry in [
                    (TaskBotCreateMode.ai, context.tr('AI 创建')),
                    (TaskBotCreateMode.template, context.tr('从模板')),
                    (TaskBotCreateMode.manual, context.tr('手动创建')),
                  ])
                    Expanded(
                      child: GestureDetector(
                        key: ValueKey('taskbot-create-mode-${entry.$1.name}'),
                        behavior: HitTestBehavior.opaque,
                        onTap: _c.isBusy ? null : () => _c.switchMode(entry.$1),
                        child: Container(
                          height: 34,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: _c.mode == entry.$1
                                ? tokens.surfaceRaised
                                : Colors.transparent,
                            borderRadius: BorderRadius.circular(999),
                          ),
                          child: Text(
                            entry.$2,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.labelMedium
                                ?.copyWith(
                                  fontWeight: _c.mode == entry.$1
                                      ? FontWeight.w600
                                      : FontWeight.w500,
                                  color: _c.mode == entry.$1
                                      ? tokens.textPrimary
                                      : tokens.textMuted,
                                ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            Flexible(
              child: SingleChildScrollView(
                child: switch (_c.mode) {
                  TaskBotCreateMode.ai => TaskBotAiCreateView(
                    promptController: _c.aiPromptController,
                    promptText: _c.aiPromptController.text,
                    phase: _c.aiPhase,
                    hasEnabledModel: _c.hasEnabledModel,
                    loadingModelCatalog: _c.loadingModelCatalog,
                    modelSummary: _resolvedModelSummary,
                    workspacePath: _c.workspacePath,
                    pickingDirectory: _c.pickingDirectory,
                    pendingDraft: _c.pendingAiDraft,
                    onPickModel: () => unawaited(_pickModel()),
                    onPickWorkspace: () => unawaited(_pickWorkspace()),
                    onClearWorkspace: () =>
                        _c.change(() => _c.workspacePath = ''),
                    onGenerateAndCreate: () =>
                        unawaited(_c.runAiGenerateAndCreate()),
                    onCancelGenerating: _c.cancelAiGeneration,
                    onRetryCommit: () => unawaited(_c.commitPendingAiDraft()),
                    onSwitchToManualFromDraft: _c.useGeneratedDraft,
                  ),
                  TaskBotCreateMode.template => TaskBotTemplateCreateView(
                    templates: _c.templates,
                    loadingList: _c.loadingTemplates,
                    listError: _c.templatesError,
                    searchController: _c.templateSearchController,
                    sourceFilter: _c.templateSourceFilter,
                    selectedTemplate: _c.selectedTemplate,
                    loadingTemplateDetailId: _c.loadingTemplateDetailId,
                    submitting: _c.manualSubmitting,
                    modelSummary: _resolvedModelSummary,
                    workspacePath: _c.workspacePath,
                    pickingDirectory: _c.pickingDirectory,
                    onSourceFilterChanged: (next) =>
                        _c.change(() => _c.templateSourceFilter = next),
                    onRetryLoad: () =>
                        unawaited(_c.loadTemplatesIfNeeded(force: true)),
                    onSelectTemplate: (item) =>
                        unawaited(_selectRoleTemplate(item)),
                    onPickModel: () => unawaited(_pickModel()),
                    onPickWorkspace: () => unawaited(_pickWorkspace()),
                    onClearWorkspace: () =>
                        _c.change(() => _c.workspacePath = ''),
                    onCustomizeTemplate: () {
                      _c.change(() {
                        _c.mode = TaskBotCreateMode.manual;
                        _c.errorMessage = null;
                      });
                    },
                    onCreateFromTemplate: () => unawaited(
                      _c.submitTemplateOrManual(fromTemplate: true),
                    ),
                  ),
                  TaskBotCreateMode.manual => TaskBotManualCreateView(
                    avatar: _c.avatar,
                    nameController: _c.manualNameController,
                    descriptionController: _c.manualDescController,
                    identityController: _c.manualIdentityController,
                    soulController: _c.manualSoulController,
                    modelSummary: _resolvedModelSummary,
                    supportedReasoningEfforts:
                        _c.selectedModelOption?.supportedReasoningEfforts ??
                        const [],
                    reasoningEffort: _c.reasoningEffort,
                    workspacePath: _c.workspacePath,
                    executionMode: _c.executionMode,
                    permissionMode: _c.permissionMode,
                    worktreeMode: _c.worktreeMode,
                    advancedExpanded: _c.advancedExpanded,
                    submitting: _c.manualSubmitting,
                    pickingDirectory: _c.pickingDirectory,
                    hasEnabledModel: _c.hasEnabledModel,
                    onPickAvatar: () => unawaited(_pickManualAvatar()),
                    onPickModel: () => unawaited(_pickModel()),
                    onReasoningEffortChanged: (next) =>
                        _c.change(() => _c.reasoningEffort = next),
                    onPickWorkspace: () => unawaited(_pickWorkspace()),
                    onClearWorkspace: () =>
                        _c.change(() => _c.workspacePath = ''),
                    onToggleAdvanced: () => _c.change(
                      () => _c.advancedExpanded = !_c.advancedExpanded,
                    ),
                    onExecutionModeChanged: (next) =>
                        _c.change(() => _c.executionMode = next),
                    onPermissionModeChanged: (next) =>
                        _c.change(() => _c.permissionMode = next),
                    onWorktreeModeChanged: (next) =>
                        _c.change(() => _c.worktreeMode = next),
                    onSubmit: () => unawaited(
                      _c.submitTemplateOrManual(fromTemplate: false),
                    ),
                  ),
                },
              ),
            ),
          ],
        ),
      ),
    );
    if (widget.config != null) {
      return TaskBotAvatarScope(config: widget.config!, child: body);
    }
    return body;
  }
}
