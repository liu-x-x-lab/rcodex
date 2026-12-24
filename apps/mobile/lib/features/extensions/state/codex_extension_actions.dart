part of 'codex_extensions_controller.dart';

extension CodexExtensionActions on CodexExtensionsController {
  Future<void> setSkillEnabled(CodexSkillModel skill, bool enabled) async {
    final generation = _codexGeneration;
    bool current() => _active && generation == _codexGeneration;
    if (!current()) return;
    if (updatingSkillIds.contains(skill.id)) return;
    _change(() => updatingSkillIds.add(skill.id));
    try {
      final updated = await _api.setCodexSkillEnabled(
        config,
        skillId: skill.id,
        workspacePath: workspacePath,
        enabled: enabled,
      );
      if (!current()) return;
      _change(() {
        skills = skills
            .map((item) => item.id == updated.id ? updated : item)
            .toList(growable: false);
      });
    } catch (error) {
      if (current()) onError(_cleanError(error));
    } finally {
      if (current()) _change(() => updatingSkillIds.remove(skill.id));
    }
  }

  Future<void> togglePlugin(CodexPluginModel plugin) async {
    final generation = _codexGeneration;
    bool current() => _active && generation == _codexGeneration;
    if (!current()) return;
    if (updatingPluginIds.contains(plugin.id)) return;
    if (plugin.installed) {
      final confirmed = await confirmUninstall(plugin);
      if (!confirmed || !current()) return;
    }
    _change(() => updatingPluginIds.add(plugin.id));
    try {
      if (plugin.installed) {
        await _api.uninstallCodexPlugin(
          config,
          pluginId: plugin.id,
          confirmation: plugin.name,
        );
      } else {
        await _api.installCodexPlugin(config, plugin.id);
      }
      if (!current()) return;
      onSuccess(
        plugin.installed ? AppText.current('插件已卸载') : AppText.current('插件已安装'),
      );
      await _loadCodexCategory('plugins', refresh: true);
    } catch (error) {
      if (current()) onError(_cleanError(error));
    } finally {
      if (current()) _change(() => updatingPluginIds.remove(plugin.id));
    }
  }

  Future<void> openAppConnection(CodexAppModel app) async {
    final generation = _codexGeneration;
    bool current() => _active && generation == _codexGeneration;
    if (!current()) return;
    final uri = Uri.tryParse(app.installUrl ?? '');
    if (uri == null || !uri.hasScheme) {
      onError(AppText.current('此 App 没有可用的连接地址'));
      return;
    }
    bool opened;
    try {
      opened = await open(uri);
    } catch (error) {
      if (current()) onError(_cleanError(error));
      return;
    }
    if (!current()) return;
    if (!opened) {
      onError(AppText.current('打开连接页面失败'));
      return;
    }
    onNotice(AppText.current('连接页面已打开，完成后请返回刷新'));
  }

  Future<void> connectMcp(CodexMcpServerModel server) async {
    final generation = _codexGeneration;
    bool current() => _active && generation == _codexGeneration;
    if (!current()) return;
    if (connectingMcpNames.contains(server.name)) return;
    _change(() => connectingMcpNames.add(server.name));
    try {
      final url = await _api.startCodexMcpOauth(config, server.name);
      if (!current()) return;
      final uri = Uri.tryParse(url);
      final opened = uri != null && await open(uri);
      if (!current()) return;
      if (!opened) {
        onError(AppText.current('打开授权页面失败'));
      } else {
        onNotice(AppText.current('授权页面已打开，完成后请返回刷新'));
      }
    } catch (error) {
      if (current()) onError(_cleanError(error));
    } finally {
      if (current()) _change(() => connectingMcpNames.remove(server.name));
    }
  }

  bool hasCurrentItems() {
    final source = selectedSource;
    final category = selectedCategory;
    if (source == null || category == null) return false;
    if (!source.isCodex) {
      return runtimeResults[runtimeCacheKey(source.sourceId, category.id)]
              ?.items
              .isNotEmpty ==
          true;
    }
    return switch (category.id) {
      'skills' => skills.isNotEmpty,
      'plugins' => plugins.isNotEmpty,
      'apps' => apps.isNotEmpty,
      'mcp' => mcpServers.isNotEmpty,
      'hooks' => hooks.isNotEmpty,
      _ => false,
    };
  }

  bool currentCategoryLoading() {
    final source = selectedSource;
    final category = selectedCategory;
    if (source == null || category == null) return false;
    if (source.isCodex) return _codexLoading.contains(category.id);
    return _runtimeLoading.contains(
      runtimeCacheKey(source.sourceId, category.id),
    );
  }

  String? currentCategoryError() {
    final source = selectedSource;
    final category = selectedCategory;
    if (source == null || category == null) return null;
    if (source.isCodex) return _codexErrors[category.id];
    return _runtimeErrors[runtimeCacheKey(source.sourceId, category.id)];
  }

  String runtimeCacheKey(String sourceId, String categoryId) {
    return '$sourceId\u0000$categoryId\u0000${workspacePath.trim()}';
  }
}

ExtensionSourceModel? _selectValidSource(
  List<ExtensionSourceModel> sources,
  String? previousSourceId,
) {
  if (sources.isEmpty) return null;
  for (final source in sources) {
    if (source.sourceId == previousSourceId) return source;
  }
  for (final source in sources) {
    if (source.isCodex &&
        source.availability == ExtensionSourceAvailability.available) {
      return source;
    }
  }
  return sources.first;
}

String _selectValidCategoryId(
  ExtensionSourceModel source,
  String? previousCategoryId,
) {
  for (final category in source.categories) {
    if (category.id == previousCategoryId) return category.id;
  }
  // Codex 延续移动端原先默认进入 Skills 的使用习惯。
  if (source.isCodex && source.categories.any((item) => item.id == 'skills')) {
    return 'skills';
  }
  return source.categories.firstOrNull?.id ?? '';
}

bool _codexCategoryRequiresWorkspace(String category) {
  return category == 'skills' || category == 'hooks';
}

String _cleanError(Object error) {
  return error.toString().replaceFirst('Exception: ', '');
}
