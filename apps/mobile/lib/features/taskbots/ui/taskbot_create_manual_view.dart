import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/session_permission_mode.dart';
import '../../../models/taskbot.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import 'taskbot_create_ai_view.dart' show TaskBotCreateSelectorTile;

/// 3) 手动创建视图：核心身份区 + 可折叠高级设定区。
class TaskBotManualCreateView extends StatelessWidget {
  const TaskBotManualCreateView({
    super.key,
    required this.avatar,
    required this.nameController,
    required this.descriptionController,
    required this.identityController,
    required this.soulController,
    required this.modelSummary,
    required this.supportedReasoningEfforts,
    required this.reasoningEffort,
    required this.workspacePath,
    required this.executionMode,
    required this.permissionMode,
    required this.worktreeMode,
    required this.advancedExpanded,
    required this.submitting,
    required this.pickingDirectory,
    required this.hasEnabledModel,
    required this.onPickAvatar,
    required this.onPickModel,
    required this.onReasoningEffortChanged,
    required this.onPickWorkspace,
    required this.onClearWorkspace,
    required this.onToggleAdvanced,
    required this.onExecutionModeChanged,
    required this.onPermissionModeChanged,
    required this.onWorktreeModeChanged,
    required this.onSubmit,
  });

  final TaskBotAvatarConfig avatar;
  final TextEditingController nameController;
  final TextEditingController descriptionController;
  final TextEditingController identityController;
  final TextEditingController soulController;
  final String? modelSummary;
  final List<String> supportedReasoningEfforts;
  final String? reasoningEffort;
  final String workspacePath;
  final String executionMode;
  final String permissionMode;
  final String worktreeMode;
  final bool advancedExpanded;
  final bool submitting;
  final bool pickingDirectory;
  final bool hasEnabledModel;
  final VoidCallback onPickAvatar;
  final VoidCallback onPickModel;
  final ValueChanged<String?> onReasoningEffortChanged;
  final VoidCallback onPickWorkspace;
  final VoidCallback onClearWorkspace;
  final VoidCallback onToggleAdvanced;
  final ValueChanged<String> onExecutionModeChanged;
  final ValueChanged<String> onPermissionModeChanged;
  final ValueChanged<String> onWorktreeModeChanged;
  final VoidCallback onSubmit;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            color: tokens.surfaceSoft,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: tokens.border.withValues(alpha: 0.72),
              width: 0.8,
            ),
          ),
          child: Row(
            children: [
              TaskBotAvatar(avatar: avatar, size: 46),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  context.tr('智能体头像'),
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: tokens.textPrimary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              OutlinedButton.icon(
                key: const ValueKey('taskbot-manual-avatar-btn'),
                onPressed: submitting ? null : onPickAvatar,
                icon: const Icon(
                  Icons.face_retouching_natural_outlined,
                  size: 16,
                ),
                label: Text(context.tr('更换预设')),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        TextField(
          key: const ValueKey('taskbot-manual-name-input'),
          controller: nameController,
          enabled: !submitting,
          decoration: InputDecoration(
            labelText: context.tr('名称 *'),
            hintText: context.tr('例如：代码审查助手'),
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
        TextField(
          key: const ValueKey('taskbot-manual-desc-input'),
          controller: descriptionController,
          enabled: !submitting,
          maxLines: 2,
          decoration: InputDecoration(
            labelText: context.tr('职责简介'),
            hintText: context.tr('一句话概括它擅长处理什么事务'),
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
          key: const ValueKey('taskbot-manual-model-picker'),
          icon: Icons.auto_awesome_outlined,
          label: context.tr('模型'),
          value: modelSummary,
          placeholder: hasEnabledModel
              ? context.tr('点击选择模型')
              : context.tr('请先在模型配置中启用至少一个模型'),
          busy: submitting,
          onTap: hasEnabledModel ? onPickModel : null,
        ),
        if (supportedReasoningEfforts.isNotEmpty) ...[
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: [
              for (final effort in supportedReasoningEfforts)
                ChoiceChip(
                  label: Text(effort),
                  selected: reasoningEffort == effort,
                  onSelected: submitting
                      ? null
                      : (_) => onReasoningEffortChanged(
                          reasoningEffort == effort ? null : effort,
                        ),
                ),
            ],
          ),
        ],
        const SizedBox(height: 8),
        TaskBotCreateSelectorTile(
          key: const ValueKey('taskbot-manual-workspace-picker'),
          icon: Icons.folder_outlined,
          label: context.tr('绑定工作区（可选）'),
          value: workspacePath,
          placeholder: context.tr('未绑定（通用对话助手）'),
          busy: submitting || pickingDirectory,
          onTap: onPickWorkspace,
          onClear: workspacePath.trim().isNotEmpty ? onClearWorkspace : null,
        ),
        const SizedBox(height: 10),
        InkWell(
          key: const ValueKey('taskbot-manual-advanced-toggle'),
          borderRadius: BorderRadius.circular(10),
          onTap: onToggleAdvanced,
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
                  advancedExpanded
                      ? Icons.keyboard_arrow_up_rounded
                      : Icons.keyboard_arrow_down_rounded,
                  size: 18,
                  color: tokens.textMuted,
                ),
              ],
            ),
          ),
        ),
        if (advancedExpanded) ...[
          const SizedBox(height: 6),
          TextField(
            key: const ValueKey('taskbot-manual-identity-input'),
            controller: identityController,
            enabled: !submitting,
            minLines: 2,
            maxLines: 5,
            decoration: InputDecoration(
              labelText: context.tr('IDENTITY'),
              hintText: context.tr('定义角色定位、输出规范与专业边界'),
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
          TextField(
            key: const ValueKey('taskbot-manual-soul-input'),
            controller: soulController,
            enabled: !submitting,
            minLines: 2,
            maxLines: 5,
            decoration: InputDecoration(
              labelText: context.tr('SOUL'),
              hintText: context.tr('定义沟通语气、做事习惯与思考风格'),
              alignLabelWithHint: true,
              filled: true,
              fillColor: tokens.surfaceSoft,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: BorderSide.none,
              ),
            ),
          ),
          const SizedBox(height: 10),
          Text(
            context.tr('执行模式'),
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: tokens.textMuted,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: 8,
            children: [
              ChoiceChip(
                label: Text(context.tr('先规划再执行')),
                selected: executionMode == 'plan-then-execute',
                onSelected: submitting
                    ? null
                    : (_) => onExecutionModeChanged('plan-then-execute'),
              ),
              ChoiceChip(
                label: Text(context.tr('直接执行')),
                selected: executionMode == 'direct',
                onSelected: submitting
                    ? null
                    : (_) => onExecutionModeChanged('direct'),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Text(
            context.tr('权限模式'),
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: tokens.textMuted,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: 8,
            children: [
              for (final mode in const ['default', 'auto', 'full'])
                ChoiceChip(
                  label: Text(sessionPermissionModeLabel(mode)),
                  selected: permissionMode == mode,
                  onSelected: submitting
                      ? null
                      : (_) => onPermissionModeChanged(mode),
                ),
            ],
          ),
          if (workspacePath.trim().isNotEmpty) ...[
            const SizedBox(height: 10),
            Text(
              context.tr('工作区变更隔离'),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: tokens.textMuted,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              children: [
                ChoiceChip(
                  label: Text(context.tr('隔离工作树')),
                  selected: worktreeMode == 'isolated',
                  onSelected: submitting
                      ? null
                      : (_) => onWorktreeModeChanged('isolated'),
                ),
                ChoiceChip(
                  label: Text(context.tr('直改当前工作区')),
                  selected: worktreeMode == 'direct',
                  onSelected: submitting
                      ? null
                      : (_) => onWorktreeModeChanged('direct'),
                ),
              ],
            ),
          ],
        ],
        const SizedBox(height: 16),
        FilledButton(
          key: const ValueKey('taskbot-manual-submit-btn'),
          onPressed: submitting ? null : onSubmit,
          style: FilledButton.styleFrom(
            minimumSize: const Size(double.infinity, 44),
            shape: const StadiumBorder(),
          ),
          child: submitting
              ? const SizedBox.square(
                  dimension: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : Text(context.tr('创建智能体')),
        ),
      ],
    );
  }
}
