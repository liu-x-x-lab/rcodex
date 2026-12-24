import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:http/io_client.dart';

import 'relay_e2ee_crypto.dart';

final sharedDirectGatewayClient = createDirectGatewayClient();

http.Client createDirectGatewayClient() => _DirectGatewayHttpClient();

http.Client guardDirectGatewayClient(http.Client inner) =>
    _DirectGatewayHttpClient(inner);

final class _DirectGatewayHttpClient extends http.BaseClient {
  _DirectGatewayHttpClient([http.Client? inner])
    : _client =
          inner ??
          IOClient(HttpClient()..idleTimeout = const Duration(seconds: 10));

  final http.Client _client;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) {
    // 尚未注入 E2EE 传输的调用方不可降级为对 Relay 发送明文凭据。
    if (parseRelayE2eeTarget(request.url) != null) {
      throw http.ClientException('Relay requires an E2EE transport.');
    }
    return _client.send(request);
  }

  @override
  void close() => _client.close();
}
