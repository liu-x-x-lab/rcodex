import 'package:http/http.dart' as http;

import '../models/auth_config.dart';
import '../models/botgroup.dart';
import '../models/taskbot.dart';
import '../services/direct_gateway_http_client.dart';
import '../services/gateway_http_etag_cache.dart';
import '../services/session_file_download_service.dart';
import 'gateway_transport.dart';

abstract interface class GatewayAvatarCache {
  Future<void> saveBotAvatarsFromBots(
    AuthConfig config,
    Iterable<TaskBotModel> bots,
  );
  Future<void> saveBotAvatarsFromGroup(AuthConfig config, BotGroupModel group);
  Future<void> saveBotAvatarsFromGroups(
    AuthConfig config,
    Iterable<BotGroupModel> groups,
  );
  Future<void> putBotAvatar(
    AuthConfig config,
    String botId,
    TaskBotAvatarConfig avatar,
  );
}

class GatewayApiEnvironment {
  const GatewayApiEnvironment();

  // 只有能跟进批次的客户端才请求逐账号结果，其他客户端沿用完整快照。
  bool get partialQuota => false;

  http.Client wrapUploadClient(http.Client inner) =>
      guardDirectGatewayClient(inner);
  http.Client get httpClient => sharedDirectGatewayClient;
  GatewayHttpEtagCache get etagCache => GatewayHttpEtagCache.instance;
  SessionFileDownloadService get fileDownloads =>
      const SessionFileDownloadService();
  GatewayConnectionPathSink? get pathSink => null;
  GatewayConnectionQualitySink? get qualitySink => null;
  GatewayAvatarCache? get avatarCache => null;
}
