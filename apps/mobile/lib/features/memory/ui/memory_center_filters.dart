part of '../../../screens/memory_center_screen.dart';

extension on _MemoryCenterScreenState {
  void _status(String value) {
    if (_c.statusFilter == value) return;
    _c.statusFilter = value;
    unawaited(_c.reloadEntries());
  }

  Future<void> _chooseProject(
    BuildContext context,
    Map<String, String> projects,
  ) async {
    final controller = _c;
    final ids = projects.keys.toList();
    final chosen = await showAppModalBottomSheet<String>(
      context: context,
      builder: (sheet) => ListView.builder(
        padding: EdgeInsets.zero,
        shrinkWrap: true,
        itemCount: ids.length,
        itemBuilder: (_, i) {
          final id = ids[i];
          final current = controller.projectId == id;
          return Semantics(
            selected: current,
            child: ListTile(
              title: Text(projects[id]!),
              trailing: current ? const Icon(Icons.check_rounded) : null,
              onTap: () => Navigator.pop(sheet, id),
            ),
          );
        },
      ),
    );
    if (!mounted ||
        controller != _c ||
        chosen == null ||
        chosen == controller.projectId) {
      return;
    }
    controller.projectId = chosen;
    await controller.reloadEntries();
  }

  Widget _buildFilters(
    BuildContext context,
    MemoryGovernanceStatusModel? status,
  ) {
    final t = context.appThemeTokens;
    final projects = {
      'all': context.tr('所有项目'),
      for (final p in status?.projects ?? const <MemoryProjectFacetModel>[])
        p.projectId: p.name.isEmpty ? p.projectId : p.name,
    };
    final radius = BorderRadius.circular(14);
    final border = OutlineInputBorder(
      borderRadius: radius,
      borderSide: BorderSide.none,
    );
    // 视觉槽高 32dp，整行仍保留 44dp 点击范围。
    final segments = Stack(
      children: [
        Positioned.fill(
          top: 6,
          bottom: 6,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: t.surfaceSoft,
              borderRadius: BorderRadius.circular(10),
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 2),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              for (final item in _MemoryCenterScreenState._statusOptions)
                _segment(context, item, scope: false),
            ],
          ),
        ),
      ],
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          key: const ValueKey('memory-search-input'),
          controller: _c.searchController,
          scrollPadding: const EdgeInsets.only(bottom: 72),
          onChanged: _c.onSearchChanged,
          onSubmitted: (_) => _c.reloadEntries(),
          decoration: InputDecoration(
            filled: true,
            fillColor: t.surface,
            isDense: true,
            border: border,
            enabledBorder: border,
            focusedBorder: border.copyWith(
              borderSide: BorderSide(color: t.primary, width: 1.5),
            ),
            contentPadding: const EdgeInsets.symmetric(vertical: 10),
            hintText: context.tr('搜索记忆标题或关键词'),
            hintMaxLines: 1,
            prefixIconConstraints: const BoxConstraints.tightFor(
              width: 44,
              height: 44,
            ),
            prefixIcon: const Icon(Icons.search_rounded, size: 20),
            suffixIconConstraints: const BoxConstraints.tightFor(
              width: 44,
              height: 44,
            ),
            suffixIcon: _c.searchController.text.isEmpty
                ? null
                : IconButton(
                    tooltip: MaterialLocalizations.of(
                      context,
                    ).deleteButtonTooltip,
                    onPressed: () {
                      _c.searchController.clear();
                      unawaited(_c.reloadEntries());
                    },
                    icon: const Icon(Icons.close_rounded),
                  ),
          ),
        ),
        const SizedBox(height: 6),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: [
              for (final item in _MemoryCenterScreenState._scopeOptions)
                _segment(context, item, scope: true),
            ],
          ),
        ),
        Row(
          children: [
            Expanded(
              flex: 4,
              child: Align(
                alignment: Alignment.centerLeft,
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: segments,
                ),
              ),
            ),
            if (projects.length > 1) ...[
              const SizedBox(width: 6),
              Expanded(
                flex: 3,
                child: Align(
                  alignment: Alignment.centerRight,
                  child: InkWell(
                    key: const ValueKey('memory-project-filter'),
                    onTap: () => _chooseProject(context, projects),
                    child: Container(
                      constraints: const BoxConstraints(minHeight: 34),
                      margin: const EdgeInsets.symmetric(vertical: 5),
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      decoration: BoxDecoration(
                        color: t.surface,
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(Icons.folder_outlined, size: 14),
                          const SizedBox(width: 4),
                          Flexible(
                            child: Text(
                              projects[_c.projectId] ?? _c.projectId,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12,
                                color: t.textPrimary,
                              ),
                            ),
                          ),
                          const Icon(
                            Icons.keyboard_arrow_down_rounded,
                            size: 16,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ],
        ),
      ],
    );
  }

  Widget _segment(
    BuildContext context,
    (String, String) item, {
    required bool scope,
  }) {
    final t = context.appThemeTokens;
    final selected = (scope ? _c.scope : _c.statusFilter) == item.$1;
    final color = Theme.of(context).brightness == Brightness.dark
        ? Color.alphaBlend(
            t.textPrimary.withValues(alpha: .10),
            t.surfaceRaised,
          )
        : t.surface;
    return Semantics(
      selected: selected,
      button: true,
      child: InkWell(
        key: ValueKey('memory-${scope ? 'scope' : 'status'}-${item.$1}'),
        onTap: () {
          if (selected) return;
          if (!scope) return _status(item.$1);
          _c.scope = item.$1;
          unawaited(_c.reloadEntries());
        },
        child: Container(
          margin: EdgeInsets.symmetric(vertical: scope ? 6 : 8),
          constraints: BoxConstraints(minWidth: 44, minHeight: scope ? 32 : 28),
          padding: EdgeInsets.symmetric(horizontal: scope ? 12 : 5),
          decoration: BoxDecoration(
            color: selected ? color : null,
            borderRadius: BorderRadius.circular(scope ? 10 : 8),
          ),
          child: Center(
            child: Text(
              context.tr(item.$2),
              style: TextStyle(
                fontSize: scope ? 13 : 12,
                fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                color: selected ? t.textPrimary : t.textSecondary,
              ),
            ),
          ),
        ),
      ),
    );
  }
}
