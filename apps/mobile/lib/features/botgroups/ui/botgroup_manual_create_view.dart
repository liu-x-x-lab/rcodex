import 'package:flutter/material.dart';

import '../../../models/auth_config.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/taskbots/taskbot_create_mode_views.dart';
import '../../../widgets/botgroups/botgroup_create_draft_helpers.dart';

part 'botgroup_member_picker_sheet.dart';
part 'botgroup_manual_member_row.dart';

/// 3) 手动创建协作群视图：群名称 + 目录 + 轻量化成员选择器 + 折叠高级设定。
class BotGroupManualCreateView extends StatefulWidget {
  const BotGroupManualCreateView({
    super.key,
    required this.nameController,
    required this.descController,
    required this.guidelinesController,
    required this.workspacePath,
    required this.worktreeMode,
    required this.pickingDirectory,
    required this.loadingBots,
    required this.members,
    required this.advancedExpanded,
    required this.autonomousEnabled,
    required this.maxAutonomousHops,
    required this.loadingAutoRouteMeta,
    required this.autoRouteSummary,
    required this.hasAutoRouteOverride,
    required this.submitting,
    required this.onPickWorkspace,
    required this.onClearWorkspace,
    required this.onWorktreeModeChanged,
    required this.onOpenMemberPicker,
    required this.onPromoteLead,
    required this.onToggleMemberWritable,
    required this.onRemoveMember,
    required this.onSwitchToAi,
    required this.onSwitchToTemplate,
    required this.onToggleAdvanced,
    required this.onAutonomousChanged,
    required this.onMaxHopsChanged,
    required this.onPickAutoRouteModel,
    required this.onClearAutoRouteModel,
    required this.onSubmit,
  });

  final TextEditingController nameController;
  final TextEditingController descController;
  final TextEditingController guidelinesController;
  final String workspacePath;
  final String worktreeMode;
  final bool pickingDirectory;
  final bool loadingBots;
  final List<BotGroupManualMemberDraftItem> members;
  final bool advancedExpanded;
  final bool autonomousEnabled;
  final int maxAutonomousHops;
  final bool loadingAutoRouteMeta;
  final String? autoRouteSummary;
  final bool hasAutoRouteOverride;
  final bool submitting;
  final VoidCallback onPickWorkspace;
  final VoidCallback onClearWorkspace;
  final ValueChanged<String> onWorktreeModeChanged;
  final VoidCallback onOpenMemberPicker;
  final ValueChanged<BotGroupManualMemberDraftItem> onPromoteLead;
  final void Function(BotGroupManualMemberDraftItem item, bool allowWrite)
  onToggleMemberWritable;
  final ValueChanged<BotGroupManualMemberDraftItem> onRemoveMember;
  final VoidCallback onSwitchToAi;
  final VoidCallback onSwitchToTemplate;
  final VoidCallback onToggleAdvanced;
  final ValueChanged<bool> onAutonomousChanged;
  final ValueChanged<int> onMaxHopsChanged;
  final VoidCallback onPickAutoRouteModel;
  final VoidCallback onClearAutoRouteModel;
  final VoidCallback onSubmit;

  @override
  State<BotGroupManualCreateView> createState() =>
      _BotGroupManualCreateViewState();
}

class _BotGroupManualCreateViewState extends State<BotGroupManualCreateView> {
  String? _expandedBotId;

  bool get _hasWorkspace => widget.workspacePath.trim().isNotEmpty;

  void _updateExpanded(VoidCallback fn) => setState(fn);
  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final selectedMembers = widget.members
        .where((m) => m.selected)
        .toList(growable: false);
    final hasBots = widget.members.isNotEmpty;

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          key: const ValueKey('botgroup-manual-name-input'),
          controller: widget.nameController,
          enabled: !widget.submitting,
          decoration: InputDecoration(
            labelText: context.tr('协作群名称 *'),
            hintText: context.tr('例如：客户端体验攻坚群'),
            filled: true,
            fillColor: tokens.surfaceSoft,
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: BorderSide(
                color: tokens.border.withValues(alpha: 0.72),
                width: 0.8,
              ),
            ),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: BorderSide(
                color: tokens.border.withValues(alpha: 0.72),
                width: 0.8,
              ),
            ),
          ),
        ),
        const SizedBox(height: 10),
        TaskBotCreateSelectorTile(
          key: const ValueKey('botgroup-manual-workspace-picker'),
          icon: Icons.folder_outlined,
          label: context.tr('项目目录（可选）'),
          value: formatShortWorkspacePath(widget.workspacePath),
          placeholder: context.tr('未绑定'),
          busy: widget.submitting || widget.pickingDirectory,
          onTap: widget.onPickWorkspace,
          onClear: _hasWorkspace ? widget.onClearWorkspace : null,
        ),
        if (_hasWorkspace) ...[
          const SizedBox(height: 8),
          BotGroupWorktreeToggleRow(
            worktreeMode: widget.worktreeMode,
            disabled: widget.submitting,
            onChanged: widget.onWorktreeModeChanged,
          ),
        ],
        const SizedBox(height: 10),
        if (widget.loadingBots)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 14),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(
              children: [
                const SizedBox.square(
                  dimension: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
                const SizedBox(width: 10),
                Text(
                  context.tr('正在加载智能体…'),
                  style: Theme.of(
                    context,
                  ).textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
                ),
              ],
            ),
          )
        else if (!hasBots)
          Container(
            key: const ValueKey('botgroup-manual-empty-bots'),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 18),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(14),
            ),
            child: Column(
              children: [
                Text(
                  context.tr('还没有可用智能体'),
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: tokens.textPrimary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: FilledButton.tonal(
                        key: const ValueKey('botgroup-manual-goto-ai-btn'),
                        onPressed: widget.submitting
                            ? null
                            : widget.onSwitchToAi,
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 38),
                          shape: const StadiumBorder(),
                        ),
                        child: Text(
                          context.tr('去 AI 创建'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: OutlinedButton(
                        key: const ValueKey(
                          'botgroup-manual-goto-template-btn',
                        ),
                        onPressed: widget.submitting
                            ? null
                            : widget.onSwitchToTemplate,
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 38),
                          shape: const StadiumBorder(),
                        ),
                        child: Text(
                          context.tr('从模板建群'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          )
        else ...[
          TaskBotCreateSelectorTile(
            key: const ValueKey('botgroup-manual-members-picker'),
            icon: Icons.groups_outlined,
            label: context.tr('群成员 *'),
            value: selectedMembers.isNotEmpty
                ? '${context.tr('已选')} ${selectedMembers.length} ${context.tr('人')}'
                : null,
            placeholder: context.tr('点击选择群成员'),
            busy: widget.submitting,
            onTap: widget.onOpenMemberPicker,
          ),
          if (selectedMembers.isNotEmpty) ...[
            const SizedBox(height: 8),
            Container(
              key: const ValueKey('botgroup-manual-selected-list'),
              decoration: BoxDecoration(
                color: tokens.surfaceSoft,
                borderRadius: BorderRadius.circular(14),
              ),
              clipBehavior: Clip.antiAlias,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (var i = 0; i < selectedMembers.length; i += 1) ...[
                    _buildSelectedMemberRow(context, selectedMembers[i]),
                    if (i + 1 < selectedMembers.length)
                      Divider(
                        height: 0.5,
                        thickness: 0.5,
                        color: tokens.border.withValues(alpha: 0.55),
                      ),
                  ],
                ],
              ),
            ),
          ],
        ],
        const SizedBox(height: 10),
        InkWell(
          key: const ValueKey('botgroup-manual-advanced-toggle'),
          borderRadius: BorderRadius.circular(10),
          onTap: widget.onToggleAdvanced,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
            child: Row(
              children: [
                Icon(Icons.tune_rounded, size: 16, color: tokens.textSecondary),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    context.tr('高级设定'),
                    style: Theme.of(context).textTheme.labelLarge?.copyWith(
                      color: tokens.textSecondary,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                Icon(
                  widget.advancedExpanded
                      ? Icons.keyboard_arrow_up_rounded
                      : Icons.keyboard_arrow_down_rounded,
                  size: 18,
                  color: tokens.textMuted,
                ),
              ],
            ),
          ),
        ),
        if (widget.advancedExpanded) ...[
          const SizedBox(height: 6),
          TextField(
            key: const ValueKey('botgroup-manual-desc-input'),
            controller: widget.descController,
            enabled: !widget.submitting,
            maxLines: 2,
            decoration: InputDecoration(
              labelText: context.tr('群简介'),
              hintText: context.tr('简述该群负责的项目或领域'),
              filled: true,
              fillColor: tokens.surfaceSoft,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: BorderSide.none,
              ),
            ),
          ),
          const SizedBox(height: 8),
          BotGroupCompactSwitchRow(
            icon: Icons.hub_outlined,
            label: context.tr('自主协作'),
            value: widget.autonomousEnabled,
            switchKey: const ValueKey('botgroup-manual-autonomous-switch'),
            disabled: widget.submitting,
            onChanged: widget.onAutonomousChanged,
          ),
          if (widget.autonomousEnabled) ...[
            const SizedBox(height: 6),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
              decoration: BoxDecoration(
                color: tokens.surfaceSoft,
                borderRadius: BorderRadius.circular(12),
              ),
              child: _buildStepperRow(context),
            ),
          ],
          const SizedBox(height: 8),
          TextField(
            key: const ValueKey('botgroup-manual-guidelines-input'),
            controller: widget.guidelinesController,
            enabled: !widget.submitting,
            minLines: 2,
            maxLines: 4,
            decoration: InputDecoration(
              labelText: context.tr('团队约定'),
              hintText: context.tr('例如：优先直接给结论，高风险变更前先请管理员确认'),
              alignLabelWithHint: true,
              filled: true,
              fillColor: tokens.surfaceSoft,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: BorderSide.none,
              ),
            ),
          ),
          const SizedBox(height: 8),
          TaskBotCreateSelectorTile(
            key: const ValueKey('botgroup-manual-autoroute-picker'),
            icon: Icons.auto_awesome_outlined,
            label: context.tr('自动路由模型'),
            value: widget.loadingAutoRouteMeta
                ? context.tr('正在加载模型目录…')
                : widget.autoRouteSummary,
            placeholder: context.tr('跟随全局默认'),
            busy: widget.submitting || widget.loadingAutoRouteMeta,
            onTap: widget.onPickAutoRouteModel,
            onClear: widget.hasAutoRouteOverride
                ? widget.onClearAutoRouteModel
                : null,
          ),
        ],
        const SizedBox(height: 16),
        FilledButton(
          key: const ValueKey('botgroup-manual-submit-btn'),
          onPressed: widget.submitting || widget.loadingBots || !hasBots
              ? null
              : widget.onSubmit,
          style: FilledButton.styleFrom(
            minimumSize: const Size(double.infinity, 44),
            shape: const StadiumBorder(),
          ),
          child: widget.submitting
              ? const SizedBox.square(
                  dimension: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : Text(context.tr('创建协作群')),
        ),
      ],
    );
  }
}
