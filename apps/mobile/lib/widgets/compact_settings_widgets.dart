import 'package:flutter/material.dart';
import '../theme/app_theme_tokens.dart';
import 'settings_ui.dart';

typedef CompactSettingsSectionLabel = SettingsSectionLabel;

enum CompactSettingsStatusTone { ok, relay, error }

class SettingsSummary extends StatelessWidget {
  const SettingsSummary(this.label, {super.key, this.tone, this.rowTitle});
  final String? rowTitle;
  final String label;
  final CompactSettingsStatusTone? tone;

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    // 大字窄屏优先保留入口名称，次要摘要只使用图标、标题与箭头之外的余量。
    final width = MediaQuery.sizeOf(context).width;
    double maxWidth = width;
    if (rowTitle != null) {
      final title = TextPainter(
        text: TextSpan(
          text: rowTitle,
          style: Theme.of(context).textTheme.bodyMedium?.copyWith(
            fontSize: 14.5,
            fontWeight: FontWeight.w600,
          ),
        ),
        textDirection: Directionality.of(context),
        textScaler: MediaQuery.textScalerOf(context),
        maxLines: 1,
      )..layout();
      // 页面边距 32，行内边距 30，图标与间隔 42，尾部间隔与箭头 32。
      final remaining =
          width -
          MediaQuery.viewPaddingOf(context).horizontal -
          136 -
          title.width.ceil().clamp(108, double.infinity);
      title.dispose();
      if (remaining < 40) {
        return Semantics(label: label, child: const SizedBox.shrink());
      }
      maxWidth = remaining.clamp(0.0, maxWidth).toDouble();
    }
    return ConstrainedBox(
      constraints: BoxConstraints(maxWidth: maxWidth),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (tone != null) ...[
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: switch (tone) {
                  CompactSettingsStatusTone.error => t.danger,
                  CompactSettingsStatusTone.relay => t.warning,
                  _ => t.success,
                },
              ),
            ),
            const SizedBox(width: 5),
          ],
          Flexible(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 12.5,
                color: t.textSecondary,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class CompactSettingsRow extends SettingsActionRow {
  CompactSettingsRow({
    super.key,
    required super.icon,
    required super.title,
    required super.onTap,
    String? trailingLabel,
    CompactSettingsStatusTone? trailingTone,
    super.enabled,
  }) : super(
         trailing: trailingLabel == null
             ? null
             : Row(
                 mainAxisSize: MainAxisSize.min,
                 children: [
                   SettingsSummary(
                     trailingLabel,
                     tone: trailingTone,
                     rowTitle: title,
                   ),
                   const SizedBox(width: 4),
                   Builder(
                     builder: (context) => Icon(
                       Icons.chevron_right_rounded,
                       size: 18,
                       color: context.appThemeTokens.textMuted,
                     ),
                   ),
                 ],
               ),
       );
}

class CompactSettingsWorkspaceCard extends StatelessWidget {
  const CompactSettingsWorkspaceCard({
    super.key,
    required this.avatar,
    required this.name,
    required this.username,
    required this.workspaceName,
    required this.status,
    required this.onAvatar,
    required this.onEdit,
    required this.onSpace,
    required this.editable,
  });
  final Widget avatar, status;
  final String name, username, workspaceName;
  final VoidCallback onAvatar, onEdit, onSpace;
  final bool editable;
  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    return SettingsPanel(
      key: const ValueKey('settings-workspace-summary-card'),
      children: [
        InkWell(
          onTap: onEdit,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 14),
            child: Row(
              children: [
                InkWell(
                  key: const ValueKey('settings-account-avatar-row'),
                  onTap: onAvatar,
                  customBorder: const CircleBorder(),
                  child: SizedBox.square(
                    dimension: 48,
                    child: Stack(
                      clipBehavior: Clip.none,
                      children: [
                        avatar,
                        if (editable)
                          Positioned(
                            right: -2,
                            bottom: -2,
                            child: CircleAvatar(
                              radius: 10,
                              backgroundColor: t.surface,
                              child: CircleAvatar(
                                radius: 8,
                                backgroundColor: t.primary,
                                child: Icon(
                                  Icons.camera_alt_rounded,
                                  size: 10.5,
                                  color: Theme.of(
                                    context,
                                  ).colorScheme.onPrimary,
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: InkWell(
                    key: const ValueKey('settings-account-nickname-row'),
                    onTap: onEdit,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 52),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 16.5,
                                    fontWeight: FontWeight.w700,
                                    color: t.textPrimary,
                                  ),
                                ),
                                Text(
                                  '@$username',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 12.5,
                                    color: t.textMuted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          if (editable)
                            Icon(
                              Icons.edit_outlined,
                              size: 18,
                              color: t.textSecondary,
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        Divider(
          height: .5,
          thickness: .5,
          indent: 16,
          endIndent: 16,
          color: t.border,
        ),
        InkWell(
          key: const ValueKey('settings-space-row'),
          onTap: onSpace,
          child: Container(
            constraints: const BoxConstraints(minHeight: 52),
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Row(
              children: [
                Container(
                  width: 28,
                  height: 28,
                  decoration: BoxDecoration(
                    color: t.surfaceSoft,
                    borderRadius: BorderRadius.circular(9),
                  ),
                  child: Icon(
                    Icons.dns_outlined,
                    size: 16,
                    color: t.textPrimary,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    workspaceName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: t.textPrimary,
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                status,
                Icon(Icons.chevron_right_rounded, size: 18, color: t.textMuted),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
