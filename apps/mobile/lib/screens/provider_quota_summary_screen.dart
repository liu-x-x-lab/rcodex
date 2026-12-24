import '../features/providers/state/provider_quota_controller.dart'
    show GatewayApi;
import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/provider_quota_summary.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/provider_quota_card.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';

/// 设置页「模型额度」独立子页，复用统一额度控制器、过滤与卡片展示。
class ProviderQuotaSummaryScreen extends StatefulWidget {
  const ProviderQuotaSummaryScreen({
    super.key,
    required this.config,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final GatewayApi gatewayApi;

  @override
  State<ProviderQuotaSummaryScreen> createState() =>
      _ProviderQuotaSummaryScreenState();
}

class _ProviderQuotaSummaryScreenState
    extends State<ProviderQuotaSummaryScreen> {
  late ProviderQuotaSummaryController _controller =
      ProviderQuotaSummaryController(
        config: widget.config,
        gatewayApi: widget.gatewayApi,
      );

  @override
  void initState() {
    super.initState();
    unawaited(_controller.load(refresh: false));
  }

  @override
  void didUpdateWidget(covariant ProviderQuotaSummaryScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.config != oldWidget.config ||
        widget.gatewayApi != oldWidget.gatewayApi) {
      _controller.dispose();
      _controller = ProviderQuotaSummaryController(
        config: widget.config,
        gatewayApi: widget.gatewayApi,
      )..load();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _controller,
      builder: (context, _) {
        return SettingsScaffold(
          scrollBodyBehindAppBar: true,
          appBar: AppFloatingAppBar(
            title: Text(context.tr('模型额度')),
            actions: [
              IconButton(
                key: const ValueKey('provider-quota-page-refresh-button'),
                tooltip: context.tr('刷新'),
                onPressed: _controller.loading
                    ? null
                    : () => unawaited(_controller.load(refresh: true)),
                icon: const Icon(Icons.refresh_rounded),
              ),
            ],
          ),
          body: _buildBody(context),
        );
      },
    );
  }

  Widget _buildBody(BuildContext context) {
    final summary = _controller.summary;
    final loading = _controller.loading;
    final error = _controller.error;

    if (loading && summary == null) {
      return SettingsLoadingState(label: context.tr('正在获取最新额度…'));
    }
    if (error != null && summary == null) {
      return SettingsErrorState(
        title: context.tr('读取模型额度失败'),
        message: error,
        onRetry: () => unawaited(_controller.load(refresh: true)),
      );
    }

    final rawItems = summary?.items ?? const <ProviderQuotaSummaryItem>[];
    final visibleItems = filterVisibleQuotaItems(rawItems);

    return SettingsPageBody(
      onRefresh: () => _controller.load(refresh: true),
      children: [
        if (error != null) ...[
          SettingsNotice(
            title: context.tr('获取额度失败，请点击刷新重试'),
            message: error,
            tone: SettingsNoticeTone.danger,
            icon: Icons.error_outline_rounded,
          ),
          const SizedBox(height: 12),
        ],
        if (visibleItems.isEmpty)
          SettingsNotice(
            title: context.tr('模型额度'),
            message: context.tr(
              rawItems.isEmpty ? '暂无可查询额度的模型服务' : '当前启用的模型服务无额度限制',
            ),
            icon: Icons.account_balance_wallet_outlined,
          )
        else
          for (var i = 0; i < visibleItems.length; i++)
            Padding(
              key: ValueKey(visibleItems[i].itemKey),
              padding: EdgeInsets.only(top: i == 0 ? 0 : 10),
              child: ProviderQuotaCard(
                controller: _controller,
                item: visibleItems[i],
                config: widget.config,
                gatewayApi: widget.gatewayApi,
                onCooldownCleared: () =>
                    unawaited(_controller.load(refresh: false)),
              ),
            ),
      ],
    );
  }
}
