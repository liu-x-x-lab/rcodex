import '../l10n/protocol_text.dart';
import '../services/gateway_endpoint.dart';

class GatewayConnectionQrPayload {
  const GatewayConnectionQrPayload({
    required this.baseUrl,
    required this.pairingToken,
    this.lanBaseUrl,
    this.e2eePk,
    this.name,
    this.username,
  });

  final String baseUrl;
  final String pairingToken;
  final String? lanBaseUrl;
  final String? e2eePk;
  final String? name;
  final String? username;

  static GatewayConnectionQrPayload parse(String rawValue) {
    final value = rawValue.trim();
    if (value.isEmpty) {
      throw FormatException(ProtocolText.current('这不是 rCodex Gateway 登录二维码'));
    }

    final uri = Uri.tryParse(value);
    if (uri == null) {
      throw FormatException(ProtocolText.current('这不是 rCodex Gateway 登录二维码'));
    }

    final isGatewayConnect =
        uri.scheme == 'rcodex-gateway' &&
        (uri.host == 'login' || uri.path.replaceAll('/', '') == 'login');
    if (!isGatewayConnect) {
      throw FormatException(ProtocolText.current('这不是 rCodex Gateway 登录二维码'));
    }

    final baseUrl = uri.queryParameters['baseUrl']?.trim();
    final pairingToken = uri.queryParameters['pairingToken']?.trim();
    if (baseUrl == null ||
        baseUrl.isEmpty ||
        pairingToken == null ||
        pairingToken.isEmpty) {
      throw FormatException(ProtocolText.current('这不是 rCodex Gateway 登录二维码'));
    }
    final lanBaseUrl = uri.queryParameters['lanBaseUrl']?.trim();
    final e2eePk = uri.queryParameters['e2eePk']?.trim();

    return GatewayConnectionQrPayload(
      baseUrl: GatewayEndpoint.normalizeBaseUrl(baseUrl),
      lanBaseUrl: lanBaseUrl == null || lanBaseUrl.isEmpty
          ? null
          : GatewayEndpoint.normalizeBaseUrl(lanBaseUrl),
      e2eePk: e2eePk == null || e2eePk.isEmpty ? null : e2eePk,
      pairingToken: pairingToken,
      name: uri.queryParameters['name']?.trim(),
      username: uri.queryParameters['username']?.trim(),
    );
  }
}
