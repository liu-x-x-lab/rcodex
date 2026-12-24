import 'package:flutter/material.dart';
import '../theme/app_theme_tokens.dart';

import '../l10n/app_text.dart';
import '../models/agent_provider_config.dart';
import '../models/provider_presets.dart';
import '../theme/app_settings_style.dart';
import 'provider_icon.dart';

/// 推荐模型源 / 中转站预设卡片（对齐 Console `PresetProviderCard`）。
class ProviderPresetCard extends StatelessWidget {
  const ProviderPresetCard({
    super.key,
    required this.preset,
    required this.connectedProviders,
    required this.onQuickEnable,
    required this.onManageProvider,
  });

  final ProviderPreset preset;
  final List<AgentProviderConfigModel> connectedProviders;
  final VoidCallback onQuickEnable;
  final ValueChanged<AgentProviderConfigModel> onManageProvider;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final connected = connectedProviders.isNotEmpty;
    return Material(
      key: ValueKey('provider-preset-card-${preset.id}'),
      color: tokens.surface,
      borderRadius: AppSettingsStyle.panelRadius,
      child: InkWell(
        borderRadius: AppSettingsStyle.panelRadius,
        onTap: connected
            ? () => onManageProvider(connectedProviders.first)
            : onQuickEnable,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          child: Row(
            children: [
              ProviderIcon(providerKey: preset.brandKey, size: 22),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      preset.name,
                      style: Theme.of(context).textTheme.titleSmall,
                    ),
                    if (connected)
                      Row(
                        children: [
                          CircleAvatar(
                            radius: 3,
                            backgroundColor: tokens.success,
                          ),
                          const SizedBox(width: 5),
                          Flexible(child: Text(AppText.current('已接入'))),
                        ],
                      )
                    else
                      Text(
                        preset.desc,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: tokens.textMuted,
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(width: 6),
              Container(
                key: ValueKey(
                  connected
                      ? 'preset-manage-${preset.id}'
                      : 'preset-quick-enable-${preset.id}',
                ),
                constraints: const BoxConstraints(minHeight: 32),
                padding: const EdgeInsets.symmetric(horizontal: 12),
                decoration: ShapeDecoration(
                  shape: const StadiumBorder(),
                  color: connected ? null : tokens.surfaceSoft,
                ),
                child: Center(
                  child: Text(
                    AppText.current(connected ? '管理' : '接入'),
                    style: TextStyle(
                      color: connected ? tokens.textMuted : tokens.textPrimary,
                    ),
                  ),
                ),
              ),
              if (connected)
                Icon(Icons.chevron_right, size: 16, color: tokens.textMuted),
            ],
          ),
        ),
      ),
    );
  }
}
