import 'dart:async';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/botgroup_creation.dart';
import '../../../models/runtime_model_catalog.dart';
import '../../../models/taskbot.dart';
import '../../../screens/botgroup_settings_screen.dart';
import '../../../screens/directory_picker_screen.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_dialog.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/app_toast.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/botgroups/botgroup_create_ai_view.dart';
import '../../../di/app_scope.dart';
import '../../../routing/app_router.dart';
import '../state/botgroup_create_controller.dart';
import '../../../widgets/botgroups/botgroup_create_manual_view.dart';
import '../../../widgets/botgroups/botgroup_create_template_view.dart';

part 'botgroup_create_pickers.dart';

/// 移动端新建协作群弹窗入口（三段胶囊：AI 创建 / 从模板 / 手动创建）。
Future<BotGroupCreateResult?> showBotGroupCreateSheet(
  BuildContext context, {
  required AuthConfig? config,
  BotGroupCreateApi gatewayApi = const BotGroupCreateApi(),
  List<TaskBotModel> availableBots = const [],
  String? defaultWorkspaceRoot,
  Future<RuntimeModelCatalogModel> Function({bool forceRefresh})?
  loadModelCatalog,
}) {
  return showAppModalBottomSheet<BotGroupCreateResult>(
    context: context,
    isScrollControlled: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.formManagerSheetMaxHeightRatio,
    builder: (_) => BotGroupCreateSheet(
      config: config,
      gatewayApi: gatewayApi,
      availableBots: availableBots,
      defaultWorkspaceRoot: defaultWorkspaceRoot,
      loadModelCatalog: loadModelCatalog,
    ),
  );
}

class BotGroupCreateSheet extends StatefulWidget {
  const BotGroupCreateSheet({
    super.key,
    required this.config,
    this.gatewayApi = const BotGroupCreateApi(),
    this.availableBots = const [],
    this.defaultWorkspaceRoot,
    this.loadModelCatalog,
  });

  final AuthConfig? config;
  final BotGroupCreateApi gatewayApi;
  final List<TaskBotModel> availableBots;
  final String? defaultWorkspaceRoot;
  final Future<RuntimeModelCatalogModel> Function({bool forceRefresh})?
  loadModelCatalog;

  @override
  State<BotGroupCreateSheet> createState() => _BotGroupCreateSheetState();
}

class _BotGroupCreateSheetState extends State<BotGroupCreateSheet> {
  final ScrollController _scrollController = ScrollController();

  late final BotGroupCreateController _c;

  @override
  void initState() {
    super.initState();
    _c = BotGroupCreateController(
      config: widget.config,
      gatewayApi: widget.gatewayApi,
      availableBots: widget.availableBots,
      defaultWorkspaceRoot: widget.defaultWorkspaceRoot,
      loadModelCatalog: widget.loadModelCatalog,
      onCreated: (result) => Navigator.of(context).pop(result),
      onNotice: (message) => AppToast.show(context, message),
      onScrollToTop: _scrollToTop,
    );
  }

  @override
  void dispose() {
    _c.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  void _scrollToTop() {
    AppScope.read(context).binding.addPostFrameCallback((_) {
      if (!mounted || !_scrollController.hasClients) return;
      if (MediaQuery.disableAnimationsOf(context)) {
        _scrollController.jumpTo(0);
      } else {
        unawaited(
          _scrollController.animateTo(
            0,
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
          ),
        );
      }
    });
  }

  Future<void> _requestClose() async {
    if (!_c.hasUnsavedContent) {
      Navigator.of(context).pop();
      return;
    }
    final isCommitting = _c.isSubmittingCommit;
    final discard = await showAppConfirmDialog(
      context,
      title: context.tr(isCommitting ? '正在创建协作群' : '放弃当前新建内容？'),
      message: context.tr(
        isCommitting ? '关闭窗口不会中断已提交的创建请求。' : '当前已填写或生成中的配置尚未保存，退出后将丢失。',
      ),
      confirmLabel: context.tr(isCommitting ? '仍然关闭' : '放弃'),
      cancelLabel: context.tr(isCommitting ? '留在此页' : '继续编辑'),
      destructive: !isCommitting,
    );
    if (!discard || !mounted) return;
    _c.cancelAiGenerating();
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _c,
    builder: (context, _) => _buildContent(context),
  );

  Widget _buildContent(BuildContext context) {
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
                    context.tr('新建协作群'),
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      color: tokens.textPrimary,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                IconButton(
                  key: const ValueKey('botgroup-create-close'),
                  tooltip: context.tr('关闭'),
                  onPressed: () => unawaited(_requestClose()),
                  icon: Icon(Icons.close_rounded, color: tokens.textMuted),
                ),
              ],
            ),
            if (_c.errorMessage != null) ...[
              Container(
                key: const ValueKey('botgroup-create-error-banner'),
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
                    (BotGroupCreateMode.ai, context.tr('AI 创建')),
                    (BotGroupCreateMode.template, context.tr('从模板')),
                    (BotGroupCreateMode.manual, context.tr('手动创建')),
                  ])
                    Expanded(
                      child: GestureDetector(
                        key: ValueKey('botgroup-create-mode-${entry.$1.name}'),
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
                controller: _scrollController,
                child: switch (_c.mode) {
                  BotGroupCreateMode.ai => BotGroupAiCreateView(
                    promptController: _c.aiPromptController,
                    promptText: _c.aiPromptController.text,
                    groupNameController: _c.aiGroupNameController,
                    phase: _c.aiPhase,
                    hasEnabledModel: _c.hasEnabledModel,
                    loadingModelCatalog: _c.loadingModelCatalog,
                    modelSummary: _resolvedModelSummary,
                    workspacePath: _c.workspacePath,
                    worktreeMode: _c.aiWorktreeMode,
                    preferReuseExisting: _c.aiPreferReuseExisting,
                    pickingDirectory: _c.pickingDirectory,
                    warnings: _c.aiWarnings,
                    members: _c.aiMembers,
                    onPickModel: () => unawaited(_pickDefaultModel()),
                    onPickWorkspace: () => unawaited(_pickWorkspace()),
                    onClearWorkspace: _c.clearWorkspace,
                    onPreferReuseChanged: _c.setAiPreferReuseExisting,
                    onWorktreeModeChanged: _c.setAiWorktreeMode,
                    onGenerate: () => unawaited(_c.runAiGenerate()),
                    onCancelGenerating: _c.cancelAiGenerating,
                    onBackToEditPrompt: _c.editPrompt,
                    onToggleMemberSelected: _c.toggleAiMemberSelected,
                    onPromoteLead: _c.promoteAiLead,
                    onToggleMemberWritable: _c.toggleAiMemberWritable,
                    onCommit: () => unawaited(_c.commitAiGroup()),
                  ),
                  BotGroupCreateMode.template => BotGroupTemplateCreateView(
                    blueprints: _c.blueprints,
                    loadingList: _c.loadingBlueprints,
                    listError: _c.blueprintsError,
                    searchController: _c.templateSearchController,
                    sourceFilter: _c.blueprintSourceFilter,
                    selectedDetail: _c.selectedBlueprintDetail,
                    loadingDetailId: _c.loadingBlueprintDetailId,
                    submitting: _c.templateSubmitting,
                    groupNameController: _c.templateGroupNameController,
                    reuseStrategy: _c.templateReuseStrategy,
                    hasEnabledModel: _c.hasEnabledModel,
                    loadingModelCatalog: _c.loadingModelCatalog,
                    modelSummary: _resolvedModelSummary,
                    workspacePath: _c.workspacePath,
                    worktreeMode: _c.templateWorktreeMode,
                    pickingDirectory: _c.pickingDirectory,
                    onSourceFilterChanged: _c.setBlueprintSourceFilter,
                    onResetFilters: _c.resetFilters,
                    onRetryLoad: () =>
                        unawaited(_c.loadBlueprintsIfNeeded(force: true)),
                    onSwitchToAi: () => _c.switchMode(BotGroupCreateMode.ai),
                    onSelectBlueprint: (item) =>
                        unawaited(_c.selectBlueprint(item)),
                    onCollapseSelected: _c.collapseBlueprint,
                    onReuseStrategyChanged: _c.setTemplateReuseStrategy,
                    onPickModel: () => unawaited(_pickDefaultModel()),
                    onPickWorkspace: () => unawaited(_pickWorkspace()),
                    onClearWorkspace: _c.clearWorkspace,
                    onWorktreeModeChanged: _c.setTemplateWorktreeMode,
                    onApplyBlueprint: () =>
                        unawaited(_c.applySelectedBlueprint()),
                  ),
                  BotGroupCreateMode.manual => BotGroupManualCreateView(
                    nameController: _c.manualNameController,
                    descController: _c.manualDescController,
                    guidelinesController: _c.manualGuidelinesController,
                    workspacePath: _c.workspacePath,
                    worktreeMode: _c.manualWorktreeMode,
                    pickingDirectory: _c.pickingDirectory,
                    loadingBots: _c.loadingBots,
                    members: _c.manualMembers,
                    advancedExpanded: _c.manualAdvancedExpanded,
                    autonomousEnabled: _c.manualAutonomousEnabled,
                    maxAutonomousHops: _c.manualMaxHops,
                    loadingAutoRouteMeta: _c.loadingModelCatalog,
                    autoRouteSummary: _resolvedAutoRouteSummary,
                    hasAutoRouteOverride:
                        (_c.autoRouteProviderConfigId?.trim().isNotEmpty ??
                            false) ||
                        (_c.autoRouteModel?.trim().isNotEmpty ?? false),
                    submitting: _c.manualSubmitting,
                    onPickWorkspace: () => unawaited(_pickWorkspace()),
                    onClearWorkspace: _c.clearWorkspace,
                    onWorktreeModeChanged: _c.setManualWorktreeMode,
                    onOpenMemberPicker: () =>
                        unawaited(_openManualMemberPicker()),
                    onPromoteLead: _c.promoteManualLead,
                    onToggleMemberWritable: _c.toggleManualMemberWritable,
                    onRemoveMember: _c.removeManualMember,
                    onSwitchToAi: () => _c.switchMode(BotGroupCreateMode.ai),
                    onSwitchToTemplate: () =>
                        _c.switchMode(BotGroupCreateMode.template),
                    onToggleAdvanced: _c.toggleAdvanced,
                    onAutonomousChanged: _c.setManualAutonomousEnabled,
                    onMaxHopsChanged: _c.setManualMaxHops,
                    onPickAutoRouteModel: () =>
                        unawaited(_pickAutoRouteModel()),
                    onClearAutoRouteModel: _c.clearAutoRoute,
                    onSubmit: () => unawaited(_c.submitManualGroup()),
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
