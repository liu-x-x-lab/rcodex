part of 'gateway_api.dart';

mixin _GatewayApiProxy on _GatewayApiBase {
  Future<NetworkProxySettingsModel> fetchSystemProxySettings(
    AuthConfig config,
  ) async => NetworkProxySettingsModel.fromJson(await _proxyRequest(config));
  Future<NetworkProxySettingsModel> updateSystemProxySettings(
    AuthConfig config,
    NetworkProxyUpdateInput input,
  ) async => NetworkProxySettingsModel.fromJson(
    await _proxyRequest(config, body: input.toJson()),
  );
  Future<NetworkProxyTestResultModel> testSystemProxySettings(
    AuthConfig config, {
    NetworkProxyUpdateInput? draft,
    String? targetUrl,
  }) async => NetworkProxyTestResultModel.fromJson(
    await _proxyRequest(
      config,
      test: true,
      body: {
        if (draft != null) 'draft': draft.toJson(),
        if (targetUrl != null && targetUrl.trim().isNotEmpty)
          'targetUrl': targetUrl.trim(),
      },
    ),
  );

  Future<Map<String, dynamic>> _proxyRequest(
    AuthConfig config, {
    Map<String, dynamic>? body,
    bool test = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) {
        final uri = GatewayEndpoint.buildHttpUri(
          effective,
          test ? '/console-api/system/proxy/test' : '/console-api/system/proxy',
        );
        final headers = _headers(effective);
        if (body == null) return _gatewayHttpClient.get(uri, headers: headers);
        return test
            ? _gatewayHttpClient.post(
                uri,
                headers: headers,
                body: jsonEncode(body),
              )
            : _gatewayHttpClient.put(
                uri,
                headers: headers,
                body: jsonEncode(body),
              );
        // 测试与保存均只执行一次，避免切换链路时重复提交。
      },
      retryPrimaryOnFailure: body == null,
      timeout: Duration(seconds: body == null ? 8 : 15),
    );
    if (response.statusCode != 200)
      throw HttpException('HTTP ${response.statusCode}');
    return jsonDecode(response.body) as Map<String, dynamic>;
  }
}
