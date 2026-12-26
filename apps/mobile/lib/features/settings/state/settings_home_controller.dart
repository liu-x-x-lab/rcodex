import 'dart:async';
import 'package:flutter/material.dart';
import '../../../di/app_scope.dart';
import '../../usage/leaderboard/data/leaderboard_repository.dart';
import '../../../utils/view_controller.dart';
import 'package:package_info_plus/package_info_plus.dart';
import '../../../models/app_cache_usage.dart';
import '../../../models/auth_config.dart';
import '../../../models/gateway_namespace.dart';
import '../../../services/account_profile_store.dart';
import '../../../services/app_cache_management_service.dart';
import '../../../services/demo/demo_mode_config.dart';
import '../../../services/gateway_connection_path_tracker.dart';
import '../../../services/gateway_namespace_repository.dart';
export '../../../services/gateway_namespace_repository.dart'
    show GatewayNamespaceRepository;
export '../../../services/local_storage_service.dart' show LocalStorageService;
export '../../../services/app_cache_management_service.dart'
    show AppCacheManagement;
export '../../../services/gateway_connection_path_tracker.dart'
    show GatewayConnectionPathKind;
export '../../../services/demo/demo_mode_config.dart' show DemoModeConfig;
export '../../../services/schedule_repository.dart' show ScheduleRepository;

class SettingsHomeController extends ViewController
    with WidgetsBindingObserver {
  SettingsHomeController({
    required this.deps,
    required this.namespace,
    required this.cacheManagement,
    required this.namespaceRepository,
    required this.onNamespaceChanged,
  });
  final AppDependencies deps;
  GatewayNamespace namespace;
  final AppCacheManagement cacheManagement;
  final GatewayNamespaceRepository namespaceRepository;
  final ValueChanged<GatewayNamespace?> onNamespaceChanged;
  late final GatewayConnectionPathTracker _connectionPathTracker =
      deps.connectionPathTracker;
  late final AccountProfileStore accountProfileStore = deps.accountProfile;
  GatewayConnectionPathSnapshot connectionPath =
      const GatewayConnectionPathSnapshot.unknown();
  bool removingNamespace = false;
  AppCacheUsage? cacheUsage;
  int _cacheRequest = 0;
  bool permissionMissing = false;
  int _permissionRequest = 0;

  // 复用模型页的缓存与在途请求，摘要失败时仍可正常进入设置。
  Future<void> _loadProviderCount() async {
    final space = namespace;
    try {
      await deps.agentProviderRepository.load(space.id, space.config);
      if (mounted && space == namespace) {
        update(() {});
      }
    } catch (_) {
      return;
    }
  }

  Future<void> readPermission() async {
    final request = ++_permissionRequest;
    final status = await deps.soundCue.getNotificationPermissionStatus();
    if (mounted && request == _permissionRequest) {
      update(() => permissionMissing = status.required && !status.granted);
    }
  }

  String? appVersion;

  AuthConfig get config => namespace.config;
  void start() {
    deps.binding.addObserver(this);
    connectionPath = _matchingConnectionPath();
    _connectionPathTracker.addListener(_handleConnectionPathChanged);
    accountProfileStore.addListener(_handleAccountProfileChanged);
    // 进入设置页时强制向网关校验一次账号资料，确保网页端或他端改头像/昵称后立即同步。
    unawaited(accountProfileStore.ensureLoaded(config, forceRefresh: true));
    unawaited(loadCacheUsage());
    unawaited(_loadProviderCount());
    unawaited(_loadAppVersion());
    unawaited(readPermission());
  }

  @override
  void dispose() {
    deps.binding.removeObserver(this);
    _connectionPathTracker.removeListener(_handleConnectionPathChanged);
    accountProfileStore.removeListener(_handleAccountProfileChanged);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      unawaited(readPermission());
      unawaited(accountProfileStore.refreshIfStale(config));
    }
  }

  void _handleAccountProfileChanged() {
    if (!mounted) return;
    update(() {});
  }

  GatewayConnectionPathSnapshot _matchingConnectionPath() {
    return _connectionPathTracker.matches(config)
        ? _connectionPathTracker.value
        : const GatewayConnectionPathSnapshot.unknown();
  }

  void _handleConnectionPathChanged() {
    final next = _matchingConnectionPath();
    if (identical(next, connectionPath) || !mounted) {
      return;
    }
    update(() {
      connectionPath = next;
    });
  }

  void handleNamespaceChanged(GatewayNamespace? space) {
    if (!mounted) return;
    if (space != null) {
      update(() {
        namespace = space;
        connectionPath = _matchingConnectionPath();
      });
      unawaited(accountProfileStore.ensureLoaded(config, forceRefresh: true));
      unawaited(loadCacheUsage());
      unawaited(_loadProviderCount());
    }
    onNamespaceChanged(space);
  }

  Future<void> loadCacheUsage() async {
    final seq = ++_cacheRequest;
    try {
      final usage = await cacheManagement.loadUsage(namespaceId: namespace.id);
      if (mounted && seq == _cacheRequest) update(() => cacheUsage = usage);
    } catch (_) {
      if (mounted && seq == _cacheRequest) update(() => cacheUsage = null);
    }
  }

  Future<void> _loadAppVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      if (!mounted || info.version.trim().isEmpty) return;
      update(() {
        appVersion = 'v${info.version.trim()}';
      });
    } catch (_) {
      // 测试环境或平台未注入版本信息时静默留空。
    }
  }

  String? cacheCompactTrailing() {
    final usage = cacheUsage;
    if (usage == null) {
      return null;
    }
    return AppCacheUsage.formatBytes(usage.totalBytes);
  }

  void exitDemo() {
    deps.leaderboardRepository.clearIdentity(
      LeaderboardRepository.identityKey(
        namespaceId: namespace.id,
        config: config,
      ),
    );
    DemoModeConfig.setDemoActive(false);
    deps.demoGateway.reset();
  }

  Future<void> removeNamespace() async {
    if (removingNamespace) return;
    final oldIdKey = LeaderboardRepository.identityKey(
      namespaceId: namespace.id,
      config: config,
    );
    try {
      update(() {
        removingNamespace = true;
      });
      final next = await namespaceRepository.removeActive();
      deps.leaderboardRepository.clearIdentity(oldIdKey);
      unawaited(deps.leaderboardAvatarService.clearAll());
      if (!mounted) return;
      handleNamespaceChanged(next);
    } finally {
      if (mounted) update(() => removingNamespace = false);
    }
  }
}
