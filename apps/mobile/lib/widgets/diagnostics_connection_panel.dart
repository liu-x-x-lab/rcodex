import 'package:flutter/material.dart';
import '../features/settings/state/gateway_status_access.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import 'diagnostics_runtime_panel.dart';
import 'settings_ui.dart';

class DiagnosticsConnectionPanel extends StatelessWidget {
  const DiagnosticsConnectionPanel({
    super.key,
    required this.config,
    required this.quality,
  });
  final AuthConfig config;
  final GatewayConnectionQuality quality;

  Widget _row(String title, String value) => SettingsInfoRow(
    icon: Icons.network_check_rounded,
    title: AppText.current(title),
    value: value,
  );
  String _latency(num? ms) =>
      ms == null ? AppText.current('尚无样本') : '${ms.toStringAsFixed(0)} ms';

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: quality,
    builder: (context, _) {
      final snapshot = quality.snapshot(config);
      final reconnectLabel = '${snapshot.disconnects} / ${snapshot.reconnects}';
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const SettingsSectionGap(),
          SettingsSectionLabel(AppText.current('连接质量')),
          SettingsPanel(
            children: [
              _row('最近普通请求耗时', _latency(snapshot.latestLatencyMs)),
              _row('最近 20 次平均耗时', _latency(snapshot.averageLatencyMs)),
              _row('最近成功请求', formatDiagnosticsTime(snapshot.lastSuccessAt)),
              _row('最近收到响应', formatDiagnosticsTime(snapshot.lastResponseAt)),
              _row(
                '最近网络状态',
                AppText.current(switch (snapshot.reachable) {
                  true => '可达',
                  false => '最近请求失败',
                  null => '尚无记录',
                }),
              ),
              _row(
                '实时连接',
                AppText.current(switch (snapshot.socketConnected) {
                  true => '已连接',
                  false => '未建立实时连接',
                  null => '尚无记录',
                }),
              ),
              _row('异常断线 / 自动重连', reconnectLabel),
              SettingsFormBlock(
                child: Text(AppText.current('统计仅来自本机本次运行；请求耗时不代表模型回答速度。')),
              ),
              if (snapshot.socketsTruncated)
                SettingsFormBlock(child: Text(AppText.current('实时连接记录已达上限'))),
              for (final event in snapshot.events.take(6))
                _row(switch (event.kind) {
                  QualityEventKind.httpSuccess => '请求成功',
                  QualityEventKind.httpError => '请求返回错误',
                  QualityEventKind.networkError => '请求连接失败',
                  QualityEventKind.socketConnected => '实时连接建立',
                  QualityEventKind.socketDisconnected => '实时连接断开',
                  QualityEventKind.socketReconnected => '实时连接恢复',
                  QualityEventKind.socketAttemptFailed => '实时连接未成功',
                }, formatDiagnosticsTime(event.at)),
            ],
          ),
        ],
      );
    },
  );
}
