import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/agent_provider_config.dart';
import '../models/antigravity_account.dart';
import '../models/provider_presets.dart';
import '../models/provider_quota_summary.dart';
import '../models/runtime_settings.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';
import 'provider_icon.dart';
import '../features/providers/state/provider_draft_helpers.dart' show agentProviderTypeLabel;
export '../features/providers/state/provider_draft_helpers.dart' show agentProviderTypeLabel;
import '../models/account_cooldown.dart';

class AgentProviderCard extends StatelessWidget {
  const AgentProviderCard({
    super.key,
    required this.provider,
    required this.onTap,

    this.codexQuotas = const [],
    this.quotaFailed = false,
    this.antigravitySummary,
    this.runtimeSummary,
    this.onOpenRuntime,
  });

  final AgentProviderConfigModel provider;
  final VoidCallback onTap;
  final List<ProviderQuotaSummaryItem> codexQuotas;
  final bool quotaFailed;

  final AntigravityAccountState? antigravitySummary;
  final ManagedRuntimeStatusModel? runtimeSummary;
  final VoidCallback? onOpenRuntime;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final matchedPreset = matchPresetForProvider(provider);
    final agySummaryText = _buildAntigravitySummaryText();
    final runtimeHint = _buildRuntimeHint(colors);

    final current = codexQuotas.where((q) => q.isActive == true).firstOrNull;
    final account =
        current?.accountLabel ?? current?.email ?? current?.accountId;
    final cooldown = current?.resolveActiveCooldowns().firstOrNull;
    final tokens = context.appThemeTokens;
    return Material(
      color: tokens.surface,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        key: ValueKey('agent-provider-card-${provider.id}'),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          child: Row(
            children: [
              Container(
                width: 36,
                height: 36,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: tokens.surfaceSoft,
                  borderRadius: AppSettingsStyle.controlRadius,
                ),
                child: matchedPreset != null
                    ? ProviderIcon(
                        providerKey: matchedPreset.brandKey,
                        size: 20,
                      )
                    : Icon(
                        agentProviderTypeIcon(provider.type),
                        color: tokens.textPrimary,
                        size: 20,
                      ),
              ),
              const SizedBox(width: 11),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            provider.displayName,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.titleSmall
                                ?.copyWith(fontWeight: FontWeight.w600),
                          ),
                        ),
                        const SizedBox(width: 8),
                        _ProviderStatusBadge(enabled: provider.enabled),
                      ],
                    ),
                    const SizedBox(height: 4),
                    if (agySummaryText == null)
                      Text(
                        codexQuotas.isNotEmpty
                            ? '${agentProviderTypeLabel(provider.type)} · ${codexQuotas.length} ${context.tr('账号')}${account == null ? "" : " · $account"}'
                            : !provider.type.supportsModels
                            ? agentProviderTypeLabel(provider.type)
                            : '${agentProviderTypeLabel(provider.type)} · ${AppText.current('模型')} ${provider.models.length}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12.5,
                          color: tokens.textSecondary,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    if (provider.enabled &&
                        provider.type == AgentProviderType.codex) ...[
                      if (cooldown != null)
                        Text(
                          cooldown.formatRecoveryLabel(context),
                          style: TextStyle(
                            color: tokens.warning,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                      if (quotaFailed ||
                          codexQuotas.any((item) => item.error != null))
                        Text(
                          context.tr(
                            codexQuotas.any((q) => q.windows.isNotEmpty)
                                ? '刷新失败，当前显示上次读取的数据。'
                                : '无法读取账号额度',
                          ),
                          style: TextStyle(color: tokens.danger),
                        ),
                    ],
                    if (agySummaryText != null) ...[
                      const SizedBox(height: 3),
                      Text(
                        agySummaryText,
                        key: ValueKey(
                          'provider-card-agy-summary-${provider.id}',
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: antigravitySummary?.loggedIn == true
                              ? colors.primary
                              : colors.onSurfaceVariant,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                    if (runtimeHint != null && runtimeHint.highlight) ...[
                      const SizedBox(height: 3),
                      InkWell(
                        onTap: onOpenRuntime,
                        borderRadius: BorderRadius.circular(4),
                        child: Text(
                          runtimeHint.text,
                          key: ValueKey(
                            'provider-card-runtime-summary-${provider.id}',
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: runtimeHint.color,
                                fontWeight: runtimeHint.highlight
                                    ? FontWeight.w600
                                    : FontWeight.normal,
                              ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 6),
              Icon(
                Icons.chevron_right_rounded,
                size: 16,
                color: tokens.textMuted,
              ),
            ],
          ),
        ),
      ),
    );
  }

  String? _buildAntigravitySummaryText() {
    if (provider.type != AgentProviderType.antigravity) return null;
    final state = antigravitySummary;
    if (state == null) return null;
    if (!state.installed) {
      return AppText.current('尚未安装 Antigravity CLI');
    }
    final accounts = state.accounts;
    final active = state.activeAccount;
    if (accounts.isNotEmpty) {
      final activeLabel = active?.effectiveLabel ?? '';
      final tier = active?.tierName?.trim().isNotEmpty == true
          ? active!.tierName!.trim()
          : state.tierName?.trim() ?? '';
      final parts = <String>[
        if (activeLabel.isNotEmpty) '${AppText.current('当前账号')}: $activeLabel',
        if (tier.isNotEmpty) tier,
        '${state.loggedInCount}/${accounts.length} ${AppText.current('已登录')}',
      ];
      return parts.join(' · ');
    }
    if (!state.loggedIn) {
      return AppText.current('未登录 Google 账号');
    }
    final parts = <String>[
      if (state.accountLabel?.trim().isNotEmpty == true)
        state.accountLabel!.trim()
      else
        AppText.current('已登录'),
      if (state.tierName?.trim().isNotEmpty == true) state.tierName!.trim(),
    ];
    return parts.join(' · ');
  }

  _RuntimeHint? _buildRuntimeHint(ColorScheme colors) {
    final runtime = runtimeSummary;
    if (runtime == null) return null;
    if (!runtime.installed) {
      return _RuntimeHint(
        text: AppText.current('CLI 未安装 · 点击管理安装'),
        color: colors.error,
        highlight: true,
      );
    }
    if (runtime.hasAvailableUpdate) {
      return _RuntimeHint(
        text:
            'CLI v${runtime.version ?? ''} · ${AppText.current('可升级至')} v${runtime.latestVersion}',
        color: colors.tertiary,
        highlight: true,
      );
    }
    final version = runtime.version?.trim() ?? '';
    if (version.isEmpty) return null;
    return _RuntimeHint(
      text: 'CLI v$version',
      color: colors.onSurfaceVariant,
      highlight: false,
    );
  }
}

class _RuntimeHint {
  const _RuntimeHint({
    required this.text,
    required this.color,
    required this.highlight,
  });

  final String text;
  final Color color;
  final bool highlight;
}

class _ProviderStatusBadge extends StatelessWidget {
  const _ProviderStatusBadge({required this.enabled});

  final bool enabled;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: AppText.current(enabled ? '已启用' : '已停用'),
      child: CircleAvatar(
        radius: 3,
        backgroundColor: enabled
            ? context.appThemeTokens.success
            : context.appThemeTokens.textMuted,
      ),
    );
  }
}

IconData agentProviderTypeIcon(AgentProviderType type) {
  return switch (type) {
    AgentProviderType.codex => Icons.auto_awesome_rounded,
    AgentProviderType.openAiCompatible => Icons.api_rounded,
    AgentProviderType.claudeCode => Icons.code_rounded,
    AgentProviderType.piAgent => Icons.psychology_alt_rounded,
    AgentProviderType.deepSeekHarness => Icons.account_tree_rounded,
    AgentProviderType.antigravity => Icons.terminal_rounded,
    AgentProviderType.devecoCode => Icons.terminal_rounded,
  };
}
