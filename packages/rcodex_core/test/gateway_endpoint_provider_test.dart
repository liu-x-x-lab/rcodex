import 'package:rcodex_core/endpoints/gateway_endpoint_provider.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:test/test.dart';

void main() {
  test('an endpoint provider can represent an unconnected desktop', () async {
    expect(
      await const FixedGatewayEndpointProvider(null).resolveEndpoint(),
      isNull,
    );
    const config = AuthConfig(
      baseUrl: 'http://127.0.0.1:8787',
      username: '',
      token: 'test-token',
    );
    expect(
      await const FixedGatewayEndpointProvider(config).resolveEndpoint(),
      same(config),
    );
  });
}
