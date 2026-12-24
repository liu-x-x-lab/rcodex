part of 'gateway_api.dart';

extension AccountProfileGatewayApi on GatewayApi {
  Future<AccountProfileModel> fetchAccountProfile(AuthConfig config) async {
    return _withResolvedConfig(config, (effective) async {
      final response = await _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effective, '/account/profile'),
        headers: _headers(effective),
      );
      if (response.statusCode == 404) {
        throw GatewayApiException(
          statusCode: 404,
          code: 'account_profile_unsupported',
          message: ProtocolText.current('当前网关暂不支持修改个人资料'),
        );
      }
      if (response.statusCode != 200) {
        throw _responseException(response, '获取个人资料失败');
      }
      final json = _tryDecodeJsonObject(response.body);
      final profile = AccountProfileModel.tryFromJson(json?['profile'] ?? json);
      if (profile == null) {
        throw GatewayApiException(
          message: ProtocolText.current('网关返回的个人资料格式异常。'),
        );
      }
      return profile;
    });
  }

  Future<AccountProfileModel> updateAccountProfile(
    AuthConfig config, {
    String? displayName,
    String? avatarPresetId,
  }) async {
    final body = <String, dynamic>{};
    if (displayName != null) {
      body['displayName'] = displayName;
    }
    if (avatarPresetId != null && avatarPresetId.trim().isNotEmpty) {
      body['avatarMode'] = 'preset';
      body['avatarPresetId'] = avatarPresetId.trim();
    }

    final response = await _withResolvedConfig(
      config,
      (effective) => _gatewayHttpClient.patch(
        GatewayEndpoint.buildHttpUri(effective, '/account/profile'),
        headers: _headers(effective),
        body: jsonEncode(body),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode == 404) {
      throw GatewayApiException(
        statusCode: 404,
        code: 'account_profile_unsupported',
        message: ProtocolText.current('当前网关暂不支持修改个人资料'),
      );
    }
    if (response.statusCode != 200) {
      throw _responseException(response, '保存个人资料失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    final profile = AccountProfileModel.tryFromJson(json?['profile'] ?? json);
    if (profile == null) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的个人资料格式异常。'),
      );
    }
    return profile;
  }

  Future<AccountProfileModel> uploadAccountAvatar(
    AuthConfig config, {
    required Uint8List bytes,
    String fileName = 'avatar.png',
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effective) async {
        final request = http.MultipartRequest(
          'POST',
          GatewayEndpoint.buildHttpUri(effective, '/account/avatar'),
        );
        request.headers.addAll(_authHeaders(effective));
        request.files.add(
          http.MultipartFile.fromBytes(
            'file',
            bytes,
            filename: fileName.trim().isNotEmpty
                ? fileName.trim()
                : 'avatar.png',
          ),
        );
        final streamed = await _gatewayHttpClient.send(request);
        return http.Response.fromStream(streamed);
      },
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 45),
    );
    if (response.statusCode == 404) {
      throw GatewayApiException(
        statusCode: 404,
        code: 'account_profile_unsupported',
        message: ProtocolText.current('当前网关暂不支持上传个人头像'),
      );
    }
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '上传个人头像失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    final profile = AccountProfileModel.tryFromJson(json?['profile'] ?? json);
    if (profile == null) {
      throw GatewayApiException(
        message: ProtocolText.current('网关返回的个人资料格式异常。'),
      );
    }
    return profile;
  }
}
