import 'package:flutter/material.dart';

import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';

class SessionListSectionHeader extends StatelessWidget {
  const SessionListSectionHeader({
    super.key,
    required this.icon,
    required this.title,
    required this.count,
    required this.collapsed,
    required this.onTap,
    this.showAttentionDot = false,
    this.attentionDotColor,
    this.trailingActionIcon,
    this.trailingActionTooltip,
    this.onTrailingAction,
  });

  final IconData icon;
  final String title;
  final int count;
  final bool collapsed;
  final VoidCallback onTap;
  final bool showAttentionDot;
  final Color? attentionDotColor;
  final IconData? trailingActionIcon;
  final String? trailingActionTooltip;
  final VoidCallback? onTrailingAction;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 44),
      child: Row(
        children: [
          // 物理分离左侧折叠区与右侧新建/箭头区，避免点「+」误折叠且保持最右箭头共轴对齐。
          Expanded(
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                borderRadius: BorderRadius.circular(8),
                onTap: onTap,
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 4,
                    vertical: 10,
                  ),
                  child: Row(
                    children: [
                      Icon(icon, size: 17, color: tokens.textSecondary),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.titleSmall
                              ?.copyWith(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                                letterSpacing: 0.1,
                                color: tokens.textPrimary,
                              ),
                        ),
                      ),
                      const SizedBox(width: 6),
                      Text(
                        '$count',
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          fontSize: 12,
                          color: tokens.textMuted,
                          fontWeight: FontWeight.w600,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                      if (showAttentionDot) ...[
                        const SizedBox(width: 5),
                        Container(
                          width: 6,
                          height: 6,
                          decoration: BoxDecoration(
                            color: attentionDotColor ?? tokens.warning,
                            shape: BoxShape.circle,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
          if (trailingActionIcon != null && onTrailingAction != null)
            IconButton(
              onPressed: onTrailingAction,
              tooltip: trailingActionTooltip,
              constraints: const BoxConstraints.tightFor(width: 40, height: 40),
              padding: EdgeInsets.zero,
              style: IconButton.styleFrom(
                shape: const CircleBorder(),
                hoverColor: tokens.primarySoft,
                highlightColor: tokens.primarySoft,
              ),
              icon: Icon(
                trailingActionIcon,
                size: 19,
                color: tokens.textSecondary,
              ),
            ),
          SizedBox(
            width: 32,
            height: 44,
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                borderRadius: BorderRadius.circular(8),
                onTap: onTap,
                child: Center(
                  child: AnimatedRotation(
                    turns: collapsed ? -0.25 : 0,
                    duration: AppMotion.resolve(context, AppMotion.standard),
                    curve: AppMotion.stateCurve,
                    child: Icon(
                      Icons.keyboard_arrow_down_rounded,
                      size: 20,
                      color: tokens.textMuted,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// 侧栏一级分区底部轻量「展开其余 / 收起」交互条（Zero-Border-Default）。
class DrawerSectionShowMoreTile extends StatelessWidget {
  const DrawerSectionShowMoreTile({
    super.key,
    required this.label,
    required this.expanded,
    required this.onTap,
  });

  final String label;
  final bool expanded;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.only(top: 2, bottom: 4),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          splashColor: tokens.surfaceSoft,
          highlightColor: tokens.surfaceSoft,
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 38),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              child: Row(
                children: [
                  Icon(
                    expanded
                        ? Icons.expand_less_rounded
                        : Icons.expand_more_rounded,
                    size: 16,
                    color: tokens.textMuted,
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w500,
                        color: tokens.textSecondary,
                      ),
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
