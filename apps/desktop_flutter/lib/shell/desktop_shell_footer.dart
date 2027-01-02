part of 'desktop_shell_nav.dart';

final class _CompactSidebarFooter extends StatelessWidget {
  const _CompactSidebarFooter({
    required this.expanded,
    required this.mac,
    required this.data,
    required this.worker,
    required this.theme,
    required this.window,
    required this.quotaStatusBarVisible,
    required this.onQuotaStatusBarVisibleChanged,
    required this.onCommands,
    required this.onOpenSystem,
    required this.onOpenUsage,
    required this.onTheme,
  });

  final bool expanded;
  final bool mac;
  final DesktopData? data;
  final DesktopWorkerState worker;
  final ThemeMode theme;
  final DesktopWindow? window;
  final bool quotaStatusBarVisible;
  final ValueChanged<bool> onQuotaStatusBarVisibleChanged;
  final VoidCallback onCommands;
  final VoidCallback onOpenSystem;
  final VoidCallback onOpenUsage;
  final ValueChanged<ThemeMode> onTheme;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final connected = data != null && worker.connected;
    final hasAlert = !connected || worker.tone != DesktopTone.success;
    final warningColor = tokens.semantic(DesktopTone.warning).base;

    final healthTrigger = DesktopPopover(
      width: 336,
      triggerBuilder: (context, toggle, open) => DesktopButton.icon(
        tooltip: '状态与额度',
        size: 32,
        selected: open,
        onPressed: toggle,
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            const DesktopIcon(DesktopGlyph.activity, size: 15),
            if (hasAlert)
              Positioned(
                top: -2,
                right: -3,
                child: Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    color: warningColor,
                    shape: BoxShape.circle,
                  ),
                ),
              ),
          ],
        ),
      ),
      contentBuilder: (context, close) => HealthQuotaPopover(
        data: data,
        connected: connected,
        onClose: close,
        onOpenUsage: onOpenUsage,
      ),
    );

    final prefsTrigger = DesktopPopover(
      width: 288,
      triggerBuilder: (context, toggle, open) => DesktopButton.icon(
        tooltip: '外观偏好',
        size: 32,
        selected: open,
        onPressed: toggle,
        child: const DesktopIcon(DesktopGlyph.sliders, size: 15),
      ),
      contentBuilder: (context, close) => PreferencesPopover(
        theme: theme,
        onTheme: onTheme,
        window: window,
        quotaStatusBarVisible: quotaStatusBarVisible,
        onQuotaStatusBarVisibleChanged: onQuotaStatusBarVisibleChanged,
        onOpenSettings: () {
          close();
          onOpenSystem();
        },
      ),
    );

    return ValueListenableBuilder<int>(
      valueListenable: DesktopAccountProfileCache.revision,
      builder: (context, _, _) {
        final endpoint = data?.endpoint;
        final profile = endpoint == null
            ? null
            : DesktopAccountProfileCache.peek(endpoint);
        final username = endpoint?.username.trim() ?? '';
        final name =
            profile?.displayName ??
            (username.isEmpty ? worker.space : username);
        final subtitle = !connected
            ? '离线'
            : username.isEmpty
            ? worker.space
            : '@$username';
        final inset = expanded ? 20.0 : 16.0;
        final avatar = DesktopAccountAvatar(
          customDimension: 24,
          imageUrl: profile?.imageUrl,
          imageHeaders: profile?.imageHeaders,
          presetAvatar: profile?.presetAvatar,
          presetSeed: profile?.presetSeed ?? name,
        );
        return Container(
          padding: EdgeInsets.fromLTRB(inset, 8, inset, 18),
          foregroundDecoration: BoxDecoration(
            border: Border(top: BorderSide(color: tokens.sidebarBorder)),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              PluginSidebarFooterTriggers(expanded: expanded),
              // 行 1：快速跳转软底按钮
              InkWell(
                borderRadius: BorderRadius.circular(DesktopRadius.lg),
                onTap: onCommands,
                child: Container(
                  height: expanded ? 36 : 32,
                  padding: EdgeInsets.symmetric(horizontal: expanded ? 10 : 0),
                  decoration: BoxDecoration(
                    color: !expanded
                        ? Colors.transparent
                        : tokens.dark
                        ? Colors.white.withValues(alpha: 0.05)
                        : tokens.textPrimary.withValues(alpha: 0.04),
                    borderRadius: BorderRadius.circular(DesktopRadius.lg),
                  ),
                  child: expanded
                      ? Row(
                          children: [
                            const DesktopIcon(DesktopGlyph.search, size: 16),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                '快速跳转',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: DesktopType.caption.copyWith(
                                  fontSize: 12,
                                  color: tokens.textSecondary,
                                ),
                              ),
                            ),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 6,
                                vertical: 2,
                              ),
                              decoration: BoxDecoration(
                                color: tokens.dark
                                    ? Colors.white.withValues(alpha: 0.08)
                                    : tokens.card.withValues(alpha: 0.8),
                                borderRadius: BorderRadius.circular(4),
                              ),
                              child: Text(
                                mac ? '⌘K' : 'Ctrl+K',
                                style: DesktopType.code.copyWith(
                                  fontSize: 10,
                                  color: tokens.textMuted,
                                ),
                              ),
                            ),
                          ],
                        )
                      : const Tooltip(
                          message: '快速跳转',
                          child: Center(
                            child: DesktopIcon(DesktopGlyph.search, size: 15),
                          ),
                        ),
                ),
              ),
              const SizedBox(height: 6),
              // 行 2：账号名片 + 双 32×32 快捷弹层触发器
              if (expanded)
                Row(
                  children: [
                    Expanded(
                      child: InkWell(
                        borderRadius: BorderRadius.circular(DesktopRadius.lg),
                        onTap: onOpenSystem,
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 6,
                          ),
                          child: Row(
                            children: [
                              avatar,
                              const SizedBox(width: 8),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      name,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: DesktopType.caption.copyWith(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w500,
                                        height: 4 / 3,
                                        color: tokens.textPrimary,
                                      ),
                                    ),
                                    Text(
                                      subtitle,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: DesktopType.code.copyWith(
                                        fontSize: 12,
                                        height: 4 / 3,
                                        color: tokens.textMuted,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 4),
                    healthTrigger,
                    const SizedBox(width: 2),
                    prefsTrigger,
                  ],
                )
              else
                Column(
                  children: [
                    Tooltip(
                      message: name,
                      child: DesktopButton.icon(
                        tooltip: name,
                        size: 32,
                        onPressed: onOpenSystem,
                        child: avatar,
                      ),
                    ),
                    const SizedBox(height: 4),
                    healthTrigger,
                    const SizedBox(height: 2),
                    prefsTrigger,
                  ],
                ),
            ],
          ),
        );
      },
    );
  }
}
