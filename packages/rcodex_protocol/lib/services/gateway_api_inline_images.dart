part of 'gateway_api.dart';

class InlineImageFailure implements Exception {
  const InlineImageFailure(this.status);
  final int status;
}

typedef InlineBytes = ({
  Uint8List bytes,
  String mime,
  bool thumb,
  int size,
  bool gif,
});

extension InlineImages on GatewayApi {
  // 保留中继加密和空间鉴权，取消信号贯穿响应体读取，禁止退回裸 URL。
  Future<http.Response> _mediaGet(
    AuthConfig config,
    String root,
    String action,
    Map<String, String> query,
    Future<void> abort,
  ) => _withResolvedConfig(config, (effective) async {
    final uri = GatewayEndpoint.buildHttpUri(
      effective,
      '$root/$action',
      queryParameters: query,
    );
    final req = http.AbortableRequest('GET', uri, abortTrigger: abort)
      ..headers.addAll(_headers(effective));
    final response = await _gatewayHttpClient.send(req);
    if (response.statusCode != 200) {
      await response.stream.listen(null).cancel();
      throw InlineImageFailure(response.statusCode);
    }
    return http.Response.fromStream(response);
  }, retryPrimaryOnFailure: false);

  Future<Map<String, dynamic>> resolveInlineImage(
    AuthConfig config,
    String root,
    String href,
    Future<void> abort,
  ) async {
    final res = await _mediaGet(config, root, 'resolve', {'href': href}, abort);
    return _tryDecodeJsonObject(res.body)!['file'] as Map<String, dynamic>;
  }

  Future<InlineBytes> fetchInlineImage(
    AuthConfig config,
    String root,
    Map<String, String> locator,
    int width,
    Future<void> abort,
  ) async {
    final res = await _mediaGet(config, root, 'download', {
      ...locator,
      'inline': '1',
      if (width > 0) ...{'variant': 'thumb', 'w': '$width'},
    }, abort);
    final h = res.headers;
    final mime = h['content-type']?.split(';').first ?? '';
    if (!const {
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
    }.contains(mime)) {
      throw const InlineImageFailure(403);
    }
    final size =
        int.tryParse(h['x-image-original-bytes'] ?? '') ?? res.bodyBytes.length;
    return (
      bytes: res.bodyBytes,
      mime: mime,
      size: size,
      thumb: h['x-image-variant'] == 'thumb',
      gif: size > 500 * 1024 && h['x-image-original-mime'] == 'image/gif',
    );
  }
}
