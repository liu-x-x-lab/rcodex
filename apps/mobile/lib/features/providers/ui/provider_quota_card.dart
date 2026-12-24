import 'dart:async';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/provider_quota_summary.dart';
import '../../../models/provider_usage.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/account_cooldown_controls.dart';
import '../../../widgets/account_tier_badge.dart';
import '../../../widgets/provider_icon.dart';

import '../../../widgets/provider_quota_controller.dart';
export '../../../widgets/provider_quota_controller.dart';
import '../state/provider_quota_actions.dart';
export '../state/provider_quota_actions.dart' show filterVisibleQuotaItems;
part 'provider_quota_meter.dart';

// 计费方式、版本和占位文案不属于会员等级。无效的首选值不能遮住有效的备选档位。
final _notTier = RegExp(
  r'^(unknown|none|n/a|unset|api|payg|codex|agy|balance|余额|未就绪|v?\d+\.\d+(?:\.\d+)?(?:[-+].*)?)$',
  caseSensitive: false,
);

AccountTier? _quotaTier(ProviderQuotaSummaryItem item) {
  if (item.kind != 'rate-limits' && item.kind != 'antigravity') return null;
  for (final value in [
    if (item.kind == 'antigravity') item.antigravity?.tierName,
    item.planType,
  ]) {
    final plan = value?.trim() ?? '';
    if (plan.isNotEmpty && !_notTier.hasMatch(plan)) {
      return resolveAccountTier(plan);
    }
  }
  return null;
}

class ProviderQuotaCard extends StatefulWidget {
  const ProviderQuotaCard({
    super.key,
    required this.item,
    this.controller,
    this.compact = false,
    this.config,
    this.gatewayApi = const GatewayApi(),
    this.onCooldownCleared,
  });

  final ProviderQuotaSummaryItem item;
  final ProviderQuotaSummaryController? controller;
  final bool compact;
  final AuthConfig? config;
  final GatewayApi gatewayApi;
  final VoidCallback? onCooldownCleared;

  @override
  State<ProviderQuotaCard> createState() => _ProviderQuotaCardState();
}

class _ProviderQuotaCardState extends State<ProviderQuotaCard> {
  String? _clearingScopeKey;
  String? _clearError;

  Future<void> _handleClearCooldown(String scopeKey) async {
    final config = widget.config;
    if (config == null || _clearingScopeKey != null) return;
    setState(() {
      _clearingScopeKey = scopeKey;
      _clearError = null;
    });
    try {
      await clearProviderCooldown(
        widget.gatewayApi,
        config,
        widget.item,
        scopeKey,
      );
      if (!mounted) return;
      widget.onCooldownCleared?.call();
    } catch (err) {
      if (mounted) {
        setState(() {
          _clearError = err.toString().replaceFirst('Exception: ', '').trim();
        });
      }
    } finally {
      if (mounted) {
        setState(() => _clearingScopeKey = null);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final item = widget.item;
    final compact = widget.compact;
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final activeCooldowns = item.resolveActiveCooldowns();
    final tier = _quotaTier(item);
    final glow = item.isActive == true && tier?.level == AccountTierLevel.ultra;
    final plan = item.planType?.trim().toUpperCase();
    final version = item.antigravity?.version;
    final badgeText = switch (item.kind) {
      'rate-limits' => plan == 'API' || plan == 'PAYG' ? plan! : 'Codex',
      'balance' => context.tr('余额'),
      'antigravity' => version == null ? 'agy' : 'v$version',
      _ => context.tr('未就绪'),
    };
    final accountSubtitle = switch (item.kind) {
      'rate-limits' => [
        if (item.accountLabel != null) item.accountLabel!,
        if (item.accountLabel == null &&
            item.email == null &&
            item.accountId != null)
          item.accountId!,
        if (item.email != null && item.email != item.accountLabel) item.email!,
      ].join(' · '),
      'antigravity' => [
        ?(item.accountLabel ?? item.antigravity?.accountLabel),
        if (tier != null && version != null) 'v$version',
      ].join(' · '),
      _ => null,
    };
    final checkedAgo = _formatCheckedAgo(item.checkedAt);
    final brandKey = switch (item.providerType) {
      'codex' => 'openai',
      'antigravity' => 'antigravity',
      _ => item.providerType,
    };

    final content = Padding(
      padding: EdgeInsets.all(compact ? 10 : 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              ProviderBrandMark(brandKey: brandKey, size: compact ? 15 : 18),
              SizedBox(width: compact ? 6 : 8),
              Expanded(
                child: Text(
                  item.providerName.isNotEmpty
                      ? item.providerName
                      : item.providerId,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: (compact ? textTheme.bodySmall : textTheme.titleSmall)
                      ?.copyWith(
                        fontWeight: FontWeight.w700,
                        color: tokens.textPrimary,
                      ),
                ),
              ),
              SizedBox(width: compact ? 6 : 8),
              if (tier != null)
                AccountTierBadge(
                  tier: tier,
                  compact: compact,
                  accountId: item.itemKey,
                )
              else
                Container(
                  constraints: BoxConstraints(maxWidth: compact ? 96 : 116),
                  padding: EdgeInsets.symmetric(
                    horizontal: compact ? 6 : 8,
                    vertical: compact ? 1.5 : 2,
                  ),
                  decoration: BoxDecoration(
                    color: tokens.surface,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    badgeText,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: textTheme.labelSmall?.copyWith(
                      fontSize: compact ? 10.5 : 11,
                      color: tokens.textSecondary,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              QuotaAccountButton(widget.controller, item),
            ],
          ),
          if ((accountSubtitle != null && accountSubtitle.isNotEmpty) ||
              item.isActive == true) ...[
            SizedBox(height: compact ? 3 : 4),
            Row(
              children: [
                Expanded(
                  child: Text(
                    (accountSubtitle != null && accountSubtitle.isNotEmpty)
                        ? accountSubtitle
                        : context.tr('默认账号'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style:
                        (compact ? textTheme.labelSmall : textTheme.bodySmall)
                            ?.copyWith(color: tokens.textMuted),
                  ),
                ),
                if (item.isActive == true) ...[
                  const SizedBox(width: 6),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.check_rounded,
                        size: compact ? 12 : 13,
                        color: tokens.success,
                      ),
                      const SizedBox(width: 2),
                      Text(
                        context.tr('当前生效'),
                        style: textTheme.labelSmall?.copyWith(
                          fontSize: compact ? 10.5 : 11,
                          fontWeight: FontWeight.w600,
                          color: tokens.success,
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ],
          if (activeCooldowns.isNotEmpty) ...[
            SizedBox(height: compact ? 6 : 8),
            AccountCooldownBadgeList(
              cooldowns: activeCooldowns,
              clearingScopeKey: _clearingScopeKey,
              disabled: widget.config == null,
              compact: true,
              onClearCooldown: (scopeKey) =>
                  unawaited(_handleClearCooldown(scopeKey)),
            ),
            if (_clearError != null && _clearError!.isNotEmpty) ...[
              const SizedBox(height: 4),
              Text(
                _clearError!,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: textTheme.labelSmall?.copyWith(
                  fontSize: 10.5,
                  color: tokens.danger,
                ),
              ),
            ],
          ],
          SizedBox(height: compact ? 8 : 10),
          _buildContent(context),
          if (checkedAgo.isNotEmpty || item.refreshing || item.stale) ...[
            SizedBox(height: compact ? 6 : 8),
            Row(
              children: [
                Expanded(
                  child: Text(
                    checkedAgo.isNotEmpty
                        ? '${context.tr('更新于')} $checkedAgo'
                        : item.stale
                        ? context.tr('缓存快照')
                        : context.tr('正在同步额度'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: textTheme.labelSmall?.copyWith(
                      fontSize: compact ? 10 : 10.5,
                      color: tokens.textMuted,
                    ),
                  ),
                ),
                if (item.refreshing)
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SizedBox(
                        width: 10,
                        height: 10,
                        child: CircularProgressIndicator(
                          strokeWidth: 1.6,
                          color: tokens.textMuted,
                        ),
                      ),
                      const SizedBox(width: 4),
                      Text(
                        context.tr('刷新中'),
                        style: textTheme.labelSmall?.copyWith(
                          fontSize: compact ? 10 : 10.5,
                          color: tokens.textMuted,
                        ),
                      ),
                    ],
                  )
                else if (item.stale)
                  Text(
                    context.tr('待刷新'),
                    style: textTheme.labelSmall?.copyWith(
                      fontSize: compact ? 10 : 10.5,
                      color: tokens.textMuted,
                    ),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
    return Container(
      clipBehavior: glow ? Clip.antiAlias : Clip.none,
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(compact ? 10 : 14),
      ),
      child: glow
          ? Stack(
              children: [
                const Positioned(
                  top: 0,
                  left: 0,
                  right: 0,
                  height: 24,
                  child: AccountTierGlow(),
                ),
                content,
              ],
            )
          : content,
    );
  }
}
