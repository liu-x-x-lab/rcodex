part of 'gateway_api.dart';

mixin _GatewayApiUserPlugins on _GatewayApiBase {
  Future<UserPluginsListResponse> fetchUserPlugins(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/user-plugins'),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载插件列表失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件列表数据。'));
    }
    return UserPluginsListResponse.fromJson(json);
  }

  Future<UserPluginsListResponse> rescanUserPlugins(AuthConfig config) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, '/user-plugins/rescan'),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '重新扫描插件目录失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件扫描结果。'));
    }
    return UserPluginsListResponse.fromJson(json);
  }

  Future<PluginBatchUpdateCheckResponse> checkAllPluginUpdates(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/check-updates',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 45),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '批量检查插件更新失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的更新检查结果。'));
    }
    return PluginBatchUpdateCheckResponse.fromJson(json);
  }

  Future<({UserPluginModel plugin, PluginUpdateCheckItemModel result})>
  checkPluginUpdate(AuthConfig config, String id) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/${Uri.encodeComponent(id)}/check-update',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 25),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '检查插件更新失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['plugin'] is! Map || json['result'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件更新检查结果。'));
    }
    return (
      plugin: UserPluginModel.fromJson(
        (json['plugin'] as Map).cast<String, dynamic>(),
      ),
      result: PluginUpdateCheckItemModel.fromJson(
        (json['result'] as Map).cast<String, dynamic>(),
      ),
    );
  }

  Future<PluginMutationResponse> installGitPlugin(
    AuthConfig config,
    InstallGitPluginRequest body,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/install-git',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(body.toJson()),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 35),
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '安装 Git 插件失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件安装结果。'));
    }
    return PluginMutationResponse.fromJson(json);
  }

  Future<PluginMutationResponse> scaffoldPlugin(
    AuthConfig config,
    ScaffoldPluginRequest body,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/scaffold',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(body.toJson()),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '创建脚手架插件失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件创建结果。'));
    }
    return PluginMutationResponse.fromJson(json);
  }

  Future<PluginMutationResponse> enablePlugin(
    AuthConfig config,
    String id, {
    bool confirmPermissions = false,
  }) => _postPluginAction(
    config,
    '/user-plugins/${Uri.encodeComponent(id)}/enable',
    body: confirmPermissions ? const {'confirmPermissions': true} : const {},
    failureMessage: '启用插件失败',
  );

  Future<PluginMutationResponse> disablePlugin(AuthConfig config, String id) =>
      _postPluginAction(
        config,
        '/user-plugins/${Uri.encodeComponent(id)}/disable',
        failureMessage: '停用插件失败',
      );

  Future<PluginMutationResponse> updatePlugin(AuthConfig config, String id) =>
      _postPluginAction(
        config,
        '/user-plugins/${Uri.encodeComponent(id)}/update',
        timeout: const Duration(seconds: 35),
        failureMessage: '更新插件失败',
      );

  Future<PluginMutationResponse> rollbackPlugin(AuthConfig config, String id) =>
      _postPluginAction(
        config,
        '/user-plugins/${Uri.encodeComponent(id)}/rollback',
        failureMessage: '回滚插件版本失败',
      );

  Future<PluginMutationResponse> resetPluginHooks(
    AuthConfig config,
    String id,
  ) => _postPluginAction(
    config,
    '/user-plugins/${Uri.encodeComponent(id)}/hooks/reset',
    failureMessage: '重置插件 Hook 状态失败',
  );

  Future<PluginMutationResponse> clearPluginHookLogs(
    AuthConfig config,
    String id,
  ) => _postPluginAction(
    config,
    '/user-plugins/${Uri.encodeComponent(id)}/hooks/clear-logs',
    failureMessage: '清空插件 Hook 日志失败',
  );

  Future<PluginMutationResponse> _postPluginAction(
    AuthConfig config,
    String path, {
    Map<String, dynamic>? body,
    Duration? timeout,
    required String failureMessage,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(effectiveConfig, path),
        headers: _headers(effectiveConfig),
        body: body != null ? jsonEncode(body) : null,
      ),
      retryPrimaryOnFailure: false,
      timeout: timeout,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, failureMessage);
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件操作结果。'));
    }
    return PluginMutationResponse.fromJson(json);
  }

  Future<PluginMutationResponse> updatePluginSettings(
    AuthConfig config,
    String id, {
    required Map<String, dynamic> values,
    List<String>? clearSecrets,
    bool confirmPermissions = false,
    Map<String, PluginUiOverrideModel>? uiOverrides,
  }) async {
    final body = <String, dynamic>{
      'values': values,
      if (clearSecrets != null && clearSecrets.isNotEmpty)
        'clearSecrets': clearSecrets,
      if (confirmPermissions) 'confirmPermissions': true,
      if (uiOverrides != null)
        'uiOverrides': {
          for (final entry in uiOverrides.entries)
            entry.key: entry.value.toJson(),
        },
    };
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.put(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/${Uri.encodeComponent(id)}/settings',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode(body),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '保存插件设置失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件设置结果。'));
    }
    return PluginMutationResponse.fromJson(json);
  }

  Future<PluginMutationResponse> deletePlugin(
    AuthConfig config,
    String id, {
    bool deleteFiles = false,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/${Uri.encodeComponent(id)}',
          queryParameters: {'deleteFiles': deleteFiles ? 'true' : 'false'},
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '卸载插件失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    return json == null
        ? const PluginMutationResponse()
        : PluginMutationResponse.fromJson(json);
  }

  Future<List<PluginAuditEntryModel>> fetchPluginAuditLogs(
    AuthConfig config,
    String id, {
    int? limit = 100,
  }) async {
    final bounded = (limit ?? 100).clamp(1, 500);
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/${Uri.encodeComponent(id)}/audit',
          queryParameters: {'limit': '$bounded'},
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载插件审计日志失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件审计日志。'));
    }
    return ((json['entries'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (item) => PluginAuditEntryModel.fromJson(item.cast<String, dynamic>()),
        )
        .toList(growable: false);
  }

  Future<List<PluginMarketplaceSourceModel>> fetchPluginMarketplaces(
    AuthConfig config,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/marketplaces',
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载插件市场列表失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件市场列表。'));
    }
    return ((json['items'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (item) => PluginMarketplaceSourceModel.fromJson(
            item.cast<String, dynamic>(),
          ),
        )
        .toList(growable: false);
  }

  Future<PluginMarketplaceSourceModel> addPluginMarketplace(
    AuthConfig config, {
    String? name,
    required String url,
    String? ref,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/marketplaces',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          if (name != null && name.trim().isNotEmpty) 'name': name.trim(),
          'url': url,
          if (ref != null && ref.trim().isNotEmpty) 'ref': ref.trim(),
        }),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 15),
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw _responseException(response, '添加插件市场源失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null || json['item'] is! Map) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件市场源。'));
    }
    return PluginMarketplaceSourceModel.fromJson(
      (json['item'] as Map).cast<String, dynamic>(),
    );
  }

  Future<PluginMarketplaceSourceModel?> refreshPluginMarketplace(
    AuthConfig config,
    String marketId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/marketplaces/${Uri.encodeComponent(marketId)}/refresh',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 15),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '刷新插件市场源失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json != null && json['item'] is Map) {
      return PluginMarketplaceSourceModel.fromJson(
        (json['item'] as Map).cast<String, dynamic>(),
      );
    }
    return null;
  }

  Future<void> removePluginMarketplace(
    AuthConfig config,
    String marketId,
  ) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.delete(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/marketplaces/${Uri.encodeComponent(marketId)}',
        ),
        headers: _headers(effectiveConfig),
      ),
      retryPrimaryOnFailure: false,
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '移除插件市场源失败');
    }
  }

  Future<PluginMarketplaceCatalogResponse> fetchPluginMarketplaceCatalog(
    AuthConfig config, {
    String? q,
    String? category,
    String? profile,
    String? marketId,
    int page = 1,
    int pageSize = 24,
  }) async {
    final query = <String, String>{
      if (q != null && q.trim().isNotEmpty) 'q': q.trim(),
      if (category != null && category != 'all' && category.trim().isNotEmpty)
        'category': category.trim(),
      if (profile != null && profile != 'all' && profile.trim().isNotEmpty)
        'profile': profile.trim(),
      if (marketId != null && marketId != 'all' && marketId.trim().isNotEmpty)
        'marketId': marketId.trim(),
      'page': '${page.clamp(1, 1000)}',
      'pageSize': '${pageSize.clamp(1, 100)}',
    };
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/marketplaces/catalog',
          queryParameters: query,
        ),
        headers: _headers(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, '加载插件市场目录失败');
    }
    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(ProtocolText.current('网关返回了无法识别的插件目录数据。'));
    }
    return PluginMarketplaceCatalogResponse.fromJson(json);
  }

  Future<String> fetchPluginViewerBundleHtml(
    AuthConfig config,
    String pluginId,
    String viewerId,
  ) => _fetchPluginHtmlBundle(
    config,
    '/user-plugins/${Uri.encodeComponent(pluginId)}/file-viewers/${Uri.encodeComponent(viewerId)}/bundle',
    failureMessage: '加载插件文件查看器包失败',
  );

  Future<String> fetchPluginPanelBundleHtml(
    AuthConfig config,
    String pluginId,
    String panelId,
  ) => _fetchPluginHtmlBundle(
    config,
    '/user-plugins/${Uri.encodeComponent(pluginId)}/panels/${Uri.encodeComponent(panelId)}/bundle',
    failureMessage: '加载插件沙箱页面失败',
  );

  Future<String> _fetchPluginHtmlBundle(
    AuthConfig config,
    String path, {
    required String failureMessage,
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(effectiveConfig, path),
        headers: _authHeaders(effectiveConfig),
      ),
    );
    if (response.statusCode != 200) {
      throw _responseException(response, failureMessage);
    }
    return response.body;
  }

  Future<Object?> invokePluginRpc(
    AuthConfig config,
    String pluginId, {
    required String method,
    Map<String, dynamic> params = const {},
  }) async {
    final response = await _withResolvedConfig(
      config,
      (effectiveConfig) => _gatewayHttpClient.post(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/${Uri.encodeComponent(pluginId)}/rpc',
        ),
        headers: _headers(effectiveConfig),
        body: jsonEncode({'method': method, 'params': params}),
      ),
      retryPrimaryOnFailure: false,
      timeout: const Duration(seconds: 35),
    );
    final json = _tryDecodeJsonObject(response.body);
    if (response.statusCode != 200 || json?['ok'] == false) {
      if (json != null && json['error'] is Map) {
        final err = (json['error'] as Map).cast<String, dynamic>();
        throw GatewayApiException(
          message: err['message']?.toString() ?? '插件 RPC 调用失败',
          statusCode: response.statusCode,
          code: err['code']?.toString(),
        );
      }
      throw _responseException(response, '插件 RPC 调用失败');
    }
    if (json != null && json.containsKey('data')) {
      return json['data'];
    }
    return json;
  }

  static final Map<String, ({String? etag, String html})> _drawioBundleCache =
      <String, ({String? etag, String html})>{};

  /// 拉取网关离线 Draw.io 插件沙箱 Bundle HTML（带 ETag 与最多 2 项的轻量内存缓存）。
  Future<String> fetchDrawioViewerBundle(AuthConfig config) async {
    return _withResolvedConfig(config, (effectiveConfig) async {
      final cacheKey = effectiveConfig.baseUrl;
      final cached = _drawioBundleCache[cacheKey];
      final headers = <String, String>{
        ..._authHeaders(effectiveConfig),
        if (cached?.etag != null && cached!.etag!.isNotEmpty)
          'If-None-Match': cached.etag!,
      };
      final response = await _gatewayHttpClient.get(
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/user-plugins/drawio-viewer/file-viewers/drawio/bundle',
        ),
        headers: headers,
      );
      if (response.statusCode == 304 && cached != null) {
        return cached.html;
      }
      if (response.statusCode != 200) {
        throw Exception(
          _friendlyErrorMessage(response, '加载 Draw.io 预览插件失败'),
        );
      }
      final html = utf8.decode(response.bodyBytes);
      final etag = response.headers['etag'];
      if (_drawioBundleCache.length >= 2 &&
          !_drawioBundleCache.containsKey(cacheKey)) {
        _drawioBundleCache.remove(_drawioBundleCache.keys.first);
      }
      _drawioBundleCache[cacheKey] = (etag: etag, html: html);
      return html;
    });
  }
}
