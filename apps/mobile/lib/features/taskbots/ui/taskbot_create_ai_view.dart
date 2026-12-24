import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/taskbot_creation.dart';
import '../../../theme/app_theme_tokens.dart';

import '../state/taskbot_create_controller.dart' show TaskBotAiDraftPhase;
export '../state/taskbot_create_controller.dart' show TaskBotAiDraftPhase;

/// 智能体创建弹窗内轻量选择器行（模型 / 工作区复用同一信息行布局）。
class TaskBotCreateSelectorTile extends StatelessWidget {
  const TaskBotCreateSelectorTile({
    super.key,
    required this.icon,
    required this.label,
    required this.value,
    this.placeholder,
    this.busy = false,
    this.highlightWarning = false,
    this.onTap,
    this.onClear,
  });

  final IconData icon;
  final String label;
  final String? value;
  final String? placeholder;
  final bool busy;
  final bool highlightWarning;
  final VoidCallback? onTap;
  final VoidCallback? onClear;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final hasValue = value != null && value!.trim().isNotEmpty;
    final display = hasValue ? value!.trim() : (placeholder ?? '');
    return Material(
      color: tokens.surfaceSoft,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: busy ? null : onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: highlightWarning
                  ? tokens.warning.withValues(alpha: 0.45)
                  : tokens.border.withValues(alpha: 0.72),
              width: 0.8,
            ),
          ),
          child: Row(
            children: [
              Icon(icon, size: 17, color: tokens.textSecondary),
              const SizedBox(width: 9),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.textMuted,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      display,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: hasValue ? tokens.textPrimary : tokens.textMuted,
                        fontWeight: hasValue
                            ? FontWeight.w600
                            : FontWeight.w400,
                      ),
                    ),
                  ],
                ),
              ),
              if (hasValue && onClear != null)
                IconButton(
                  tooltip: context.tr('清除'),
                  onPressed: busy ? null : onClear,
                  constraints: const BoxConstraints.tightFor(
                    width: 28,
                    height: 28,
                  ),
                  padding: EdgeInsets.zero,
                  icon: Icon(
                    Icons.close_rounded,
                    size: 16,
                    color: tokens.textMuted,
                  ),
                ),
              if (busy)
                const SizedBox.square(
                  dimension: 15,
                  child: CircularProgressIndicator(strokeWidth: 1.8),
                )
              else
                Icon(
                  Icons.chevron_right_rounded,
                  size: 18,
                  color: tokens.textMuted,
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 1) AI 创建视图：输入自然语言需求描述 -> 生成配置草稿 -> 一键创建（支持取消与失败重试）。
class TaskBotAiCreateView extends StatelessWidget {
  const TaskBotAiCreateView({
    super.key,
    required this.promptController,
    required this.promptText,
    required this.phase,
    required this.hasEnabledModel,
    required this.loadingModelCatalog,
    required this.modelSummary,
    required this.workspacePath,
    required this.pickingDirectory,
    required this.pendingDraft,
    required this.onPickModel,
    required this.onPickWorkspace,
    required this.onClearWorkspace,
    required this.onGenerateAndCreate,
    required this.onCancelGenerating,
    required this.onRetryCommit,
    required this.onSwitchToManualFromDraft,
  });

  final TextEditingController promptController;
  final String promptText;
  final TaskBotAiDraftPhase phase;
  final bool hasEnabledModel;
  final bool loadingModelCatalog;
  final String? modelSummary;
  final String workspacePath;
  final bool pickingDirectory;
  final TaskBotAiDraftModel? pendingDraft;
  final VoidCallback onPickModel;
  final VoidCallback onPickWorkspace;
  final VoidCallback onClearWorkspace;
  final VoidCallback onGenerateAndCreate;
  final VoidCallback onCancelGenerating;
  final VoidCallback onRetryCommit;
  final VoidCallback onSwitchToManualFromDraft;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final busy =
        phase == TaskBotAiDraftPhase.generating ||
        phase == TaskBotAiDraftPhase.creating;

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (!loadingModelCatalog && !hasEnabledModel) ...[
          Container(
            key: const ValueKey('taskbot-ai-no-model-banner'),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: tokens.warningSoft,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: tokens.warning.withValues(alpha: 0.35),
                width: 0.8,
              ),
            ),
            child: Row(
              children: [
                Icon(
                  Icons.info_outline_rounded,
                  size: 17,
                  color: tokens.warning,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    context.tr('请先在模型配置中启用至少一个模型'),
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: tokens.warning,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
        ],
        if (phase == TaskBotAiDraftPhase.commitFailed &&
            pendingDraft != null) ...[
          Container(
            key: const ValueKey('taskbot-ai-draft-recovery-card'),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: tokens.border.withValues(alpha: 0.8),
                width: 0.8,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  context.tr('已生成配置草稿'),
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: tokens.primary,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  pendingDraft!.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.titleSmall?.copyWith(
                    color: tokens.textPrimary,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                if (pendingDraft!.description != null &&
                    pendingDraft!.description!.isNotEmpty) ...[
                  const SizedBox(height: 3),
                  Text(
                    pendingDraft!.description!,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: tokens.textSecondary,
                    ),
                  ),
                ],
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        key: const ValueKey('taskbot-ai-to-manual-btn'),
                        onPressed: onSwitchToManualFromDraft,
                        child: Text(context.tr('转手动调整')),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: FilledButton(
                        key: const ValueKey('taskbot-ai-retry-btn'),
                        onPressed: onRetryCommit,
                        child: Text(context.tr('重试创建')),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
        ],
        TextField(
          key: const ValueKey('taskbot-ai-prompt-input'),
          controller: promptController,
          enabled: !busy,
          minLines: 4,
          maxLines: 6,
          textInputAction: TextInputAction.newline,
          decoration: InputDecoration(
            labelText: context.tr('想要一个什么样的智能体？'),
            hintText: context.tr('描述职责分工、常用工作流或性格偏好，例如：每天巡检 PR 与单测的研发助手'),
            alignLabelWithHint: true,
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
        const SizedBox(height: 12),
        TaskBotCreateSelectorTile(
          key: const ValueKey('taskbot-ai-model-picker'),
          icon: Icons.auto_awesome_outlined,
          label: context.tr('模型'),
          value: loadingModelCatalog ? context.tr('正在加载模型目录…') : modelSummary,
          placeholder: context.tr('未选择模型'),
          busy: busy || loadingModelCatalog,
          onTap: hasEnabledModel ? onPickModel : null,
        ),
        const SizedBox(height: 8),
        TaskBotCreateSelectorTile(
          key: const ValueKey('taskbot-ai-workspace-picker'),
          icon: Icons.folder_outlined,
          label: context.tr('绑定工作区（可选）'),
          value: workspacePath,
          placeholder: context.tr('未绑定（通用对话助手）'),
          busy: busy || pickingDirectory,
          onTap: onPickWorkspace,
          onClear: workspacePath.trim().isNotEmpty ? onClearWorkspace : null,
        ),
        const SizedBox(height: 16),
        if (phase == TaskBotAiDraftPhase.generating)
          Row(
            children: [
              Expanded(
                child: Container(
                  height: 44,
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  decoration: BoxDecoration(
                    color: tokens.primarySoft,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      SizedBox.square(
                        dimension: 15,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: tokens.primary,
                        ),
                      ),
                      const SizedBox(width: 8),
                      Text(
                        context.tr('正在生成配置…'),
                        style: Theme.of(context).textTheme.labelLarge?.copyWith(
                          color: tokens.primary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(width: 10),
              OutlinedButton(
                key: const ValueKey('taskbot-ai-cancel-btn'),
                onPressed: onCancelGenerating,
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(76, 44),
                  shape: const StadiumBorder(),
                ),
                child: Text(context.tr('取消')),
              ),
            ],
          )
        else if (phase == TaskBotAiDraftPhase.creating)
          FilledButton.icon(
            onPressed: null,
            style: FilledButton.styleFrom(
              minimumSize: const Size(double.infinity, 44),
              shape: const StadiumBorder(),
            ),
            icon: const SizedBox.square(
              dimension: 15,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
            label: Text(context.tr('正在创建…')),
          )
        else
          FilledButton.icon(
            key: const ValueKey('taskbot-ai-submit-btn'),
            onPressed:
                hasEnabledModel &&
                    !loadingModelCatalog &&
                    promptText.trim().isNotEmpty
                ? onGenerateAndCreate
                : null,
            style: FilledButton.styleFrom(
              minimumSize: const Size(double.infinity, 44),
              shape: const StadiumBorder(),
            ),
            icon: const Icon(Icons.auto_awesome_rounded, size: 18),
            label: Text(context.tr('AI 生成并创建')),
          ),
      ],
    );
  }
}
