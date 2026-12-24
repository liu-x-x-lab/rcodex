part of 'official_codex_account_panel_view.dart';

extension _OfficialQuota on _OfficialCodexAccountPanelState {
  Widget _buildQuotaSection(
    BuildContext context, {
    required String slotId,
    required bool isDefaultSlot,
    ProviderQuotaSummaryItem? matched,
    required bool accLoggedIn,
  }) {
    final tokens = context.appThemeTokens;
    final mutedStyle = Theme.of(
      context,
    ).textTheme.bodySmall?.copyWith(color: tokens.textMuted, fontSize: 11.5);

    if (!accLoggedIn) {
      return Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(
          AppText.current('尚未完成 ChatGPT 授权登录，无法读取额度。'),
          style: mutedStyle,
        ),
      );
    }

    final item =
        matched ??
        matchCodexRateLimitItem(
          _c.quota.summary?.items ?? const [],
          providerId: widget.providerId,
          slotId: slotId,
          isDefaultSlot: isDefaultSlot,
        );

    return _quotaContent(context, item, mutedStyle);
  }

  Widget _quotaContent(
    BuildContext context,
    ProviderQuotaSummaryItem? item,
    TextStyle? mutedStyle,
  ) {
    final tokens = context.appThemeTokens;
    if ((_c.quota.loading && item == null) ||
        (item != null && item.refreshing && item.windows.isEmpty)) {
      return Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(AppText.current('正在读取账号额度…'), style: mutedStyle),
      );
    }

    final rowError = item?.error ?? _c.quota.error;
    if (rowError != null &&
        rowError.isNotEmpty &&
        (item == null || item.windows.isEmpty)) {
      return Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(
          AppText.current(rowError),
          style: Theme.of(
            context,
          ).textTheme.bodySmall?.copyWith(color: tokens.danger, fontSize: 11.5),
        ),
      );
    }

    final windows = item?.windows ?? const <ProviderQuotaRateLimitWindow>[];
    if (windows.isEmpty) {
      return Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(
          AppText.current('暂未返回 5h / 周额度数据，可点击刷新额度。'),
          style: mutedStyle,
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (rowError != null)
            Text(
              AppText.current('刷新失败，当前显示上次读取的数据。'),
              style: mutedStyle?.copyWith(color: tokens.danger),
            )
          else if (item!.refreshing || item.stale)
            Text(
              AppText.current(item.refreshing ? '刷新中' : '待刷新'),
              style: mutedStyle,
            ),
          for (var i = 0; i < windows.length; i++)
            Padding(
              padding: EdgeInsets.only(top: i == 0 ? 0 : 8),
              child: ProviderQuotaMeterRow(
                label: formatProviderRateWindowLabel(
                  context,
                  windows[i],
                  preferWeeklyLabel: true,
                ),
                usedPercent: windows[i].usedPercent,
                resetAt: windows[i].resetsAt,
                accountDetail: true,
                compact: true,
              ),
            ),
          if ((item?.resetCreditsAvailable ?? 0) > 0) ...[
            const SizedBox(height: 6),
            Text(
              AppText.isCurrentEnglish
                  ? 'Reset credits: ${item!.resetCreditsAvailable}'
                  : '可重置 ${item!.resetCreditsAvailable} 次',
              style: mutedStyle?.copyWith(
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildAccountSlotsList(
    BuildContext context,
    CodexOfficialAccountState state,
  ) {
    bool active(CodexOfficialAccountSlot slot) =>
        state.activeAccountId?.isNotEmpty == true
        ? slot.id == state.activeAccountId
        : slot.isActive;
    // 稳定分组，切换账号不打乱其余账号原有顺序。
    return Column(
      children: [
        for (final current in [true, false])
          for (final slot in state.accounts)
            if (active(slot) == current)
              _buildAccountSlotRow(context, state, slot),
      ],
    );
  }
}
