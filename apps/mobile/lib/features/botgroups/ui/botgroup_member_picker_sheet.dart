part of 'botgroup_manual_create_view.dart';

/// 二级「选择群成员」轻量化底部弹窗：支持搜索过滤、最多 12 人勾选上限。
Future<Set<String>?> showBotGroupMemberPickerSheet(
  BuildContext context, {
  required List<BotGroupManualMemberDraftItem> members,
  bool editing = false,
  AuthConfig? config,
}) {
  return showAppModalBottomSheet<Set<String>>(
    context: context,
    isScrollControlled: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.formManagerSheetMaxHeightRatio,
    builder: (_) {
      final child = _BotGroupMemberPickerSheetBody(
        members: members,
        editing: editing,
      );
      return config == null
          ? child
          : TaskBotAvatarScope(config: config, child: child);
    },
  );
}

class _BotGroupMemberPickerSheetBody extends StatefulWidget {
  const _BotGroupMemberPickerSheetBody({
    required this.members,
    required this.editing,
  });
  final bool editing;

  final List<BotGroupManualMemberDraftItem> members;

  @override
  State<_BotGroupMemberPickerSheetBody> createState() =>
      _BotGroupMemberPickerSheetBodyState();
}

class _BotGroupMemberPickerSheetBodyState
    extends State<_BotGroupMemberPickerSheetBody> {
  final TextEditingController _searchController = TextEditingController();
  late final Set<String> _pickedIds = {
    for (final m in widget.members)
      if (m.selected) m.bot.id,
  };

  @override
  void initState() {
    super.initState();
    _searchController.addListener(_onSearchChanged);
  }

  @override
  void dispose() {
    _searchController.removeListener(_onSearchChanged);
    _searchController.dispose();
    super.dispose();
  }

  void _onSearchChanged() {
    if (mounted) setState(() {});
  }

  void _toggle(String botId) {
    setState(() {
      if (_pickedIds.contains(botId)) {
        _pickedIds.remove(botId);
      } else if (_pickedIds.length < botGroupMaxMembers) {
        _pickedIds.add(botId);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final query = _searchController.text.trim().toLowerCase();
    final filtered = widget.members
        .where((item) {
          if (query.isEmpty) return true;
          final model = item.bot.model?.toLowerCase() ?? '';
          return item.bot.name.toLowerCase().contains(query) ||
              item.bot.provider.toLowerCase().contains(query) ||
              model.contains(query) ||
              item.bot.description.toLowerCase().contains(query);
        })
        .toList(growable: false);
    final atLimit = _pickedIds.length >= botGroupMaxMembers;

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Row(
                  children: [
                    Flexible(
                      child: Text(
                        widget.editing
                            ? context.tr('管理群成员')
                            : context.tr('选择群成员'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(
                              color: tokens.textPrimary,
                              fontWeight: FontWeight.w700,
                            ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    BotGroupSemanticBadge(
                      label: '${_pickedIds.length}/$botGroupMaxMembers',
                      tone: BotGroupBadgeTone.neutral,
                    ),
                  ],
                ),
              ),
              IconButton(
                key: const ValueKey('botgroup-member-picker-close'),
                tooltip: context.tr('关闭'),
                onPressed: () => Navigator.of(context).pop(),
                icon: Icon(Icons.close_rounded, color: tokens.textMuted),
              ),
            ],
          ),
          const SizedBox(height: 6),
          TextField(
            key: const ValueKey('botgroup-member-picker-search'),
            controller: _searchController,
            decoration: InputDecoration(
              prefixIcon: const Icon(Icons.search_rounded, size: 18),
              suffixIcon: _searchController.text.isNotEmpty
                  ? IconButton(
                      tooltip: context.tr('清除'),
                      onPressed: () => _searchController.clear(),
                      icon: const Icon(Icons.close_rounded, size: 16),
                    )
                  : null,
              hintText: context.tr('搜索智能体'),
              isDense: true,
              filled: true,
              fillColor: tokens.surfaceSoft,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: BorderSide.none,
              ),
            ),
          ),
          const SizedBox(height: 10),
          if (_pickedIds.length > botGroupMaxMembers)
            Container(
              padding: const EdgeInsets.all(8),
              decoration: BoxDecoration(
                color: tokens.warningSoft,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(
                context.tr('当前已超 12 人上限，减员后可继续添加'),
                style: TextStyle(color: tokens.warning, fontSize: 12),
              ),
            ),
          Flexible(
            child: filtered.isEmpty
                ? Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: SingleChildScrollView(
                      child: Column(
                        children: [
                          Text(
                            context.tr('暂无匹配的智能体'),
                            textAlign: TextAlign.center,
                            style: Theme.of(context).textTheme.bodyMedium
                                ?.copyWith(color: tokens.textMuted),
                          ),
                          if (query.isNotEmpty)
                            TextButton(
                              onPressed: _searchController.clear,
                              child: Text(context.tr('清除搜索')),
                            ),
                        ],
                      ),
                    ),
                  )
                : ListView.separated(
                    shrinkWrap: true,
                    itemCount: filtered.length,
                    separatorBuilder: (_, _) => Divider(
                      height: 0.5,
                      thickness: 0.5,
                      color: tokens.border.withValues(alpha: 0.55),
                    ),
                    itemBuilder: (context, index) {
                      final item = filtered[index];
                      final checked = _pickedIds.contains(item.bot.id);
                      final disabled = !checked && atLimit;
                      final subLabel =
                          (item.bot.model?.trim().isNotEmpty ?? false)
                          ? item.bot.model!
                          : item.bot.provider;
                      return Opacity(
                        opacity: disabled ? 0.45 : 1.0,
                        child: InkWell(
                          key: ValueKey(
                            'botgroup-member-picker-item-${item.bot.id}',
                          ),
                          onTap: disabled ? null : () => _toggle(item.bot.id),
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(minHeight: 52),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 4,
                                vertical: 6,
                              ),
                              child: Row(
                                children: [
                                  Checkbox(
                                    key: ValueKey(
                                      'botgroup-member-check-${item.bot.id}',
                                    ),
                                    value: checked,
                                    visualDensity: VisualDensity.compact,
                                    onChanged: disabled
                                        ? null
                                        : (_) => _toggle(item.bot.id),
                                  ),
                                  TaskBotAvatar(
                                    avatar: item.bot.avatar,
                                    size: 32,
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Text(
                                          item.bot.name,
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
                                        if (subLabel.isNotEmpty)
                                          Text(
                                            subLabel,
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: Theme.of(context)
                                                .textTheme
                                                .labelSmall
                                                ?.copyWith(
                                                  color: tokens.textMuted,
                                                ),
                                          ),
                                      ],
                                    ),
                                  ),
                                  if (widget.editing && item.isLead && checked)
                                    BotGroupSemanticBadge(
                                      label: context.tr('负责人'),
                                      tone: BotGroupBadgeTone.lead,
                                    ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      );
                    },
                  ),
          ),
          const SizedBox(height: 12),
          FilledButton(
            key: const ValueKey('botgroup-member-picker-confirm'),
            onPressed: widget.editing && _pickedIds.isEmpty
                ? null
                : () => Navigator.of(context).pop(_pickedIds),
            style: FilledButton.styleFrom(
              minimumSize: const Size(double.infinity, 44),
              shape: const StadiumBorder(),
            ),
            child: Text(
              widget.editing && _pickedIds.isEmpty
                  ? context.tr('请至少选择 1 位成员')
                  : '${widget.editing ? context.tr('确认') : context.tr('确定')}（${context.tr('已选')} ${_pickedIds.length} ${context.tr('人')}）',
            ),
          ),
        ],
      ),
    );
  }
}
