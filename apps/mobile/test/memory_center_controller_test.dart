import 'dart:async';
import 'dart:io';
import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/memory/state/memory_center_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('搜索淘汰旧页，加载更多防重入，销毁后忽略回包', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final requests = StreamIterator(server);
    final c = MemoryCenterController(
      AuthConfig(
        baseUrl: 'http://127.0.0.1:${server.port}',
        username: 'test',
        token: 'test',
      ),
      const GatewayApi(),
    );
    Future<void> reply(HttpRequest req, String cursor) async {
      req.response.headers.contentType = ContentType.json;
      req.response.write(jsonEncode({'items': [], 'nextCursor': cursor}));
      await req.response.close();
    }

    final first = c.reloadEntries();
    await requests.moveNext();
    final stale = requests.current;
    c.searchController.text = 'new';
    c.onSearchChanged('new');
    final second = c.reloadEntries();
    await requests.moveNext();
    await reply(requests.current, 'new');
    await second;
    await reply(stale, 'old');
    await first;
    expect(c.nextCursor, 'new');
    final more = c.reloadEntries(reset: false);
    await c.reloadEntries(reset: false);
    await requests.moveNext();
    expect(requests.current.uri.queryParameters['cursor'], 'new');
    c.dispose();
    await reply(requests.current, 'ignored');
    await more;
    expect(c.nextCursor, 'new');
  });
}
