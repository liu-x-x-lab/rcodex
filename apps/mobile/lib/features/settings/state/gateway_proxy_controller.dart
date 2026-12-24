import '../../../di/service_registry.dart';
import '../../../models/auth_config.dart';
import '../../../services/gateway_connection_path_tracker.dart';
import '../../../services/gateway_endpoint.dart';

export '../../../services/gateway_api.dart'
    show
        GatewayApi,
        NetworkProxyMode,
        NetworkProxySettingsModel,
        NetworkProxyUpdateInput;

/// 判断当前网关是否经由 Relay 远程隧道连接（供代理设置 UI 解耦服务层依赖）。
bool isRelayGatewayForProxy(AuthConfig config) {
  final tracker = ServiceRegistry.connectionPathTracker;
  return tracker.matches(config)
      ? tracker.value.kind == GatewayConnectionPathKind.relay
      : GatewayEndpoint.isRelayGatewayBaseUrl(config.baseUrl);
}
