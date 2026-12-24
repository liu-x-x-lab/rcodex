part of 'gateway_api.dart';

/// 匿名使用统计：把 App 信息交给 Gateway，由 Gateway 每天汇总上报。
extension UsageReportGatewayApi on GatewayApi {
  Future<bool> sendAppUsageReport(
    AuthConfig config,
    Map<String, String> payload,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effective, '/app/usage-report'),
        headers: _headers(effective),
        body: jsonEncode(payload),
      ),
    );
    // 老 Gateway 没有该接口（404）时也视为已处理，避免每次打开都重复请求。
    return response.statusCode == 202 || response.statusCode == 404;
  }
}
