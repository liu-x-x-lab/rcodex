import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../l10n/app_text.dart';

/// 构建 UTF-8 JSON `StreamedResponse`。
http.StreamedResponse demoJsonResponse(
  Object? payload, {
  required http.BaseRequest request,
  int statusCode = 200,
}) {
  final bytes = utf8.encode(jsonEncode(payload));
  return http.StreamedResponse(
    Stream<List<int>>.value(bytes),
    statusCode,
    contentLength: bytes.length,
    request: request,
    headers: const {'content-type': 'application/json; charset=utf-8'},
    reasonPhrase: statusCode >= 400 ? 'Error' : 'OK',
  );
}

/// 构建 UTF-8 纯文本 `StreamedResponse`。
http.StreamedResponse demoTextResponse(
  String text, {
  required http.BaseRequest request,
  int statusCode = 200,
  String contentType = 'text/plain; charset=utf-8',
}) {
  final bytes = utf8.encode(text);
  return http.StreamedResponse(
    Stream<List<int>>.value(bytes),
    statusCode,
    contentLength: bytes.length,
    request: request,
    headers: {'content-type': contentType},
    reasonPhrase: statusCode >= 400 ? 'Error' : 'OK',
  );
}

String demoUnavailableMessage({bool? english}) {
  final isEn = english ?? AppText.isCurrentEnglish;
  return isEn
      ? 'Unavailable in Demo Mode. Connect your Gateway to use this feature.'
      : '演示模式下暂不可用，连接网关后即可使用';
}

http.StreamedResponse demoUnsupportedActionResponse(
  http.BaseRequest request, {
  bool? english,
}) {
  return demoJsonResponse(
    {
      'error': 'demo_mode_unsupported',
      'message': demoUnavailableMessage(english: english),
    },
    request: request,
    statusCode: 400,
  );
}

Future<Map<String, dynamic>> readDemoRequestJsonBody(
  http.BaseRequest request,
) async {
  final bytes = await request.finalize().toBytes();
  if (bytes.isEmpty) {
    return const <String, dynamic>{};
  }
  final text = utf8.decode(bytes, allowMalformed: true).trim();
  if (text.isEmpty) {
    return const <String, dynamic>{};
  }
  try {
    final decoded = jsonDecode(text);
    return decoded is Map<String, dynamic>
        ? decoded
        : decoded is Map
        ? decoded.cast<String, dynamic>()
        : const <String, dynamic>{};
  } catch (_) {
    return const <String, dynamic>{};
  }
}

/// 剥离末尾斜杠并规范化路径片段，便于演示路由表精确分发。
String normalizeDemoPath(String rawPath) {
  final trimmed = rawPath.trim();
  if (trimmed.isEmpty || trimmed == '/') {
    return '/';
  }
  return trimmed.endsWith('/')
      ? trimmed.substring(0, trimmed.length - 1)
      : trimmed;
}
