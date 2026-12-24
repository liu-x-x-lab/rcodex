import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:http/http.dart' as http;
import 'package:http/io_client.dart';

import '../l10n/protocol_text.dart';
import 'relay_e2ee_crypto.dart';
import 'relay_e2ee_session.dart';

/// 透明包装 `http.Client`：
/// - 局域网/直连地址直接透传 `_inner`，零额外开销；
/// - 经由 Relay（`/gw-[a-f0-9]{16}/...`）的业务请求自动走 `POST /e2ee/rpc` 端到端加密。
class RelayE2eeHttpClient extends http.BaseClient {
  RelayE2eeHttpClient({
    required this.inner,
    required RelayE2eeSessionManager sessionManager,
    this.closeInnerOnClose = true,
  }) : _sessionManager = sessionManager;

  final http.Client inner;
  final RelayE2eeSessionManager _sessionManager;
  final bool closeInnerOnClose;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final target = parseRelayE2eeTarget(request.url);
    if (target == null ||
        isPlaintextAllowedOverRelayPath(target.innerPathname)) {
      return inner.send(request);
    }

    // 读取完整请求体字节（兼容 http.Request 与 http.MultipartRequest）。
    final bodyBytes = await request.finalize().toBytes();
    final headers = <String, String>{};
    request.headers.forEach((key, value) {
      headers[key.toLowerCase()] = value;
    });
    if (request is http.MultipartRequest) {
      // MultipartRequest.finalize() 会把带 boundary 的 content-type 写入 headers。
      request.headers.forEach((key, value) {
        headers[key.toLowerCase()] = value;
      });
    }
    headers.putIfAbsent('accept-encoding', () => 'gzip');

    return _sendEncryptedRpc(
      originalRequest: request,
      target: target,
      method: request.method.toUpperCase(),
      headers: headers,
      bodyBytes: bodyBytes,
      retried: false,
    );
  }

  Future<http.StreamedResponse> _sendEncryptedRpc({
    required http.BaseRequest originalRequest,
    required RelayE2eeTarget target,
    required String method,
    required Map<String, String> headers,
    required Uint8List bodyBytes,
    required bool retried,
  }) async {
    final session = await _sessionManager.ensureSession(
      target: target,
      rawClient: inner,
    );
    final seq = session.nextRpcReqSeq();
    final aad = buildEnvelopeAad(
      kind: 'rpc-req',
      gatewayId: target.gatewayId,
      sessionId: session.sessionId,
      seq: seq,
    );
    final innerPlaintext = Uint8List.fromList(
      utf8.encode(
        jsonEncode({
          'method': method,
          'path': target.innerPathWithQuery,
          'headers': headers,
          'bodyBase64': bodyBytes.isEmpty ? '' : base64Encode(bodyBytes),
        }),
      ),
    );
    final ciphertext = await encryptRelayE2eeAesGcm(
      key: session.keys.c2gKey,
      ivSalt: session.keys.c2gIvSalt,
      seq: seq,
      aad: aad,
      plaintext: innerPlaintext,
    );

    final rpcUri = target.relayBaseUri.replace(
      path: '${target.relayBaseUri.path}$kRelayE2eeRpcPath',
    );
    final outerRequest =
        http.AbortableRequest(
            'POST',
            rpcUri,
            abortTrigger: originalRequest is http.Abortable
                ? originalRequest.abortTrigger
                : null,
          )
          ..headers.addAll(const {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
          })
          ..body = jsonEncode({
            'version': kRelayE2eeProtocolVersion,
            'sessionId': session.sessionId,
            'seq': seq,
            'ciphertextBase64': base64Encode(ciphertext),
          });

    final outerStreamed = await inner.send(outerRequest);
    final outerBodyBytes = await outerStreamed.stream.toBytes();
    final outerBodyText = utf8.decode(outerBodyBytes, allowMalformed: true);

    if (outerStreamed.statusCode == 401 && !retried) {
      try {
        final errJson = jsonDecode(outerBodyText);
        if (errJson is Map && errJson['error'] == 'e2ee_session_expired') {
          _sessionManager.invalidate(
            target.relayBaseUri,
            sessionId: session.sessionId,
          );
          return await _sendEncryptedRpc(
            originalRequest: originalRequest,
            target: target,
            method: method,
            headers: headers,
            bodyBytes: bodyBytes,
            retried: true,
          );
        }
      } catch (_) {}
    }

    if (outerStreamed.statusCode != 200) {
      return http.StreamedResponse(
        Stream<List<int>>.value(outerBodyBytes),
        outerStreamed.statusCode,
        contentLength: outerBodyBytes.length,
        request: originalRequest,
        headers: outerStreamed.headers,
        reasonPhrase: outerStreamed.reasonPhrase,
      );
    }

    final envelope = jsonDecode(outerBodyText);
    if (envelope is! Map<String, dynamic> ||
        envelope['version'] != kRelayE2eeProtocolVersion ||
        envelope['sessionId'] != session.sessionId ||
        envelope['seq'] is! int ||
        !session.rpcResWindow.canAccept(envelope['seq'] as int) ||
        envelope['ciphertextBase64'] is! String) {
      throw RelayE2eeException(
        'e2ee_envelope_invalid',
        ProtocolText.current('收到无效或重放的加密响应信封。'),
      );
    }

    final resSeq = envelope['seq'] as int;
    final resAad = buildEnvelopeAad(
      kind: 'rpc-res',
      gatewayId: target.gatewayId,
      sessionId: session.sessionId,
      seq: resSeq,
    );
    final decrypted = await decryptRelayE2eeAesGcm(
      key: session.keys.g2cKey,
      ivSalt: session.keys.g2cIvSalt,
      seq: resSeq,
      aad: resAad,
      ciphertextWithTag: Uint8List.fromList(
        base64Decode(envelope['ciphertextBase64'] as String),
      ),
    );
    session.rpcResWindow.commit(resSeq);

    final innerJson =
        jsonDecode(utf8.decode(decrypted)) as Map<String, dynamic>;
    final statusCode = (innerJson['statusCode'] as num?)?.toInt() ?? 200;
    final innerHeaders = <String, String>{};
    final rawHeaders = innerJson['headers'];
    if (rawHeaders is Map) {
      rawHeaders.forEach((key, value) {
        if (value != null) {
          innerHeaders[key.toString().toLowerCase()] = value.toString();
        }
      });
    }
    final innerBodyBase64 = innerJson['bodyBase64']?.toString() ?? '';
    var innerBodyBytes = innerBodyBase64.isEmpty
        ? Uint8List(0)
        : Uint8List.fromList(base64Decode(innerBodyBase64));
    final contentEncoding = innerHeaders['content-encoding'] ?? '';
    final isGzipEncoded = contentEncoding
        .toLowerCase()
        .split(',')
        .any((part) => part.trim() == 'gzip');
    if (isGzipEncoded) {
      if (innerBodyBytes.isNotEmpty) {
        innerBodyBytes = Uint8List.fromList(gzip.decode(innerBodyBytes));
      }
      innerHeaders.remove('content-encoding');
      if (innerHeaders.containsKey('content-length')) {
        innerHeaders['content-length'] = '${innerBodyBytes.length}';
      }
    }

    return http.StreamedResponse(
      Stream<List<int>>.value(innerBodyBytes),
      statusCode,
      contentLength: innerBodyBytes.length,
      request: originalRequest,
      headers: innerHeaders,
    );
  }

  @override
  void close() {
    if (closeInnerOnClose) {
      inner.close();
    }
    super.close();
  }
}

final http.Client sharedRawGatewayHttpClient = IOClient(
  HttpClient()..idleTimeout = const Duration(seconds: 10),
);
