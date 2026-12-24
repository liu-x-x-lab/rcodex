import 'gateway_endpoint.dart';

class ExtractedTokenResult {
  const ExtractedTokenResult({
    required this.token,
    required this.extracted,
    this.baseUrl,
  });

  final String token;
  final bool extracted;
  final String? baseUrl;
}

String _stripWrappedQuotes(String raw) {
  final trimmed = raw.trim();
  if (trimmed.length >= 2 &&
      ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
          (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
    return trimmed.substring(1, trimmed.length - 1).trim();
  }
  return trimmed;
}

String? _extractGatewayBaseUrlFromUrl(String rawUrl) {
  final parsed = Uri.tryParse(rawUrl);
  if (parsed == null || !parsed.hasScheme || parsed.host.isEmpty) {
    return null;
  }
  if (parsed.scheme != 'http' && parsed.scheme != 'https') {
    return null;
  }
  // 剥离 /console、/console-v2 与末端 /，兼容 Relay /gw-xxxx/console/#token=...
  final segments = List<String>.from(
    parsed.pathSegments.where((s) => s.isNotEmpty),
  );
  if (segments.isNotEmpty &&
      (segments.last == 'console' || segments.last == 'console-v2')) {
    segments.removeLast();
  }
  final cleanUri = Uri(
    scheme: parsed.scheme,
    host: parsed.host,
    port: parsed.hasPort ? parsed.port : null,
    pathSegments: segments,
  );
  try {
    return GatewayEndpoint.normalizeBaseUrl(cleanUri.toString());
  } on FormatException {
    return null;
  }
}

/// 容错提取 Access Token（纯文本、#token= 直登链接、GATEWAY_AUTH_TOKEN=、Bearer），
/// 若为完整控制台直登链接则同步回填规范化网关地址。
ExtractedTokenResult extractAccessToken(String rawInput) {
  final originalTrimmed = rawInput.trim();
  if (originalTrimmed.isEmpty) {
    return const ExtractedTokenResult(token: '', extracted: false);
  }
  final text = _stripWrappedQuotes(originalTrimmed);

  final hashMatch = RegExp(
    r'#(?:[^&]*&)?token=([^&\s]+)',
    caseSensitive: false,
  ).firstMatch(text);
  if (hashMatch != null) {
    var val = hashMatch.group(1) ?? '';
    try {
      val = Uri.decodeComponent(val);
    } catch (_) {
      // 保留原始片段值，避免非法编码抛异常
    }
    final clean = val.trim();
    final detectedBaseUrl = _extractGatewayBaseUrlFromUrl(text);
    return ExtractedTokenResult(
      token: clean,
      extracted: clean != originalTrimmed || detectedBaseUrl != null,
      baseUrl: detectedBaseUrl,
    );
  }

  final envMatch = RegExp(
    r'^(?:export\s+)?GATEWAY_AUTH_TOKEN\s*=\s*(.+)$',
    caseSensitive: false,
    multiLine: true,
  ).firstMatch(text);
  if (envMatch != null) {
    final rawVal = (envMatch.group(1) ?? '')
        .replaceFirst(RegExp(r'\s+#.*$'), '')
        .trim();
    final clean = _stripWrappedQuotes(rawVal);
    return ExtractedTokenResult(
      token: clean,
      extracted: clean != originalTrimmed,
    );
  }

  final bearerMatch = RegExp(
    r'^(?:Authorization\s*:\s*)?Bearer\s+([^\s]+)$',
    caseSensitive: false,
  ).firstMatch(text);
  if (bearerMatch != null) {
    final clean = (bearerMatch.group(1) ?? '').trim();
    return ExtractedTokenResult(
      token: clean,
      extracted: clean != originalTrimmed,
    );
  }

  return ExtractedTokenResult(
    token: text,
    extracted: text != originalTrimmed,
  );
}
