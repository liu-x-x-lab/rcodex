import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/session_attachment.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_file_download_service.dart';

void main() {
  test('SessionFileDownloadService 经 Relay 自动使用 2 MiB 分片，直连保持 4 MiB', () {
    expect(
      SessionFileDownloadService.chunkBytesForUri(
        Uri.parse('https://relay.rcodex.org/gw-1234567890abcdef/sessions/s1/files/download'),
      ),
      SessionFileDownloadService.relayChunkBytes,
    );
    expect(
      SessionFileDownloadService.chunkBytesForUri(
        Uri.parse('http://198.51.100.14:8787/sessions/s1/files/download'),
      ),
      SessionFileDownloadService.chunkBytes,
    );
  });

  test('GatewayApi.uploadSessionAttachments 大文件走分片上传协议且旧 Gateway 返回 404 时平滑回退', () async {
    final tempDir = await Directory.systemTemp.createTemp('rcodex-mobile-chunk-');
    addTearDown(() async {
      if (await tempDir.exists()) {
        await tempDir.delete(recursive: true);
      }
    });

    final fileBytes = List<int>.generate(128, (i) => i % 251);
    final testFile = File('${tempDir.path}/payload.bin');
    await testFile.writeAsBytes(fileBytes);

    final receivedChunks = <int, List<int>>{};
    final requests = <String>[];

    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((req) async {
      requests.add('${req.method} ${req.uri.path}');
      if (req.method == 'POST' && req.uri.path == '/sessions/s1/attachments/uploads') {
        await utf8.decoder.bind(req).join();
        req.response.statusCode = HttpStatus.created;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({'uploadId': 'up_mobile_1', 'chunkSize': 50}));
        await req.response.close();
        return;
      }
      final chunkMatch = RegExp(
        r'^/sessions/s1/attachments/uploads/up_mobile_1/chunks/(\d+)$',
      ).firstMatch(req.uri.path);
      if (req.method == 'PUT' && chunkMatch != null) {
        final idx = int.parse(chunkMatch.group(1)!);
        final bytes = <int>[];
        await for (final part in req) {
          bytes.addAll(part);
        }
        receivedChunks[idx] = bytes;
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({'uploadId': 'up_mobile_1', 'index': idx, 'receivedBytes': bytes.length}));
        await req.response.close();
        return;
      }
      if (req.method == 'POST' &&
          req.uri.path == '/sessions/s1/attachments/uploads/up_mobile_1/complete') {
        req.response.statusCode = HttpStatus.created;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({
          'attachment': {
            'id': 'att_m1',
            'originalName': 'payload.bin',
            'mimeType': 'application/octet-stream',
            'size': fileBytes.length,
            'kind': 'file',
            'relativePath': '.rcodex/attachments/s1/att_m1-payload.bin',
            'absolutePath': '/tmp/att_m1-payload.bin',
          },
        }));
        await req.response.close();
        return;
      }
      req.response.statusCode = HttpStatus.notFound;
      await req.response.close();
    });

    const api = GatewayApi();
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      username: 'admin',
      token: 'test-token',
    );
    final uploaded = await api.uploadSessionAttachments(
      config,
      sessionId: 's1',
      files: [
        PendingSessionAttachmentModel(
          name: 'payload.bin',
          path: testFile.path,
          size: fileBytes.length,
        ),
      ],
      chunkBytes: 50,
    );

    expect(uploaded, hasLength(1));
    expect(uploaded.first.id, 'att_m1');
    expect(requests, [
      'POST /sessions/s1/attachments/uploads',
      'PUT /sessions/s1/attachments/uploads/up_mobile_1/chunks/0',
      'PUT /sessions/s1/attachments/uploads/up_mobile_1/chunks/1',
      'PUT /sessions/s1/attachments/uploads/up_mobile_1/chunks/2',
      'POST /sessions/s1/attachments/uploads/up_mobile_1/complete',
    ]);
    final assembled = <int>[
      ...receivedChunks[0]!,
      ...receivedChunks[1]!,
      ...receivedChunks[2]!,
    ];
    expect(assembled, fileBytes);

    // 验证旧 Gateway 返回 404 时自动回退到 multipart
    final legacyServer = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => legacyServer.close(force: true));
    var legacyHit = false;
    legacyServer.listen((req) async {
      if (req.uri.path.endsWith('/attachments/uploads')) {
        req.response.statusCode = HttpStatus.notFound;
        await req.response.close();
        return;
      }
      if (req.method == 'POST' && req.uri.path == '/sessions/s1/attachments') {
        legacyHit = true;
        await req.drain<void>();
        req.response.statusCode = HttpStatus.created;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({
          'attachments': [
            {
              'id': 'att_legacy_1',
              'originalName': 'payload.bin',
              'mimeType': 'application/octet-stream',
              'size': fileBytes.length,
              'kind': 'file',
              'relativePath': '.rcodex/attachments/s1/att_legacy_1-payload.bin',
              'absolutePath': '/tmp/att_legacy_1-payload.bin',
            },
          ],
        }));
        await req.response.close();
        return;
      }
      req.response.statusCode = HttpStatus.notFound;
      await req.response.close();
    });

    final legacyUploaded = await api.uploadSessionAttachments(
      AuthConfig(
        baseUrl: 'http://127.0.0.1:${legacyServer.port}',
        username: 'admin',
        token: 't',
      ),
      sessionId: 's1',
      files: [
        PendingSessionAttachmentModel(
          name: 'payload.bin',
          path: testFile.path,
          size: fileBytes.length,
        ),
      ],
      chunkBytes: 50,
    );
    expect(legacyHit, isTrue);
    expect(legacyUploaded.first.id, 'att_legacy_1');
  });

  test('GatewayApi.uploadSessionAttachments 分片和普通上传均不受普通 requestTimeout 总超时限制', () async {
    final tempDir = await Directory.systemTemp.createTemp('rcodex-mobile-upload-timeout-');
    addTearDown(() async {
      if (await tempDir.exists()) {
        await tempDir.delete(recursive: true);
      }
    });

    final largeBytes = List<int>.generate(128, (i) => i % 251);
    final largeFile = File('${tempDir.path}/large.bin');
    await largeFile.writeAsBytes(largeBytes);

    final smallBytes = List<int>.generate(20, (i) => i);
    final smallFile = File('${tempDir.path}/small.bin');
    await smallFile.writeAsBytes(smallBytes);

    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((req) async {
      if (req.method == 'POST' && req.uri.path == '/sessions/s1/attachments/uploads') {
        await utf8.decoder.bind(req).join();
        req.response.statusCode = HttpStatus.created;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({'uploadId': 'up_slow_1', 'chunkSize': 50}));
        await req.response.close();
        return;
      }
      if (req.method == 'PUT' &&
          req.uri.path.startsWith('/sessions/s1/attachments/uploads/up_slow_1/chunks/')) {
        await req.drain<void>();
        // 单个分片 45ms，3 个分片合计 > 135ms，故意超过 60ms 的普通 requestTimeout。
        await Future<void>.delayed(const Duration(milliseconds: 45));
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({'uploadId': 'up_slow_1'}));
        await req.response.close();
        return;
      }
      if (req.method == 'POST' &&
          req.uri.path == '/sessions/s1/attachments/uploads/up_slow_1/complete') {
        req.response.statusCode = HttpStatus.created;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({
          'attachment': {
            'id': 'att_slow_1',
            'originalName': 'large.bin',
            'mimeType': 'application/octet-stream',
            'size': largeBytes.length,
            'kind': 'file',
            'relativePath': '.rcodex/attachments/s1/att_slow_1-large.bin',
            'absolutePath': '/tmp/att_slow_1-large.bin',
          },
        }));
        await req.response.close();
        return;
      }
      if (req.method == 'POST' && req.uri.path == '/sessions/s1/attachments') {
        await req.drain<void>();
        await Future<void>.delayed(const Duration(milliseconds: 100));
        req.response.statusCode = HttpStatus.created;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({
          'attachments': [
            {
              'id': 'att_small_slow_1',
              'originalName': 'small.bin',
              'mimeType': 'application/octet-stream',
              'size': smallBytes.length,
              'kind': 'file',
              'relativePath': '.rcodex/attachments/s1/att_small_slow_1-small.bin',
              'absolutePath': '/tmp/att_small_slow_1-small.bin',
            },
          ],
        }));
        await req.response.close();
        return;
      }
      req.response.statusCode = HttpStatus.notFound;
      await req.response.close();
    });

    const api = GatewayApi(requestTimeout: Duration(milliseconds: 60));
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      username: 'admin',
      token: 'test-token',
    );

    final chunkedUploaded = await api.uploadSessionAttachments(
      config,
      sessionId: 's1',
      files: [
        PendingSessionAttachmentModel(
          name: 'large.bin',
          path: largeFile.path,
          size: largeBytes.length,
        ),
      ],
      chunkBytes: 50,
    );
    expect(chunkedUploaded, hasLength(1));
    expect(chunkedUploaded.first.id, 'att_slow_1');

    final multipartUploaded = await api.uploadSessionAttachments(
      config,
      sessionId: 's1',
      files: [
        PendingSessionAttachmentModel(
          name: 'small.bin',
          path: smallFile.path,
          size: smallBytes.length,
        ),
      ],
      chunkBytes: 50,
    );
    expect(multipartUploaded, hasLength(1));
    expect(multipartUploaded.first.id, 'att_small_slow_1');
  });

  test('GatewayApi.uploadSessionAttachments 单分片超时后中止后续分片并清理远端临时上传', () async {
    final tempDir = await Directory.systemTemp.createTemp('rcodex-mobile-chunk-abort-');
    addTearDown(() async {
      if (await tempDir.exists()) {
        await tempDir.delete(recursive: true);
      }
    });

    final fileBytes = List<int>.generate(128, (i) => i % 251);
    final testFile = File('${tempDir.path}/stalled.bin');
    await testFile.writeAsBytes(fileBytes);

    final requests = <String>[];
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((req) async {
      requests.add('${req.method} ${req.uri.path}');
      if (req.method == 'POST' && req.uri.path == '/sessions/s1/attachments/uploads') {
        await utf8.decoder.bind(req).join();
        req.response.statusCode = HttpStatus.created;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({'uploadId': 'up_stall_1', 'chunkSize': 50}));
        await req.response.close();
        return;
      }
      if (req.method == 'PUT' &&
          req.uri.path == '/sessions/s1/attachments/uploads/up_stall_1/chunks/0') {
        await req.drain<void>();
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({'uploadId': 'up_stall_1', 'index': 0}));
        await req.response.close();
        return;
      }
      if (req.method == 'PUT' &&
          req.uri.path == '/sessions/s1/attachments/uploads/up_stall_1/chunks/1') {
        await req.drain<void>();
        await Future<void>.delayed(const Duration(milliseconds: 220));
        try {
          req.response.statusCode = HttpStatus.ok;
          await req.response.close();
        } catch (_) {}
        return;
      }
      if (req.method == 'DELETE' &&
          req.uri.path == '/sessions/s1/attachments/uploads/up_stall_1') {
        req.response.statusCode = HttpStatus.noContent;
        await req.response.close();
        return;
      }
      req.response.statusCode = HttpStatus.notFound;
      await req.response.close();
    });

    const api = GatewayApi();
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      username: 'admin',
      token: 'test-token',
    );

    await expectLater(
      api.uploadSessionAttachments(
        config,
        sessionId: 's1',
        files: [
          PendingSessionAttachmentModel(
            name: 'stalled.bin',
            path: testFile.path,
            size: fileBytes.length,
          ),
        ],
        chunkBytes: 50,
        uploadTimeout: const Duration(milliseconds: 80),
      ),
      throwsA(predicate<Object>((e) => e.toString().contains('网关响应超时'))),
    );

    await Future<void>.delayed(const Duration(milliseconds: 260));
    expect(requests, contains('DELETE /sessions/s1/attachments/uploads/up_stall_1'));
    expect(
      requests,
      isNot(contains('PUT /sessions/s1/attachments/uploads/up_stall_1/chunks/2')),
    );
    expect(
      requests,
      isNot(contains('POST /sessions/s1/attachments/uploads/up_stall_1/complete')),
    );
  });
}
