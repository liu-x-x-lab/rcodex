import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';

Widget sessionDemoExit(BuildContext context, VoidCallback exitDemo) =>
    Positioned(
      top: MediaQuery.paddingOf(context).top + kToolbarHeight + 8,
      left: 0,
      right: 0,
      child: Center(
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            key: const ValueKey('demo-mode-exit-pill'),
            borderRadius: BorderRadius.circular(999),
            onTap: exitDemo,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Center(
                widthFactor: 1,
                heightFactor: 1,
                child: Container(
                  height: 34,
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  decoration: BoxDecoration(
                    color: context.appThemeTokens.surfaceSoft,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(
                        width: 6,
                        height: 6,
                        decoration: BoxDecoration(
                          color: context.appThemeTokens.primary,
                          shape: BoxShape.circle,
                        ),
                      ),
                      const SizedBox(width: 6),
                      Text(
                        context.tr('演示模式'),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: context.appThemeTokens.textSecondary,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                      Text(
                        ' · ',
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: context.appThemeTokens.textMuted,
                        ),
                      ),
                      Text(
                        context.tr('退出演示'),
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: context.appThemeTokens.primary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
