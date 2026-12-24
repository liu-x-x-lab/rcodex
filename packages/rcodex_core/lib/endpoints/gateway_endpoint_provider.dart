import 'package:rcodex_protocol/models/auth_config.dart';

abstract interface class GatewayEndpointProvider {
  Future<AuthConfig?> resolveEndpoint();
}

final class FixedGatewayEndpointProvider implements GatewayEndpointProvider {
  const FixedGatewayEndpointProvider(this.config);

  final AuthConfig? config;

  @override
  Future<AuthConfig?> resolveEndpoint() async => config;
}
