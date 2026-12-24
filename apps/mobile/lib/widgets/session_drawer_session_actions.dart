import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/remote_session.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_theme_tokens.dart';
import 'app_anchored_menu.dart';

Future<String?> showSessionDrawerActions({
  required BuildContext context,
  required RemoteSessionModel session,
  bool canManageHidden = false,
  bool canBranch = false,
}) => showAppAnchoredMenu<String>(
  context: context,
  gap: 6,
  maxWidth: double.infinity, // 与抽屉会话行保持等宽。
  menuKey: const ValueKey('session-drawer-actions-menu'),
  builder: (_) => SessionDrawerSessionActions(
    session: session,
    canManageHidden: canManageHidden,
    canBranch: canBranch,
  ),
);

class SessionDrawerSessionActions extends StatelessWidget {
  const SessionDrawerSessionActions({
    super.key,
    required this.session,
    this.canManageHidden = false,
    this.canBranch = false,
  });

  final RemoteSessionModel session;
  final bool canManageHidden;
  final bool canBranch;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    // 标题和最多六项操作共同滚动，短屏和大字号下仍可到达末项。
    return SingleChildScrollView(
      padding: const EdgeInsets.all(8),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
            child: Text(
              session.displayTitle,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(
                context,
              ).textTheme.labelMedium?.copyWith(color: tokens.textMuted),
            ),
          ),
          if (session.isHidden) ...[
            const _ActionRow(
              action: 'unhide',
              title: '恢复到主列表',
              icon: Icons.visibility_outlined,
            ),
            if (canManageHidden)
              const _ActionRow(
                action: 'manage',
                title: '管理',
                icon: Icons.checklist_rounded,
              ),
            const _ActionRow(
              action: 'delete',
              title: '彻底删除',
              icon: Icons.delete_outline_rounded,
              destructive: true,
            ),
          ] else ...[
            _ActionRow(
              action: session.isPinned ? 'unpin' : 'pin',
              title: session.isPinned ? '取消置顶' : '置顶',
              icon: session.isPinned
                  ? Icons.push_pin_outlined
                  : Icons.push_pin_rounded,
            ),
            const _ActionRow(
              action: 'rename',
              title: '重命名',
              icon: Icons.edit_outlined,
            ),
            if (canBranch)
              const _ActionRow(
                action: 'branch',
                title: '分支到新聊天',
                icon: Icons.call_split_rounded,
              ),
            const _ActionRow(
              action: 'copy',
              title: '复制任务描述',
              icon: Icons.copy_rounded,
            ),
            const _ActionRow(
              action: 'restart',
              title: '重新发起',
              icon: Icons.replay_rounded,
            ),
            const SizedBox(height: 12),
            const _ActionRow(
              action: 'hide',
              title: '隐藏任务',
              icon: Icons.visibility_off_outlined,
            ),
          ],
        ],
      ),
    );
  }
}

class _ActionRow extends StatelessWidget {
  const _ActionRow({
    required this.action,
    required this.title,
    required this.icon,
    this.destructive = false,
  });

  final String action;
  final String title;
  final IconData icon;
  final bool destructive;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final foreground = destructive ? tokens.danger : tokens.textPrimary;
    return InkWell(
      key: ValueKey('session-drawer-action-$action'),
      borderRadius: AppLayoutTokens.panelRadius,
      onTap: () => Navigator.of(context).pop(action),
      child: ConstrainedBox(
        constraints: const BoxConstraints(
          minHeight: AppFloatingStyle.controlHeight,
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          child: Row(
            children: [
              Icon(
                icon,
                size: 18,
                color: destructive ? tokens.danger : tokens.textMuted,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  context.tr(title),
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: foreground,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
