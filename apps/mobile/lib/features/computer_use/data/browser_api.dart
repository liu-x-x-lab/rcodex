import 'dart:convert';
import 'package:web_socket_channel/web_socket_channel.dart';
import '../../../models/auth_config.dart';
import '../../../services/gateway_connection_resolver.dart';
import '../../../services/gateway_endpoint.dart';
import '../../../services/relay_e2ee_http_client.dart';
import '../../../services/relay_e2ee_websocket.dart';

typedef Json = Map<String, dynamic>;
typedef BrowserTarget = ({String? session, String? bot, String? thread});
typedef BrowserLease = ({String id, DateTime expiry});
const states = {
  'created',
  'starting',
  'agent_running',
  'waiting_user',
  'user_control',
  'handoff_back',
  'completed',
  'failed',
  'expired',
  'stopped',
};
const ended = {'completed', 'failed', 'expired', 'stopped'};
String checkedId(dynamic id) {
  if (id is! String || !RegExp(r'^[A-Za-z0-9_-]{3,128}$').hasMatch(id)) {
    throw const FormatException();
  }
  return id;
}

String? initialUrl(String input) {
  final s = input.trim();
  if (s.isEmpty) return null;
  if (s.length > 2048 || RegExp(r'[\s\x00-\x1f\x7f\\]').hasMatch(s)) {
    throw const FormatException();
  }
  final u = Uri.parse(
    RegExp(r'^[\w+.-]+:').hasMatch(s) &&
            !RegExp(r'^[\w.-]+:\d+(?:/|$)').hasMatch(s)
        ? s
        : 'https://$s',
  );
  if (!{'http', 'https'}.contains(u.scheme) ||
      u.toString().length > 2048 ||
      !RegExp(r'^[a-zA-Z0-9.-]{1,253}$').hasMatch(u.host) ||
      u.userInfo.isNotEmpty ||
      u.port > 65535 ||
      u.authority.contains('@')) {
    throw const FormatException();
  }
  final parts = u.host.split('.');
  if (u.host != 'localhost' &&
      (parts.length < 2 ||
          parts.any(
            (s) =>
                s.isEmpty ||
                s.length > 63 ||
                s.startsWith('-') ||
                s.endsWith('-'),
          ) ||
          (parts.every((s) => int.tryParse(s) != null) &&
              (parts.length != 4 || parts.any((s) => int.parse(s) > 255))))) {
    throw const FormatException();
  }
  return u.toString();
}

class BrowserApi {
  BrowserApi(this.config);
  final AuthConfig config;
  final client = createRelayE2eeClient();
  bool closed = false;
  void close() {
    closed = true;
    client.close();
  }

  Future<AuthConfig> resolve() async {
    final c = await const GatewayConnectionResolver().resolve(config);
    if (closed) throw const BrowserFailure();
    return c;
  }

  Map<String, String> headers(AuthConfig c) => {
    'Authorization': 'Bearer ${c.token}',
  };
  Future<Json> call(
    String path, {
    Map<String, String>? query,
    Json? body,
    bool delete = false,
    bool active = false,
  }) async {
    final c = await resolve();
    final uri = GatewayEndpoint.buildHttpUri(c, path, queryParameters: query);
    final h = {...headers(c), 'Content-Type': 'application/json'};
    final res =
        await (delete
                ? client.delete(uri, headers: h)
                : body == null
                ? client.get(uri, headers: h)
                : client.post(uri, headers: h, body: jsonEncode(body)))
            .timeout(Duration(seconds: body == null ? 12 : 60));
    if (active && res.statusCode == 404) return {'session': null};
    final data = jsonDecode(utf8.decode(res.bodyBytes)) as Json;
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw BrowserFailure(data['error']?.toString());
    }
    return data;
  }

  Future<WebSocketChannel> connect(String id) async {
    final c = await resolve();
    final u = GatewayEndpoint.buildHttpUriFromSegments(c, [
      'computer-use',
      'sessions',
      checkedId(id),
      'stream',
    ]);
    return connectRelayE2eeWebSocket(
      u.replace(scheme: u.scheme == 'https' ? 'wss' : 'ws'),
      headers: headers(c),
      pingInterval: const Duration(seconds: 10),
      connectTimeout: const Duration(seconds: 10),
    );
  }

  Future<Json> resolveHumanInputApproval(
    String session,
    String approval,
    String decision,
  ) => call(
    '/sessions/${checkedId(session)}/approvals/${checkedId(approval)}/resolve',
    body: {'decision': decision},
  );
}

class BrowserFailure implements Exception {
  const BrowserFailure([this.code]);
  final String? code;
  @override
  String toString() => switch (code) {
    'COMPUTER_USE_BUSY' => '浏览器正在使用中，请稍后重试',
    'COMPUTER_USE_LEASE_INVALID' => '控制权已变更，已切换为观看模式',
    'COMPUTER_USE_NOT_FOUND' => '浏览器任务不存在或无权访问',
    _ => '浏览器暂时不可用，请重试',
  };
}
