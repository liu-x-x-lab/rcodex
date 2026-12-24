import '../di/service_registry.dart';
import 'package:http/http.dart' as http;
import 'package:rcodex_protocol/services/relay_e2ee_websocket.dart' as protocol;
import 'package:web_socket_channel/web_socket_channel.dart';

import 'relay_e2ee_session.dart';

WebSocketChannel connectRelayE2eeWebSocket(
  Uri uri, {
  Map<String, dynamic>? headers,
  Duration? pingInterval,
  Duration? connectTimeout,
  RelayE2eeSessionManager? sessionManager,
  http.Client? rawHttpClient,
}) => protocol.connectRelayE2eeWebSocket(
  uri,
  headers: headers,
  pingInterval: pingInterval,
  connectTimeout: connectTimeout,
  sessionManager: sessionManager ?? ServiceRegistry.relayE2eeSession,
  rawHttpClient: rawHttpClient,
);
