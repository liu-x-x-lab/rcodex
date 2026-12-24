import '../di/service_registry.dart';
import 'package:http/http.dart' as http;
import 'package:rcodex_protocol/services/relay_e2ee_http_client.dart'
    as protocol;

import 'demo/demo_gateway_engine.dart';
import 'relay_e2ee_session.dart';

export 'package:rcodex_protocol/services/relay_e2ee_http_client.dart'
    show sharedRawGatewayHttpClient;

class RelayE2eeHttpClient extends protocol.RelayE2eeHttpClient {
  final DemoGatewayEngine? demoGateway;
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) =>
      request.url.scheme == 'demo'
      ? (demoGateway ?? ServiceRegistry.demoGatewayEngine).handleHttp(request)
      : super.send(request);

  RelayE2eeHttpClient({
    required super.inner,
    this.demoGateway,
    RelayE2eeSessionManager? sessionManager,
    super.closeInnerOnClose,
  }) : super(
         sessionManager: sessionManager ?? ServiceRegistry.relayE2eeSession,
       );
}

final http.Client sharedRelayE2eeHttpClient = RelayE2eeHttpClient(
  inner: protocol.sharedRawGatewayHttpClient,
  closeInnerOnClose: false,
);

http.Client createRelayE2eeClient([http.Client? inner]) {
  return RelayE2eeHttpClient(inner: inner ?? http.Client());
}
