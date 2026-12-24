import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:web_socket_channel/web_socket_channel.dart';
import '../../../models/auth_config.dart';
import '../../../services/gateway_connection_resolver.dart';
import '../../../services/gateway_endpoint.dart';
import '../../../services/relay_e2ee_websocket.dart';
import 'browser_api.dart';

// 当前 Gateway 将浏览器状态广播挂在 /console-ws。同一认证上下文共用
// 一条连接，最后一个页面离开或退后台时立即取消重连并关闭。
final _feeds = Expando<_Feed>();
Stream<Json> browserUpdates(AuthConfig config) =>
    (_feeds[config] ??= _Feed(config)).events.stream;

class _Feed {
  _Feed(this.config);
  final AuthConfig config;
  late final events = StreamController<Json>.broadcast(
    onListen: connect,
    onCancel: stop,
  );
  int generation = 0, failures = 0;
  WebSocketChannel? socket;
  StreamSubscription<dynamic>? sub;
  Timer? retry;
  void stop() {
    generation++;
    retry?.cancel();
    sub?.cancel();
    sub = null;
    socket?.sink.close();
    socket = null;
  }

  void reconnect(int g) {
    if (g != generation) return;
    stop();
    if (events.hasListener) {
      retry = Timer(Duration(seconds: 1 << min(failures++, 5)), connect);
    }
  }

  Future<void> connect() async {
    final g = ++generation;
    try {
      final c = await const GatewayConnectionResolver().resolve(config);
      if (g != generation) return;
      final base = GatewayEndpoint.buildHttpUri(
        c,
        '/console-ws',
        queryParameters: const {
          'view': 'console',
          'sessionListMode': 'paginated',
          'clientType': 'app',
        },
      );
      final link = socket = connectRelayE2eeWebSocket(
        base.replace(scheme: base.scheme == 'https' ? 'wss' : 'ws'),
        headers: {'Authorization': 'Bearer ${c.token}'},
        pingInterval: const Duration(seconds: 10),
        connectTimeout: const Duration(seconds: 10),
      );
      sub = link.stream.listen(
        (raw) {
          if (g != generation ||
              raw is! String ||
              raw.length > 65536 ||
              (!raw.contains('"computer-use-updated"') &&
                  !raw.contains('"console-ready"'))) {
            return;
          }
          try {
            final event = jsonDecode(raw);
            if (event is! Json) return;
            if (event['type'] == 'console-ready') {
              failures = 0;
              // 握手及重连后补拉活跃快照，弥补断线期间不重放的事件。
              events.add(const {});
            } else if (event['type'] == 'computer-use-updated' &&
                event['payload'] is Json) {
              events.add(event['payload']);
            }
          } on FormatException {
            return;
          }
        },
        onDone: () => reconnect(g),
        onError: (_) => reconnect(g),
      );
      await link.ready.timeout(const Duration(seconds: 10));
    } catch (_) {
      reconnect(g);
    }
  }
}
