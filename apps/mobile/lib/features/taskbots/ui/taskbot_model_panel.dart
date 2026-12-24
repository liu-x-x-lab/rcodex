part of 'taskbot_model_selector.dart';

class _TaskBotModelPanel extends StatefulWidget {
  const _TaskBotModelPanel({
    required this.catalog,
    required this.selection,
    required this.providerKey,
    required this.initialEffort,
    required this.refreshing,
    required this.onSelected,
    this.onRefresh,
  });

  final RuntimeModelCatalogModel catalog;
  final ValueNotifier<SessionProviderModelSelection?> selection;
  final String providerKey;
  final String? initialEffort;
  final bool refreshing;
  final TaskBotModelSelectionCallback onSelected;
  final VoidCallback? onRefresh;

  @override
  State<_TaskBotModelPanel> createState() => _TaskBotModelPanelState();
}

class _TaskBotModelPanelState extends State<_TaskBotModelPanel> {
  final TextEditingController _searchController = TextEditingController();
  final ScrollController _scrollController = ScrollController();

  String _query = '';
  String? _expandedProviderKey;
  bool _positionedSelection = false;

  List<RuntimeModelProviderModel> get _enabledProviders => widget
      .catalog
      .providers
      .where(
        (p) =>
            p.enabled &&
            (p.models.isNotEmpty || p.defaultModelSource == 'runtime-default'),
      )
      .toList(growable: false);

  @override
  void initState() {
    super.initState();
    _expandedProviderKey = _resolveInitialExpandedKey();
  }

  @override
  void didUpdateWidget(covariant _TaskBotModelPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.catalog != widget.catalog) {
      final enabledKeys = _enabledProviders
          .map(sessionModelProviderKey)
          .toSet();
      if (_expandedProviderKey != null &&
          !enabledKeys.contains(_expandedProviderKey)) {
        _expandedProviderKey = _resolveInitialExpandedKey();
      }
    }
  }

  @override
  void dispose() {
    _searchController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  String? _resolveInitialExpandedKey() {
    final enabled = _enabledProviders;
    if (enabled.isEmpty) return null;
    final currentProvider = widget.selection.value?.provider;
    final targetKey = currentProvider != null
        ? sessionModelProviderKey(currentProvider)
        : widget.providerKey;
    for (final provider in enabled) {
      if (sessionModelProviderKey(provider) == targetKey) {
        return targetKey;
      }
    }
    return sessionModelProviderKey(enabled.first);
  }

  void _updateQuery(String raw) {
    final next = raw.trim().toLowerCase();
    if (_query == next) return;
    setState(() {
      _query = next;
      final filtered = _filterProviders(context, _enabledProviders, _query);
      if (_query.isNotEmpty) {
        // 搜索命中跨多个模型源且当前展开组无命中时，自动排他定位到首个命中组；仍有命中则保留用户手动状态。
        final currentStillMatched =
            _expandedProviderKey != null &&
            filtered.any((g) => g.key == _expandedProviderKey);
        if (!currentStillMatched) {
          _expandedProviderKey = filtered.isEmpty ? null : filtered.first.key;
        }
      } else {
        _expandedProviderKey ??= _resolveInitialExpandedKey();
      }
    });
    if (_scrollController.hasClients) {
      _scrollController.jumpTo(0);
    }
  }

  void _toggleProvider(String key) {
    setState(() {
      _expandedProviderKey = _expandedProviderKey == key ? null : key;
    });
  }

  void _positionSelection(int selectedVisibleIndex) {
    if (_positionedSelection || selectedVisibleIndex <= 2) return;
    _positionedSelection = true;
    AppScope.read(context).binding.addPostFrameCallback((_) {
      if (mounted && _scrollController.hasClients && _query.isEmpty) {
        final target = ((selectedVisibleIndex - 2) * 37.0).clamp(
          0.0,
          _scrollController.position.maxScrollExtent,
        );
        _scrollController.jumpTo(target);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final enabledProviders = _enabledProviders;
    final totalModels = enabledProviders.fold<int>(
      0,
      (sum, item) => sum + math.max(1, item.models.length),
    );
    final showSearch = enabledProviders.length > 1 || totalModels >= 8;
    final showGroupHeaders = enabledProviders.length > 1;

    return ValueListenableBuilder<SessionProviderModelSelection?>(
      valueListenable: widget.selection,
      builder: (context, draft, _) {
        final activeProvider = draft?.provider;
        final activeProviderKey = activeProvider != null
            ? sessionModelProviderKey(activeProvider)
            : widget.providerKey;
        final activeModel = draft?.model;
        final activeEffort = draft == null
            ? widget.initialEffort
            : draft.reasoningEffort;
        final efforts =
            activeProvider?.capabilities.runtimeConfig.reasoningEffort == true
            ? reasoningEffortsForModel(activeModel)
            : const <String>[];

        final filteredGroups = _filterProviders(
          context,
          enabledProviders,
          _query,
        );
        final (visibleItems, selectedVisibleIndex) = _buildVisibleItems(
          filteredGroups,
          showGroupHeaders: showGroupHeaders,
          expandedProviderKey: _expandedProviderKey,
          activeProviderKey: activeProviderKey,
          activeModelId: activeModel?.id,
        );
        if (selectedVisibleIndex > 0) {
          _positionSelection(selectedVisibleIndex);
        }

        return SizedBox(
          key: const ValueKey('session-provider-model-picker'),
          width: double.infinity,
          child: SessionRuntimePanelSurface(
            contentPadding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (showSearch) ...[
                  Row(
                    children: [
                      Expanded(
                        child: SizedBox(
                          height: 32,
                          child: TextField(
                            key: const ValueKey('session-model-picker-search'),
                            controller: _searchController,
                            onChanged: _updateQuery,
                            textInputAction: TextInputAction.search,
                            textAlignVertical: TextAlignVertical.center,
                            maxLines: 1,
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(
                                  fontSize: 12.5,
                                  color: tokens.textPrimary,
                                ),
                            decoration: InputDecoration(
                              hintText: context.tr('搜索模型或模型源…'),
                              hintStyle: Theme.of(context).textTheme.bodySmall
                                  ?.copyWith(
                                    fontSize: 12,
                                    color: tokens.textMuted,
                                  ),
                              filled: true,
                              fillColor: tokens.surfaceRaised,
                              isDense: true,
                              border: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                                borderSide: BorderSide.none,
                              ),
                              enabledBorder: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                                borderSide: BorderSide.none,
                              ),
                              focusedBorder: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                                borderSide: BorderSide.none,
                              ),
                              prefixIcon: Icon(
                                Icons.search_rounded,
                                size: 15,
                                color: tokens.textMuted,
                              ),
                              prefixIconConstraints: const BoxConstraints(
                                minWidth: 30,
                                minHeight: 30,
                              ),
                              suffixIcon: _query.isEmpty
                                  ? null
                                  : IconButton(
                                      tooltip: context.tr('清空搜索'),
                                      padding: EdgeInsets.zero,
                                      constraints: const BoxConstraints(
                                        minWidth: 28,
                                        minHeight: 28,
                                      ),
                                      onPressed: () {
                                        _searchController.clear();
                                        _updateQuery('');
                                      },
                                      icon: Icon(
                                        Icons.close_rounded,
                                        size: 14,
                                        color: tokens.textMuted,
                                      ),
                                    ),
                              contentPadding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 6,
                              ),
                            ),
                          ),
                        ),
                      ),
                      if (widget.onRefresh != null) ...[
                        const SizedBox(width: 4),
                        _RefreshButton(
                          refreshing: widget.refreshing,
                          onRefresh: widget.onRefresh!,
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 6),
                ] else ...[
                  SizedBox(
                    height: 28,
                    child: Row(
                      children: [
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            enabledProviders.isNotEmpty
                                ? enabledProviders.first.label
                                : context.tr('选择模型'),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(
                                  color: tokens.textMuted,
                                  fontWeight: FontWeight.w600,
                                ),
                          ),
                        ),
                        if (widget.onRefresh != null)
                          _RefreshButton(
                            refreshing: widget.refreshing,
                            onRefresh: widget.onRefresh!,
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 4),
                ],
                Flexible(
                  fit: FlexFit.loose,
                  child: filteredGroups.isEmpty
                      ? Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 18,
                          ),
                          child: Center(
                            child: Text(
                              context.tr('没有匹配的模型'),
                              textAlign: TextAlign.center,
                              style: Theme.of(context).textTheme.bodySmall
                                  ?.copyWith(color: tokens.textSecondary),
                            ),
                          ),
                        )
                      : ListView.builder(
                          controller: _scrollController,
                          shrinkWrap: true,
                          primary: false,
                          padding: EdgeInsets.zero,
                          itemCount: visibleItems.length,
                          itemBuilder: (context, index) {
                            final item = visibleItems[index];
                            if (item.isSpacer) {
                              return const SizedBox(height: 4);
                            }
                            if (item.isHeader) {
                              final group = item.group!;
                              return Padding(
                                padding: EdgeInsets.only(top: item.topSpacing),
                                child: _ProviderGroupHeader(
                                  provider: group.provider,
                                  providerKey: group.key,
                                  modelCount: group.models.length,
                                  expanded: item.expanded,
                                  collapsible: item.collapsible,
                                  onTap: item.collapsible
                                      ? () => _toggleProvider(group.key)
                                      : null,
                                ),
                              );
                            }
                            final group = item.group!;
                            final model = item.model!;
                            final isSelected =
                                group.key == activeProviderKey &&
                                model.id == activeModel?.id;
                            final supportsReasoning = group
                                .provider
                                .capabilities
                                .runtimeConfig
                                .reasoningEffort;
                            final effectiveEffort = isSelected
                                ? normalizeReasoningEffortForModel(
                                    activeEffort,
                                    model,
                                  )
                                : null;
                            final effortBadge =
                                supportsReasoning &&
                                    (effectiveEffort?.trim().isNotEmpty ??
                                        false)
                                ? UsageText.reasoningEffortToken(effectiveEffort)
                                : null;
                            return Padding(
                              padding: EdgeInsetsDirectional.only(
                                start: item.indented ? 8 : 0,
                                top: index == 0 ? 0 : 2,
                              ),
                              child: _CompactModelRow(
                                rowKey: ValueKey((
                                  'session-model-picker-model',
                                  group.key,
                                  model.id,
                                )),
                                provider: group.provider,
                                model: model,
                                effortBadge: effortBadge,
                                isUltra:
                                    isSelected &&
                                    effectiveEffort?.toLowerCase() == 'ultra',
                                selected: isSelected,
                                onTap: () {
                                  // 连点模型与滑条可能发生在同一帧，按最新选择保留兼容档位。
                                  final latest = widget.selection.value;
                                  final modelEfforts = supportsReasoning
                                      ? reasoningEffortsForModel(model)
                                      : const <String>[];
                                  widget.onSelected(
                                    SessionProviderModelSelection(
                                      provider: group.provider,
                                      model: model,
                                      reasoningEffort: supportsReasoning
                                          ? normalizeReasoningEffortForModel(
                                              latest == null
                                                  ? widget.initialEffort
                                                  : latest.reasoningEffort,
                                              model,
                                            )
                                          : null,
                                    ),
                                    closeAfterSelection: modelEfforts.isEmpty,
                                  );
                                },
                              ),
                            );
                          },
                        ),
                ),
                if (efforts.isNotEmpty &&
                    activeProvider != null &&
                    activeModel != null)
                  _EffortControl(
                    key: ValueKey((activeProvider, activeModel)),
                    model: activeModel,
                    efforts: efforts,
                    effort: activeEffort,
                    onChanged: (value) {
                      if (widget.selection.value?.model != activeModel ||
                          widget.selection.value?.provider != activeProvider) {
                        return;
                      }
                      widget.onSelected(
                        SessionProviderModelSelection(
                          provider: activeProvider,
                          model: activeModel,
                          reasoningEffort: value,
                        ),
                        closeAfterSelection: false,
                      );
                    },
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}
