import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../di/service_registry.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_connection_qr.dart';
import 'account_profile_store.dart';
import 'gateway_api_exception.dart';
import 'gateway_endpoint.dart';
import 'relay_e2ee_http_client.dart';
import 'relay_e2ee_key_store.dart';

class AuthCaptchaChallenge {
  const AuthCaptchaChallenge({
    required this.captchaId,
    required this.imageSvg,
    required this.expiresInSeconds,
  });

  final String captchaId;
  final String imageSvg;
  final int expiresInSeconds;

  factory AuthCaptchaChallenge.fromJson(Map<String, dynamic> json) {
    final captchaId = json['captchaId']?.toString() ?? '';
    final imageSvg = json['imageSvg']?.toString() ?? '';
    final expiresInSeconds = int.tryParse(
      json['expiresInSeconds']?.toString() ?? '',
    );
    if (captchaId.isEmpty || imageSvg.isEmpty) {
      throw FormatException(AppText.current('验证码响应缺少必要信息，请刷新后重试。'));
    }

    return AuthCaptchaChallenge(
      captchaId: captchaId,
      imageSvg: imageSvg,
      expiresInSeconds: expiresInSeconds ?? 120,
    );
  }
}

class AuthService {
  const AuthService({this.keyStore, this.accountProfileStore});
  final RelayE2eeKeyStore? keyStore;
  final AccountProfileStore? accountProfileStore;

  Future<String> checkGateway(String baseUrl) async {
    try {
      final sanitizedBaseUrl = GatewayEndpoint.normalizeBaseUrl(baseUrl);
      final healthUri = GatewayEndpoint.healthUri(sanitizedBaseUrl);
      final response = await sharedRelayE2eeHttpClient
          .get(healthUri)
          .timeout(const Duration(seconds: 6));

      if (response.statusCode == 200) {
        try {
          final decoded = jsonDecode(response.body);
          if (decoded is Map<String, dynamic>) {
            await (keyStore ?? ServiceRegistry.relayE2eeKeyStore)
                .tryAutoPinFromHealthPayload(healthUri, decoded);
          }
        } catch (_) {}
        return AppText.current('网关在线，可以继续登录。');
      }

      if (response.statusCode == 404) {
        throw Exception(AppText.current('健康检查接口不存在，请确认网关版本和地址是否正确。'));
      }

      throw Exception(
        '${AppText.current('网关有响应，但状态异常（HTTP ')}${response.statusCode}${AppText.current('）。')}',
      );
    } on FormatException catch (error) {
      throw Exception(error.message);
    } on http.ClientException {
      throw Exception(AppText.current('无法连接到网关，请检查地址、端口或远端服务是否已启动。'));
    } on Exception catch (error) {
      final message = error.toString().replaceFirst('Exception: ', '');
      if (message.contains('TimeoutException')) {
        throw Exception(AppText.current('连接网关超时，请检查网络或确认远端服务是否已启动。'));
      }

      rethrow;
    }
  }

  Future<AuthCaptchaChallenge> fetchCaptcha(String baseUrl) async {
    try {
      final sanitizedBaseUrl = GatewayEndpoint.normalizeBaseUrl(baseUrl);
      final response = await sharedRelayE2eeHttpClient
          .get(GatewayEndpoint.buildCaptchaUri(sanitizedBaseUrl))
          .timeout(const Duration(seconds: 6));

      final json = jsonDecode(response.body) as Map<String, dynamic>;
      if (response.statusCode != 200) {
        throw Exception(
          json['message']?.toString() ?? AppText.current('获取验证码失败'),
        );
      }

      return AuthCaptchaChallenge.fromJson(json);
    } on FormatException catch (error) {
      throw Exception(error.message);
    } on http.ClientException {
      throw Exception(AppText.current('无法连接到网关，请检查地址、端口或远端服务是否已启动。'));
    } on Exception catch (error) {
      final message = error.toString().replaceFirst('Exception: ', '');
      if (message.contains('TimeoutException')) {
        throw Exception(AppText.current('获取验证码超时，请检查网关连接后重试。'));
      }

      rethrow;
    }
  }

  Future<AuthConfig> login({
    required String baseUrl,
    required String username,
    required String password,
    required String captchaId,
    required String captchaAnswer,
  }) async {
    try {
      final sanitizedBaseUrl = GatewayEndpoint.normalizeBaseUrl(baseUrl);
      final body = <String, String>{
        'username': username,
        'password': password,
        'captchaId': captchaId.trim(),
        'captchaAnswer': captchaAnswer.trim(),
      };

      final response = await sharedRelayE2eeHttpClient
          .post(
            GatewayEndpoint.buildLoginUri(sanitizedBaseUrl),
            headers: const {'Content-Type': 'application/json'},
            body: jsonEncode(body),
          )
          .timeout(const Duration(seconds: 10));

      final json = _tryDecodeJson(response.body);
      if (response.statusCode == 429) {
        final retryAfterSec = _parseRetryAfterSec(response, json);
        throw GatewayApiException(
          statusCode: 429,
          code: 'rate_limited',
          retryAfterSec: retryAfterSec,
          message: AppText.current('尝试过于频繁，请 $retryAfterSec 秒后重试'),
        );
      }
      if (response.statusCode != 200) {
        throw Exception(
          json?['message']?.toString() ?? AppText.current('登录失败'),
        );
      }
      final payload = json ?? const <String, dynamic>{};

      final config = AuthConfig(
        baseUrl: sanitizedBaseUrl,
        username: payload['username']?.toString() ?? username,
        token: payload['token']?.toString() ?? '',
      );
      if (payload['profile'] != null) {
        unawaited(
          (accountProfileStore ?? ServiceRegistry.accountProfileStore)
              .applyFromJson(config, payload['profile']),
        );
      }
      return config;
    } on FormatException catch (error) {
      throw Exception(error.message);
    } on http.ClientException {
      throw Exception(AppText.current('无法连接到网关，请检查地址、端口或远端服务是否已启动。'));
    } on Exception catch (error) {
      final message = error.toString().replaceFirst('Exception: ', '');
      if (message.contains('TimeoutException')) {
        throw Exception(AppText.current('登录超时，请检查网络或确认远端服务是否已启动。'));
      }

      rethrow;
    }
  }

  /// 访问令牌直登（支持 401 无效令牌、429 IP 限流与 404 老版本 Gateway 优雅降级）。
  Future<AuthConfig> tokenLogin({
    required String baseUrl,
    required String token,
  }) async {
    try {
      final sanitizedBaseUrl = GatewayEndpoint.normalizeBaseUrl(baseUrl);
      final response = await sharedRelayE2eeHttpClient
          .post(
            GatewayEndpoint.buildTokenLoginUri(sanitizedBaseUrl),
            headers: const {'Content-Type': 'application/json'},
            body: jsonEncode({'token': token.trim()}),
          )
          .timeout(const Duration(seconds: 10));

      final json = _tryDecodeJson(response.body);
      if (response.statusCode == 404) {
        throw GatewayApiException(
          statusCode: 404,
          code: 'token_login_unsupported',
          message: AppText.current('当前网关版本较旧，暂不支持令牌登录'),
        );
      }
      if (response.statusCode == 429) {
        final retryAfterSec = _parseRetryAfterSec(response, json);
        throw GatewayApiException(
          statusCode: 429,
          code: 'rate_limited',
          retryAfterSec: retryAfterSec,
          message: AppText.current('尝试过于频繁，请 $retryAfterSec 秒后重试'),
        );
      }
      if (response.statusCode == 401) {
        throw GatewayApiException(
          statusCode: 401,
          code: 'invalid_token',
          message: json?['message']?.toString().trim().isNotEmpty == true
              ? json!['message'].toString().trim()
              : AppText.current('访问令牌无效，请确认后重试'),
        );
      }
      if (response.statusCode != 200) {
        throw GatewayApiException(
          statusCode: response.statusCode,
          code: json?['error']?.toString() ?? 'token_login_failed',
          message: json?['message']?.toString() ?? AppText.current('登录失败'),
        );
      }

      final payload = json ?? const <String, dynamic>{};
      final resolvedToken = payload['token']?.toString() ?? '';
      if (resolvedToken.trim().isEmpty) {
        throw FormatException(AppText.current('令牌登录响应缺少认证信息。'));
      }

      final config = AuthConfig(
        baseUrl: sanitizedBaseUrl,
        username: payload['username']?.toString() ?? 'admin',
        token: resolvedToken,
      );
      if (payload['profile'] != null) {
        unawaited(
          (accountProfileStore ?? ServiceRegistry.accountProfileStore)
              .applyFromJson(config, payload['profile']),
        );
      }
      return config;
    } on FormatException catch (error) {
      throw Exception(error.message);
    } on http.ClientException {
      throw Exception(AppText.current('无法连接到网关，请检查地址、端口或远端服务是否已启动。'));
    } on Exception catch (error) {
      final message = error.toString().replaceFirst('Exception: ', '');
      if (message.contains('TimeoutException')) {
        throw Exception(AppText.current('登录超时，请检查网络或确认远端服务是否已启动。'));
      }

      rethrow;
    }
  }

  Future<AuthConfig> qrLogin(GatewayConnectionQrPayload payload) async {
    try {
      final sanitizedBaseUrl = GatewayEndpoint.normalizeBaseUrl(
        payload.baseUrl,
      );
      await (keyStore ?? ServiceRegistry.relayE2eeKeyStore).pinFromQrPayload(
        baseUrl: sanitizedBaseUrl,
        e2eePublicKey: payload.e2eePk,
      );
      final lanBaseUrl = _normalizeOptionalBaseUrl(payload.lanBaseUrl);
      final body = <String, String>{
        'pairingToken': payload.pairingToken,
        'baseUrl': sanitizedBaseUrl,
      };
      if (lanBaseUrl != null) {
        body['lanBaseUrl'] = lanBaseUrl;
      }

      final response = await sharedRelayE2eeHttpClient
          .post(
            GatewayEndpoint.buildQrLoginUri(sanitizedBaseUrl),
            headers: const {'Content-Type': 'application/json'},
            body: jsonEncode(body),
          )
          .timeout(const Duration(seconds: 10));

      final json = jsonDecode(response.body) as Map<String, dynamic>;
      if (response.statusCode != 200) {
        throw Exception(
          json['message']?.toString() ?? AppText.current('扫码登录失败'),
        );
      }

      final token = json['token']?.toString() ?? '';
      if (token.trim().isEmpty) {
        throw FormatException(AppText.current('扫码登录响应缺少认证信息。'));
      }

      final responseBaseUrl = GatewayEndpoint.normalizeBaseUrl(
        json['baseUrl']?.toString() ?? sanitizedBaseUrl,
      );
      final responseLanBaseUrl = _normalizeOptionalBaseUrl(
        json['lanBaseUrl']?.toString() ?? lanBaseUrl,
      );

      final config = AuthConfig(
        baseUrl: responseBaseUrl,
        username: json['username']?.toString() ?? payload.username ?? 'admin',
        token: token,
        lanBaseUrl: responseLanBaseUrl,
        connectionMode: GatewayConnectionMode.autoLan,
      );
      if (json['profile'] != null) {
        unawaited(
          (accountProfileStore ?? ServiceRegistry.accountProfileStore)
              .applyFromJson(config, json['profile']),
        );
      }
      return config;
    } on FormatException catch (error) {
      throw Exception(error.message);
    } on http.ClientException {
      throw Exception(AppText.current('无法连接到网关，请检查地址、端口或确认远端服务是否已启动。'));
    } on Exception catch (error) {
      final message = error.toString().replaceFirst('Exception: ', '');
      if (message.contains('TimeoutException')) {
        throw Exception(AppText.current('扫码登录超时，请检查网络或重新刷新二维码。'));
      }

      rethrow;
    }
  }
}

String? _normalizeOptionalBaseUrl(String? value) {
  final trimmed = value?.trim();
  if (trimmed == null || trimmed.isEmpty) {
    return null;
  }
  return GatewayEndpoint.normalizeBaseUrl(trimmed);
}

Map<String, dynamic>? _tryDecodeJson(String body) {
  try {
    final decoded = jsonDecode(body);
    return decoded is Map<String, dynamic> ? decoded : null;
  } catch (_) {
    return null;
  }
}

int _parseRetryAfterSec(http.Response response, Map<String, dynamic>? json) {
  final rawJson = json?['retryAfterSec'];
  if (rawJson is num && rawJson.isFinite && rawJson > 0) {
    return rawJson.ceil();
  }
  final header = int.tryParse(response.headers['retry-after']?.trim() ?? '');
  if (header != null && header > 0) {
    return header;
  }
  return 60;
}
