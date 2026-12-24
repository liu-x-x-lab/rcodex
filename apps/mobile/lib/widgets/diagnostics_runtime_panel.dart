import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import '../models/gateway_runtime_insights.dart';
import 'settings_ui.dart';

String formatDiagnosticsBytes(int? bytes) {
  if (bytes == null) return AppText.current('无法读取');
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  var value = bytes.toDouble();
  var unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return '${value.toStringAsFixed(unit == 0 ? 0 : 1)} ${units[unit]}';
}

String formatDiagnosticsTime(DateTime? time) =>
    time?.toLocal().toIso8601String().split('.').first.replaceFirst('T', ' ') ??
    AppText.current('未提供');

class DiagnosticsRuntimePanel extends StatelessWidget {
  const DiagnosticsRuntimePanel({
    super.key,
    required this.health,
    required this.clients,
    this.onOpenImageCache,
  });
  final GatewayRuntimeInsights? health;
  final GatewayClientStats? clients;
  final VoidCallback? onOpenImageCache;

  Widget _row(String title, String value) => SettingsInfoRow(
    icon: Icons.monitor_heart_outlined,
    title: AppText.current(title),
    value: value,
  );
  String _percent(double? value) =>
      value == null ? AppText.current('无法读取') : '${value.toStringAsFixed(1)}%';
  String _count(int? value) => value?.toString() ?? AppText.current('无法读取');
  String _uptime(int? seconds) {
    if (seconds == null) return AppText.current('无法读取');
    final duration = Duration(seconds: seconds);
    return '${duration.inDays}${AppText.current('天')} ${duration.inHours % 24}${AppText.current('小时')} ${duration.inMinutes % 60}${AppText.current('分钟')}';
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      const SettingsSectionGap(),
      SettingsSectionLabel(AppText.current('服务端运行与存储')),
      SettingsPanel(
        children: [
          _row('主机 CPU', _percent(health?.cpuUsagePercent)),
          _row('主机内存占用', _percent(health?.memoryUsedPercent)),
          _row('服务端进程内存', formatDiagnosticsBytes(health?.processRssBytes)),
          _row('服务端运行时长', _uptime(health?.processUptimeSeconds)),
          _row('资源采样时间', formatDiagnosticsTime(health?.sampledAt)),
          if (health?.disks.isEmpty ?? true)
            _row('磁盘余量', AppText.current('无法读取')),
          for (final disk in health?.disks ?? <GatewayDiskUsage>[])
            _row(
              disk.label.isEmpty ? '磁盘余量' : disk.label,
              disk.available
                  ? '${formatDiagnosticsBytes(disk.freeBytes)} / ${formatDiagnosticsBytes(disk.totalBytes)}'
                  : AppText.current('无法读取'),
            ),
          SettingsFormBlock(
            child: Text(AppText.current('磁盘显示剩余 / 总容量；以上为服务端主机资源。')),
          ),
          if (onOpenImageCache != null)
            SettingsActionRow(
              icon: Icons.image_outlined,
              title: AppText.current('查看手机生成图片缓存'),
              onTap: onOpenImageCache,
            ),
        ],
      ),
      const SettingsSectionGap(),
      SettingsSectionLabel(AppText.current('在线客户端')),
      SettingsPanel(
        children: [
          _row('App 客户端', _count(clients?.appClients)),
          _row('Web 客户端', _count(clients?.webClients)),
          _row('客户端总数', _count(clients?.totalClients)),
          _row('WebSocket 连接数', _count(clients?.totalConnections)),
          _row('客户端采样时间', formatDiagnosticsTime(clients?.sampledAt)),
          SettingsFormBlock(
            child: Text(AppText.current('一个客户端可有多条连接；客户端数量不是用户或绑定设备数量。')),
          ),
        ],
      ),
    ],
  );
}
