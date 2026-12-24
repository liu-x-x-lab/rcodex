import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/extension_center.dart';
import '../../theme/app_settings_style.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_anchored_menu.dart';
import 'extension_source_labels.dart';

Future<String?> showExtensionSourceMenu({
  required BuildContext context,
  required List<ExtensionSourceModel> sources,
  required String selectedSourceId,
}) => showAppAnchoredMenu<String>(
  context: context,
  gap: 6,
  maxWidth: double.infinity, // 来源选择器与整行触发器等宽，保留完整的长名称。
  menuKey: const ValueKey('extension-source-menu'),
  builder: (context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.all(8),
      child: ListView.separated(
        key: const ValueKey('extension-source-menu-list'),
        padding: EdgeInsets.zero,
        shrinkWrap: true,
        itemCount: sources.length + 1,
        separatorBuilder: (_, _) => const SizedBox(height: 4),
        itemBuilder: (context, index) {
          // 标题参与滚动，键盘收起动画或短屏下不挤占选项的可读空间。
          if (index == 0) {
            return Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
              child: Text(
                context.tr('扩展来源'),
                style: textTheme.labelMedium?.copyWith(color: tokens.textMuted),
              ),
            );
          }
          final source = sources[index - 1];
          final selected = source.sourceId == selectedSourceId;
          return Semantics(
            selected: selected,
            button: true,
            child: Material(
              color: selected ? tokens.primarySoft : Colors.transparent,
              borderRadius: AppSettingsStyle.controlRadius,
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                key: ValueKey('extension-source-option-${source.sourceId}'),
                borderRadius: AppSettingsStyle.controlRadius,
                onTap: () {
                  // 关闭动画内的重复点击不得再弹出底下的页面。
                  if (ModalRoute.of(context)?.isCurrent != true) return;
                  Navigator.of(context).pop(source.sourceId);
                },
                child: ConstrainedBox(
                  constraints: const BoxConstraints(
                    minHeight: AppSettingsStyle.touchTarget,
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                extensionSourceDisplayName(context, source),
                                style: textTheme.bodyMedium?.copyWith(
                                  color: tokens.textPrimary,
                                  fontWeight: selected
                                      ? FontWeight.w600
                                      : FontWeight.w500,
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                extensionSourceSubtitle(context, source),
                                style: textTheme.bodySmall?.copyWith(
                                  color: tokens.textMuted,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 12),
                        SizedBox.square(
                          dimension: 20,
                          child: selected
                              ? Icon(
                                  Icons.check_rounded,
                                  size: 20,
                                  color: tokens.primary,
                                )
                              : null,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          );
        },
      ),
    );
  },
);
