Map<String, dynamic> _map(Object? value) =>
    value is Map ? value.cast<String, dynamic>() : const {};
num? _number(Object? value) =>
    value is num && value.isFinite && value >= 0 ? value : null;
int? _int(Object? value) => _number(value)?.toInt();
DateTime? _date(Object? value) =>
    value is String ? DateTime.tryParse(value) : null;

class GatewayRuntimeInsights {
  GatewayRuntimeInsights.fromJson(Map<String, dynamic> json)
    : sampledAt = _date(json['sampledAt']),
      cpuUsagePercent = _number(_map(json['cpu'])['usagePercent'])?.toDouble(),
      memoryUsedPercent = _number(
        _map(json['memory'])['usedPercent'],
      )?.toDouble(),
      processRssBytes = _int(_map(_map(json['memory'])['process'])['rssBytes']),
      processUptimeSeconds = _int(
        _map(json['runtime'])['processUptimeSeconds'],
      ),
      disks = ((json['disks'] as List?) ?? const [])
          .whereType<Map>()
          .take(32)
          .map(
            (value) => GatewayDiskUsage.fromJson(value.cast<String, dynamic>()),
          )
          .toList(growable: false);
  final DateTime? sampledAt;
  final double? cpuUsagePercent;
  final double? memoryUsedPercent;
  final int? processRssBytes;
  final int? processUptimeSeconds;
  final List<GatewayDiskUsage> disks;
}

class GatewayDiskUsage {
  GatewayDiskUsage.fromJson(Map<String, dynamic> json)
    : label = (json['label']?.toString() ?? '').substring(
        0,
        (json['label']?.toString() ?? '').length.clamp(0, 120),
      ),
      available = json['available'] == true,
      freeBytes = _int(json['freeBytes']),
      totalBytes = _int(json['totalBytes']);
  final String label;
  final bool available;
  final int? freeBytes;
  final int? totalBytes;
}

class GatewayClientStats {
  GatewayClientStats.fromJson(Map<String, dynamic> json)
    : sampledAt = _date(json['sampledAt']),
      totalClients = _int(json['totalClients']),
      totalConnections = _int(json['totalConnections']),
      appClients = _int(_map(json['byType'])['app']),
      webClients = _int(_map(json['byType'])['console']);
  final DateTime? sampledAt;
  final int? totalClients;
  final int? totalConnections;
  final int? appClients;
  final int? webClients;
}
