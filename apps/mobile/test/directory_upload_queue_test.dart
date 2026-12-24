import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/workspace/state/directory_upload_controller.dart';
import 'package:remote_vibecoding_mobile/features/workspace/state/media_access.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  final target = UploadDirectory.workspace('/workspace', 'files');
  late List<String?> completed;
  DirectoryUploadQueue queue(int port) => DirectoryUploadQueue(
    const GatewayApi(),
    AuthConfig(
      baseUrl: 'http://127.0.0.1:$port',
      username: 'test',
      token: 'test',
      connectionMode: GatewayConnectionMode.primaryOnly,
    ),
    (_, name, _) => completed.add(name),
  );
  setUp(() => completed = []);

  test('选择期间拒绝重入，销毁后忽略迟到结果', () async {
    final uploads = queue(1);
    final pending = Completer<List<PickedFileItem>>();
    final first = uploads.selectAndSend(target, () => pending.future);
    expect(uploads.busy, isTrue);
    await uploads.selectAndSend(target, () => fail('重复选取'));
    uploads.dispose();
    uploads.dispose();
    pending.complete([const PickedFileItem(fileName: 'late', sizeBytes: 1)]);
    await first;
    expect(completed, isEmpty);
    expect(uploads.items, isEmpty);
  });

  test('只有同名冲突自动改名，手动重试只发送失败项', () async {
    final root = await Directory.systemTemp.createTemp('upload-queue-');
    addTearDown(() => root.delete(recursive: true));
    final file = await File('${root.path}/a.txt').writeAsString('a');
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final bodies = <String>[];
    server.listen((req) async {
      bodies.add(await utf8.decoder.bind(req).join());
      final response = req.response;
      response.headers.contentType = ContentType.json;
      if (bodies.length == 1) {
        response.statusCode = 409;
        response.write(jsonEncode({'error': 'file_exists', 'message': '冲突'}));
      } else if (bodies.length == 3) {
        response.statusCode = 400;
        response.write(jsonEncode({'error': 'invalid', 'message': '失败'}));
      } else {
        final name = bodies.length == 2 ? 'a (1).txt' : 'b.txt';
        response.statusCode = 201;
        response.write(
          jsonEncode({
            'ok': true,
            'name': name,
            'relativePath': 'files/$name',
            'size': 1,
          }),
        );
      }
      await response.close();
    });
    final uploads = queue(server.port);
    addTearDown(uploads.dispose);
    await uploads.retryFailed();
    await uploads.selectAndSend(
      target,
      () async => [
        for (final name in ['a.txt', 'b.txt'])
          PickedFileItem(fileName: name, sizeBytes: 1, path: file.path),
      ],
    );
    expect(bodies, hasLength(3));
    expect(bodies[1], contains('filename="a (1).txt"'));
    expect(completed, ['a (1).txt']);
    expect(uploads.failed, isTrue);
    await uploads.retryFailed();
    expect(bodies, hasLength(4));
    expect(bodies.last, contains('filename="b.txt"'));
    expect(completed, ['a (1).txt', 'b.txt']);
    expect(uploads.items.every((item) => item.done), isTrue);
  });
}
