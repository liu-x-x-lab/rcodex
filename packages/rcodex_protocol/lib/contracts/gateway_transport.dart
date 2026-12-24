import '../models/auth_config.dart';

abstract interface class GatewayTransportResolver {
  Future<AuthConfig> resolve(AuthConfig config);
  AuthConfig primaryConfig(AuthConfig config);
  bool isP2pDirectConfig(AuthConfig original, AuthConfig selected);
  bool shouldRetryPrimary(AuthConfig original, AuthConfig selected);
  void reportSelectedTransportFailure(AuthConfig original, AuthConfig selected);
}

final class DirectGatewayTransportResolver implements GatewayTransportResolver {
  const DirectGatewayTransportResolver();

  @override
  Future<AuthConfig> resolve(AuthConfig config) async => config;

  @override
  AuthConfig primaryConfig(AuthConfig config) => config;

  @override
  bool isP2pDirectConfig(AuthConfig original, AuthConfig selected) => false;

  @override
  bool shouldRetryPrimary(AuthConfig original, AuthConfig selected) => false;

  @override
  void reportSelectedTransportFailure(
    AuthConfig original,
    AuthConfig selected,
  ) {}
}

abstract interface class GatewayConnectionPathSink {
  void reportSuccess({
    required AuthConfig original,
    required AuthConfig effective,
    bool? isP2pDirect,
  });
}

abstract interface class GatewayConnectionQualitySink {
  void recordHttp(
    AuthConfig config, {
    required int statusCode,
    required Duration elapsed,
    bool sampleLatency = true,
    Object? code,
    Object? requestId,
  });
  void recordTransportFailure(AuthConfig config);
}
