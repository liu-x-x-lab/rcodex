import 'dart:io';
import '../services/attachment_file_cache_service.dart';
import '../services/attachment_write_through_service.dart';

import '../features/usage/leaderboard/data/leaderboard_avatar_service.dart';
import '../features/usage/leaderboard/data/leaderboard_repository.dart';
import '../services/account_profile_store.dart';
import '../services/agent_provider_repository.dart';
import '../services/android_session_overlay_service.dart';
import '../services/apns_push_service.dart';
import '../services/app_appearance_settings_service.dart';
import '../services/app_cache_management_service.dart';
import '../services/app_icon_service.dart';
import '../services/app_update_service.dart';
import '../services/app_usage_report_service.dart';
import '../services/background_guard_service.dart';
import '../services/bot_avatar_cache_service.dart';
import '../services/botgroup_detail_cache_service.dart';
import '../services/chat_background_settings_service.dart';
import '../services/demo/demo_gateway_engine.dart';
import '../services/external_favicon_cache_service.dart';
import '../services/foreground_approval_alert_service.dart';
import '../services/gateway_connection_path_tracker.dart';
import '../services/gateway_connection_quality.dart';
import '../services/gateway_http_etag_cache.dart';
import '../services/generated_image_cache_service.dart';
import '../services/p2p_tunnel_service.dart';
import '../services/relay_e2ee_key_store.dart';
import '../services/relay_e2ee_session.dart';
import '../services/session_detail_cache_service.dart';
import '../services/session_detail_settings_service.dart';
import '../services/session_edge_settings_service.dart';
import '../services/session_open_request_service.dart';
import '../services/session_result_seen_store.dart';
import '../services/sound_cue_service.dart';
import '../services/sound_cue_settings_service.dart';
import '../services/widget_refresh_service.dart';
import 'platform_binding.dart';

/// Dart 静态字段首次读取时才初始化。基础设施不依赖上层服务，
/// 依赖边在这里显式连接，构造过程中不读平台绑定或发起异步任务。
abstract final class ServiceRegistry {
  static final accountProfileStore = AccountProfileStore();
  static final agentProviderRepository = AgentProviderRepository();
  static final androidSessionOverlay = AndroidSessionOverlayService();
  static final appIcon = AppIconService();
  static final appUsageReport = AppUsageReportService();
  static final backgroundGuard = BackgroundGuardService();
  static final botAvatarCache = BotAvatarCacheService();
  static final botGroupDetailCache = BotGroupDetailCacheService();
  static final demoGatewayEngine = DemoGatewayEngine();
  static final externalFaviconCache = ExternalFaviconCacheService();
  static final foregroundApprovalAlert = ForegroundApprovalAlertService();
  static final connectionQuality = GatewayConnectionQuality();
  static final gatewayHttpEtagCache = GatewayHttpEtagCache();
  static final attachmentFileCache = AttachmentFileCacheService();
  static final attachmentWriteThrough = AttachmentWriteThroughService(
    imageCache: generatedImageCache,
    fileCache: attachmentFileCache,
  );
  static final generatedImageCache = GeneratedImageCacheService();
  static final leaderboardRepository = LeaderboardRepository();
  static final leaderboardAvatarService = LeaderboardAvatarService();
  static final p2pTunnel = P2pTunnelService();
  static final relayE2eeKeyStore = RelayE2eeKeyStore();
  static final sessionDetailCache = SessionDetailCacheService();
  static final sessionDetailSettings = SessionDetailSettingsService();
  static final sessionEdgeSettings = SessionEdgeSettingsService();
  static final sessionOpenRequest = SessionOpenRequestService();
  static final sessionResultSeenStore = SessionResultSeenStore();
  static final soundCueSettings = SoundCueSettingsService();
  static final widgetRefresh = WidgetRefreshService();
  static final apnsPush = ApnsPushService(
    enabled: Platform.isIOS,
    liveEnabled: Platform.isIOS || Platform.isAndroid,
    settings: soundCueSettings,
    addPostFrameCallback: PlatformBinding.addPostFrameCallback,
  );
  static final appAppearanceSettings = AppAppearanceSettingsService(
    appIcon: appIcon,
  );
  static final appCacheManagement = AppCacheManagementService(
    imageCache: generatedImageCache,
    attachmentCache: attachmentFileCache,
    avatarCache: botAvatarCache,
    faviconCache: externalFaviconCache,
    leaderboardAvatarCache: leaderboardAvatarService,
  );
  static final appUpdate = AppUpdateService(
    isAppResumed: PlatformBinding.isAppResumed,
  );
  static final chatBackgroundSettings = ChatBackgroundSettingsService(
    appearance: appAppearanceSettings,
    platformBrightness: PlatformBinding.platformBrightness,
  );
  static final connectionPathTracker = GatewayConnectionPathTracker(
    p2pTunnelService: p2pTunnel,
  );
  static final relayE2eeSession = RelayE2eeSessionManager(
    keyStore: relayE2eeKeyStore,
  );
  static final soundCue = SoundCueService(
    settings: soundCueSettings,
    apnsPush: apnsPush,
    isAppResumed: PlatformBinding.isAppResumed,
  );
}
