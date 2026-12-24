import 'package:flutter/material.dart';

import '../theme/app_theme_tokens.dart';

/// 抽屉 Tab 首屏冷加载轻量骨架列表（无边框 `surfaceSoft` 占位条，避免全屏转圈）。
class DrawerTabSkeletonList extends StatelessWidget {
  const DrawerTabSkeletonList({super.key, this.itemCount = 5});

  final int itemCount;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 0; i < itemCount; i += 1)
          Container(
            height: 52,
            margin: EdgeInsets.only(bottom: i == itemCount - 1 ? 0 : 8),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(
              children: [
                Container(
                  width: 26,
                  height: 26,
                  decoration: BoxDecoration(
                    color: tokens.surfaceRaised.withValues(alpha: 0.8),
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Container(
                        width: 112.0 + (i % 2) * 38.0,
                        height: 11,
                        decoration: BoxDecoration(
                          color: tokens.surfaceRaised.withValues(alpha: 0.85),
                          borderRadius: BorderRadius.circular(4),
                        ),
                      ),
                      const SizedBox(height: 6),
                      Container(
                        width: 72.0 + (i % 3) * 24.0,
                        height: 9,
                        decoration: BoxDecoration(
                          color: tokens.surfaceRaised.withValues(alpha: 0.55),
                          borderRadius: BorderRadius.circular(4),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

/// 抽屉空态（极简无框居中图标 + 纯中文短句 + 可选主次动作）。
class DrawerTabEmptyView extends StatelessWidget {
  const DrawerTabEmptyView({
    super.key,
    required this.icon,
    required this.message,
    this.actionLabel,
    this.actionKey,
    this.onAction,
    this.secondaryActionLabel,
    this.secondaryActionKey,
    this.onSecondaryAction,
  });

  final IconData icon;
  final String message;
  final String? actionLabel;
  final Key? actionKey;
  final VoidCallback? onAction;
  final String? secondaryActionLabel;
  final Key? secondaryActionKey;
  final VoidCallback? onSecondaryAction;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 44),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              shape: BoxShape.circle,
            ),
            child: Icon(icon, size: 22, color: tokens.textMuted),
          ),
          const SizedBox(height: 12),
          Text(
            message,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: tokens.textMuted,
              fontWeight: FontWeight.w500,
            ),
          ),
          if (actionLabel != null && onAction != null) ...[
            const SizedBox(height: 14),
            FilledButton.tonalIcon(
              key: actionKey,
              onPressed: onAction,
              style: FilledButton.styleFrom(
                backgroundColor: tokens.primarySoft,
                foregroundColor: tokens.primary,
                elevation: 0,
                minimumSize: const Size(0, 40),
                padding: const EdgeInsets.symmetric(horizontal: 16),
                shape: const StadiumBorder(),
              ),
              icon: const Icon(Icons.add_rounded, size: 18),
              label: Text(
                actionLabel!,
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: tokens.primary,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
          if (secondaryActionLabel != null && onSecondaryAction != null) ...[
            const SizedBox(height: 8),
            TextButton(
              key: secondaryActionKey,
              onPressed: onSecondaryAction,
              child: Text(
                secondaryActionLabel!,
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: tokens.textSecondary,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// 「会话」Tab 内部轻量分组小标题（消灭大折叠外壳，保留视觉层次，可选右侧行内操作如「导入」）。
class DrawerLightSectionLabel extends StatelessWidget {
  const DrawerLightSectionLabel({
    super.key,
    required this.icon,
    required this.title,
    required this.count,
    this.trailingActionLabel,
    this.trailingActionKey,
    this.trailingBusy = false,
    this.onTrailingAction,
  });

  final IconData icon;
  final String title;
  final int count;
  final String? trailingActionLabel;
  final Key? trailingActionKey;
  final bool trailingBusy;
  final VoidCallback? onTrailingAction;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.fromLTRB(6, 4, 4, 2),
      child: Row(
        children: [
          Icon(icon, size: 15, color: tokens.textMuted),
          const SizedBox(width: 6),
          Text(
            title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              fontSize: 12,
              color: tokens.textMuted,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(width: 5),
          Text(
            '$count',
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              fontSize: 11.5,
              color: tokens.textMuted,
              fontWeight: FontWeight.w600,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
          const Spacer(),
          if (trailingActionLabel != null && onTrailingAction != null)
            InkWell(
              key: trailingActionKey,
              borderRadius: BorderRadius.circular(8),
              onTap: trailingBusy ? null : onTrailingAction,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (trailingBusy) ...[
                      SizedBox.square(
                        dimension: 11,
                        child: CircularProgressIndicator(
                          strokeWidth: 1.6,
                          color: tokens.textMuted,
                        ),
                      ),
                      const SizedBox(width: 4),
                    ],
                    Text(
                      trailingActionLabel!,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        fontSize: 11.5,
                        color: tokens.textSecondary,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    Icon(
                      Icons.chevron_right_rounded,
                      size: 14,
                      color: tokens.textMuted,
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}
