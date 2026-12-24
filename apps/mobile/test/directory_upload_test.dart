import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/widgets/directory_upload.dart';
import 'support/fake_relay_e2ee_http_server.dart';

AuthConfig config(String base) => AuthConfig(
  baseUrl: base,
  username: 'test',
  token: 'test',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

void main() {
  late Directory root;
  late File file;
  setUp(() async {
    root = await Directory.systemTemp.createTemp('direct-');
    file = await File('${root.path}/样本.txt').writeAsString('abc');
  });
  tearDown(() async {
    await root.delete(recursive: true);
  });

  test('保留扩展名和点文件，拒绝群附件', () {
    expect(uploadCopyName('abc.tar.gz', 2), 'abc.tar (2).gz');
    expect(uploadCopyName('.env', 1), '.env (1)');
    expect(
      () => UploadDirectory.group('abc', BotGroupFileScope.attachments, ''),
      throwsArgumentError,
    );
  });

  test('真实 HTTP 表单、同名冲突、空文件、旧版、超限及取消', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final requests = <String>[];
    server.listen((req) async {
      expect(req.uri.path, '/filesystem/workspace/upload');
      expect(req.uri.queryParameters, {
        'workspacePath': '/tmp/测试',
        'path': '子目录',
      });
      expect(req.headers.value('authorization'), 'Bearer test');
      requests.add(await utf8.decoder.bind(req).join());
      req.response.headers.contentType = ContentType.json;
      if (requests.length == 1) {
        req.response.statusCode = 409;
        req.response.write(
          jsonEncode({'error': 'file_exists', 'message': '文件已存在'}),
        );
      } else if (requests.length == 2) {
        req.response.statusCode = 201;
        req.response.write(
          jsonEncode({
            'ok': true,
            'name': '样本 (1).txt',
            'relativePath': '子目录/样本 (1).txt',
            'size': 0,
          }),
        );
      } else {
        req.response.statusCode = 404;
      }
      await req.response.close();
    });
    final progress = <int>[];
    Future<String> send(String name, [UploadCancellation? cancel]) =>
        const GatewayApi().uploadDirectoryFile(
          config('http://127.0.0.1:${server.port}'),
          directory: UploadDirectory.workspace('/tmp/测试', '子目录'),
          file: file,
          name: name,
          cancellation: cancel ?? UploadCancellation(),
          onProgress: progress.add,
        );
    await expectLater(
      send('样本.txt'),
      throwsA(
        isA<GatewayApiException>().having((e) => e.code, 'code', 'file_exists'),
      ),
    );
    expect(requests.single, contains('name="file"; filename="样本.txt"'));
    expect(requests.single, contains('abc'));
    expect(progress.last, 99);
    await file.writeAsString('');
    expect(await send('样本 (1).txt'), '样本 (1).txt');
    await expectLater(
      send('a'),
      throwsA(predicate((e) => e.toString().contains('不支持上传'))),
    );
    await expectLater(
      send('a', UploadCancellation()..cancel()),
      throwsA(isA<GatewayApiException>()),
    );
    final stream = await file.open(mode: FileMode.write);
    await stream.truncate(16777217);
    await stream.close();
    await expectLater(
      send('a'),
      throwsA(predicate((e) => e.toString().contains('16 MiB'))),
    );
    expect(requests.length, 3);
  });
  test('Relay E2EE 模拟中继保留单文件表单和交付目录，进度来自外层请求', () async {
    final server = await FakeRelayE2eeHttpServer.start(
      gatewayId: 'gw-1234567890abcdef',
      onInnerRequest: (req) async {
        expect(req.uri.path, '/botgroups/abc/files/upload');
        expect(req.uri.queryParameters, {'scope': 'deliverables', 'path': ''});
        expect(req.headers['content-type'], contains('boundary='));
        expect(req.body, contains('name="file"; filename="样本.txt"'));
        return DecryptedRelayResponse(
          statusCode: 201,
          body: jsonEncode({
            'ok': true,
            'name': '样本.txt',
            'relativePath': '样本.txt',
            'size': 3,
          }),
        );
      },
    );
    addTearDown(server.close);
    final progress = <int>[];
    expect(
      await const GatewayApi().uploadDirectoryFile(
        config(server.baseUrl),
        directory: UploadDirectory.group(
          'abc',
          BotGroupFileScope.deliverables,
          '',
        ),
        file: file,
        name: '样本.txt',
        cancellation: UploadCancellation(),
        onProgress: progress.add,
      ),
      '样本.txt',
    );
    expect(progress.last, 99);
  });
}
