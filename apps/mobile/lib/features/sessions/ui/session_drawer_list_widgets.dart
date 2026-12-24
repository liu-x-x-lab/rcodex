import 'dart:async';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../models/workspace_session_group.dart';
import '../../../models/remote_session.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_layout_tokens.dart';
import '../../../widgets/hidden_session_management_controls.dart';
import '../../../widgets/workspace_path_text.dart';

Widget workspaceGroupHeader(
  BuildContext context, {
  required WorkspaceSessionGroup group,
  required bool collapsed,
  required VoidCallback toggle,
  required VoidCallback create,
}) {
  final tokens = context.appThemeTokens;

  final activeColor = group.priority >= 3
      ? tokens.warning
      : group.priority >= 2
      ? tokens.primary
      : group.priority >= 1
      ? tokens.success
      : tokens.textMuted;

  return Row(
    children: [
      Expanded(
        child: Tooltip(
          message: context.tr(collapsed ? '展开目录' : '收起目录'),
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              borderRadius: BorderRadius.circular(12),
              onTap: toggle,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 6, 6, 6),
                child: Row(
                  children: [
                    AnimatedRotation(
                      turns: collapsed ? -0.25 : 0,
                      duration: AppMotion.resolve(context, AppMotion.standard),
                      curve: AppMotion.stateCurve,
                      child: Icon(
                        Icons.keyboard_arrow_down_rounded,
                        size: 20,
                        color: tokens.textMuted,
                      ),
                    ),
                    const SizedBox(width: 2),
                    if (group.isAssistantGroup)
                      Icon(
                        Icons.chat_bubble_outline_rounded,
                        size: 17,
                        color: activeColor,
                      )
                    else
                      Container(
                        width: 8,
                        height: 8,
                        decoration: BoxDecoration(
                          color: activeColor,
                          borderRadius: BorderRadius.circular(999),
                        ),
                      ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            group.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.titleSmall
                                ?.copyWith(fontWeight: FontWeight.w600),
                          ),
                          if (group.workspacePath.isNotEmpty)
                            WorkspacePathText(
                              path: group.workspacePath,
                              style: Theme.of(context).textTheme.bodySmall
                                  ?.copyWith(color: tokens.textMuted),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      '${group.count}',
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        fontSize: 11.5,
                        color: tokens.textMuted,
                        fontWeight: FontWeight.w600,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
      if (!group.isAssistantGroup) ...[
        const SizedBox(width: 2),
        SizedBox(
          width: 32,
          height: 40,
          child: OverflowBox(
            maxWidth: 40,
            maxHeight: 40,
            child: IconButton(
              tooltip: context.tr('在此目录新建'),
              constraints: const BoxConstraints.tightFor(width: 40, height: 40),
              padding: EdgeInsets.zero,
              onPressed: create,
              icon: Icon(
                Icons.add_rounded,
                size: 19,
                color: tokens.textSecondary,
              ),
            ),
          ),
        ),
      ],
    ],
  );
}

Widget hiddenDrawerSessionTile(
  BuildContext context, {
  required RemoteSessionModel session,
  required bool canSelect,
  required bool selected,
  required bool managing,
  required bool deleting,
  required bool mutating,
  required bool branching,
  required ValueChanged<RemoteSessionModel> toggle,
  required ValueChanged<RemoteSessionModel> enter,
  required Future<void> Function(BuildContext, RemoteSessionModel) menu,
}) {
  final tokens = context.appThemeTokens;

  return Padding(
    padding: const EdgeInsets.only(bottom: 4),
    child: Material(
      color: selected
          ? tokens.primarySoft.withValues(alpha: 0.58)
          : Colors.transparent,
      borderRadius: AppLayoutTokens.panelRadius,
      child: Builder(
        builder: (anchor) => ListTile(
          key: ValueKey('hidden-session-drawer-session-${session.id}'),
          dense: true,
          minTileHeight: 48,
          minLeadingWidth: 22,
          horizontalTitleGap: 8,
          shape: const RoundedRectangleBorder(
            borderRadius: AppLayoutTokens.panelRadius,
          ),
          contentPadding: const EdgeInsets.symmetric(
            horizontal: 12,
            vertical: 6,
          ),
          onTap: managing ? () => toggle(session) : null,
          // 隐藏区同样长按打开菜单；进入管理模式后继续沿用原有多选流程。
          onLongPress: mutating || deleting || branching
              ? null
              : managing
              ? (canSelect ? () => enter(session) : null)
              : () => unawaited(menu(anchor, session)),
          leading: managing
              ? HiddenSessionSelectionIndicator(
                  selected: selected,
                  enabled: canSelect && !deleting,
                )
              : Icon(
                  Icons.visibility_off_outlined,
                  size: 20,
                  color: tokens.textMuted,
                ),
          title: Text(
            session.displayTitle,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(
              context,
            ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w500),
          ),
        ),
      ),
    ),
  );
}
