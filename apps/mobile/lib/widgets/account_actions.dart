import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import '../theme/app_theme_tokens.dart';
import 'app_anchored_menu.dart';

enum AccountAction { edit, login, refresh, remove, logout }

class AccountActions extends StatelessWidget {
  const AccountActions({
    super.key,
    required this.prefix,
    required this.loggedIn,
    required this.logoutOnly,
    required this.enabled,
    required this.onAction,
    this.canRefresh = true,
  });
  final String prefix;
  final bool loggedIn, logoutOnly, enabled, canRefresh;
  final ValueChanged<AccountAction> onAction;
  Future<void> _open(BuildContext context) async {
    final chosen = await showAppAnchoredMenu<AccountAction>(
      context: context,
      gap: 6,
      menuKey: ValueKey('$prefix-menu'),
      minWidth: 196,
      builder: (ctx) {
        final tokens = ctx.appThemeTokens;
        Widget item(
          AccountAction action,
          String title,
          IconData icon, {
          bool danger = false,
        }) {
          final color = danger ? tokens.danger : tokens.textPrimary;
          return InkWell(
            key: ValueKey('$prefix-${action.name}'),
            onTap: () => Navigator.pop(ctx, action),
            child: Container(
              constraints: const BoxConstraints(minHeight: 44),
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Row(
                children: [
                  Icon(icon, size: 15, color: color),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      AppText.current(title),
                      style: TextStyle(
                        fontSize: 13.5,
                        fontWeight: FontWeight.w500,
                        color: color,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          );
        }

        return SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              item(AccountAction.edit, '编辑备注', Icons.edit_outlined),
              item(
                AccountAction.login,
                loggedIn ? '重新授权' : '登录账号',
                Icons.login_rounded,
              ),
              if (loggedIn && canRefresh)
                item(AccountAction.refresh, '刷新该账号额度', Icons.refresh_rounded),
              if (loggedIn || !logoutOnly) ...[
                Divider(
                  height: 1,
                  thickness: .5,
                  indent: 12,
                  endIndent: 12,
                  color: tokens.border,
                ),
                if (logoutOnly)
                  item(
                    AccountAction.logout,
                    '退出登录',
                    Icons.logout_rounded,
                    danger: true,
                  )
                else
                  item(
                    AccountAction.remove,
                    '移除账号',
                    Icons.delete_outline_rounded,
                    danger: true,
                  ),
              ],
            ],
          ),
        );
      },
    );
    // 菜单打开期间可能切换服务或刷新列表，只对仍在原位的同一账号执行操作。
    if (!context.mounted || chosen == null) return;
    final latest = context.widget as AccountActions;
    if (latest.prefix == prefix &&
        latest.enabled &&
        latest.loggedIn == loggedIn &&
        latest.logoutOnly == logoutOnly &&
        (chosen != AccountAction.refresh || latest.canRefresh)) {
      latest.onAction(chosen);
    }
  }

  @override
  Widget build(BuildContext context) => IconButton(
    key: ValueKey('$prefix-more'),
    tooltip: AppText.current('更多操作'),
    constraints: const BoxConstraints.tightFor(width: 44, height: 44),
    onPressed: enabled ? () => _open(context) : null,
    icon: const Icon(Icons.more_horiz_rounded, size: 20),
  );
}

class AccountToolbar extends StatelessWidget {
  const AccountToolbar({
    super.key,
    required this.prefix,
    required this.count,
    required this.total,
    required this.refreshing,
    required this.onRefresh,
    required this.onAdd,
  });
  final String prefix;
  final int count, total;
  final bool refreshing;
  final VoidCallback? onRefresh, onAdd;
  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final title = Text(
      "${AppText.current('账号')} · $count/$total ${AppText.current('已登录')}",
      style: TextStyle(
        color: tokens.textMuted,
        fontSize: 12,
        fontWeight: FontWeight.w500,
        fontFeatures: const [FontFeature.tabularFigures()],
      ),
    );
    final buttons = MediaQuery.withClampedTextScaling(
      maxScaleFactor: 1.1,
      child: Wrap(
        spacing: 6,
        children: [
          TextButton.icon(
            key: ValueKey(
              prefix == 'codex'
                  ? 'codex-account-refresh-quota-btn'
                  : 'antigravity-account-refresh-btn',
            ),
            onPressed: onRefresh,
            style: TextButton.styleFrom(
              minimumSize: const Size(44, 44),
              padding: const EdgeInsets.symmetric(horizontal: 5),
              foregroundColor: tokens.textSecondary,
            ),
            icon: refreshing
                ? const SizedBox.square(
                    dimension: 14,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.refresh_rounded, size: 14),
            label: Text(AppText.current('刷新')),
          ),
          TextButton.icon(
            key: ValueKey('$prefix-account-add-btn'),
            onPressed: onAdd,
            style: TextButton.styleFrom(
              minimumSize: const Size(44, 30),
              fixedSize: const Size.fromHeight(30),
              padding: const EdgeInsets.symmetric(horizontal: 11),
              tapTargetSize: MaterialTapTargetSize.padded,
              backgroundColor: tokens.surfaceSoft,
              foregroundColor: tokens.textPrimary,
              shape: const StadiumBorder(),
            ),
            icon: const Icon(Icons.add_rounded, size: 14),
            label: Text(AppText.current('添加')),
          ),
        ],
      ),
    );
    return Wrap(
      alignment: WrapAlignment.spaceBetween,
      crossAxisAlignment: WrapCrossAlignment.center,
      spacing: 6,
      children: [title, buttons],
    );
  }
}

class AccountNoteEditor extends StatelessWidget {
  const AccountNoteEditor({
    super.key,
    required this.prefix,
    required this.controller,
    required this.busy,
    required this.onSave,
    required this.onCancel,
  });
  final String prefix;
  final TextEditingController controller;
  final bool busy;
  final VoidCallback onSave, onCancel;
  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final input = TextField(
      key: ValueKey('$prefix-field'),
      controller: controller,
      enabled: !busy,
      autofocus: true,
      maxLength: 64,
      onSubmitted: (_) => onSave(),
      decoration: InputDecoration(
        hintText: AppText.current('输入账号备注'),
        isDense: true,
        filled: true,
        fillColor: tokens.surfaceSoft,
        counterText: '',
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: BorderSide.none,
        ),
      ),
    );
    final actions = Wrap(
      children: [
        TextButton(
          onPressed: busy ? null : onCancel,
          child: Text(AppText.current('取消')),
        ),
        FilledButton(
          key: ValueKey('$prefix-save'),
          onPressed: busy ? null : onSave,
          child: busy
              ? const SizedBox.square(
                  dimension: 14,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : Text(AppText.current('保存')),
        ),
      ],
    );
    return LayoutBuilder(
      builder: (ctx, box) =>
          box.maxWidth < 300 || MediaQuery.textScalerOf(ctx).scale(14) > 16
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [input, actions],
            )
          : Row(
              children: [
                Expanded(child: input),
                actions,
              ],
            ),
    );
  }
}

String accountRemovalMessage(String label) => AppText.isCurrentEnglish
    ? 'Clear local authorization for “$label”? Your cloud account data will not change.'
    : '仅清除「$label」的本机授权，不影响云端账号数据。';

class AccountLoginButton extends StatelessWidget {
  const AccountLoginButton({super.key, required this.onPressed});
  final VoidCallback? onPressed;
  @override
  Widget build(BuildContext context) => SizedBox(
    height: 44,
    child: FilledButton(
      style: FilledButton.styleFrom(
        minimumSize: const Size(44, 30),
        fixedSize: const Size.fromHeight(30),
        tapTargetSize: MaterialTapTargetSize.padded,
        padding: const EdgeInsets.symmetric(horizontal: 12),
      ),
      onPressed: onPressed,
      child: Text(
        AppText.current('登录'),
        textScaler: MediaQuery.textScalerOf(context).clamp(maxScaleFactor: 1.1),
        style: const TextStyle(fontSize: 12),
      ),
    ),
  );
}
