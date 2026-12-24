import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/botgroup_creation.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/taskbots/taskbot_create_mode_views.dart';
import '../../../widgets/botgroups/botgroup_create_draft_helpers.dart';
part 'botgroup_template_preview.dart';

/// 2) 从模板创建协作群视图：团队蓝图列表搜索筛选 + 选中高亮配置卡 + 复用策略与工作区校验。
class BotGroupTemplateCreateView extends StatelessWidget {
  const BotGroupTemplateCreateView({
    super.key,
    required this.blueprints,
    required this.loadingList,
    required this.listError,
    required this.searchController,
    required this.sourceFilter,
    required this.selectedDetail,
    required this.loadingDetailId,
    required this.submitting,
    required this.groupNameController,
    required this.reuseStrategy,
    required this.hasEnabledModel,
    required this.loadingModelCatalog,
    required this.modelSummary,
    required this.workspacePath,
    required this.worktreeMode,
    required this.pickingDirectory,
    required this.onSourceFilterChanged,
    required this.onResetFilters,
    required this.onRetryLoad,
    required this.onSwitchToAi,
    required this.onSelectBlueprint,
    required this.onCollapseSelected,
    required this.onReuseStrategyChanged,
    required this.onPickModel,
    required this.onPickWorkspace,
    required this.onClearWorkspace,
    required this.onWorktreeModeChanged,
    required this.onApplyBlueprint,
  });

  final List<OrgBlueprintSummaryModel> blueprints;
  final bool loadingList;
  final String? listError;
  final TextEditingController searchController;
  final String sourceFilter;
  final OrgBlueprintDetailResponse? selectedDetail;
  final String? loadingDetailId;
  final bool submitting;
  final TextEditingController groupNameController;
  final String reuseStrategy; // 'reuse' | 'create_new'
  final bool hasEnabledModel;
  final bool loadingModelCatalog;
  final String? modelSummary;
  final String workspacePath;
  final String worktreeMode;
  final bool pickingDirectory;
  final ValueChanged<String> onSourceFilterChanged;
  final VoidCallback onResetFilters;
  final VoidCallback onRetryLoad;
  final VoidCallback onSwitchToAi;
  final ValueChanged<OrgBlueprintSummaryModel> onSelectBlueprint;
  final VoidCallback onCollapseSelected;
  final ValueChanged<String> onReuseStrategyChanged;
  final VoidCallback onPickModel;
  final VoidCallback onPickWorkspace;
  final VoidCallback onClearWorkspace;
  final ValueChanged<String> onWorktreeModeChanged;
  final VoidCallback onApplyBlueprint;

  int _countNewBotsToCreate(OrgBlueprintDetailResponse detail) {
    final bp = detail.blueprint;
    if (reuseStrategy == 'create_new') return bp.members.length;
    var createCount = 0;
    for (final m in bp.members) {
      if (!detail.reusableBots.containsKey(m.memberKey)) {
        createCount += 1;
      }
    }
    return createCount;
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final query = searchController.text.trim().toLowerCase();
    final filtered = blueprints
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

    final needsModel =
        selectedDetail != null && _countNewBotsToCreate(selectedDetail!) > 0;

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (!loadingModelCatalog && !hasEnabledModel && needsModel) ...[
          const BotGroupNoModelBanner(
            key: ValueKey('botgroup-template-no-model-banner'),
          ),
          const SizedBox(height: 10),
        ],
        TextField(
          key: const ValueKey('botgroup-template-search'),
          controller: searchController,
          decoration: InputDecoration(
            prefixIcon: const Icon(Icons.search_rounded, size: 18),
            suffixIcon: searchController.text.isNotEmpty
                ? IconButton(
                    tooltip: context.tr('清除'),
                    onPressed: () => searchController.clear(),
                    icon: const Icon(Icons.close_rounded, size: 16),
                  )
                : null,
            hintText: context.tr('搜索团队模板'),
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
          runSpacing: 6,
          children: [
            for (final entry in [
              ('all', context.tr('全部')),
              ('builtin', context.tr('官方')),
              ('custom', context.tr('自定义')),
            ])
              ChoiceChip(
                key: ValueKey('botgroup-template-source-${entry.$1}'),
                label: Text(entry.$2),
                selected: sourceFilter == entry.$1,
                onSelected: submitting
                    ? null
                    : (_) => onSourceFilterChanged(entry.$1),
              ),
          ],
        ),
        if (selectedDetail != null) ...[
          const SizedBox(height: 10),
          _buildSelectedHighlightCard(context, selectedDetail!),
        ],
        const SizedBox(height: 10),
        if (loadingList)
          const SizedBox(
            height: 120,
            child: Center(child: CircularProgressIndicator()),
          )
        else if (listError != null && blueprints.isEmpty)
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
        else if (blueprints.isEmpty)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 24),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(14),
            ),
            child: Column(
              children: [
                Text(
                  context.tr('暂无可用团队模板'),
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: tokens.textPrimary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 10),
                FilledButton.tonal(
                  onPressed: submitting ? null : onSwitchToAi,
                  style: FilledButton.styleFrom(shape: const StadiumBorder()),
                  child: Text(context.tr('用 AI 创建团队')),
                ),
              ],
            ),
          )
        else if (filtered.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 24),
            child: Column(
              children: [
                Text(
                  context.tr('暂无匹配的团队模板'),
                  textAlign: TextAlign.center,
                  style: Theme.of(
                    context,
                  ).textTheme.bodyMedium?.copyWith(color: tokens.textMuted),
                ),
                const SizedBox(height: 6),
                TextButton(
                  onPressed: onResetFilters,
                  child: Text(context.tr('重置筛选')),
                ),
              ],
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
              final isSelected = selectedDetail?.blueprint.id == item.id;
              final isLoading = loadingDetailId == item.id;
              return Material(
                color: isSelected ? tokens.primarySoft : tokens.surfaceSoft,
                borderRadius: BorderRadius.circular(12),
                child: InkWell(
                  key: ValueKey('botgroup-template-card-${item.id}'),
                  borderRadius: BorderRadius.circular(12),
                  onTap: submitting || loadingDetailId != null
                      ? null
                      : () => onSelectBlueprint(item),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 10,
                    ),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: isSelected
                            ? tokens.primary.withValues(alpha: 0.42)
                            : tokens.border.withValues(alpha: 0.72),
                        width: 0.85,
                      ),
                    ),
                    child: Row(
                      children: [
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
                                  BotGroupSemanticBadge(
                                    label: context.tr(
                                      item.isBuiltin ? '官方' : '自定义',
                                    ),
                                    tone: BotGroupBadgeTone.neutral,
                                  ),
                                ],
                              ),
                              if (item.description.isNotEmpty) ...[
                                const SizedBox(height: 3),
                                Text(
                                  item.description,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.bodySmall
                                      ?.copyWith(color: tokens.textSecondary),
                                ),
                              ],
                              const SizedBox(height: 8),
                              Wrap(
                                spacing: 8,
                                runSpacing: 4,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  _buildAvatarStack(context, item),
                                  Text(
                                    '${item.memberCount} ${context.tr('人')}',
                                    style: Theme.of(context)
                                        .textTheme
                                        .labelSmall
                                        ?.copyWith(
                                          color: tokens.textMuted,
                                          fontWeight: FontWeight.w600,
                                        ),
                                  ),
                                  if (item.requiresWorkspace)
                                    Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Icon(
                                          Icons.folder_outlined,
                                          size: 13,
                                          color: tokens.warning,
                                        ),
                                        const SizedBox(width: 3),
                                        Text(
                                          context.tr('需选目录'),
                                          style: Theme.of(context)
                                              .textTheme
                                              .labelSmall
                                              ?.copyWith(
                                                color: tokens.warning,
                                                fontWeight: FontWeight.w600,
                                              ),
                                        ),
                                      ],
                                    ),
                                ],
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        if (isLoading)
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
