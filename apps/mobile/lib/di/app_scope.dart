import '../features/usage/leaderboard/data/leaderboard_avatar_service.dart';
import '../features/usage/leaderboard/data/leaderboard_repository.dart';
import '../services/attachment_file_cache_service.dart';
import '../services/attachment_write_through_service.dart';
import 'platform_binding.dart';
import 'service_registry.dart';
import '../services/external_favicon_cache_service.dart';
import '../services/gateway_connection_quality.dart';
import '../services/app_cache_management_service.dart';
import '../services/sound_cue_settings_service.dart';
import '../services/background_guard_service.dart';
import '../services/android_session_overlay_service.dart';
import '../services/botgroup_detail_cache_service.dart';
import '../services/session_detail_settings_service.dart';
import '../services/session_detail_cache_service.dart';
import '../services/generated_image_cache_service.dart';
import 'package:flutter/widgets.dart';
import '../services/app_appearance_settings_service.dart';
import '../services/chat_background_settings_service.dart';
import '../services/relay_e2ee_session.dart';
import '../services/gateway_connection_path_tracker.dart';
import '../services/agent_provider_repository.dart';
import '../services/sound_cue_service.dart';
import '../services/widget_refresh_service.dart';
import '../services/session_edge_settings_service.dart';
import '../services/session_result_seen_store.dart';
import '../services/session_open_request_service.dart';
import '../services/foreground_approval_alert_service.dart';
import '../services/apns_push_service.dart';
import '../services/p2p_tunnel_service.dart';
import '../services/bot_avatar_cache_service.dart';
import '../services/account_profile_store.dart';
import '../services/app_usage_report_service.dart';
import '../services/app_update_service.dart';
import '../services/demo/demo_gateway_engine.dart';

/// 未覆盖的服务延迟访问，避免测试页面初始化无关的平台通道。
class AppDependencies {
  AppDependencies({
    this._botGroupDetailCache,
    this._sessionDetailSettings,
    this._sessionDetailCache,
    this._generatedImageCache,
    this._attachmentFileCache,
    this._attachmentWriteThrough,
    this._externalFaviconCache,
    this._appearanceSettings,
    this._chatBackgroundSettings,
    this._relayE2ee,
    this._connectionPathTracker,
    this._agentProviderRepository,
    this._sessionOverlay,
    this._backgroundGuard,
    this._soundCueSettings,
    this._binding,
    this._soundCue,
    this._widgetRefresh,
    this._sessionEdgeSettings,
    this._sessionResultSeenStore,
    this._sessionOpenRequest,
    this._foregroundApprovalAlert,
    this._apnsPush,
    this._p2pTunnel,
    this._botAvatarCache,
    this._accountProfile,
    this._usageReport,
    this._appUpdate,
    this._connectionQuality,
    this._appCacheManagement,
    this._demoGateway,
    this._leaderboardRepository,
    this._leaderboardAvatarService,
  });
  final GatewayConnectionQuality? _connectionQuality;
  GatewayConnectionQuality get connectionQuality =>
      _connectionQuality ?? ServiceRegistry.connectionQuality;
  final AppCacheManagement? _appCacheManagement;
  AppCacheManagement get appCacheManagement =>
      _appCacheManagement ?? ServiceRegistry.appCacheManagement;
  final BotGroupDetailCacheService? _botGroupDetailCache;
  BotGroupDetailCacheService get botGroupDetailCache =>
      _botGroupDetailCache ?? ServiceRegistry.botGroupDetailCache;
  final ExternalFaviconCacheService? _externalFaviconCache;
  ExternalFaviconCacheService get externalFaviconCache =>
      _externalFaviconCache ?? ServiceRegistry.externalFaviconCache;
  final AttachmentFileCacheService? _attachmentFileCache;
  AttachmentFileCacheService get attachmentFileCache =>
      _attachmentFileCache ?? ServiceRegistry.attachmentFileCache;
  final AttachmentWriteThroughService? _attachmentWriteThrough;
  late final AttachmentWriteThroughService attachmentWriteThrough =
      _attachmentWriteThrough ??
      (_generatedImageCache == null && _attachmentFileCache == null
          ? ServiceRegistry.attachmentWriteThrough
          : AttachmentWriteThroughService(
              imageCache: generatedImageCache,
              fileCache: attachmentFileCache,
            ));
  final GeneratedImageCacheService? _generatedImageCache;
  GeneratedImageCacheService get generatedImageCache =>
      _generatedImageCache ?? ServiceRegistry.generatedImageCache;
  final SessionDetailCacheService? _sessionDetailCache;
  SessionDetailCacheService get sessionDetailCache =>
      _sessionDetailCache ?? ServiceRegistry.sessionDetailCache;
  final SessionDetailSettingsService? _sessionDetailSettings;
  SessionDetailSettingsService get sessionDetailSettings =>
      _sessionDetailSettings ?? ServiceRegistry.sessionDetailSettings;
  factory AppDependencies.live() => AppDependencies();
  final AppAppearanceSettingsService? _appearanceSettings;
  AppAppearanceSettingsService get appearanceSettings =>
      _appearanceSettings ?? ServiceRegistry.appAppearanceSettings;
  final ChatBackgroundSettingsService? _chatBackgroundSettings;
  ChatBackgroundSettingsService get chatBackgroundSettings =>
      _chatBackgroundSettings ?? ServiceRegistry.chatBackgroundSettings;
  final RelayE2eeSessionManager? _relayE2ee;
  RelayE2eeSessionManager get relayE2ee =>
      _relayE2ee ?? ServiceRegistry.relayE2eeSession;
  final GatewayConnectionPathTracker? _connectionPathTracker;
  GatewayConnectionPathTracker get connectionPathTracker =>
      _connectionPathTracker ?? ServiceRegistry.connectionPathTracker;
  final AgentProviderRepository? _agentProviderRepository;
  AgentProviderRepository get agentProviderRepository =>
      _agentProviderRepository ?? ServiceRegistry.agentProviderRepository;
  final AndroidSessionOverlayService? _sessionOverlay;
  AndroidSessionOverlayService get sessionOverlay =>
      _sessionOverlay ?? ServiceRegistry.androidSessionOverlay;
  final BackgroundGuardService? _backgroundGuard;
  BackgroundGuardService get backgroundGuard =>
      _backgroundGuard ?? ServiceRegistry.backgroundGuard;
  final SoundCueSettingsService? _soundCueSettings;
  SoundCueSettingsService get soundCueSettings =>
      _soundCueSettings ?? ServiceRegistry.soundCueSettings;
  final WidgetsBinding? _binding;
  WidgetsBinding get binding => _binding ?? PlatformBinding.current;
  final SoundCueService? _soundCue;
  SoundCueService get soundCue => _soundCue ?? ServiceRegistry.soundCue;
  final WidgetRefreshService? _widgetRefresh;
  WidgetRefreshService get widgetRefresh =>
      _widgetRefresh ?? ServiceRegistry.widgetRefresh;
  final SessionEdgeSettingsService? _sessionEdgeSettings;
  SessionEdgeSettingsService get sessionEdgeSettings =>
      _sessionEdgeSettings ?? ServiceRegistry.sessionEdgeSettings;
  final SessionResultSeenStore? _sessionResultSeenStore;
  SessionResultSeenStore get sessionResultSeenStore =>
      _sessionResultSeenStore ?? ServiceRegistry.sessionResultSeenStore;
  final SessionOpenRequestService? _sessionOpenRequest;
  SessionOpenRequestService get sessionOpenRequest =>
      _sessionOpenRequest ?? ServiceRegistry.sessionOpenRequest;
  final ForegroundApprovalAlertService? _foregroundApprovalAlert;
  ForegroundApprovalAlertService get foregroundApprovalAlert =>
      _foregroundApprovalAlert ?? ServiceRegistry.foregroundApprovalAlert;
  final ApnsPushService? _apnsPush;
  ApnsPushService get apnsPush => _apnsPush ?? ServiceRegistry.apnsPush;
  final P2pTunnelService? _p2pTunnel;
  P2pTunnelService get p2pTunnel => _p2pTunnel ?? ServiceRegistry.p2pTunnel;
  final BotAvatarCacheService? _botAvatarCache;
  BotAvatarCacheService get botAvatarCache =>
      _botAvatarCache ?? ServiceRegistry.botAvatarCache;
  final AccountProfileStore? _accountProfile;
  AccountProfileStore get accountProfile =>
      _accountProfile ?? ServiceRegistry.accountProfileStore;
  final AppUsageReportService? _usageReport;
  AppUsageReportService get usageReport =>
      _usageReport ?? ServiceRegistry.appUsageReport;
  AppUsageReportService get appUsageReport => usageReport;
  final LeaderboardRepository? _leaderboardRepository;
  LeaderboardRepository get leaderboardRepository =>
      _leaderboardRepository ?? ServiceRegistry.leaderboardRepository;
  final LeaderboardAvatarService? _leaderboardAvatarService;
  LeaderboardAvatarService get leaderboardAvatarService =>
      _leaderboardAvatarService ?? ServiceRegistry.leaderboardAvatarService;
  final AppUpdateService? _appUpdate;
  AppUpdateService get appUpdate => _appUpdate ?? ServiceRegistry.appUpdate;
  final DemoGatewayEngine? _demoGateway;
  DemoGatewayEngine get demoGateway =>
      _demoGateway ?? ServiceRegistry.demoGatewayEngine;
}

class AppScope extends InheritedWidget {
  const AppScope({super.key, required this.dependencies, required super.child});
  final AppDependencies dependencies;
  static AppDependencies? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<AppScope>()?.dependencies;
  static AppDependencies of(BuildContext context) =>
      maybeOf(context) ?? AppDependencies.live();
  // initState 只读一次，dispose 时仍使用注册监听时的同一组服务。
  static AppDependencies read(BuildContext context) =>
      context.getInheritedWidgetOfExactType<AppScope>()?.dependencies ??
      AppDependencies.live();
  @override
  bool updateShouldNotify(AppScope oldWidget) =>
      dependencies != oldWidget.dependencies;
}
