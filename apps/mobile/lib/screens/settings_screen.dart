import 'gateway_proxy_settings_screen.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/account_profile.dart';
import '../models/gateway_namespace.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/account_avatar.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_toast.dart';
import '../widgets/compact_settings_widgets.dart';
import '../widgets/settings/account_profile_sheets.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';
import 'agent_provider_list_screen.dart';
import 'approval_rules_screen.dart';
import 'cache_management_screen.dart';
import 'codex_extensions_screen.dart';
import 'experience_preferences_screen.dart';
import 'gateway_connection_screen.dart';
import 'memory_center_screen.dart';
import 'provider_quota_summary_screen.dart';
import 'version_upgrade_screen.dart';
import 'schedules_screen.dart';
import '../features/settings/state/settings_home_controller.dart';
import '../features/usage/leaderboard/data/leaderboard_repository.dart';
import '../features/usage/leaderboard/state/public_profile_controller.dart';
import '../features/usage/leaderboard/ui/sheets/leaderboard_settings_sheet.dart';
import '../di/app_scope.dart';
import '../routing/app_router.dart';
part '../features/settings/ui/settings_home_sections.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({
    super.key,
    required this.namespace,
    required this.namespaceRepository,
    required this.storageService,
    required this.onNamespaceChanged,
    required this.serviceStatusLabel,
    required this.lastRefreshAt,
    this.workspacePath = '',
    this.cacheManagement,
  });

  final GatewayNamespace namespace;
  final GatewayNamespaceRepository namespaceRepository;
  final LocalStorageService storageService;
  final ValueChanged<GatewayNamespace?> onNamespaceChanged;
  final String serviceStatusLabel;
  final DateTime? lastRefreshAt;
  final String workspacePath;
  final AppCacheManagement? cacheManagement;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  late SettingsHomeController _c;
  void _bind() {
    _c = SettingsHomeController(
      deps: AppScope.read(context),
      namespace: widget.namespace,
      cacheManagement:
          widget.cacheManagement ?? AppScope.read(context).appCacheManagement,
      namespaceRepository: widget.namespaceRepository,
      onNamespaceChanged: (v) => widget.onNamespaceChanged(v),
    );
    _c.start();
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(covariant SettingsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.namespace != widget.namespace ||
        oldWidget.cacheManagement != widget.cacheManagement ||
        oldWidget.namespaceRepository != widget.namespaceRepository) {
      _c.dispose();
      _bind();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Future<void> _push(Widget screen) =>
      AppRouter.pushPage<void>(context, (_) => screen);
  Future<void> _openGatewayConnection() {
    return _push(
      GatewayConnectionScreen(
        namespace: _c.namespace,
        connectionLabel: _statusPillLabel(),
        lastRefreshAt: widget.lastRefreshAt,
        namespaceRepository: widget.namespaceRepository,
        storageService: widget.storageService,
        onNamespaceChanged: _c.handleNamespaceChanged,
      ),
    );
  }

  Future<void> _openAgentProviders() {
    return _push(
      AgentProviderListScreen(
        namespaceId: _c.namespace.id,
        config: _c.config,
        repository: _c.deps.agentProviderRepository,
      ),
    );
  }

  Future<void> _openCodexExtensions() {
    return _push(
      CodexExtensionsScreen(
        config: _c.config,
        workspacePath: widget.workspacePath,
      ),
    );
  }

  Future<void> _openProfile() {
    return openAccountProfile(
      context,
      config: _c.config,
      namespaceId: _c.namespace.id,
      initialProfile: _c.accountProfileStore.profileFor(_c.config),
      store: _c.accountProfileStore,
    );
  }

  Future<void> _openLeaderboardSettings() async {
    final idKey = LeaderboardRepository.identityKey(
      namespaceId: _c.namespace.id,
      config: _c.config,
    );
    final controller = LeaderboardPublicProfileController(
      namespaceId: _c.namespace.id,
      identityKey: idKey,
      config: _c.config,
      repository: _c.deps.leaderboardRepository,
      onAccountProfileMayHaveChanged: () async {
        await _c.accountProfileStore.ensureLoaded(
          _c.config,
          forceRefresh: true,
        );
      },
      onJoinedPublicLeaderboard: () async {
        if (_c.config.isDemo) return;
        final profile = _c.accountProfileStore.profileFor(_c.config);
        if (profile.avatarMode != AccountAvatarMode.custom) return;
        final mediaPath = profile.resolvedAvatarMediaPath;
        if (mediaPath == null || mediaPath.isEmpty) return;
        final bytes = await _c.deps.botAvatarCache.loadCachedMediaBytes(
          mediaPath,
        );
        if (!mounted || bytes == null || bytes.isEmpty) return;
        final initialWriteGen = _c.deps.leaderboardRepository
            .currentWriteGeneration(idKey);
        final res = await _c.deps.leaderboardAvatarService
            .syncAccountAvatarThumbnail(
              identityKey: idKey,
              config: _c.config,
              profile: profile,
              sourceBytes: bytes,
              telemetryEnabled: true,
              lockedByEnv: false,
              isPublicOptIn: true,
              isStillCurrent: () =>
                  mounted &&
                  _c.deps.leaderboardRepository.currentWriteGeneration(idKey) ==
                      initialWriteGen &&
                  _c.accountProfileStore.profileFor(_c.config).avatarVersion ==
                      profile.avatarVersion,
            );
        if (res.uploaded && mounted) {
          _c.deps.leaderboardRepository.notifyAvatarSynced(idKey);
        }
      },
    );
    try {
      await showLeaderboardSettingsSheet(
        context,
        controller: controller,
        accountDisplayName: _c.accountProfileStore
            .profileFor(_c.config)
            .effectiveDisplayName,
        config: _c.config,
        accountProfileStore: _c.accountProfileStore,
        onOpenAccountProfile: () => unawaited(_openProfile()),
      );
    } finally {
      controller.dispose();
    }
  }

  Future<void> _openCacheManagement() async {
    await _push(
      CacheManagementScreen(
        namespaceId: _c.namespace.id,
        cacheManagement: _c.cacheManagement,
      ),
    );
    await _c.loadCacheUsage();
  }

  Future<void> _openVersionUpgrade() {
    return _push(VersionUpgradeScreen(namespace: _c.namespace));
  }

  Future<void> _openApprovalRules() {
    return _push(ApprovalRulesScreen(config: _c.config));
  }

  void _exitDemoMode() {
    _c.exitDemo();
    Navigator.of(context).pop();
    widget.onNamespaceChanged(null);
    AppToast.show(context, context.tr('已退出演示模式'));
  }

  Future<void> _confirmRemoveNamespace() async {
    if (_c.removingNamespace) {
      return;
    }

    final controller = _c;
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: context.tr('退出当前空间'),
      message: context.tr('仅清除本机登录信息，不影响服务端数据。'),
      confirmLabel: context.tr('退出'),
      destructive: true,
      icon: Icons.logout_rounded,
    );

    if (!confirmed || !mounted) {
      return;
    }

    if (controller == _c) await controller.removeNamespace();
  }

  CompactSettingsStatusTone _statusTone() {
    if (widget.serviceStatusLabel == AppText.current('连接异常')) {
      return CompactSettingsStatusTone.error;
    }
    if (_c.connectionPath.kind == GatewayConnectionPathKind.relay) {
      return CompactSettingsStatusTone.relay;
    }
    return CompactSettingsStatusTone.ok;
  }

  String _statusPillLabel() {
    return switch (_statusTone()) {
      CompactSettingsStatusTone.error => context.trCompact('连接异常'),
      CompactSettingsStatusTone.relay => context.tr('远程中继'),
      CompactSettingsStatusTone.ok =>
        _c.connectionPath.kind == GatewayConnectionPathKind.lanDirect
            ? context.trCompact('局域网直连')
            : _c.connectionPath.kind == GatewayConnectionPathKind.p2pDirect
            ? context.tr('P2P 直连')
            : widget.serviceStatusLabel,
    };
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _c,
    builder: (context, _) => _content(context),
  );
}
