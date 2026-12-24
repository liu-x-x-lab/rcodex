enum NetworkProxyMode {
  off('off'),
  manual('manual'),
  env('env');

  const NetworkProxyMode(this.value);
  final String value;
}

class NetworkProxyAuthModel {
  const NetworkProxyAuthModel({
    required this.username,
    required this.hasPassword,
  });
  final String username;
  final bool hasPassword;
  factory NetworkProxyAuthModel.fromJson(Map<String, dynamic> j) =>
      NetworkProxyAuthModel(
        username: j['username'] as String,
        hasPassword: j['hasPassword'] as bool,
      );
  Map<String, dynamic> toJson() => {
    'username': username,
    'hasPassword': hasPassword,
  };
}

class NetworkProxyEnvPreviewModel {
  const NetworkProxyEnvPreviewModel({
    required this.hasEnvProxy,
    required this.httpProxyMasked,
    required this.httpsProxyMasked,
    required this.allProxyMasked,
  });
  final bool hasEnvProxy;
  final String? httpProxyMasked;
  final String? httpsProxyMasked;
  final String? allProxyMasked;
  factory NetworkProxyEnvPreviewModel.fromJson(Map<String, dynamic> j) =>
      NetworkProxyEnvPreviewModel(
        hasEnvProxy: j['hasEnvProxy'] as bool,
        httpProxyMasked: j['httpProxyMasked'] as String?,
        httpsProxyMasked: j['httpsProxyMasked'] as String?,
        allProxyMasked: j['allProxyMasked'] as String?,
      );
  Map<String, dynamic> toJson() => {
    'hasEnvProxy': hasEnvProxy,
    'httpProxyMasked': httpProxyMasked,
    'httpsProxyMasked': httpsProxyMasked,
    'allProxyMasked': allProxyMasked,
  };
}

class NetworkProxySettingsModel {
  const NetworkProxySettingsModel({
    required this.mode,
    required this.httpProxy,
    required this.httpsProxy,
    required this.allProxy,
    required this.noProxy,
    required this.bypassPrivateNetworks,
    required this.proxyRelayWs,
    required this.enabled,
    required this.effectiveSource,
    required this.auth,
    required this.envPreview,
    required this.builtinNoProxy,
    required this.activeLongLivedRuntimes,
    required this.updatedAt,
  });
  final NetworkProxyMode mode;
  final String httpProxy;
  final String httpsProxy;
  final String allProxy;
  final List<String> noProxy;
  final bool bypassPrivateNetworks;
  final bool proxyRelayWs;
  final bool enabled;
  final String effectiveSource;
  final NetworkProxyAuthModel auth;
  final NetworkProxyEnvPreviewModel envPreview;
  final List<String> builtinNoProxy;
  final List<String> activeLongLivedRuntimes;
  final String updatedAt;
  factory NetworkProxySettingsModel.fromJson(Map<String, dynamic> j) =>
      NetworkProxySettingsModel(
        mode: NetworkProxyMode.values.byName(j['mode'] as String),
        httpProxy: j['httpProxy'] as String,
        httpsProxy: j['httpsProxy'] as String,
        allProxy: j['allProxy'] as String,
        noProxy: List<String>.from(j['noProxy'] as List),
        bypassPrivateNetworks: j['bypassPrivateNetworks'] as bool,
        proxyRelayWs: j['proxyRelayWs'] as bool,
        enabled: j['enabled'] as bool,
        effectiveSource: j['effectiveSource'] as String,
        auth: NetworkProxyAuthModel.fromJson(j['auth'] as Map<String, dynamic>),
        envPreview: NetworkProxyEnvPreviewModel.fromJson(
          j['envPreview'] as Map<String, dynamic>,
        ),
        builtinNoProxy: List<String>.from(j['builtinNoProxy'] as List),
        activeLongLivedRuntimes: List<String>.from(
          j['activeLongLivedRuntimes'] as List,
        ),
        updatedAt: j['updatedAt'] as String,
      );
  Map<String, dynamic> toJson() => {
    'mode': mode.value,
    'httpProxy': httpProxy,
    'httpsProxy': httpsProxy,
    'allProxy': allProxy,
    'noProxy': noProxy,
    'bypassPrivateNetworks': bypassPrivateNetworks,
    'proxyRelayWs': proxyRelayWs,
    'enabled': enabled,
    'effectiveSource': effectiveSource,
    'auth': auth.toJson(),
    'envPreview': envPreview.toJson(),
    'builtinNoProxy': builtinNoProxy,
    'activeLongLivedRuntimes': activeLongLivedRuntimes,
    'updatedAt': updatedAt,
  };
}

class NetworkProxyUpdateInput {
  const NetworkProxyUpdateInput({
    required this.mode,
    required this.httpProxy,
    required this.httpsProxy,
    required this.allProxy,
    required this.noProxy,
    required this.bypassPrivateNetworks,
    required this.proxyRelayWs,
    required this.username,
    this.password = "",
    this.clearAuth = false,
  });
  final NetworkProxyMode mode;
  final String httpProxy;
  final String httpsProxy;
  final String allProxy;
  final List<String> noProxy;
  final bool bypassPrivateNetworks;
  final bool proxyRelayWs;
  final String username;
  final String password;
  final bool clearAuth;
  Map<String, dynamic> toJson() => {
    'mode': mode.value,
    'httpProxy': httpProxy,
    'httpsProxy': httpsProxy,
    'allProxy': allProxy,
    'noProxy': noProxy,
    'bypassPrivateNetworks': bypassPrivateNetworks,
    'proxyRelayWs': proxyRelayWs,
    'username': username,
    if (password.isNotEmpty && !clearAuth) 'password': password,
    'clearAuth': clearAuth,
  };
}

class NetworkProxyTestResultModel {
  const NetworkProxyTestResultModel({
    required this.ok,
    required this.targetUrl,
    required this.viaProxy,
    required this.proxyProtocol,
    required this.statusCode,
    required this.latencyMs,
    required this.errorCode,
    required this.message,
    required this.hint,
  });
  final bool ok;
  final String targetUrl;
  final bool viaProxy;
  final String? proxyProtocol;
  final int? statusCode;
  final int latencyMs;
  final String? errorCode;
  final String message;
  final String? hint;
  factory NetworkProxyTestResultModel.fromJson(Map<String, dynamic> j) =>
      NetworkProxyTestResultModel(
        ok: j['ok'] as bool,
        targetUrl: j['targetUrl'] as String,
        viaProxy: j['viaProxy'] as bool,
        proxyProtocol: j['proxyProtocol'] as String?,
        statusCode: j['statusCode'] as int?,
        latencyMs: j['latencyMs'] as int,
        errorCode: j['errorCode'] as String?,
        message: j['message'] as String,
        hint: j['hint'] as String?,
      );
  Map<String, dynamic> toJson() => {
    'ok': ok,
    'targetUrl': targetUrl,
    'viaProxy': viaProxy,
    'proxyProtocol': proxyProtocol,
    'statusCode': statusCode,
    'latencyMs': latencyMs,
    'errorCode': errorCode,
    'message': message,
    'hint': hint,
  };
}
