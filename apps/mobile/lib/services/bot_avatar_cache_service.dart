import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:path/path.dart' as path;
import 'package:shared_preferences/shared_preferences.dart';

import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/services/gateway_avatar_media_path.dart';

import '../models/auth_config.dart';
import '../models/botgroup.dart';
import '../models/taskbot.dart';
import '../models/taskbot_worklog.dart';
import 'gateway_api.dart';
import 'gateway_endpoint.dart';

part 'avatar/bot_avatar_disk_store.dart';
part 'avatar/bot_avatar_media.dart';

typedef BotAvatarCacheRootProvider = Future<Directory> Function();
typedef BotAvatarMediaFetcher =
    Future<Uint8List?> Function(AuthConfig config, String relativePath);

/// 移动端 Bot 头像两级缓存服务：
/// 1. 头像媒体文件（图片/GIF/视频封面）内存 LRU + 磁盘持久化，支持跨重启与直连/Relay E2EE 复用；
/// 2. 预设头像列表（`/taskbots/preset-avatars`）内存 + SharedPreferences 持久化（24 小时 TTL + 弱网兜底）；
/// 3. Bot 头像配置映射（`botId -> TaskBotAvatarConfig`）持久化，避免列表与群消息重复补拉头像。
class BotAvatarCacheService implements GatewayAvatarCache {
  BotAvatarCacheService({
    BotAvatarCacheRootProvider? rootDirectoryProvider,
    Future<SharedPreferences> Function()? preferencesProvider,
    DateTime Function()? clock,
    GatewayApi? gatewayApi,
    this.mediaFetcher,
    this.maxMemoryBytes = defaultMaxMemoryBytes,
    this.maxMemoryEntries = defaultMaxMemoryEntries,
    this.maxDiskBytes = defaultMaxDiskBytes,
    this.maxDiskFiles = defaultMaxDiskFiles,
    this.mediaMaxAge = defaultMediaMaxAge,
    this.presetCacheTtl = defaultPresetCacheTtl,
  }) : _rootDirectoryProvider =
           rootDirectoryProvider ?? _defaultRootDirectoryProvider,
       _preferencesProvider =
           preferencesProvider ?? SharedPreferences.getInstance,
       _clock = clock ?? DateTime.now,
       _gatewayApi = gatewayApi ?? const GatewayApi();

  static const int defaultMaxMemoryBytes = 16 * 1024 * 1024;
  static const int defaultMaxMemoryEntries = 96;
  static const int defaultMaxDiskBytes = 48 * 1024 * 1024;
  static const int defaultMaxDiskFiles = 256;
  static const int maxSingleAvatarBytes = 8 * 1024 * 1024;
  static const int maxBotAvatarConfigEntries = 200;
  static const Duration defaultMediaMaxAge = Duration(days: 60);
  static const Duration defaultPresetCacheTtl = Duration(hours: 24);

  final BotAvatarCacheRootProvider _rootDirectoryProvider;
  final Future<SharedPreferences> Function() _preferencesProvider;
  final DateTime Function() _clock;
  final GatewayApi _gatewayApi;
  final BotAvatarMediaFetcher? mediaFetcher;
  final int maxMemoryBytes;
  final int maxMemoryEntries;
  final int maxDiskBytes;
  final int maxDiskFiles;
  final Duration mediaMaxAge;
  final Duration presetCacheTtl;

  // LinkedHashMap 维护 LRU 顺序（尾端为最近访问）。
  final Map<String, Uint8List> _memoryMedia = <String, Uint8List>{};
  int _memoryBytes = 0;
  final Map<String, Future<Uint8List?>> _mediaInFlight =
      <String, Future<Uint8List?>>{};
  Future<void> _diskMutation = Future<void>.value();
  DateTime? _lastPrunedAt;

  final Map<String, ({List<TaskBotPresetAvatarModel> items, DateTime cachedAt})>
  _presetMemory = {};
  final Map<String, Future<List<TaskBotPresetAvatarModel>>> _presetInFlight =
      {};

  final Map<String, Map<String, TaskBotAvatarConfig>> _botAvatarsMemory = {};
  final Map<String, Future<Map<String, TaskBotAvatarConfig>>>
  _botAvatarsLoadInFlight = {};

  static Future<Directory> _defaultRootDirectoryProvider() async {
    return Directory.systemTemp;
  }

  /// 校验并规范化受管头像相对路径（支持小助手与账号自定义头像），阻断路径穿越与非法后缀。
  static String? normalizeMediaPath(String? rawPath) =>
      normalizeGatewayAvatarMediaPath(rawPath);

  /// 将新上传的头像字节直接注入内存与磁盘缓存，实现首帧无闪烁同步。
  Future<void> seedMediaBytes(String? rawPath, Uint8List bytes) async {
    final normalized = normalizeMediaPath(rawPath);
    if (normalized == null ||
        bytes.isEmpty ||
        bytes.length > maxSingleAvatarBytes) {
      return;
    }
    _putMemoryMedia(normalized, bytes);
    await _writeDiskMedia(normalized, bytes);
  }

  /// 同步读取内存中的头像媒体字节，命中时 Widget 可首帧无闪烁渲染。
  Uint8List? peekMediaBytes(String? rawPath) {
    final normalized = normalizeMediaPath(rawPath);
    if (normalized == null) return null;
    final hit = _memoryMedia.remove(normalized);
    if (hit == null) return null;
    _memoryMedia[normalized] = hit;
    return hit;
  }

  /// 仅从本地内存或磁盘缓存读取头像媒体（不触发网络请求）。
  Future<Uint8List?> loadCachedMediaBytes(String? rawPath) async {
    final normalized = normalizeMediaPath(rawPath);
    if (normalized == null) return null;
    final memoryHit = peekMediaBytes(normalized);
    if (memoryHit != null) return memoryHit;
    final diskHit = await _readDiskMedia(normalized);
    if (diskHit != null) {
      _putMemoryMedia(normalized, diskHit);
    }
    return diskHit;
  }

  /// 加载头像媒体字节：内存 LRU -> 磁盘持久化 -> 并发去重网络拉取（支持 Relay E2EE）。
  Future<Uint8List?> loadMediaBytes(
    AuthConfig? config,
    String? rawPath, {
    GatewayApi? gatewayApi,
    bool forceRefresh = false,
  }) {
    final normalized = normalizeMediaPath(rawPath);
    if (normalized == null) return Future<Uint8List?>.value(null);

    if (!forceRefresh) {
      final memoryHit = peekMediaBytes(normalized);
      if (memoryHit != null) {
        return Future<Uint8List?>.value(memoryHit);
      }
    }

    final existing = _mediaInFlight[normalized];
    if (existing != null) return existing;

    late final Future<Uint8List?> request;
    request =
        _loadMediaInternal(
          config,
          normalized,
          gatewayApi: gatewayApi,
          forceRefresh: forceRefresh,
        ).whenComplete(() {
          if (identical(_mediaInFlight[normalized], request)) {
            _mediaInFlight.remove(normalized);
          }
        });
    _mediaInFlight[normalized] = request;
    return request;
  }

  /// 同步读取内存中未过期的预设头像列表。
  List<TaskBotPresetAvatarModel>? peekPresetAvatars(AuthConfig config) {
    final key = _identityKey(config);
    final entry = _presetMemory[key];
    if (entry == null) return null;
    if (_clock().difference(entry.cachedAt) >= presetCacheTtl) {
      return null;
    }
    return entry.items;
  }

  /// 获取预设头像列表：命中内存或磁盘缓存直接返回，不再每次弹窗都重新请求。
  Future<List<TaskBotPresetAvatarModel>> getPresetAvatars(
    AuthConfig config, {
    Future<List<TaskBotPresetAvatarModel>> Function()? loader,
    bool forceRefresh = false,
  }) async {
    final key = _identityKey(config);
    if (!forceRefresh) {
      final memoryHit = peekPresetAvatars(config);
      if (memoryHit != null) return memoryHit;
    }

    final diskCached = await _readPresetAvatarsDisk(key);
    if (!forceRefresh &&
        diskCached != null &&
        _clock().difference(diskCached.cachedAt) < presetCacheTtl) {
      _presetMemory[key] = diskCached;
      return diskCached.items;
    }

    final pending = _presetInFlight[key];
    if (pending != null) return pending;

    late final Future<List<TaskBotPresetAvatarModel>> request;
    request =
        () async {
          try {
            final fetched = await (loader != null
                ? loader()
                : _gatewayApi.fetchTaskBotPresetAvatars(config));
            if (fetched.isNotEmpty) {
              final entry = (
                items: List<TaskBotPresetAvatarModel>.unmodifiable(fetched),
                cachedAt: _clock(),
              );
              _presetMemory[key] = entry;
              await _writePresetAvatarsDisk(key, entry);
            }
            return fetched;
          } catch (error) {
            // 弱网或离线时允许回退已过期的本地预设头像缓存。
            if (diskCached != null && diskCached.items.isNotEmpty) {
              _presetMemory[key] = diskCached;
              return diskCached.items;
            }
            rethrow;
          }
        }().whenComplete(() {
          if (identical(_presetInFlight[key], request)) {
            _presetInFlight.remove(key);
          }
        });

    _presetInFlight[key] = request;
    return request;
  }

  /// 同步读取内存中的 Bot 头像配置映射。
  TaskBotAvatarConfig? getBotAvatar(AuthConfig? config, String? botId) {
    if (config == null || botId == null) return null;
    final cleanBotId = botId.trim();
    if (cleanBotId.isEmpty) return null;
    return _botAvatarsMemory[_identityKey(config)]?[cleanBotId];
  }

  /// 统一解析 Bot 头像：优先直接随消息/成员下发的配置，缺省时回退本地缓存。
  TaskBotAvatarConfig? resolveAvatar(
    AuthConfig? config, {
    TaskBotAvatarConfig? direct,
    String? botId,
  }) {
    return direct ?? getBotAvatar(config, botId);
  }

  /// 从 SharedPreferences 预热指定连接的 Bot 头像配置映射至内存。
  Future<Map<String, TaskBotAvatarConfig>> loadBotAvatars(AuthConfig config) {
    final key = _identityKey(config);
    final existingMemory = _botAvatarsMemory[key];
    if (existingMemory != null) {
      return Future<Map<String, TaskBotAvatarConfig>>.value(
        Map<String, TaskBotAvatarConfig>.unmodifiable(existingMemory),
      );
    }
    final pending = _botAvatarsLoadInFlight[key];
    if (pending != null) return pending;

    late final Future<Map<String, TaskBotAvatarConfig>> request;
    request =
        () async {
          final loaded = await _readBotAvatarsDisk(key);
          // 读取磁盘期间若已有实时接口写入内存，优先保留最新内存值。
          final merged = <String, TaskBotAvatarConfig>{
            ...loaded,
            ...?_botAvatarsMemory[key],
          };
          _botAvatarsMemory[key] = merged;
          return Map<String, TaskBotAvatarConfig>.unmodifiable(merged);
        }().whenComplete(() {
          if (identical(_botAvatarsLoadInFlight[key], request)) {
            _botAvatarsLoadInFlight.remove(key);
          }
        });
    _botAvatarsLoadInFlight[key] = request;
    return request;
  }

  @override
  Future<void> saveBotAvatarsFromBots(
    AuthConfig config,
    Iterable<TaskBotModel> bots,
  ) async {
    final next = <String, TaskBotAvatarConfig>{};
    for (final bot in bots) {
      final id = bot.id.trim();
      if (id.isEmpty) continue;
      next[id] = bot.avatar;
      if (next.length >= maxBotAvatarConfigEntries) break;
    }
    await _replaceOrMergeBotAvatars(config, next, replace: true);
  }

  @override
  Future<void> saveBotAvatarsFromGroup(
    AuthConfig config,
    BotGroupModel group,
  ) async {
    await saveBotAvatarsFromGroups(config, [group]);
  }

  @override
  Future<void> saveBotAvatarsFromGroups(
    AuthConfig config,
    Iterable<BotGroupModel> groups,
  ) async {
    final updates = <String, TaskBotAvatarConfig>{};
    for (final group in groups) {
      for (final member in group.members) {
        final id = member.botId.trim();
        final avatar = member.avatar;
        if (id.isEmpty || avatar == null) continue;
        // 群摘要可能仅携带预设，不能覆盖完整 Bot 列表中的图片。
        final previous = updates[id] ?? getBotAvatar(config, id);
        if (avatar.displayImagePath == null &&
            avatar.states.isEmpty &&
            (previous?.displayImagePath != null ||
                previous?.states.isNotEmpty == true)) {
          continue;
        }
        if (avatar.displayImagePath == null &&
            avatar.states.isEmpty &&
            avatar.mascot == null &&
            avatar.palette == null) {
          continue;
        }
        updates[id] = avatar;
      }
    }
    if (updates.isEmpty) return;
    await _replaceOrMergeBotAvatars(config, updates, replace: false);
  }

  @override
  Future<void> putBotAvatar(
    AuthConfig config,
    String botId,
    TaskBotAvatarConfig avatar,
  ) async {
    final id = botId.trim();
    if (id.isEmpty) return;
    await _replaceOrMergeBotAvatars(config, {id: avatar}, replace: false);
  }

  Future<({int bytes, int fileCount})> getUsage() async {
    await _diskMutation;
    final dir = await _mediaCacheDirectory();
    if (!await dir.exists()) return (bytes: 0, fileCount: 0);
    var totalBytes = 0;
    var count = 0;
    await for (final entity in dir.list(followLinks: false)) {
      if (entity is! File || entity.path.endsWith('.tmp')) continue;
      try {
        final stat = await entity.stat();
        totalBytes += stat.size;
        count += 1;
      } catch (_) {}
    }
    return (bytes: totalBytes, fileCount: count);
  }

  @visibleForTesting
  void resetMemoryCache() {
    _memoryMedia.clear();
    _memoryBytes = 0;
    _mediaInFlight.clear();
    _presetMemory.clear();
    _presetInFlight.clear();
    _botAvatarsMemory.clear();
    _botAvatarsLoadInFlight.clear();
  }

  Future<void> clearAll() async {
    resetMemoryCache();
    await _serializeDisk(() async {
      final dir = await _mediaCacheDirectory();
      if (await dir.exists()) {
        await dir.delete(recursive: true);
      }
      _lastPrunedAt = null;
    });
  }
}
