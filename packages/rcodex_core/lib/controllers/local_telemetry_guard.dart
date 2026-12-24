import 'package:rcodex_protocol/models/auth_config.dart';

/// 本机遥测只能服务于本机 Gateway，远端连接即使请求打开也必须拒绝。
final class LocalTelemetryGuard {
  const LocalTelemetryGuard();

  bool canEnable(AuthConfig config, {bool managed = false}) {
    // `managed` 只是连接标签，不能覆盖地址校验，避免远程配置误开本机采集。
    return isLocalGateway(config.baseUrl);
  }

  bool effectiveEnabled({
    required AuthConfig config,
    required bool requested,
    bool managed = false,
  }) {
    return requested && canEnable(config, managed: managed);
  }

  static bool isLocalGateway(String baseUrl) {
    final uri = Uri.tryParse(baseUrl.trim());
    if (uri == null || !uri.hasAuthority) return false;
    final host = uri.host.toLowerCase().replaceAll('[', '').replaceAll(']', '');
    return host == 'localhost' || host == '127.0.0.1' || host == '::1';
  }
}

typedef LocalTelemetryPolicy = LocalTelemetryGuard;
