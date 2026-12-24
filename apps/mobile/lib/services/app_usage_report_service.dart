import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../models/auth_config.dart';
import 'gateway_api.dart';

/// 匿名使用统计里 App 交给 Gateway 的信息。
/// 只含版本、平台、系统版本、品牌和型号，不读取设备 ID、序列号或广告 ID。
class AppUsageSnapshot {
  const AppUsageSnapshot({
    required this.version,
    required this.build,
    required this.platform,
    required this.osVersion,
    required this.brand,
    required this.model,
  });

  final String version;
  final String build;
  final String platform;
  final String osVersion;
  final String brand;
  final String model;

  Map<String, String> toJson(String installId) => {
    'installId': installId,
    'version': version,
    'build': build,
    'platform': platform,
    'osVersion': osVersion,
    'brand': brand,
    'model': model,
  };
}

typedef AppUsageSnapshotLoader = Future<AppUsageSnapshot?> Function();
typedef AppUsageSender =
    Future<bool> Function(AuthConfig config, Map<String, String> payload);

class AppUsageReportService {
  AppUsageReportService({
    AppUsageSnapshotLoader? loadSnapshot,
    AppUsageSender? send,
    DateTime Function()? now,
    Random? random,
  }) : _loadSnapshot = loadSnapshot ?? loadPlatformUsageSnapshot,
       _send = send ?? _sendToGateway,
       _now = now ?? DateTime.now,
       _random = random ?? Random.secure();

  static const String enabledKey = 'app_usage_report_enabled';
  static const String installIdKey = 'app_usage_report_install_id';
  static const String lastDayKey = 'app_usage_report_last_day';

  final AppUsageSnapshotLoader _loadSnapshot;
  final AppUsageSender _send;
  final DateTime Function() _now;
  final Random _random;
  bool _inFlight = false;

  Future<bool> loadEnabled() async {
    final preferences = await SharedPreferences.getInstance();
    return preferences.getBool(enabledKey) ?? true;
  }

  Future<void> saveEnabled(bool enabled) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setBool(enabledKey, enabled);
  }

  /// 连上 Gateway 后调用；同一天（UTC）只成功交付一次，失败不重试、等下次进入页面。
  Future<void> reportIfDue(AuthConfig config) async {
    if (_inFlight) return;
    _inFlight = true;
    try {
      final preferences = await SharedPreferences.getInstance();
      if (!(preferences.getBool(enabledKey) ?? true)) return;
      final today = _now().toUtc().toIso8601String().substring(0, 10);
      if (preferences.getString(lastDayKey) == today) return;
      final snapshot = await _loadSnapshot();
      if (snapshot == null) return;
      final installId = await _installId(preferences);
      final delivered = await _send(config, snapshot.toJson(installId));
      if (delivered) {
        await preferences.setString(lastDayKey, today);
      }
    } catch (_) {
      // 统计失败不影响任何功能。
    } finally {
      _inFlight = false;
    }
  }

  Future<String> _installId(SharedPreferences preferences) async {
    final existing = preferences.getString(installIdKey);
    if (existing != null && RegExp(r'^ai-[a-f0-9]{32}$').hasMatch(existing)) {
      return existing;
    }
    final hex = List.generate(
      16,
      (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ).join();
    final created = 'ai-$hex';
    await preferences.setString(installIdKey, created);
    return created;
  }

  static Future<bool> _sendToGateway(
    AuthConfig config,
    Map<String, String> payload,
  ) {
    return const GatewayApi().sendAppUsageReport(config, payload);
  }
}

Future<AppUsageSnapshot?> loadPlatformUsageSnapshot() async {
  final package = await PackageInfo.fromPlatform();
  final deviceInfo = DeviceInfoPlugin();
  if (Platform.isAndroid) {
    final android = await deviceInfo.androidInfo;
    return AppUsageSnapshot(
      version: package.version,
      build: package.buildNumber,
      platform: 'android',
      osVersion: 'Android ${android.version.release}',
      brand: _titleCase(android.brand),
      model: android.model,
    );
  }
  if (Platform.isIOS) {
    final ios = await deviceInfo.iosInfo;
    return AppUsageSnapshot(
      version: package.version,
      build: package.buildNumber,
      platform: 'ios',
      osVersion: 'iOS ${ios.systemVersion}',
      brand: 'Apple',
      // utsname.machine 是机型代号（如 iPhone17,1），Relay 后台会映射为可读名称。
      model: ios.utsname.machine,
    );
  }
  return null;
}

String _titleCase(String value) {
  final trimmed = value.trim();
  if (trimmed.isEmpty) return trimmed;
  // 品牌统一大小写，避免 xiaomi / Xiaomi 被统计成两类。
  if (trimmed.length <= 3) return trimmed.toUpperCase();
  return trimmed[0].toUpperCase() + trimmed.substring(1).toLowerCase();
}
