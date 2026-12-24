import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/taskbot_creation.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import 'taskbot_create_ai_view.dart' show TaskBotCreateSelectorTile;

/// 2) 从模板创建视图：模板列表筛选 + 详情拉取 + 一键创建 / 转手动微调。
class TaskBotTemplateCreateView extends StatelessWidget {
  const TaskBotTemplateCreateView({
    super.key,
    required this.templates,
    required this.loadingList,
    required this.listError,
    required this.searchController,
    required this.sourceFilter,
    required this.selectedTemplate,
    required this.loadingTemplateDetailId,
    required this.submitting,
    required this.modelSummary,
    required this.workspacePath,
    required this.pickingDirectory,
    required this.onSourceFilterChanged,
    required this.onRetryLoad,
    required this.onSelectTemplate,
    required this.onPickModel,
    required this.onPickWorkspace,
    required this.onClearWorkspace,
    required this.onCustomizeTemplate,
    required this.onCreateFromTemplate,
  });

  final List<RoleTemplateSummaryModel> templates;
  final bool loadingList;
  final String? listError;
  final TextEditingController searchController;
  final String sourceFilter;
  final RoleTemplateDetailModel? selectedTemplate;
  final String? loadingTemplateDetailId;
  final bool submitting;
  final String? modelSummary;
  final String workspacePath;
  final bool pickingDirectory;
  final ValueChanged<String> onSourceFilterChanged;
  final VoidCallback onRetryLoad;
  final ValueChanged<RoleTemplateSummaryModel> onSelectTemplate;
  final VoidCallback onPickModel;
  final VoidCallback onPickWorkspace;
  final VoidCallback onClearWorkspace;
  final VoidCallback onCustomizeTemplate;
  final VoidCallback onCreateFromTemplate;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final query = searchController.text.trim().toLowerCase();
    final filtered = templates
        .where((item) {
          if (sourceFilter != 'all' && item.source != sourceFilter) {
            return false;
          }
          if (query.isEmpty) return true;
          return item.name.toLowerCase().contains(query) ||
              item.description.toLowerCase().contains(query) ||
              item.tags.any((tag) => tag.toLowerCase().contains(query));
        })
        .toList(growable: false);

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          key: const ValueKey('taskbot-template-search'),
          controller: searchController,
          decoration: InputDecoration(
            prefixIcon: const Icon(Icons.search_rounded, size: 18),
            hintText: context.tr('搜索角色模板'),
            isDense: true,
            filled: true,
            fillColor: tokens.surfaceSoft,
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: BorderSide.none,
            ),
          ),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          children: [
            for (final entry in [
              ('all', context.tr('全部')),
              ('builtin', context.tr('官方')),
              ('custom', context.tr('自定义')),
            ])
              ChoiceChip(
                key: ValueKey('taskbot-template-source-${entry.$1}'),
                label: Text(entry.$2),
                selected: sourceFilter == entry.$1,
                onSelected: submitting
                    ? null
                    : (_) => onSourceFilterChanged(entry.$1),
              ),
          ],
        ),
        if (selectedTemplate != null) ...[
          const SizedBox(height: 10),
          Container(
            key: const ValueKey('taskbot-template-selected-card'),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: tokens.primarySoft.withValues(alpha: 0.45),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: tokens.primary.withValues(alpha: 0.35),
                width: 0.9,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    TaskBotAvatar(avatar: selectedTemplate!.avatar, size: 36),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            selectedTemplate!.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.titleSmall
                                ?.copyWith(
                                  color: tokens.textPrimary,
                                  fontWeight: FontWeight.w700,
                                ),
                          ),
                          if (selectedTemplate!.description.isNotEmpty)
                            Text(
                              selectedTemplate!.description,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context).textTheme.bodySmall
                                  ?.copyWith(color: tokens.textSecondary),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                TaskBotCreateSelectorTile(
                  key: const ValueKey('taskbot-template-model-picker'),
                  icon: Icons.auto_awesome_outlined,
                  label: context.tr('模型'),
                  value: modelSummary,
                  placeholder: context.tr('默认模型'),
                  busy: submitting,
                  onTap: onPickModel,
                ),
                const SizedBox(height: 6),
                TaskBotCreateSelectorTile(
                  key: const ValueKey('taskbot-template-workspace-picker'),
                  icon: Icons.folder_outlined,
                  label: context.tr('绑定工作区（可选）'),
                  value: workspacePath,
                  placeholder: context.tr('未绑定（通用对话助手）'),
                  busy: submitting || pickingDirectory,
                  onTap: onPickWorkspace,
                  onClear: workspacePath.trim().isNotEmpty
                      ? onClearWorkspace
                      : null,
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        key: const ValueKey('taskbot-template-customize-btn'),
                        onPressed: submitting ? null : onCustomizeTemplate,
                        style: OutlinedButton.styleFrom(
                          shape: const StadiumBorder(),
                        ),
                        child: Text(context.tr('微调配置')),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: FilledButton(
                        key: const ValueKey('taskbot-template-create-btn'),
                        onPressed: submitting ? null : onCreateFromTemplate,
                        style: FilledButton.styleFrom(
                          shape: const StadiumBorder(),
                        ),
                        child: submitting
                            ? const SizedBox.square(
                                dimension: 16,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : Text(context.tr('使用模板创建')),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
        const SizedBox(height: 10),
        if (loadingList)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 28),
            child: Center(child: CircularProgressIndicator()),
          )
        else if (listError != null && templates.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 20),
            child: Column(
              children: [
                Text(
                  listError!,
                  textAlign: TextAlign.center,
                  style: Theme.of(
                    context,
                  ).textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
                ),
                const SizedBox(height: 8),
                TextButton(
                  onPressed: onRetryLoad,
                  child: Text(context.tr('重试')),
                ),
              ],
            ),
          )
        else if (filtered.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 28),
            child: Text(
              context.tr('暂无匹配的角色模板'),
              textAlign: TextAlign.center,
              style: Theme.of(
                context,
              ).textTheme.bodyMedium?.copyWith(color: tokens.textMuted),
            ),
          )
        else
          ListView.separated(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            itemCount: filtered.length,
            separatorBuilder: (_, _) => const SizedBox(height: 8),
            itemBuilder: (context, index) {
              final item = filtered[index];
              final isSelected = selectedTemplate?.id == item.id;
              final isLoadingDetail = loadingTemplateDetailId == item.id;
              return Material(
                color: isSelected ? tokens.primarySoft : tokens.surfaceSoft,
                borderRadius: BorderRadius.circular(12),
                child: InkWell(
                  key: ValueKey('taskbot-template-card-${item.id}'),
                  borderRadius: BorderRadius.circular(12),
                  onTap: submitting ? null : () => onSelectTemplate(item),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 10,
                    ),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: isSelected
                            ? tokens.primary.withValues(alpha: 0.45)
                            : tokens.border.withValues(alpha: 0.72),
                        width: 0.85,
                      ),
                    ),
                    child: Row(
                      children: [
                        TaskBotAvatar(avatar: item.avatar, size: 36),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      item.name,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: Theme.of(context)
                                          .textTheme
                                          .bodyMedium
                                          ?.copyWith(
                                            color: tokens.textPrimary,
                                            fontWeight: FontWeight.w600,
                                          ),
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 6,
                                      vertical: 2,
                                    ),
                                    decoration: BoxDecoration(
                                      color: tokens.surfaceRaised,
                                      borderRadius: BorderRadius.circular(6),
                                    ),
                                    child: Text(
                                      context.tr(item.isBuiltin ? '官方' : '自定义'),
                                      style: Theme.of(context)
                                          .textTheme
                                          .labelSmall
                                          ?.copyWith(
                                            color: tokens.textMuted,
                                            fontSize: 10.5,
                                          ),
                                    ),
                                  ),
                                ],
                              ),
                              if (item.description.isNotEmpty) ...[
                                const SizedBox(height: 3),
                                Text(
                                  item.description,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.bodySmall
                                      ?.copyWith(color: tokens.textSecondary),
                                ),
                              ],
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        if (isLoadingDetail)
                          const SizedBox.square(
                            dimension: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        else
                          Icon(
                            isSelected
                                ? Icons.check_circle_rounded
                                : Icons.chevron_right_rounded,
                            size: 18,
                            color: isSelected
                                ? tokens.primary
                                : tokens.textMuted,
                          ),
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
      ],
    );
  }
}
