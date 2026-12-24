import 'demo_identity.dart';

enum GatewayConnectionMode {
  autoLan('autoLan'),
  primaryOnly('primaryOnly'),
  lanOnly('lanOnly');

  const GatewayConnectionMode(this.storageValue);

  final String storageValue;

  static GatewayConnectionMode fromStorageValue(String? value) {
    return GatewayConnectionMode.values.firstWhere(
      (mode) => mode.storageValue == value,
      orElse: () => GatewayConnectionMode.autoLan,
    );
  }
}

class AuthConfig {
  const AuthConfig({
    required this.baseUrl,
    required this.username,
    required this.token,
    this.lanBaseUrl,
    this.connectionMode = GatewayConnectionMode.autoLan,
    this.activeRemoteNodeId,
  });

  final String baseUrl;
  final String username;
  final String token;
  final String? lanBaseUrl;
  final GatewayConnectionMode connectionMode;
  // 当前仅在运行时激活的 SSH 远程主机代理 ID（null/'local' 表示本机上下文，不写凭据盘）
  final String? activeRemoteNodeId;

  bool get hasLanBaseUrl => lanBaseUrl != null && lanBaseUrl!.trim().isNotEmpty;

  bool get isDemo => DemoIdentity.isDemoBaseUrl(baseUrl);

  AuthConfig copyWith({
    String? baseUrl,
    String? username,
    String? token,
    Object? lanBaseUrl = _unchanged,
    GatewayConnectionMode? connectionMode,
    Object? activeRemoteNodeId = _unchanged,
  }) {
    return AuthConfig(
      baseUrl: baseUrl ?? this.baseUrl,
      username: username ?? this.username,
      token: token ?? this.token,
      lanBaseUrl: identical(lanBaseUrl, _unchanged)
          ? this.lanBaseUrl
          : lanBaseUrl as String?,
      connectionMode: connectionMode ?? this.connectionMode,
      activeRemoteNodeId: identical(activeRemoteNodeId, _unchanged)
          ? this.activeRemoteNodeId
          : activeRemoteNodeId as String?,
    );
  }
}

const Object _unchanged = Object();
