import '../di/service_registry.dart';
import 'package:rcodex_core/services/gateway_socket.dart' as core;

import 'demo/demo_gateway_engine.dart';
import 'gateway_connection_path_tracker.dart';
import 'gateway_connection_quality.dart';
import 'gateway_connection_resolver.dart';
import 'local_storage_service.dart';
import 'relay_e2ee_websocket.dart';

export 'package:rcodex_core/services/gateway_socket.dart'
    show GatewaySocketConnector, GatewayReconnectDelay;

class GatewaySocket extends core.GatewaySocket {
  GatewaySocket({
    GatewayConnectionResolver resolver = const GatewayConnectionResolver(),
    LocalStorageService? localStorageService,
    GatewayConnectionPathTracker? connectionPathTracker,
    GatewayConnectionQuality? connectionQuality,
    DemoGatewayEngine? demoGateway,
    core.GatewaySocketConnector connector = connectRelayE2eeWebSocket,
    core.GatewayReconnectDelay reconnectDelay =
        core.defaultGatewayReconnectDelay,
  }) : this._(
         resolver: resolver,
         demoGateway: demoGateway,
         localStorageService: localStorageService ?? LocalStorageService(),
         connectionPathTracker: connectionPathTracker,
         connectionQuality: connectionQuality,
         connector: connector,
         reconnectDelay: reconnectDelay,
       );

  GatewaySocket._({
    required DemoGatewayEngine? demoGateway,
    required this.resolver,
    required this.localStorageService,
    required this.connectionPathTracker,
    required this.connectionQuality,
    required super.connector,
    required super.reconnectDelay,
  }) : super(
         resolver: resolver,
         openDemoStream: ({sessionId, required summaryOnly}) =>
             (demoGateway ?? ServiceRegistry.demoGatewayEngine).openEventStream(
               sessionId: sessionId,
               summaryOnly: summaryOnly,
             ),
         loadClientInstanceId: localStorageService.loadClientInstanceId,
         connectionPathTracker:
             connectionPathTracker ?? ServiceRegistry.connectionPathTracker,
         recordSocketQuality:
             (connectionQuality ?? ServiceRegistry.connectionQuality)
                 .recordSocket,
       );

  final GatewayConnectionResolver resolver;
  final LocalStorageService localStorageService;
  final GatewayConnectionPathTracker? connectionPathTracker;
  final GatewayConnectionQuality? connectionQuality;
}
