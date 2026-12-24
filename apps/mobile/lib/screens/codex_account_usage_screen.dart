import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../l10n/domains/bot_memory_text.dart';
import '../l10n/domains/session_text.dart';
import '../models/auth_config.dart';
import '../models/codex_account_usage.dart';
import '../models/provider_usage.dart';
import '../widgets/settings_ui.dart';
import '../widgets/settings_surface.dart';
import '../widgets/token_usage_drawer_summary.dart';
import '../features/providers/state/codex_account_usage_controller.dart';
part '../features/providers/ui/codex_account_usage_cards.dart';
part '../features/providers/ui/codex_usage_labels.dart';

class CodexAccountUsageScreen extends StatefulWidget {
  const CodexAccountUsageScreen({
    super.key,
    required this.config,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final GatewayApi gatewayApi;

  @override
  State<CodexAccountUsageScreen> createState() =>
      _CodexAccountUsageScreenState();
}

class _CodexAccountUsageScreenState extends State<CodexAccountUsageScreen> {
  late CodexAccountUsageController _c;
  void _bind() {
    _c = CodexAccountUsageController(
      config: widget.config,
      gatewayApi: widget.gatewayApi,
    );
    _c.load();
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(covariant CodexAccountUsageScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.config != widget.config ||
        oldWidget.gatewayApi != widget.gatewayApi) {
      _c.dispose();
      _bind();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      ListenableBuilder(listenable: _c, builder: _content);
  Widget _content(BuildContext context, Widget? child) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('Codex 账号与 Provider 额度')),
        actions: [
          IconButton(
            tooltip: context.tr('刷新'),
            onPressed: _c.loading
                ? null
                : () => unawaited(_c.load(refresh: true)),
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: _c.loading && _c.usage == null && _c.providerUsage == null
          ? const SettingsLoadingState()
          : _c.usage == null && _c.providerUsage == null
          ? SettingsErrorState(
              title: context.tr('无法读取账号额度'),
              message: _combinedError,
              onRetry: () => unawaited(_c.load(refresh: true)),
            )
          : _buildContent(),
    );
  }

  String? get _combinedError {
    final messages = {_c.accountError, _c.providerError}.whereType<String>();
    return messages.isEmpty ? null : messages.join('\n');
  }

  Widget _buildContent() {
    final usage = _c.usage;
    final providerUsage = _c.providerUsage;
    final hasCodexUsage = usage?.supported == true;
    final hasProviderUsage = providerUsage?.supported == true;
    return SettingsPageBody(
      onRefresh: () => _c.load(refresh: true),
      children: [
        if (_combinedError != null) ...[
          SettingsNotice(
            message: _combinedError!,
            tone: SettingsNoticeTone.warning,
          ),
          const SettingsSectionGap(),
        ],
        if (hasProviderUsage) ...[
          SettingsSectionLabel(context.tr('Provider 可用额度')),
          _ProviderUsagePanel(usage: providerUsage!),
          if (hasCodexUsage) const SettingsSectionGap(),
        ],
        if (hasCodexUsage) ...[
          SettingsSectionLabel(context.tr('Codex 账号')),
          SettingsPanel(
            children: [
              SettingsInfoRow(
                icon: Icons.account_circle_outlined,
                title: context.tr('认证方式'),
                value: _accountTypeLabel(context, usage!.accountType),
              ),
              if (usage.planType != null) ...[
                const SettingsItemGap(),
                SettingsInfoRow(
                  icon: Icons.workspace_premium_outlined,
                  title: context.tr('套餐'),
                  value: _planLabel(usage.planType!),
                ),
              ],
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.schedule_rounded,
                title: context.tr('更新时间'),
                value: _formatDateTime(usage.fetchedAt),
              ),
            ],
          ),
          const SettingsSectionGap(),
        ],
        if (!hasCodexUsage && !hasProviderUsage)
          SettingsNotice(
            title: context.tr('当前认证方式不提供额度信息'),
            message: usage?.requiresOpenaiAuth == true
                ? context.tr('请在 Codex 中完成 ChatGPT 登录后再刷新。')
                : context.tr('当前 Provider 暂不支持额度查询。'),
            tone: SettingsNoticeTone.warning,
            icon: Icons.data_usage_outlined,
          )
        else if (hasCodexUsage) ...[
          SettingsSectionLabel(context.tr('额度窗口')),
          if (usage!.rateLimits.isEmpty)
            SettingsNotice(
              message: context.tr('当前账号没有返回可展示的额度窗口。'),
              icon: Icons.data_usage_outlined,
            )
          else
            ..._buildRateLimits(usage.rateLimits),
          if (usage.resetCreditsAvailable != null) ...[
            const SettingsSectionGap(),
            SettingsPanel(
              children: [
                SettingsInfoRow(
                  icon: Icons.restart_alt_rounded,
                  title: context.tr('额度重置次数'),
                  value: '${usage.resetCreditsAvailable}',
                ),
              ],
            ),
          ],
          if (!usage.summary.isEmpty) ...[
            const SettingsSectionGap(),
            SettingsSectionLabel(context.tr('使用摘要')),
            _UsageSummaryPanel(summary: usage.summary),
          ],
        ],
      ],
    );
  }

  List<Widget> _buildRateLimits(List<CodexRateLimitModel> rateLimits) {
    final widgets = <Widget>[];
    for (var index = 0; index < rateLimits.length; index += 1) {
      final limit = rateLimits[index];
      if (index > 0) widgets.add(const SettingsSectionGap());
      widgets.add(_RateLimitPanel(limit: limit, now: DateTime.now()));
    }
    return widgets;
  }
}
