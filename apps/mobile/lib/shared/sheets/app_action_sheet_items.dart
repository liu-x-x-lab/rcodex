part of 'app_action_sheet_frame.dart';

class _AppActionSheetQuickTile extends StatefulWidget {
  const _AppActionSheetQuickTile({required this.item, required this.maxLines});

  final AppActionSheetQuickItem item;
  final int maxLines;

  @override
  State<_AppActionSheetQuickTile> createState() =>
      _AppActionSheetQuickTileState();
}

class _AppActionSheetQuickTileState extends State<_AppActionSheetQuickTile> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final dark = AppModalStyle.isDark(tokens);
    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    final enabled = widget.item.enabled && widget.item.onTap != null;
    final iconColor = widget.item.accent
        ? tokens.motion.opticalAccent
        : tokens.textPrimary;
    final plateColor = widget.item.accent
        ? tokens.motion.opticalAccent.withValues(alpha: dark ? 0.15 : 0.12)
        : AppModalStyle.iconPlateColor(tokens);

    return Opacity(
      opacity: enabled ? 1.0 : 0.42,
      child: AnimatedScale(
        scale: (_pressed && !reduceMotion) ? 0.975 : 1.0,
        duration: reduceMotion
            ? Duration.zero
            : const Duration(milliseconds: 110),
        curve: Curves.easeOut,
        child: Material(
          key: widget.item.tileKey,
          color: tokens.surfaceSoft,
          borderRadius: BorderRadius.circular(AppModalStyle.sheetSectionRadius),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onHighlightChanged: enabled
                ? (v) => setState(() => _pressed = v)
                : null,
            highlightColor: tokens.textPrimary.withValues(alpha: 0.06),
            onTap: enabled
                ? () {
                    AppHaptics.tick();
                    widget.item.onTap!();
                  }
                : null,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 60),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 10,
                ),
                child: Row(
                  children: [
                    Container(
                      width: 34,
                      height: 34,
                      decoration: BoxDecoration(
                        color: plateColor,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Icon(widget.item.icon, size: 18, color: iconColor),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        widget.item.label,
                        maxLines: widget.maxLines,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          fontSize: 14.5,
                          height: 1.25,
                          fontWeight: FontWeight.w600,
                          color: tokens.textPrimary,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class AppActionSheetRow extends StatelessWidget {
  const AppActionSheetRow({
    super.key,
    this.rowKey,
    required this.icon,
    required this.title,
    this.statusLabel,
    this.statusRunning = false,
    this.subtitle,
    this.trailing,
    this.showChevron = true,
    this.highlighted = false,
    this.enabled = true,
    this.onTap,
  });

  final Key? rowKey;
  final IconData icon;
  final String title;
  final String? statusLabel;
  final bool statusRunning;
  final String? subtitle;
  final Widget? trailing;
  final bool showChevron;
  final bool highlighted;
  final bool enabled;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final dark = AppModalStyle.isDark(tokens);
    final active = enabled && onTap != null;
    final plateColor = highlighted
        ? tokens.motion.opticalAccent.withValues(alpha: dark ? 0.15 : 0.12)
        : AppModalStyle.iconPlateColor(tokens);
    final iconColor = highlighted
        ? tokens.motion.opticalAccent
        : tokens.textPrimary;

    return Opacity(
      opacity: active ? 1.0 : 0.42,
      child: InkWell(
        key: rowKey,
        highlightColor: tokens.textPrimary.withValues(alpha: 0.05),
        onTap: active
            ? () {
                AppHaptics.tick();
                onTap!();
              }
            : null,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 54),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            child: Row(
              children: [
                Container(
                  width: 34,
                  height: 34,
                  decoration: BoxDecoration(
                    color: plateColor,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Icon(icon, size: 18, color: iconColor),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Wrap(
                        crossAxisAlignment: WrapCrossAlignment.center,
                        spacing: 8,
                        runSpacing: 4,
                        children: [
                          Text(
                            title,
                            style: Theme.of(context).textTheme.bodyMedium
                                ?.copyWith(
                                  fontSize: 15,
                                  height: 1.3,
                                  fontWeight: FontWeight.w600,
                                  color: tokens.textPrimary,
                                ),
                          ),
                          if (statusLabel != null &&
                              statusLabel!.trim().isNotEmpty)
                            AppActionSheetStatusPill(
                              label: statusLabel!,
                              running: statusRunning,
                            ),
                        ],
                      ),
                      if (subtitle != null && subtitle!.trim().isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Text(
                          subtitle!,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                fontSize: 12,
                                height: 1.3,
                                fontWeight: FontWeight.w500,
                                color: tokens.textMuted,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                        ),
                      ],
                    ],
                  ),
                ),
                if (trailing != null) ...[const SizedBox(width: 8), trailing!],
                if (showChevron) ...[
                  const SizedBox(width: 4),
                  Icon(
                    Icons.chevron_right_rounded,
                    size: 18,
                    color: tokens.textMuted.withValues(alpha: 0.72),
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

/// Group 3：独立浅红底危险隔离卡，无右箭头，点击触发强警示触觉反馈并打开二级确认弹窗。
class AppActionSheetDangerTile extends StatefulWidget {
  const AppActionSheetDangerTile({
    super.key,
    this.tileKey,
    required this.icon,
    required this.label,
    this.onTap,
    this.enabled = true,
  });

  final Key? tileKey;
  final IconData icon;
  final String label;
  final VoidCallback? onTap;
  final bool enabled;

  @override
  State<AppActionSheetDangerTile> createState() =>
      _AppActionSheetDangerTileState();
}

class _AppActionSheetDangerTileState extends State<AppActionSheetDangerTile> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final dark = AppModalStyle.isDark(tokens);
    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    final active = widget.enabled && widget.onTap != null;

    return Opacity(
      opacity: active ? 1.0 : 0.42,
      child: AnimatedScale(
        scale: (_pressed && !reduceMotion) ? 0.98 : 1.0,
        duration: reduceMotion
            ? Duration.zero
            : const Duration(milliseconds: 110),
        curve: Curves.easeOut,
        child: Material(
          key: widget.tileKey,
          color: tokens.dangerSoft,
          borderRadius: BorderRadius.circular(AppModalStyle.sheetSectionRadius),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onHighlightChanged: active
                ? (v) => setState(() => _pressed = v)
                : null,
            highlightColor: tokens.danger.withValues(alpha: dark ? 0.22 : 0.14),
            onTap: active
                ? () {
                    AppHaptics.action();
                    widget.onTap!();
                  }
                : null,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 54),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 10,
                ),
                child: Row(
                  children: [
                    Container(
                      width: 34,
                      height: 34,
                      decoration: BoxDecoration(
                        color: tokens.danger.withValues(
                          alpha: dark ? 0.18 : 0.10,
                        ),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Icon(widget.icon, size: 18, color: tokens.danger),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        widget.label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          fontSize: 15,
                          height: 1.3,
                          fontWeight: FontWeight.w600,
                          color: tokens.danger,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
