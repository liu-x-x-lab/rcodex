part of 'taskbot_model_selector.dart';

List<RuntimeModelOptionModel> _modelsForProvider(
  BuildContext context,
  RuntimeModelProviderModel provider,
) {
  if (provider.models.isEmpty &&
      provider.defaultModelSource == 'runtime-default') {
    return [
      RuntimeModelOptionModel(
        id: '',
        label: context.tr('由 Provider 决定'),
        source: 'config',
      ),
    ];
  }
  return provider.models;
}

List<_FilteredProviderGroup> _filterProviders(
  BuildContext context,
  List<RuntimeModelProviderModel> providers,
  String query,
) {
  final terms = query
      .split(RegExp(r'\s+'))
      .where((term) => term.isNotEmpty)
      .toList(growable: false);
  final groups = <_FilteredProviderGroup>[];
  for (final provider in providers) {
    final key = sessionModelProviderKey(provider);
    final sourceModels = _modelsForProvider(context, provider);
    final matchedModels = terms.isEmpty
        ? sourceModels
        : sourceModels
              .where((model) {
                final searchable =
                    '${provider.label} $key ${model.id} ${model.label}'
                        .toLowerCase();
                return terms.every(searchable.contains);
              })
              .toList(growable: false);
    if (terms.isNotEmpty && matchedModels.isEmpty) {
      continue;
    }
    groups.add(
      _FilteredProviderGroup(
        key: key,
        provider: provider,
        models: matchedModels,
      ),
    );
  }
  return groups;
}

class _RefreshButton extends StatelessWidget {
  const _RefreshButton({required this.refreshing, required this.onRefresh});

  final bool refreshing;
  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return SizedBox(
      width: 28,
      height: 28,
      child: IconButton(
        key: const ValueKey('taskbot-model-refresh-button'),
        tooltip: context.tr('刷新模型列表'),
        onPressed: refreshing ? null : onRefresh,
        padding: EdgeInsets.zero,
        iconSize: 15,
        icon: refreshing
            ? SizedBox.square(
                dimension: 13,
                child: CircularProgressIndicator(
                  strokeWidth: 1.8,
                  color: tokens.textSecondary,
                ),
              )
            : Icon(
                Icons.refresh_rounded,
                size: 15,
                color: tokens.textSecondary,
              ),
      ),
    );
  }
}

class _FilteredProviderGroup {
  const _FilteredProviderGroup({
    required this.key,
    required this.provider,
    required this.models,
  });

  final String key;
  final RuntimeModelProviderModel provider;
  final List<RuntimeModelOptionModel> models;
}

class _AccordionListItem {
  const _AccordionListItem._({
    this.group,
    this.model,
    this.expanded = false,
    this.collapsible = true,
    this.indented = false,
    this.topSpacing = 0,
    this.isSpacer = false,
  });

  const _AccordionListItem.header({
    required _FilteredProviderGroup group,
    required bool expanded,
    required bool collapsible,
    double topSpacing = 0,
  }) : this._(
         group: group,
         expanded: expanded,
         collapsible: collapsible,
         topSpacing: topSpacing,
       );

  const _AccordionListItem.model({
    required _FilteredProviderGroup group,
    required RuntimeModelOptionModel model,
    required bool indented,
  }) : this._(group: group, model: model, indented: indented);

  const _AccordionListItem.spacer() : this._(isSpacer: true);

  final _FilteredProviderGroup? group;
  final RuntimeModelOptionModel? model;
  final bool expanded;
  final bool collapsible;
  final bool indented;
  final double topSpacing;
  final bool isSpacer;

  bool get isHeader => group != null && model == null && !isSpacer;
}

class _ProviderGroupHeader extends StatelessWidget {
  const _ProviderGroupHeader({
    required this.provider,
    required this.providerKey,
    required this.modelCount,
    required this.expanded,
    required this.collapsible,
    required this.onTap,
  });

  final RuntimeModelProviderModel provider;
  final String providerKey;
  final int modelCount;
  final bool expanded;
  final bool collapsible;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final brandKey = ProviderIcon.resolveProviderKey(
      provider: provider.provider,
      providerLabel: provider.label,
    );
    return Material(
      color: Colors.transparent,
      borderRadius: BorderRadius.circular(10),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        key: ValueKey('session-model-picker-provider-$providerKey'),
        onTap: onTap,
        borderRadius: BorderRadius.circular(10),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 32),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
            child: Row(
              children: [
                ProviderBrandMark(
                  brandKey: brandKey,
                  size: 14,
                  selected: expanded,
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    provider.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: expanded
                          ? tokens.textPrimary
                          : tokens.textSecondary,
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 6,
                    vertical: 1,
                  ),
                  decoration: BoxDecoration(
                    color: tokens.surfaceRaised,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    '$modelCount',
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      fontSize: 10,
                      fontFeatures: const [FontFeature.tabularFigures()],
                      color: tokens.textMuted,
                    ),
                  ),
                ),
                if (collapsible) ...[
                  const SizedBox(width: 4),
                  Icon(
                    expanded
                        ? Icons.expand_more_rounded
                        : Icons.chevron_right_rounded,
                    size: 15,
                    color: tokens.textSecondary,
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _CompactModelRow extends StatelessWidget {
  const _CompactModelRow({
    required this.rowKey,
    required this.provider,
    required this.model,
    required this.effortBadge,
    required this.isUltra,
    required this.selected,
    required this.onTap,
  });

  final Key rowKey;
  final RuntimeModelProviderModel provider;
  final RuntimeModelOptionModel model;
  final String? effortBadge;
  final bool isUltra;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final label = model.label.trim().isEmpty ? model.id : model.label;
    final brandKey = ProviderIcon.resolveProviderKey(
      provider: provider.provider,
      modelLabel: '${model.id} $label',
      providerLabel: provider.label,
    );
    final bgColor = selected
        ? (isDark
              ? Colors.white.withValues(alpha: 0.09)
              : const Color(0xFF4F46E5).withValues(alpha: 0.08))
        : Colors.transparent;
    final borderColor = selected
        ? (isDark
              ? Colors.white.withValues(alpha: 0.14)
              : const Color(0xFF4F46E5).withValues(alpha: 0.22))
        : Colors.transparent;
    final effortColor = isUltra
        ? (isDark ? const Color(0xFFC084FC) : const Color(0xFF9333EA))
        : (selected
              ? (isDark ? const Color(0xFF93A4FF) : const Color(0xFF4F46E5))
              : (isDark ? const Color(0xFF818CF8) : const Color(0xFF6366F1)));

    return Semantics(
      button: true,
      selected: selected,
      child: Material(
        color: bgColor,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: BorderSide(color: borderColor, width: 1),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: rowKey,
          onTap: onTap,
          borderRadius: BorderRadius.circular(12),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 35),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              child: Row(
                children: [
                  ProviderBrandMark(
                    brandKey: brandKey,
                    size: 15,
                    selected: selected,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Flexible(
                          child: Text(
                            label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(
                                  fontSize: 12.5,
                                  color: tokens.textPrimary,
                                  fontWeight: selected
                                      ? FontWeight.w700
                                      : FontWeight.w500,
                                ),
                          ),
                        ),
                        if (effortBadge != null) ...[
                          const SizedBox(width: 6),
                          Text(
                            effortBadge!,
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(
                                  color: effortColor,
                                  fontWeight: FontWeight.w700,
                                ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 选中行索引包含组头和间隔，必须与实际渲染的列表同步计算。
(List<_AccordionListItem>, int) _buildVisibleItems(
  List<_FilteredProviderGroup> filteredGroups, {
  required bool showGroupHeaders,
  required String? expandedProviderKey,
  required String? activeProviderKey,
  required String? activeModelId,
}) {
  final singleFilteredGroup = filteredGroups.length == 1;
  final visibleItems = <_AccordionListItem>[];
  var selectedVisibleIndex = -1;
  for (var i = 0; i < filteredGroups.length; i += 1) {
    final group = filteredGroups[i];
    final expanded =
        !showGroupHeaders ||
        singleFilteredGroup ||
        expandedProviderKey == group.key;
    if (showGroupHeaders) {
      visibleItems.add(
        _AccordionListItem.header(
          group: group,
          expanded: expanded,
          collapsible: !singleFilteredGroup,
          topSpacing: i > 0 ? 2 : 0,
        ),
      );
    }
    if (expanded) {
      for (final model in group.models) {
        if (group.key == activeProviderKey && model.id == activeModelId) {
          selectedVisibleIndex = visibleItems.length;
        }
        visibleItems.add(
          _AccordionListItem.model(
            group: group,
            model: model,
            indented: showGroupHeaders,
          ),
        );
      }
      if (showGroupHeaders &&
          !singleFilteredGroup &&
          i < filteredGroups.length - 1) {
        visibleItems.add(const _AccordionListItem.spacer());
      }
    }
  }
  return (visibleItems, selectedVisibleIndex);
}
