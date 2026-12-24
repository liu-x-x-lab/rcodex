import 'dart:async';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:path/path.dart' as path;

import '../l10n/protocol_text.dart';
import 'relay_e2ee_crypto.dart';
import 'direct_gateway_http_client.dart';

class SessionFileDownloadCancelled implements Exception {}

class SessionFileDownloadCancellation {
  bool _cancelled = false;
  final _listeners = <void Function()>{};

  bool get isCancelled => _cancelled;

  void cancel() {
    if (_cancelled) return;
    _cancelled = true;
    for (final listener in _listeners.toList()) {
      listener();
    }
  }

  void _check() {
    if (_cancelled) throw SessionFileDownloadCancelled();
  }
}

class DownloadedSessionFile {
  const DownloadedSessionFile(this.file, {this.temporaryDirectory});

  final File file;
  final Directory? temporaryDirectory;

  Future<void> dispose() async {
    final directory = temporaryDirectory;
    if (directory != null) {
      if (await directory.exists()) await directory.delete(recursive: true);
    } else if (await file.exists()) {
      await file.delete();
    }
  }
}

class SessionFileDownloadService {
  const SessionFileDownloadService({
    this.idleTimeout = const Duration(seconds: 60),
    this.temporaryDirectory,
    this.createClient = createDirectGatewayClient,
  });

  static const chunkBytes = 4 * 1024 * 1024;
  static const relayChunkBytes = 2 * 1024 * 1024;
  final http.Client Function() createClient;
  final Duration idleTimeout;
  final Directory? temporaryDirectory;

  static int chunkBytesForUri(Uri uri) {
    return parseRelayE2eeTarget(uri) != null ? relayChunkBytes : chunkBytes;
  }

  Future<DownloadedSessionFile> download({
    required Uri uri,
    required Map<String, String> headers,
    required String fileName,
    required String Function(http.Response) errorMessage,
    SessionFileDownloadCancellation? cancellation,
    void Function(int received, int? total)? onProgress,
  }) async {
    final token = cancellation ?? SessionFileDownloadCancellation();
    token._check();
    final directory = await (temporaryDirectory ?? Directory.systemTemp)
        .createTemp('rcodex-download-');
    var safeName = path.basename(fileName.replaceAll('\\', '/'));
    safeName = safeName.replaceAll(RegExp(r'[\\/:*?"<>|\u0000-\u001F]'), '_');
    if (safeName.isEmpty || safeName == '.' || safeName == '..') {
      safeName = 'download';
    }
    final artifact = DownloadedSessionFile(
      File(path.join(directory.path, safeName)),
      temporaryDirectory: directory,
    );
    final client = createClient();
    void abort() => client.close();
    token._listeners.add(abort);
    RandomAccessFile? output;
    var succeeded = false;
    try {
      token._check();
      final effectiveChunkBytes = chunkBytesForUri(uri);
      output = await artifact.file.open(mode: FileMode.write);
      var offset = 0;
      int? total;
      String? etag;
      do {
        token._check();
        final request = http.Request('GET', uri);
        request.headers.addAll({
          ...headers,
          'Range': 'bytes=$offset-${offset + effectiveChunkBytes - 1}',
          'If-Match': ?etag,
        });
        final response = await client.send(request).timeout(idleTimeout);
        token._check();
        if (response.statusCode == 416 &&
            offset == 0 &&
            response.headers['content-range'] == 'bytes */0') {
          await response.stream.listen(null).cancel();
          total = 0;
          break;
        }
        if (response.statusCode != 200 && response.statusCode != 206) {
          final body = <int>[];
          await for (final chunk in response.stream.timeout(idleTimeout)) {
            if (body.length + chunk.length > 64 * 1024) {
              throw Exception(ProtocolText.current('下载文件失败'));
            }
            body.addAll(chunk);
          }
          throw Exception(
            errorMessage(
              http.Response.bytes(
                body,
                response.statusCode,
                headers: response.headers,
              ),
            ),
          );
        }
        int? expectedLength;
        if (response.statusCode == 206) {
          final match = RegExp(
            r'^bytes (\d+)-(\d+)/(\d+)$',
          ).firstMatch(response.headers['content-range'] ?? '');
          final start = int.tryParse(match?.group(1) ?? '');
          final end = int.tryParse(match?.group(2) ?? '');
          final size = int.tryParse(match?.group(3) ?? '');
          final nextEtag = response.headers['etag'];
          if (start != offset ||
              end == null ||
              size == null ||
              size <= end ||
              end !=
                  (offset + effectiveChunkBytes < size
                          ? offset + effectiveChunkBytes
                          : size) -
                      1 ||
              (total != null && total != size) ||
              nextEtag == null ||
              nextEtag.isEmpty ||
              (etag != null && etag != nextEtag)) {
            throw Exception(ProtocolText.current('文件已变化或下载响应无效，请重新下载。'));
          }
          total = size;
          etag = nextEtag;
          expectedLength = end - offset + 1;
        } else if (offset == 0) {
          // 旧 Gateway 没有 Range 时直接流式落盘，不恢复内存累积和总大小限制。
          expectedLength = response.contentLength;
        } else {
          throw Exception(ProtocolText.current('文件已变化或下载响应无效，请重新下载。'));
        }
        var received = 0;
        await for (final chunk in response.stream.timeout(idleTimeout)) {
          token._check();
          received += chunk.length;
          if (expectedLength != null && received > expectedLength) {
            throw Exception(ProtocolText.current('文件下载不完整，请重试。'));
          }
          // 每次等待文件写入完成再读取下一块，磁盘和网络均保持背压。
          await output.writeFrom(chunk);
          onProgress?.call(offset + received, total ?? expectedLength);
        }
        if (expectedLength != null && received != expectedLength) {
          throw Exception(ProtocolText.current('文件下载不完整，请重试。'));
        }
        offset += received;
        if (response.statusCode == 200) total = offset;
      } while (offset < total!);
      token._check();
      await output.flush();
      await output.close();
      output = null;
      onProgress?.call(offset, total);
      succeeded = true;
      return artifact;
    } catch (_) {
      token._check();
      rethrow;
    } finally {
      token._listeners.remove(abort);
      client.close();
      try {
        await output?.close();
      } finally {
        if (!succeeded) await artifact.dispose();
      }
    }
  }
}
