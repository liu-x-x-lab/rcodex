part of '../../../screens/memory_center_screen.dart';

extension on _MemoryCenterScreenState {
  Widget _buildBody(BuildContext context) {
    final status = _c.status;
    if (_c.loading && status == null && _c.entries.isEmpty) {
      return SettingsLoadingState(label: context.tr('正在加载记忆中心…'));
    }
    if (_c.error != null && status == null && _c.entries.isEmpty) {
      return SettingsErrorState(
        title: context.tr('加载记忆中心失败'),
        message: _c.error!,
        onRetry: () => unawaited(_c.refreshAll()),
      );
    }

    final tokens = context.appThemeTokens;
    // 查询接口无置顶参数，只筛选已加载页，保留游标让用户继续加载。
    final entries = _pinnedOnly
        ? _c.entries.where((e) => e.pinned)
        : _c.entries;
    final filtered =
        _pinnedOnly ||
        _c.scope != 'all' ||
        _c.statusFilter != 'active' ||
        _c.projectId != 'all' ||
        _c.searchController.text.isNotEmpty;
    final counts = status?.counts ?? const MemoryCountsModel();
    final disabled =
        (status?.isDisabled == true) ||
        (_c.component != null && !_c.component!.enabled);

    return SettingsPageBody(
      onRefresh: _c.refreshAll,
      children: [
        if (disabled) ...[
          SettingsNotice(
            title: context.tr('长期记忆服务未启用，当前为本地模式'),
            message: context.tr('在电脑端控制台启用长期记忆后即可跨设备同步。'),
            tone: SettingsNoticeTone.info,
          ),
          const SettingsSectionGap(),
        ],
        _buildSummaryPanel(context, counts, status),
        const SettingsSectionGap(),
        _buildFilters(context, status),
        const SettingsSectionGap(),
        if (_c.error != null) ...[
          SettingsNotice(
            title: context.tr('刷新列表失败'),
            message: _c.error!,
            tone: SettingsNoticeTone.warning,
          ),
          const SettingsItemGap(),
        ],
        if (entries.isEmpty && !_c.loading)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 28),
            child: Column(
              children: [
                Icon(
                  Icons.auto_awesome_motion_outlined,
                  size: 32,
                  color: tokens.textMuted,
                ),
                const SizedBox(height: 8),
                Text(
                  context.tr(
                    _pinnedOnly && _c.nextCursor != null
                        ? '已加载的记忆中暂无置顶项'
                        : '当前筛选下暂无记忆',
                  ),
                  textAlign: TextAlign.center,
                ),
                TextButton(
                  onPressed: filtered ? _resetFilters : _openCreate,
                  child: Text(context.tr(filtered ? '重置筛选' : '新增记忆')),
                ),
              ],
            ),
          ),
        if (entries.isNotEmpty)
          SettingsPanel(
            children: [
              for (final entry in entries) ...[
                const SettingsItemGap(),
                _MemoryEntryRow(
                  entry: entry,
                  onOpen: () async {
                    final changed = await showMemoryEntryDetailSheet(
                      context,
                      config: widget.config,
                      gatewayApi: widget.gatewayApi,
                      entry: entry,
                    );
                    if (changed && mounted) await _c.refreshAll();
                  },
                  onTogglePin: () =>
                      unawaited(_c.togglePin(entry, _success, _failure)),
                  onDelete: () => unawaited(_deleteEntry(entry)),
                ),
              ],
            ],
          ),
        if (_c.nextCursor != null)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: FilledButton(
              key: const ValueKey('memory-load-more-button'),
              style: FilledButton.styleFrom(
                backgroundColor: tokens.surface,
                foregroundColor: tokens.textSecondary,
                minimumSize: const Size(double.infinity, 44),
              ),
              onPressed: _c.loadingMore || _c.loading
                  ? null
                  : () => _c.reloadEntries(reset: false),
              child: Text(context.tr(_c.loadingMore ? '加载中…' : '加载更多')),
            ),
          ),
      ],
    );
  }

  void _resetFilters() {
    if (_pinnedOnly) _togglePinned();
    _c.scope = 'all';
    _c.statusFilter = 'active';
    _c.projectId = 'all';
    _c.searchController.clear();
    unawaited(_c.reloadEntries());
  }

  Widget _buildSummaryPanel(
    BuildContext context,
    MemoryCountsModel counts,
    MemoryGovernanceStatusModel? status,
  ) {
    final tokens = context.appThemeTokens;
    final pending = counts.pendingApprovals + counts.stale;
    final disabled =
        status?.isDisabled == true || _c.component?.enabled == false;
    final healthy = status?.health == 'healthy';
    final state = disabled
        ? '本地模式'
        : healthy
        ? '已连接'
        : '连接异常';
    return SettingsPanel(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 14),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _MetricCell(label: context.tr('有效记忆'), value: counts.active),
              _MetricCell(
                label: context.tr('置顶'),
                value: counts.pinned,
                onTap: _togglePinned,
                selected: _pinnedOnly,
              ),
              _MetricCell(
                label: context.tr('待处理'),
                value: pending,
                highlight: pending > 0 ? tokens.warningForeground : null,
                onTap: () {
                  if (_pinnedOnly) _togglePinned();
                  _status('stale');
                },
              ),
            ],
          ),
        ),
        const SettingsItemGap(),
        Semantics(
          expanded: _expanded,
          child: InkWell(
            key: const ValueKey('memory-components-button'),
            onTap: _toggleEngine,
            child: Container(
              constraints: const BoxConstraints(minHeight: 44),
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              child: Row(
                children: [
                  _Dot(
                    disabled
                        ? tokens.textMuted
                        : healthy
                        ? tokens.success
                        : tokens.warningForeground,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      '${context.tr('记忆引擎')} · ${context.tr(state)}',
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                  Text(
                    context.tr('详情'),
                    style: Theme.of(
                      context,
                    ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                  ),
                  AnimatedRotation(
                    turns: _expanded ? 0.5 : 0,
                    duration: AppMotion.isReduced(context)
                        ? Duration.zero
                        : AppMotion.standard,
                    child: const Icon(
                      Icons.keyboard_arrow_down_rounded,
                      size: 18,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
        if (_expanded)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
            child: MemoryConnectionStatus(
              key: ObjectKey(_c),
              config: widget.config,
              gatewayApi: widget.gatewayApi,
            ),
          ),
      ],
    );
  }
}
