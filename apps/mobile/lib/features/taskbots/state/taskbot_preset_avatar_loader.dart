import '../../../models/auth_config.dart';
import '../../../models/taskbot_worklog.dart';
import '../../../services/bot_avatar_cache_service.dart';
import '../../../services/gateway_api.dart';

/// 保留调用方已有的 GatewayApi 注入方式，UI 只负责呈现缓存和加载结果。
typedef TaskBotPresetAvatarApi = GatewayApi;

class TaskBotPresetAvatarLoader {
  const TaskBotPresetAvatarLoader(this._cache, this._api);
  final BotAvatarCacheService _cache;
  final TaskBotPresetAvatarApi _api;

  List<TaskBotPresetAvatarModel>? peek(AuthConfig config) =>
      _cache.peekPresetAvatars(config);

  Future<List<TaskBotPresetAvatarModel>> load(AuthConfig config) =>
      _cache.getPresetAvatars(
        config,
        loader: () => _api.fetchTaskBotPresetAvatars(config),
      );
}
