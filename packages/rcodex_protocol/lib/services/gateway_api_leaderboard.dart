part of 'gateway_api.dart';

const String _kLeaderboardRoot = '/console-api/leaderboard';
const String _kUsageReportSettingsRoute = '/console-api/usage-report';
const int _kLeaderboardProfileMaxBytes = 4096;
const int _kUsageReportPatchMaxBytes = 8192;
const int _kLeaderboardAvatarMaxBytes = 32768;
final RegExp _kAvatarHashHexPattern = RegExp(r'^[a-f0-9]{64}$');

extension LeaderboardGatewayApi on GatewayApi {
  /// GET /console-api/leaderboard?period=&page=&pageSize=20
  Future<LeaderboardBoardModel> fetchLeaderboardBoard(
    AuthConfig config, {
    LeaderboardPeriod period = LeaderboardPeriod.today,
    int page = 1,
    int pageSize = 20,
  }) async {
    final safePage = page.clamp(1, 5);
    final safePageSize = pageSize.clamp(1, 20);
    final response = await _withResolvedConfig(
      config,
      (effective) => _sendLeaderboardRequest(
        effective,
        method: 'GET',
        route: _kLeaderboardRoot,
        queryParameters: <String, String>{
          'period': period.apiValue,
          'page': '$safePage',
          'pageSize': '$safePageSize',
        },
        headers: _headers(effective),
      ),
    );
    if (response.statusCode != 200) {
      throw _leaderboardError(response, '获取排行榜失败');
    }
    final json = _tryDecodeJsonObject(
      utf8.decode(response.bodyBytes, allowMalformed: true),
    );
    final board = LeaderboardBoardModel.tryFromJson(json);
    if (board == null) {
      throw GatewayApiException(
        statusCode: response.statusCode,
        code: 'leaderboard_incompatible_payload',
        message: ProtocolText.current('排行榜数据格式暂不兼容，请升级应用或网关。'),
      );
    }
    return board;
  }

  /// GET /console-api/leaderboard/badges
  Future<LeaderboardBadgeShowcaseModel> fetchLeaderboardBadges(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _sendLeaderboardRequest(
        effective,
        method: 'GET',
        route: '$_kLeaderboardRoot/badges',
        headers: _headers(effective),
      ),
    );
    if (response.statusCode != 200) {
      throw _leaderboardError(response, '获取成就馆失败');
    }
    final json = _tryDecodeJsonObject(
      utf8.decode(response.bodyBytes, allowMalformed: true),
    );
    final showcase = LeaderboardBadgeShowcaseModel.tryFromJson(json);
    if (showcase == null) {
      throw GatewayApiException(
        statusCode: response.statusCode,
        code: 'leaderboard_incompatible_payload',
        message: ProtocolText.current('成就数据格式暂不兼容，请升级应用或网关。'),
      );
    }
    return showcase;
  }

  /// POST /console-api/leaderboard/sync（无 body，30s，禁止自动重试）。
  Future<LeaderboardSyncResultModel> syncLeaderboard(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _sendLeaderboardRequest(
        effective,
        method: 'POST',
        route: '$_kLeaderboardRoot/sync',
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 30),
    );
    if (response.statusCode != 200) {
      throw _leaderboardError(response, '同步榜单失败');
    }
    final json = _tryDecodeJsonObject(
      utf8.decode(response.bodyBytes, allowMalformed: true),
    );
    final result = LeaderboardSyncResultModel.tryFromJson(json);
    if (result == null) {
      throw GatewayApiException(
        statusCode: response.statusCode,
        code: 'leaderboard_incompatible_payload',
        message: ProtocolText.current('同步回执格式异常，请刷新确认状态。'),
      );
    }
    return result;
  }

  /// POST /console-api/leaderboard/freeze（无 body，20s，禁止自动重试）。
  Future<LeaderboardFreezeResultModel> freezeLeaderboardRank(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _sendLeaderboardRequest(
        effective,
        method: 'POST',
        route: '$_kLeaderboardRoot/freeze',
        headers: _headers(effective),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 20),
    );
    if (response.statusCode != 200) {
      throw _leaderboardError(response, '开启休假冻结失败');
    }
    final json = _tryDecodeJsonObject(
      utf8.decode(response.bodyBytes, allowMalformed: true),
    );
    final result = LeaderboardFreezeResultModel.tryFromJson(json);
    if (result == null) {
      throw GatewayApiException(
        statusCode: response.statusCode,
        code: 'leaderboard_incompatible_payload',
        message: ProtocolText.current('休假冻结回执格式异常，请刷新确认状态。'),
      );
    }
    return result;
  }

  /// PATCH /console-api/leaderboard/profile（JSON <= 4096 B，20s，禁止自动重试）。
  Future<LeaderboardProfileUpdateResultModel> patchLeaderboardProfile(
    AuthConfig config,
    LeaderboardProfilePatchInput input,
  ) async {
    final encoded = utf8.encode(jsonEncode(input.toJson()));
    if (encoded.length > _kLeaderboardProfileMaxBytes) {
      throw GatewayApiException(
        statusCode: 413,
        code: 'request_body_too_large',
        message: ProtocolText.current('提交内容过长，请精简后重试。'),
      );
    }
    final response = await _withResolvedConfig(
      config,
      (effective) => _sendLeaderboardRequest(
        effective,
        method: 'PATCH',
        route: '$_kLeaderboardRoot/profile',
        headers: _headers(effective),
        bodyBytes: encoded,
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 20),
    );
    if (response.statusCode != 200) {
      throw _leaderboardError(response, '更新榜单资料失败');
    }
    final json = _tryDecodeJsonObject(
      utf8.decode(response.bodyBytes, allowMalformed: true),
    );
    final result = LeaderboardProfileUpdateResultModel.tryFromJson(json);
    if (result == null) {
      throw GatewayApiException(
        statusCode: response.statusCode,
        code: 'leaderboard_incompatible_payload',
        message: ProtocolText.current('资料更新回执格式异常，请刷新确认状态。'),
      );
    }
    return result;
  }

  /// PUT /console-api/leaderboard/avatar（仅允许重新编码后的 WebP/PNG，<= 32768 B，魔数校验，20s，禁止自动重试）。
  Future<LeaderboardAvatarUploadResultModel> uploadLeaderboardAvatar(
    AuthConfig config, {
    required Uint8List bytes,
    required String contentType,
  }) async {
    final mime = contentType.split(';').first.trim().toLowerCase();
    if (bytes.isEmpty || bytes.length > _kLeaderboardAvatarMaxBytes) {
      throw GatewayApiException(
        statusCode: 413,
        code: 'avatar_too_large',
        message: ProtocolText.current('头像缩略图过大，请重新选择图片。'),
      );
    }
    if ((mime != 'image/png' && mime != 'image/webp') ||
        !_matchesLeaderboardImageMagic(bytes, mime)) {
      throw GatewayApiException(
        statusCode: 400,
        code: 'invalid_avatar',
        message: ProtocolText.current('仅支持重新编码后的 PNG 或 WebP 头像缩略图。'),
      );
    }
    final response = await _withResolvedConfig(
      config,
      (effective) {
        final headers = <String, String>{
          ..._headers(effective),
          'Content-Type': mime,
        };
        return _sendLeaderboardRequest(
          effective,
          method: 'PUT',
          route: '$_kLeaderboardRoot/avatar',
          headers: headers,
          bodyBytes: bytes,
        );
      },
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 20),
    );
    if (response.statusCode != 200) {
      throw _leaderboardError(response, '同步榜单头像失败');
    }
    final json = _tryDecodeJsonObject(
      utf8.decode(response.bodyBytes, allowMalformed: true),
    );
    final result = LeaderboardAvatarUploadResultModel.tryFromJson(json);
    if (result == null) {
      throw GatewayApiException(
        statusCode: response.statusCode,
        code: 'leaderboard_incompatible_payload',
        message: ProtocolText.current('头像同步回执格式异常。'),
      );
    }
    return result;
  }

  /// GET /console-api/leaderboard/avatars/{hash}（本地拼接合法 64 位小写 hex，校验类型、<=32768 B 与 SHA-256）。
  Future<LeaderboardAvatarBinaryModel> fetchLeaderboardAvatar(
    AuthConfig config,
    String avatarHash,
  ) async {
    final normalizedHash = avatarHash.trim();
    if (!_kAvatarHashHexPattern.hasMatch(normalizedHash)) {
      throw GatewayApiException(
        statusCode: 400,
        code: 'invalid_avatar_hash',
        message: ProtocolText.current('头像标识无效。'),
      );
    }
    final response = await _withResolvedConfig(
      config,
      (effective) => _sendLeaderboardRequest(
        effective,
        method: 'GET',
        route: '$_kLeaderboardRoot/avatars/$normalizedHash',
        headers: _authHeaders(effective),
      ),
    );
    if (response.statusCode != 200) {
      throw _leaderboardError(response, '加载头像失败');
    }
    final bytes = response.bodyBytes;
    if (bytes.isEmpty || bytes.length > _kLeaderboardAvatarMaxBytes) {
      throw GatewayApiException(
        statusCode: 413,
        code: 'avatar_too_large',
        message: ProtocolText.current('头像体积超出限制。'),
      );
    }
    final contentType = (response.headers['content-type'] ?? '')
        .split(';')
        .first
        .trim()
        .toLowerCase();
    if (!_matchesLeaderboardImageMagic(bytes, contentType)) {
      throw GatewayApiException(
        statusCode: 400,
        code: 'invalid_avatar',
        message: ProtocolText.current('头像文件格式无效。'),
      );
    }
    final actualHash = sha256.convert(bytes).toString();
    if (actualHash != normalizedHash) {
      throw GatewayApiException(
        statusCode: 409,
        code: 'avatar_hash_mismatch',
        message: ProtocolText.current('头像校验不一致。'),
      );
    }
    return LeaderboardAvatarBinaryModel(
      bytes: bytes,
      contentType: contentType,
      sha256Hex: actualHash,
    );
  }

  /// GET /console-api/usage-report
  Future<UsageReportSettingsModel> fetchUsageReportSettings(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effective) => _sendLeaderboardRequest(
        effective,
        method: 'GET',
        route: _kUsageReportSettingsRoute,
        headers: _headers(effective),
      ),
    );
    if (response.statusCode != 200) {
      throw _leaderboardError(response, '获取匿名统计配置失败');
    }
    final json = _tryDecodeJsonObject(
      utf8.decode(response.bodyBytes, allowMalformed: true),
    );
    final settings = UsageReportSettingsModel.tryFromJson(json);
    if (settings == null) {
      throw GatewayApiException(
        statusCode: response.statusCode,
        code: 'usage_report_incompatible_payload',
        message: ProtocolText.current('统计配置格式暂不兼容。'),
      );
    }
    return settings;
  }

  /// POST /console-api/usage-report（JSON <= 8192 B，15s，禁止自动重试）。
  Future<UsageReportSettingsModel> updateUsageReportSettings(
    AuthConfig config,
    UsageReportPatchInput patch,
  ) async {
    if (patch.isEmpty) {
      throw GatewayApiException(
        statusCode: 400,
        code: 'usage_report_enabled_required',
        message: ProtocolText.current('请至少修改一项统计设置。'),
      );
    }
    if (patch.tokenReportIntervalMinutes != null &&
        !kLeaderboardReportIntervals.contains(
          patch.tokenReportIntervalMinutes,
        )) {
      throw GatewayApiException(
        statusCode: 400,
        code: 'invalid_report_interval',
        message: ProtocolText.current('请选择有效的上报频率。'),
      );
    }
    final encoded = utf8.encode(jsonEncode(patch.toJson()));
    if (encoded.length > _kUsageReportPatchMaxBytes) {
      throw GatewayApiException(
        statusCode: 413,
        code: 'request_body_too_large',
        message: ProtocolText.current('提交内容过长。'),
      );
    }
    final response = await _withResolvedConfig(
      config,
      (effective) => _sendLeaderboardRequest(
        effective,
        method: 'POST',
        route: _kUsageReportSettingsRoute,
        headers: _headers(effective),
        bodyBytes: encoded,
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 15),
    );
    if (response.statusCode != 200) {
      throw _leaderboardError(response, '保存匿名统计设置失败');
    }
    final json = _tryDecodeJsonObject(
      utf8.decode(response.bodyBytes, allowMalformed: true),
    );
    final settings = UsageReportSettingsModel.tryFromJson(json);
    if (settings == null) {
      throw GatewayApiException(
        statusCode: response.statusCode,
        code: 'usage_report_incompatible_payload',
        message: ProtocolText.current('统计配置回执格式异常。'),
      );
    }
    return settings;
  }

  Future<http.Response> _sendLeaderboardRequest(
    AuthConfig effective, {
    required String method,
    required String route,
    Map<String, String>? queryParameters,
    required Map<String, String> headers,
    List<int>? bodyBytes,
  }) async {
    final uri = GatewayEndpoint.buildHttpUri(
      effective,
      route,
      queryParameters: queryParameters,
    );
    final request = http.Request(method, uri);
    // 禁止自动跟随重定向，防止凭据被跨源转发。
    request.followRedirects = false;
    request.headers.addAll(headers);
    if (bodyBytes != null) {
      request.bodyBytes = bodyBytes;
    }
    final streamed = await _gatewayHttpClient.send(request);
    final response = await http.Response.fromStream(streamed);
    if (response.statusCode >= 300 && response.statusCode < 400) {
      throw GatewayApiException(
        statusCode: response.statusCode,
        code: 'redirect_rejected',
        message: ProtocolText.current('服务响应了未预期的重定向，已拦截以保护登录凭据。'),
      );
    }
    return response;
  }

  GatewayApiException _leaderboardError(
    http.Response response,
    String fallback,
  ) {
    final json = _tryDecodeJsonObject(
      utf8.decode(response.bodyBytes, allowMalformed: true),
    );
    final code = json?['error']?.toString().trim();
    final retryAfterSec = _parseRetryAfterSec(json, response.headers);
    final message = _mapLeaderboardErrorMessage(
      statusCode: response.statusCode,
      code: code,
      fallback: fallback,
    );
    return GatewayApiException(
      statusCode: response.statusCode,
      code: code != null && code.isNotEmpty ? code : null,
      retryAfterSec: retryAfterSec,
      message: ProtocolText.current(message),
    );
  }
}

int? _parseRetryAfterSec(
  Map<String, dynamic>? json,
  Map<String, String> headers,
) {
  final rawJson = json?['retryAfterSec'];
  if (rawJson is int && rawJson >= 0) return rawJson;
  if (rawJson is num && rawJson.isFinite && rawJson >= 0) {
    return rawJson.ceil();
  }
  final parsedJson = int.tryParse(rawJson?.toString() ?? '');
  if (parsedJson != null && parsedJson >= 0) return parsedJson;
  final rawHeader = headers['retry-after']?.trim();
  if (rawHeader != null && rawHeader.isNotEmpty) {
    final parsedHeader = int.tryParse(rawHeader);
    if (parsedHeader != null && parsedHeader >= 0) return parsedHeader;
  }
  return null;
}

String _mapLeaderboardErrorMessage({
  required int statusCode,
  required String? code,
  required String fallback,
}) {
  switch (code) {
    case 'unauthorized':
      return '登录已失效，请重新登录后再试。';
    case 'forbidden':
      return '当前账号无权执行该操作。';
    case 'telemetry_disabled':
      return '匿名统计未开启，请先开启后再试。';
    case 'usage_report_locked':
      return '当前服务端已由环境变量锁定匿名统计设置。';
    case 'sync_cooldown':
      return '同步过于频繁，请稍后再试。';
    case 'already_frozen':
      return '当前已处于休假冻结状态。';
    case 'freeze_quota_exhausted':
      return '本月休假冻结额度已用完。';
    case 'invalid_nickname':
    case 'invalid_display_name':
    case 'display_name_required':
      return '昵称需为 2–24 个字符，且不能包含网址或受限词。';
    case 'invalid_report_interval':
      return '请选择有效的上报频率。';
    case 'avatar_too_large':
      return '头像缩略图过大，请重新选择图片。';
    case 'invalid_avatar':
      return '头像图片格式无效，请重新选择。';
    case 'avatar_changed':
      return '账号头像已更新，请重新同步。';
    case 'identity_conflict':
      return '当前身份状态已变化，请刷新后再试。';
    case 'profile_busy':
    case 'rate_limited':
      return '操作过于频繁，请稍后重试。';
    case 'relay_unavailable':
      return '暂时无法连接榜单服务，请稍后重试。';
  }
  switch (statusCode) {
    case 401:
      return '登录已失效，请重新登录后再试。';
    case 403:
      return '当前账号无权执行该操作。';
    case 404:
      return '当前服务端暂未启用排行榜功能。';
    case 409:
      return '当前状态已变化，请刷新后重试。';
    case 413:
      return '提交内容超出大小限制。';
    case 429:
      return '操作过于频繁，请稍后重试。';
    case 502:
    case 503:
    case 504:
      return '暂时无法连接榜单服务，请稍后重试。';
    default:
      return fallback;
  }
}

bool _matchesLeaderboardImageMagic(Uint8List bytes, String mime) {
  if (bytes.length < 12) return false;
  switch (mime) {
    case 'image/png':
      return bytes[0] == 0x89 &&
          bytes[1] == 0x50 &&
          bytes[2] == 0x4E &&
          bytes[3] == 0x47 &&
          bytes[4] == 0x0D &&
          bytes[5] == 0x0A &&
          bytes[6] == 0x1A &&
          bytes[7] == 0x0A;
    case 'image/jpeg':
      return bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF;
    case 'image/webp':
      return bytes[0] == 0x52 &&
          bytes[1] == 0x49 &&
          bytes[2] == 0x46 &&
          bytes[3] == 0x46 &&
          bytes[8] == 0x57 &&
          bytes[9] == 0x45 &&
          bytes[10] == 0x42 &&
          bytes[11] == 0x50;
    default:
      return false;
  }
}
