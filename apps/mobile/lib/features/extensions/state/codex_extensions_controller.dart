import 'dart:async';

import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/codex_extension.dart';
import '../../../models/extension_center.dart';
import '../../../services/gateway_api.dart';

part 'codex_extension_actions.dart';

typedef ExtensionsApi = GatewayApi;

class CodexExtensionsController extends ChangeNotifier {
  CodexExtensionsController({
    required this.config,
    required this.workspacePath,
    required this.gatewayApi,
    required this.confirmUninstall,
    required this.open,
    required this.onError,
    required this.onSuccess,
    required this.onNotice,
  });
  final AuthConfig config;
  final String workspacePath;
  final GatewayApi gatewayApi;
  final Future<bool> Function(CodexPluginModel) confirmUninstall;
  final Future<bool> Function(Uri) open;
  final ValueChanged<String> onError, onSuccess, onNotice;

  // 不同来源可能有同名扩展，旧请求不得更新当前来源或解除新操作的锁。
  void _clearSource() {
    updatingSkillIds.clear();
    updatingPluginIds.clear();
    connectingMcpNames.clear();
    appsSupported = true;
    appsAccountType = null;
    appsEmptyReason = null;
    _codexGeneration++;
    _codexLoaded.clear();
    _codexLoading.clear();
    _codexErrors.clear();
    skills = const [];
    plugins = const [];
    apps = const [];
    mcpServers = const [];
    hooks = const [];
  }

  bool _disposed = false;
  bool get _active => !_disposed;
  void _change(VoidCallback update) {
    if (!_active) return;
    update();
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _searchDebounce?.cancel();
    super.dispose();
  }

  GatewayApi get _api => gatewayApi.forProvider(selectedSource?.providerId);
  int _codexGeneration = 0;
  Timer? _searchDebounce;
  List<ExtensionSourceModel> sources = const [];
  String? _selectedSourceId;
  final Map<String, String> _selectedCategoryIds = {};
  bool sourcesLoading = false;
  String? sourcesError;

  final Set<String> _codexLoaded = {};
  final Set<String> _codexLoading = {};
  final Map<String, String> _codexErrors = {};
  final Set<String> _runtimeLoaded = {};
  final Set<String> _runtimeLoading = {};
  final Map<String, String> _runtimeErrors = {};
  final Map<String, RuntimeExtensionListModel> runtimeResults = {};
  final Set<String> updatingSkillIds = {};
  final Set<String> updatingPluginIds = {};
  final Set<String> connectingMcpNames = {};

  List<CodexSkillModel> skills = const [];
  List<CodexPluginModel> plugins = const [];
  List<CodexAppModel> apps = const [];
  bool appsSupported = true;
  String? appsAccountType;
  String? appsEmptyReason;
  List<CodexMcpServerModel> mcpServers = const [];
  List<CodexHookModel> hooks = const [];
  String query = '';

  bool get _workspaceReady => workspacePath.trim().isNotEmpty;

  ExtensionSourceModel? get selectedSource {
    final selectedSourceId = _selectedSourceId;
    if (selectedSourceId == null) return null;
    for (final source in sources) {
      if (source.sourceId == selectedSourceId) return source;
    }
    return null;
  }

  ExtensionCategoryModel? get selectedCategory {
    final source = selectedSource;
    if (source == null) return null;
    final categoryId = _selectedCategoryIds[source.sourceId];
    for (final category in source.categories) {
      if (category.id == categoryId) return category;
    }
    return null;
  }

  Future<void> loadSources({bool refresh = false}) async {
    if (!_active || sourcesLoading) return;
    _change(() {
      sourcesLoading = true;
      sourcesError = null;
    });
    try {
      final sources = await gatewayApi.fetchExtensionSources(config);
      if (!_active) return;
      final previousSourceId = _selectedSourceId;
      final selected = _selectValidSource(sources, previousSourceId);
      _change(() {
        this.sources = sources;
        if (previousSourceId != selected?.sourceId) {
          _clearSource();
        }
        _selectedSourceId = selected?.sourceId;
        if (selected == null) {
          sourcesError = AppText.current('当前没有可用的扩展来源');
          return;
        }
        _selectedCategoryIds[selected.sourceId] = _selectValidCategoryId(
          selected,
          _selectedCategoryIds[selected.sourceId],
        );
      });
      if (selected != null) {
        await loadSelectedCategory(refresh: refresh);
      }
    } catch (error) {
      if (_active) _change(() => sourcesError = _cleanError(error));
    } finally {
      if (_active) _change(() => sourcesLoading = false);
    }
  }

  Future<void> refresh() => loadSources(refresh: true);

  Future<void> loadSelectedCategory({bool refresh = false}) async {
    final source = selectedSource;
    final category = selectedCategory;
    if (!_active || source == null || category == null) return;
    if (source.isCodex) {
      await _loadCodexCategory(category.id, refresh: refresh);
      return;
    }
    await _loadRuntimeCategory(source, category, refresh: refresh);
  }

  Future<void> _loadCodexCategory(
    String category, {
    bool refresh = false,
  }) async {
    if (_codexLoading.contains(category) ||
        (!refresh && _codexLoaded.contains(category))) {
      return;
    }
    if (!_workspaceReady && _codexCategoryRequiresWorkspace(category)) {
      _change(() {
        _codexErrors[category] = AppText.current('请先选择工作目录');
        _codexLoaded.add(category);
      });
      return;
    }
    final generation = _codexGeneration;
    final api = _api;
    _change(() {
      _codexLoading.add(category);
      _codexErrors.remove(category);
    });
    try {
      switch (category) {
        case 'skills':
          final result = await api.fetchCodexSkills(
            config,
            workspacePath: workspacePath,
            refresh: refresh,
          );
          if (!_active || generation != _codexGeneration) return;
          _change(() {
            skills = result.items;
            _recordListMessage(category, result);
          });
        case 'plugins':
          final result = await api.fetchCodexPlugins(
            config,
            workspacePath: workspacePath,
            refresh: refresh,
          );
          if (!_active || generation != _codexGeneration) return;
          _change(() {
            plugins = result.items;
            _recordListMessage(category, result);
          });
        case 'apps':
          final result = await api.fetchCodexApps(config, refresh: refresh);
          if (!_active || generation != _codexGeneration) return;
          _change(() {
            apps = result.items;
            appsSupported = result.supported;
            appsAccountType = result.accountType;
            appsEmptyReason = result.emptyReason;
            _recordListMessage(category, result);
          });
        case 'mcp':
          final result = refresh
              ? await api.refreshCodexMcpServers(config)
              : await api.fetchCodexMcpServers(config);
          if (!_active || generation != _codexGeneration) return;
          _change(() {
            mcpServers = result.items;
            _recordListMessage(category, result);
          });
        case 'hooks':
          final result = await api.fetchCodexHooks(
            config,
            workspacePath: workspacePath,
            refresh: refresh,
          );
          if (!_active || generation != _codexGeneration) return;
          _change(() {
            hooks = result.items;
            _recordListMessage(category, result);
          });
        default:
          throw Exception(AppText.current('当前运行时不支持这个扩展分类'));
      }
      if (_active && generation == _codexGeneration) {
        _change(() => _codexLoaded.add(category));
      }
    } catch (error) {
      if (!_active || generation != _codexGeneration) return;
      _change(() => _codexErrors[category] = _cleanError(error));
    } finally {
      if (_active && generation == _codexGeneration) {
        _change(() => _codexLoading.remove(category));
      }
    }
  }

  Future<void> _loadRuntimeCategory(
    ExtensionSourceModel source,
    ExtensionCategoryModel category, {
    bool refresh = false,
  }) async {
    final key = runtimeCacheKey(source.sourceId, category.id);
    if (_runtimeLoading.contains(key) ||
        (!refresh && _runtimeLoaded.contains(key))) {
      return;
    }
    if (!_workspaceReady &&
        category.requiresWorkspace &&
        category.mode != ExtensionCategoryMode.unavailable) {
      _change(() {
        _runtimeErrors[key] = AppText.current('请先选择工作目录');
        _runtimeLoaded.add(key);
      });
      return;
    }
    _change(() {
      _runtimeLoading.add(key);
      _runtimeErrors.remove(key);
    });
    try {
      final result = await gatewayApi.fetchRuntimeExtensions(
        config,
        sourceId: source.sourceId,
        category: category.id,
        workspacePath: workspacePath,
        refresh: refresh,
      );
      if (!_active) return;
      _change(() {
        runtimeResults[key] = result;
        if (result.errors.isNotEmpty) {
          _runtimeErrors[key] = result.errors.first.message;
        } else if (result.truncated) {
          _runtimeErrors[key] = AppText.current('列表较长，仅显示部分结果');
        } else {
          _runtimeErrors.remove(key);
        }
        _runtimeLoaded.add(key);
      });
    } catch (error) {
      if (_active) {
        _change(() => _runtimeErrors[key] = _cleanError(error));
      }
    } finally {
      if (_active) _change(() => _runtimeLoading.remove(key));
    }
  }

  void _recordListMessage<T>(
    String category,
    CodexExtensionListModel<T> result,
  ) {
    if (result.errors.isNotEmpty) {
      _codexErrors[category] = result.errors.first.message;
    } else if (result.truncated) {
      _codexErrors[category] = AppText.current('列表较长，仅显示前 500 项');
    } else {
      _codexErrors.remove(category);
    }
  }

  void selectSource(String sourceId) {
    if (_selectedSourceId == sourceId) return;
    final source = sources
        .where((item) => item.sourceId == sourceId)
        .firstOrNull;
    if (source == null) return;
    _change(() {
      _clearSource();
      _selectedSourceId = sourceId;
      _selectedCategoryIds[sourceId] = _selectValidCategoryId(
        source,
        _selectedCategoryIds[sourceId],
      );
    });
    unawaited(loadSelectedCategory());
  }

  void selectCategory(String categoryId) {
    final source = selectedSource;
    if (source == null || _selectedCategoryIds[source.sourceId] == categoryId) {
      return;
    }
    _change(() => _selectedCategoryIds[source.sourceId] = categoryId);
    unawaited(loadSelectedCategory());
  }

  void setQuery(String value) {
    _searchDebounce?.cancel();
    _searchDebounce = Timer(const Duration(milliseconds: 180), () {
      if (_active) _change(() => query = value.trim().toLowerCase());
    });
  }
}
