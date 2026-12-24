import '../l10n/protocol_text.dart';
import '../models/auth_config.dart';
import '../models/demo_identity.dart';

class GatewayEndpoint {
  const GatewayEndpoint._();

  static const String relayHost = 'relay.rcodex.org';
  static const int maxUserInputLength = 512;
  static final RegExp _gatewayPathPattern = RegExp(r'^/(gw-[a-f0-9]{16})/?$');
  static final RegExp _schemePattern = RegExp(r'^[a-zA-Z][a-zA-Z0-9+.-]*://');

  static String get invalidBaseUrlMessage => ProtocolText.current(
    '网关地址格式不正确，请填写 Gateway 根地址或 Relay 地址，例如 http://192.168.1.10:8787 或 https://relay.rcodex.org/gw-1234567890abcdef',
  );

  static Uri normalizeBaseUri(String rawBaseUrl) {
    final trimmed = rawBaseUrl.trim();
    if (DemoIdentity.isDemoBaseUrl(trimmed)) {
      return Uri(scheme: 'demo', host: 'local');
    }
    final parsed = Uri.tryParse(trimmed);
    if (parsed == null ||
        (parsed.scheme != 'http' && parsed.scheme != 'https') ||
        parsed.host.isEmpty ||
        parsed.userInfo.isNotEmpty ||
        parsed.hasQuery ||
        parsed.hasFragment) {
      throw FormatException(invalidBaseUrlMessage);
    }

    final rawPath = parsed.path;
    final normalizedPath = rawPath.isEmpty || rawPath == '/'
        ? ''
        : _normalizeGatewayPath(rawPath);

    // Relay 地址只允许携带一个固定格式的 Gateway ID。其他路径不能静默丢弃，
    // 否则用户误填业务接口后会连接到错误的 Gateway 根地址。
    return Uri(
      scheme: parsed.scheme,
      host: parsed.host,
      port: parsed.hasPort ? parsed.port : null,
      path: normalizedPath,
    );
  }

  static String normalizeBaseUrl(String rawBaseUrl) {
    return normalizeBaseUri(rawBaseUrl).toString();
  }

  static String normalizeUserInput(String rawBaseUrl) {
    final trimmed = rawBaseUrl.trim();
    if (trimmed.isEmpty || trimmed.length > maxUserInputLength) {
      throw FormatException(invalidBaseUrlMessage);
    }

    var candidate = trimmed;
    if (!_schemePattern.hasMatch(candidate)) {
      final relayCandidate = Uri.tryParse('https://$candidate');
      // 官方 Relay 协议固定为 HTTPS，可以安全补全；其他地址不猜测协议，
      // 避免把公网域名意外降级到 HTTP。
      if (relayCandidate == null ||
          relayCandidate.host.toLowerCase() != relayHost ||
          relayCandidate.path.isEmpty) {
        throw FormatException(invalidBaseUrlMessage);
      }
      candidate = 'https://$candidate';
    }

    return normalizeBaseUrl(candidate);
  }

  static bool isRelayGatewayBaseUrl(String rawBaseUrl) {
    try {
      final uri = normalizeBaseUri(rawBaseUrl);
      return uri.scheme == 'https' &&
          uri.host == relayHost &&
          _gatewayPathPattern.hasMatch(uri.path);
    } catch (_) {
      return false;
    }
  }

  /// 判断地址是否携带官方或自建 Relay 的 `/gw-<16hex>` 路径前缀。
  static bool hasRelayGatewayPath(String rawBaseUrl) {
    try {
      final uri = normalizeBaseUri(rawBaseUrl);
      return _gatewayPathPattern.hasMatch(uri.path);
    } catch (_) {
      return false;
    }
  }

  static String? gatewayIdFromBaseUrl(String rawBaseUrl) {
    try {
      final uri = normalizeBaseUri(rawBaseUrl);
      if (uri.scheme != 'https' || uri.host != relayHost) {
        return null;
      }
      return _gatewayPathPattern.firstMatch(uri.path)?.group(1);
    } catch (_) {
      return null;
    }
  }

  static Uri buildHttpUri(
    AuthConfig config,
    String route, {
    Map<String, String>? queryParameters,
  }) {
    final baseUri = normalizeBaseUri(config.baseUrl);
    final effectiveRoute = _rewriteRouteForRemoteNode(config, route);
    return _appendRoute(
      baseUri,
      effectiveRoute,
      queryParameters: queryParameters,
    );
  }

  static Uri buildHttpUriFromSegments(
    AuthConfig config,
    Iterable<String> routeSegments, {
    Map<String, String>? queryParameters,
  }) {
    final baseUri = normalizeBaseUri(config.baseUrl);
    final segments = routeSegments.toList(growable: false);
    final nodeId = _effectiveRemoteNodeId(config);
    final effectiveSegments =
        nodeId != null && !_isControlPlaneSegments(segments)
        ? <String>['nodes', nodeId, 'api', ...segments]
        : segments;
    return baseUri.replace(
      pathSegments: [...baseUri.pathSegments, ...effectiveSegments],
      queryParameters: _nonEmptyQuery(queryParameters),
    );
  }

  static Uri buildLoginUri(String rawBaseUrl) {
    final baseUri = normalizeBaseUri(rawBaseUrl);
    return _appendRoute(baseUri, '/auth/login');
  }

  static Uri buildTokenLoginUri(String rawBaseUrl) {
    final baseUri = normalizeBaseUri(rawBaseUrl);
    return _appendRoute(baseUri, '/auth/token-login');
  }

  static Uri buildCaptchaUri(String rawBaseUrl) {
    final baseUri = normalizeBaseUri(rawBaseUrl);
    return _appendRoute(baseUri, '/auth/captcha');
  }

  static Uri buildQrLoginUri(String rawBaseUrl) {
    final baseUri = normalizeBaseUri(rawBaseUrl);
    return _appendRoute(baseUri, '/auth/qr-login');
  }

  static Uri healthUri(String rawBaseUrl) {
    final baseUri = normalizeBaseUri(rawBaseUrl);
    return _appendRoute(baseUri, '/healthz');
  }

  static Uri buildWebSocketUri(
    AuthConfig config, {
    String? sessionId,
    bool? includeRaw,
    bool summaryOnly = false,
    String? clientType,
    String? clientInstanceId,
    String? viewId,
  }) {
    final baseUri = normalizeBaseUri(config.baseUrl);
    final scheme = baseUri.scheme == 'https' ? 'wss' : 'ws';
    final queryParameters = <String, String>{
      'token': config.token,
      if (sessionId != null && sessionId.trim().isNotEmpty)
        'sessionId': sessionId.trim(),
      if (includeRaw != null) 'includeRaw': includeRaw.toString(),
      if (summaryOnly) 'subscription': 'summary',
      if (clientType != null && clientType.trim().isNotEmpty)
        'clientType': clientType.trim(),
      if (clientInstanceId != null && clientInstanceId.trim().isNotEmpty)
        'clientInstanceId': clientInstanceId.trim(),
      if (viewId != null && viewId.trim().isNotEmpty) 'viewId': viewId.trim(),
    };
    return _appendRoute(
      baseUri,
      _rewriteRouteForRemoteNode(config, '/ws'),
      scheme: scheme,
      queryParameters: queryParameters,
    );
  }

  static String? _effectiveRemoteNodeId(AuthConfig config) {
    final raw = config.activeRemoteNodeId?.trim() ?? '';
    if (raw.isEmpty || raw == 'local') return null;
    return raw;
  }

  static bool _isControlPlanePath(String pathname) {
    return pathname == '/nodes' ||
        pathname.startsWith('/nodes/') ||
        pathname == '/auth' ||
        pathname.startsWith('/auth/') ||
        pathname == '/healthz' ||
        pathname == '/console-api/connection' ||
        pathname == '/console-api/relay';
  }

  static bool _isControlPlaneSegments(List<String> segments) {
    if (segments.isEmpty) return true;
    final first = segments.first;
    if (first == 'nodes' || first == 'auth' || first == 'healthz') return true;
    if (segments.length >= 2 &&
        first == 'console-api' &&
        (segments[1] == 'connection' || segments[1] == 'relay')) {
      return true;
    }
    return false;
  }

  static String _rewriteRouteForRemoteNode(AuthConfig config, String route) {
    final normalized = route.startsWith('/') ? route : '/$route';
    final nodeId = _effectiveRemoteNodeId(config);
    if (nodeId == null) return normalized;
    final pathname = normalized.split('?').first;
    if (_isControlPlanePath(pathname)) return normalized;
    final isWs = pathname == '/ws' || pathname == '/console-ws';
    final encoded = Uri.encodeComponent(nodeId);
    return isWs
        ? '/nodes/$encoded$normalized'
        : '/nodes/$encoded/api$normalized';
  }

  static String _normalizeGatewayPath(String path) {
    final match = _gatewayPathPattern.firstMatch(path);
    if (match == null) {
      throw FormatException(invalidBaseUrlMessage);
    }
    return '/${match.group(1)}';
  }

  static Uri _appendRoute(
    Uri baseUri,
    String route, {
    String? scheme,
    Map<String, String>? queryParameters,
  }) {
    final normalizedRoute = route.startsWith('/') ? route : '/$route';
    // 若 route 自带查询串或已百分号编码路径（如 /account/avatar/user%40x?v=2），
    // 必须拆出 pathSegments 与 queryParameters 再合成，避免把 ? 误编码为 %3F 引发 404。
    if (normalizedRoute.contains('?') || normalizedRoute.contains('%')) {
      final parsedRoute = Uri.tryParse(normalizedRoute);
      if (parsedRoute != null) {
        final mergedQuery = <String, String>{
          ...parsedRoute.queryParameters,
          ...?queryParameters,
        };
        return baseUri.replace(
          scheme: scheme,
          pathSegments: <String>[
            ...baseUri.pathSegments,
            ...parsedRoute.pathSegments,
          ],
          queryParameters: _nonEmptyQuery(mergedQuery),
        );
      }
    }
    return baseUri.replace(
      scheme: scheme,
      path: '${baseUri.path}$normalizedRoute',
      queryParameters: _nonEmptyQuery(queryParameters),
    );
  }

  static Map<String, String>? _nonEmptyQuery(
    Map<String, String>? queryParameters,
  ) {
    return queryParameters == null || queryParameters.isEmpty
        ? null
        : queryParameters;
  }
}
