import 'dart:io';
import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/cli_runtime_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';

void main() {
  final previousOverrides = HttpOverrides.current;
  setUpAll(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    HttpOverrides.global = null;
  });
  tearDownAll(() {
    HttpOverrides.global = previousOverrides;
  });
  test('后台刷新不覆盖手填并发数，非法值不提交', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    var value = 16;
    var writes = 0;
    server.listen((req) async {
      if (req.method != 'GET') writes++;
      req.response.headers.contentType = ContentType.json;
      req.response.write(
        jsonEncode(
          req.uri.path == '/runtimes'
              ? {'runtimes': []}
              : {
                  'acpMaxProcesses': value,
                  'source': 'default',
                  'minAcpMaxProcesses': 4,
                  'maxAcpMaxProcesses': 64,
                },
        ),
      );
      await req.response.close();
    });
    final errors = <String>[];
    final c = CliRuntimeController(
      config: AuthConfig(
        baseUrl: 'http://127.0.0.1:${server.port}',
        username: 'tester',
        token: 'test',
      ),
      gatewayApi: const GatewayApi(),
      success: (_) {},
      failure: errors.add,
    );
    addTearDown(c.dispose);
    await c.loadAll();
    expect(c.settingsError, isNull);
    expect(c.concurrencyController.text, '16');
    value = 24;
    c.concurrencyController.text = '32';
    await c.loadAll();
    expect(c.settingsError, isNull);
    expect(c.runtimeSettings?.acpMaxProcesses, 24);
    expect(c.concurrencyController.text, '32');
    c.concurrencyController.text = '-1';
    await c.saveConcurrency();
    expect(errors, hasLength(1));
    expect(writes, 0);
  });
}
