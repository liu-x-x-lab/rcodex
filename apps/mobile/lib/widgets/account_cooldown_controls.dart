import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/account_cooldown.dart';
import '../theme/app_theme_tokens.dart';

/// 极简单行开关「额度受限自动切号」（仅多账号已登录时显示，严禁堆砌冗余副标题）。
class AutoFailoverToggleRow extends StatelessWidget {
  const AutoFailoverToggleRow({
    super.key,
    required this.enabled,
    this.busy = false,
    this.disabled = false,
    required this.onChanged,
  });

  final bool enabled;
  final bool busy;
  final bool disabled;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        color: tokens.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: tokens.border.withValues(alpha: 0.75)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              context.tr('额度受限自动切号'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                fontWeight: FontWeight.w600,
                color: tokens.textPrimary,
              ),
            ),
          ),
          if (busy) ...[
            const SizedBox(width: 8),
            SizedBox(
              width: 14,
              height: 14,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: tokens.textMuted,
              ),
            ),
          ],
          const SizedBox(width: 6),
          Switch.adaptive(
            value: enabled,
            onChanged: (disabled || busy) ? null : onChanged,
          ),
        ],
      ),
    );
  }
}

/// 账号槽位与额度卡片共用的冷却倒计时条与「解除冷却」操作。
class AccountCooldownBadgeList extends StatelessWidget {
  const AccountCooldownBadgeList({
    super.key,
    required this.cooldowns,
    this.clearingScopeKey,
    this.disabled = false,
    this.compact = false,
    required this.onClearCooldown,
  });

  final List<AccountCooldownView> cooldowns;
  final String? clearingScopeKey;
  final bool disabled;
  final bool compact;
  final ValueChanged<String> onClearCooldown;

  @override
  Widget build(BuildContext context) {
    if (cooldowns.isEmpty) return const SizedBox.shrink();
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < cooldowns.length; i++)
          Padding(
            padding: EdgeInsets.only(top: i == 0 ? 0 : (compact ? 4 : 6)),
            child: _CooldownRow(
              cooldown: cooldowns[i],
              clearing:
                  clearingScopeKey == cooldowns[i].scopeKey ||
                  clearingScopeKey == '__any__',
              disabled: disabled,
              compact: compact,
              tokens: tokens,
              textTheme: textTheme,
              onClear: () => onClearCooldown(cooldowns[i].scopeKey),
            ),
          ),
      ],
    );
  }
}

class _CooldownRow extends StatelessWidget {
  const _CooldownRow({
    required this.cooldown,
    required this.clearing,
    required this.disabled,
    required this.compact,
    required this.tokens,
    required this.textTheme,
    required this.onClear,
  });

  final AccountCooldownView cooldown;
  final bool clearing;
  final bool disabled;
  final bool compact;
  final AppThemeTokens tokens;
  final TextTheme textTheme;
  final VoidCallback onClear;

  @override
  Widget build(BuildContext context) {
    final label = cooldown.formatRecoveryLabel(context);
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 8, 6, 8),
      decoration: BoxDecoration(
        color: Theme.of(context).brightness == Brightness.dark
            ? Color.alphaBlend(
                tokens.warning.withValues(alpha: 0.14),
                tokens.surface,
              )
            : tokens.warningSoft,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Icon(Icons.schedule_rounded, size: 15, color: tokens.warning),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              label,
              style: (compact ? textTheme.labelSmall : textTheme.bodySmall)
                  ?.copyWith(
                    fontSize: compact ? 11 : 12,
                    fontWeight: FontWeight.w600,
                    color: tokens.warning,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
            ),
          ),
          const SizedBox(width: 6),
          TextButton(
            style: TextButton.styleFrom(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
              minimumSize: const Size(44, 44),
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              foregroundColor: tokens.warning,
            ),
            onPressed: (disabled || clearing) ? null : onClear,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (clearing) ...[
                  SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(
                      strokeWidth: 1.6,
                      color: tokens.warning,
                    ),
                  ),
                  const SizedBox(width: 4),
                ],
                Text(
                  AppText.current('解除冷却'),
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
