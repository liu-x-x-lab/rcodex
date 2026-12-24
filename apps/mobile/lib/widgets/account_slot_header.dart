import 'package:flutter/material.dart';
import '../theme/app_theme_tokens.dart';
import '../l10n/app_text.dart';
import 'account_tier_badge.dart';

class AccountSlotHeader extends StatelessWidget {
  const AccountSlotHeader({
    super.key,
    required this.id,
    required this.name,
    required this.plan,
    required this.active,
    required this.loggedIn,
    required this.isDefault,
    required this.cooling,
    required this.switchKey,
    required this.switching,
    required this.onSwitch,
    this.more,
    this.login,
  });
  final Widget? more, login;
  final String id, name;
  final String? plan;
  final bool active, loggedIn, isDefault, cooling, switching;
  final Key switchKey;
  final VoidCallback? onSwitch;
  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final tier = resolveAccountTier(plan);
    final current = active && loggedIn;
    final status = !loggedIn
        ? '未登录'
        : active
        ? '当前生效'
        : isDefault
        ? '默认'
        : '';
    return Stack(
      clipBehavior: Clip.none,
      children: [
        if (current && tier?.level == AccountTierLevel.ultra)
          const Positioned(
            top: -12,
            left: -8,
            right: -8,
            height: 24,
            child: AccountTierGlow(),
          ),
        Column(
          children: [
            Row(
              children: [
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: cooling
                        ? tokens.warning
                        : current
                        ? tokens.success
                        : tokens.textMuted.withValues(alpha: .45),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Tooltip(
                    message: name,
                    child: Text(
                      name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: tokens.textPrimary,
                      ),
                    ),
                  ),
                ),
                if (tier != null) ...[
                  const SizedBox(width: 10),
                  AccountTierBadge(tier: tier, accountId: id),
                ],
              ],
            ),
            const SizedBox(height: 4),
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 32),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      status.isEmpty ? '' : AppText.current(status),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: current ? tokens.success : tokens.textMuted,
                      ),
                    ),
                  ),
                  if (!active && loggedIn)
                    SizedBox(
                      height: 44,
                      child: TextButton(
                        key: switchKey,
                        onPressed: onSwitch,
                        style: TextButton.styleFrom(
                          minimumSize: const Size(44, 30),
                          fixedSize: const Size.fromHeight(30),
                          tapTargetSize: MaterialTapTargetSize.padded,
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                          backgroundColor: tokens.surfaceSoft,
                          foregroundColor: tokens.textPrimary,
                          shape: const StadiumBorder(),
                        ),
                        child: switching
                            ? const SizedBox.square(
                                dimension: 14,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : Text(
                                AppText.current('设为当前'),
                                textScaler: MediaQuery.textScalerOf(
                                  context,
                                ).clamp(maxScaleFactor: 1.1),
                                style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                      ),
                    ),
                  if (!loggedIn) ?login,
                  if (more != null) ...[const SizedBox(width: 6), more!],
                ],
              ),
            ),
          ],
        ),
      ],
    );
  }
}
