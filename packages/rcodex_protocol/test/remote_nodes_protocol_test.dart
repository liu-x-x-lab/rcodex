import 'package:test/test.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/remote_node.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';

void main() {
  group('RemoteNode models & diagnostics', () {
    test('RemoteNodeSummaryModel parses JSON and preserves SSH metadata', () {
      final node = RemoteNodeSummaryModel.fromJson({
        'id': 'node-studio',
        'name': 'Mac Studio M2',
        'sshHost': 'studio-alias',
        'hostname': '192.168.10.22',
        'port': 2222,
        'user': 'abner',
        'remotePort': 8787,
        'autoStartRemoteGateway': true,
        'hasRemoteToken': true,
        'status': 'connected',
        'remoteVersion': '2.0.12',
        'latencyMs': 18,
      });

      expect(node.id, 'node-studio');
      expect(node.name, 'Mac Studio M2');
      expect(node.sshHost, 'studio-alias');
      expect(node.hostname, '192.168.10.22');
      expect(node.port, 2222);
      expect(node.user, 'abner');
      expect(node.remotePort, 8787);
      expect(node.hasRemoteToken, isTrue);
      expect(node.status, RemoteNodeStatus.connected);
      expect(node.isConnected, isTrue);
      expect(node.remoteVersion, '2.0.12');
      expect(node.latencyMs, 18);
    });

    test('RemoteNodeInput omits blank credentials on update', () {
      const input = RemoteNodeInput(
        name: 'Build Box',
        sshHost: '10.0.0.8',
        port: 22,
        user: 'deploy',
        remotePort: 8787,
        remoteToken: '   ',
        identityFile: '',
      );
      final json = input.toJson();
      expect(json['name'], 'Build Box');
      expect(json['sshHost'], '10.0.0.8');
      expect(json['remotePort'], 8787);
      expect(json.containsKey('remoteToken'), isFalse);
      expect(json.containsKey('identityFile'), isFalse);

      const withToken = RemoteNodeInput(
        name: 'Build Box',
        sshHost: '10.0.0.8',
        remoteToken: 'tok-xyz',
        identityFile: '~/.ssh/id_ed25519',
      );
      final populated = withToken.toJson();
      expect(populated['remoteToken'], 'tok-xyz');
      expect(populated['identityFile'], '~/.ssh/id_ed25519');
    });

    test('translateRemoteNodeDiagnostic maps codes to Chinese without leaking codes', () {
      expect(
        translateRemoteNodeDiagnostic('remote_node_ssh_failed'),
        'SSH 连接失败，请检查密钥、主机指纹和网络',
      );
      expect(
        translateRemoteNodeDiagnostic('remote_node_ssh_reachable'),
        'SSH 连接正常',
      );
      expect(
        translateRemoteNodeDiagnostic('remote_node_gateway_not_ready'),
        contains('Gateway'),
      );
      expect(
        translateRemoteNodeDiagnostic('unknown_code', fallback: '自定义中文提示'),
        '自定义中文提示',
      );
    });
  });

  group('GatewayEndpoint transparent remote-node proxy routing', () {
    const directEndpoint = AuthConfig(
      baseUrl: 'http://127.0.0.1:8787',
      username: 'tester',
      token: 'tok',
    );
    final proxiedEndpoint = directEndpoint.copyWith(
      activeRemoteNodeId: 'node-alpha',
    );
    const relayProxiedEndpoint = AuthConfig(
      baseUrl: 'https://relay.rcodex.org/gw-1234567890abcdef',
      username: 'tester',
      token: 'tok',
      activeRemoteNodeId: 'node-beta',
    );

    test('direct & local activeRemoteNodeId keep raw paths untouched', () {
      expect(
        GatewayEndpoint.buildHttpUri(directEndpoint, '/sessions/s1').toString(),
        'http://127.0.0.1:8787/sessions/s1',
      );
      expect(
        GatewayEndpoint.buildHttpUri(
          directEndpoint.copyWith(activeRemoteNodeId: 'local'),
          '/sessions/s1',
        ).toString(),
        'http://127.0.0.1:8787/sessions/s1',
      );
      expect(
        GatewayEndpoint.buildWebSocketUri(directEndpoint).toString(),
        'ws://127.0.0.1:8787/ws?token=tok',
      );
    });

    test('activeRemoteNodeId rewrites business HTTP & WebSocket routes', () {
      expect(
        GatewayEndpoint.buildHttpUri(
          proxiedEndpoint,
          '/sessions/s1',
          queryParameters: {'limit': '20'},
        ).toString(),
        'http://127.0.0.1:8787/nodes/node-alpha/api/sessions/s1?limit=20',
      );
      expect(
        GatewayEndpoint.buildHttpUriFromSegments(
          proxiedEndpoint,
          const ['sessions', 's 1', 'messages'],
        ).toString(),
        'http://127.0.0.1:8787/nodes/node-alpha/api/sessions/s%201/messages',
      );
      expect(
        GatewayEndpoint.buildHttpUri(proxiedEndpoint, '/console-ws').toString(),
        'http://127.0.0.1:8787/nodes/node-alpha/console-ws',
      );
      expect(
        GatewayEndpoint.buildWebSocketUri(proxiedEndpoint).toString(),
        'ws://127.0.0.1:8787/nodes/node-alpha/ws?token=tok',
      );
      expect(
        GatewayEndpoint.buildWebSocketUri(relayProxiedEndpoint).toString(),
        'wss://relay.rcodex.org/gw-1234567890abcdef/nodes/node-beta/ws?token=tok',
      );
      expect(
        GatewayEndpoint.buildHttpUri(
          relayProxiedEndpoint,
          '/sessions',
        ).toString(),
        'https://relay.rcodex.org/gw-1234567890abcdef/nodes/node-beta/api/sessions',
      );
    });

    test('control-plane routes bypass /nodes/:id proxy', () {
      for (final path in const [
        '/nodes',
        '/nodes/ssh-candidates',
        '/nodes/node-alpha/probe',
        '/auth/login',
        '/healthz',
        '/console-api/connection',
        '/console-api/relay',
      ]) {
        expect(
          GatewayEndpoint.buildHttpUri(proxiedEndpoint, path).path,
          path,
          reason: 'Control-plane route $path must stay unproxied',
        );
      }
    });

    test('AuthConfig.copyWith clears activeRemoteNodeId when passed null', () {
      final cleared = proxiedEndpoint.copyWith(activeRemoteNodeId: null);
      expect(cleared.activeRemoteNodeId, isNull);
    });
  });
}
