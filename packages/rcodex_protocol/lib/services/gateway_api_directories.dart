part of 'gateway_api.dart';

typedef DirectoryListing = ({
  String path,
  String? parentPath,
  List<DirectoryEntryModel> entries,
  bool truncated,
  bool? isWithinAllowedRoots,
});

extension _DirectoryGatewayRequests on _GatewayApiBase {
  Future<DirectoryListing> _listDirectory(
    AuthConfig config,
    String path, {
    required bool directoriesOnly,
    required bool allowOutsideRoots,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/filesystem/list',
          queryParameters: {
            'path': path,
            if (directoriesOnly) 'directoriesOnly': '1',
            if (allowOutsideRoots) 'allowOutsideRoots': '1',
          },
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode == 404 && json?['message'] == null) {
      throw Exception(ProtocolText.current('目录接口不存在，请检查网关地址是否只填写到域名或端口。'));
    }
    if (response.statusCode != 200 || json == null) {
      throw _responseException(response, '加载目录列表失败');
    }
    return (
      path: json['path'] as String? ?? path,
      parentPath: json['parentPath'] as String?,
      entries: ((json['entries'] as List?) ?? const [])
          .map(
            (item) => DirectoryEntryModel.fromJson(
              (item as Map).cast<String, dynamic>(),
            ),
          )
          .where((entry) => !directoriesOnly || entry.isDirectory)
          .toList(growable: false),
      truncated: json['truncated'] == true,
      isWithinAllowedRoots: json['isWithinAllowedRoots'] as bool?,
    );
  }

  Future<({String path, WorkspaceRootsModel roots})> _addWorkspaceRoot(
    AuthConfig config,
    String path,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/filesystem/roots'),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'path': path}),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '添加授权目录失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    final canonicalPath = json?['path'];
    if (json == null ||
        canonicalPath is! String ||
        canonicalPath.trim().isEmpty ||
        json['roots'] is! List) {
      throw Exception(ProtocolText.current('授权目录响应无效，请重试。'));
    }
    final roots = WorkspaceRootsModel.fromJson(json);
    if (!roots.coversPath(canonicalPath)) {
      throw Exception(ProtocolText.current('授权目录响应无效，请重试。'));
    }
    return (path: canonicalPath, roots: roots);
  }
}
