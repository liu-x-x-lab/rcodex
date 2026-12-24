part of 'gateway_api.dart';

mixin _GatewayApiVoucher on _GatewayApiBase {
  Future<VoucherStatusModel> fetchVoucherStatus(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/voucher/status',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '获取 TokenZ 体验算力状态失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的体验算力状态。'));
    }
    return VoucherStatusModel.fromJson(json);
  }

  Future<VoucherUpgradeResultModel> upgradeVoucherKey(
    AuthConfig config, {
    required String apiKey,
    bool refreshModels = true,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/providers/voucher/upgrade-key',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'apiKey': apiKey,
          'refreshModels': refreshModels,
        }),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 20),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '兑换体验码或升级 API Key 失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的兑换结果。'));
    }
    return VoucherUpgradeResultModel.fromJson(json);
  }
}
