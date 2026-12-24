part of '../bot_avatar_cache_service.dart';

// 磁盘写入与清理共用服务实例上的串行队列，避免并发读写切换到不同缓存。
extension on BotAvatarCacheService {
  static const String _cacheDirectoryName = 'taskbot-avatars-v1';
  static const String _presetCachePrefix = 'taskbot_preset_avatars_v1';
  static const String _botAvatarMapPrefix = 'taskbot_bot_avatars_v1';

  Future<T> _serializeDisk<T>(Future<T> Function() action) {
    final next = _diskMutation.then((_) => action());
    _diskMutation = next.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    return next;
  }

  Future<Directory> _mediaCacheDirectory() async {
    final root = await _rootDirectoryProvider();
    return Directory(path.join(root.path, _cacheDirectoryName));
  }

  Future<File> _mediaDiskFile(String normalizedPath) async {
    final dir = await _mediaCacheDirectory();
    final digest = sha256
        .convert(utf8.encode(normalizedPath))
        .toString()
        .substring(0, 32);
    final rawPath = Uri.tryParse(normalizedPath)?.path ?? normalizedPath;
    final ext = path.extension(rawPath).toLowerCase();
    final safeExt = ext.isNotEmpty ? ext : '.bin';
    return File(path.join(dir.path, '$digest$safeExt'));
  }

  Future<Uint8List?> _readDiskMedia(String normalizedPath) async {
    try {
      await _diskMutation;
      final file = await _mediaDiskFile(normalizedPath);
      if (!await file.exists()) return null;
      final stat = await file.stat();
      if (stat.size <= 0 ||
          stat.size > BotAvatarCacheService.maxSingleAvatarBytes) {
        await _deleteIfExists(file);
        return null;
      }
      final now = _clock();
      if (now.difference(stat.modified) > mediaMaxAge) {
        await _deleteIfExists(file);
        return null;
      }
      final bytes = await file.readAsBytes();
      if (bytes.isEmpty ||
          bytes.length > BotAvatarCacheService.maxSingleAvatarBytes) {
        await _deleteIfExists(file);
        return null;
      }
      // 超过 1 天未刷新的文件更新访问时间，避免常用头像被 LRU 淘汰。
      if (now.difference(stat.modified) > const Duration(days: 1)) {
        unawaited(file.setLastModified(now).catchError((_) => file));
      }
      return bytes;
    } catch (_) {
      return null;
    }
  }

  Future<void> _writeDiskMedia(String normalizedPath, Uint8List bytes) {
    return _serializeDisk(() async {
      try {
        final file = await _mediaDiskFile(normalizedPath);
        await file.parent.create(recursive: true);
        final temp = File(
          '${file.path}.$pid-${_clock().microsecondsSinceEpoch}.tmp',
        );
        try {
          await temp.writeAsBytes(bytes, flush: true);
          await temp.rename(file.path);
        } finally {
          await _deleteIfExists(temp);
        }
        await _pruneDiskMediaIfNeeded(file.parent);
      } catch (_) {
        // 磁盘缓存失败不阻断已成功下载的内存展示。
      }
    });
  }

  Future<void> _pruneDiskMediaIfNeeded(Directory dir) async {
    final now = _clock();
    if (_lastPrunedAt != null &&
        now.difference(_lastPrunedAt!) < const Duration(minutes: 5)) {
      return;
    }
    _lastPrunedAt = now;
    if (!await dir.exists()) return;

    final entries = <({File file, int size, DateTime modified})>[];
    var totalBytes = 0;
    await for (final entity in dir.list(followLinks: false)) {
      if (entity is! File) continue;
      if (entity.path.endsWith('.tmp')) {
        await _deleteIfExists(entity);
        continue;
      }
      try {
        final stat = await entity.stat();
        if (stat.size <= 0 || now.difference(stat.modified) > mediaMaxAge) {
          await _deleteIfExists(entity);
          continue;
        }
        entries.add((file: entity, size: stat.size, modified: stat.modified));
        totalBytes += stat.size;
      } catch (_) {}
    }

    if (entries.length <= maxDiskFiles && totalBytes <= maxDiskBytes) {
      return;
    }

    entries.sort((a, b) => a.modified.compareTo(b.modified));
    var count = entries.length;
    for (final entry in entries) {
      if (count <= maxDiskFiles && totalBytes <= maxDiskBytes) break;
      await _deleteIfExists(entry.file);
      count -= 1;
      totalBytes -= entry.size;
    }
  }

  static Future<void> _deleteIfExists(File file) async {
    try {
      if (await file.exists()) {
        await file.delete();
      }
    } catch (_) {}
  }

  Future<({List<TaskBotPresetAvatarModel> items, DateTime cachedAt})?>
  _readPresetAvatarsDisk(String identityKey) async {
    try {
      final prefs = await _preferencesProvider();
      final raw = prefs.getString(_presetPrefKey(identityKey));
      if (raw == null || raw.trim().isEmpty) return null;
      final decoded = jsonDecode(raw);
      if (decoded is! Map) return null;
      final cachedAt = DateTime.tryParse(decoded['cachedAt']?.toString() ?? '');
      final rawList = decoded['avatars'];
      if (cachedAt == null || rawList is! List) return null;
      final items = rawList
          .whereType<Map>()
          .map(
            (item) =>
                TaskBotPresetAvatarModel.fromJson(item.cast<String, dynamic>()),
          )
          .where((item) => item.id.isNotEmpty)
          .toList(growable: false);
      if (items.isEmpty) return null;
      return (items: items, cachedAt: cachedAt);
    } catch (_) {
      return null;
    }
  }

  Future<void> _writePresetAvatarsDisk(
    String identityKey,
    ({List<TaskBotPresetAvatarModel> items, DateTime cachedAt}) entry,
  ) async {
    try {
      final prefs = await _preferencesProvider();
      await prefs.setString(
        _presetPrefKey(identityKey),
        jsonEncode({
          'cachedAt': entry.cachedAt.toUtc().toIso8601String(),
          'avatars': entry.items
              .map((item) => item.toJson())
              .toList(growable: false),
        }),
      );
    } catch (_) {}
  }

  Future<void> _replaceOrMergeBotAvatars(
    AuthConfig config,
    Map<String, TaskBotAvatarConfig> incoming, {
    required bool replace,
  }) async {
    final key = _identityKey(config);
    final current = _botAvatarsMemory[key] ?? await _readBotAvatarsDisk(key);
    final next = replace
        ? Map<String, TaskBotAvatarConfig>.from(incoming)
        : <String, TaskBotAvatarConfig>{...current, ...incoming};

    if (next.length > BotAvatarCacheService.maxBotAvatarConfigEntries) {
      final trimmed = <String, TaskBotAvatarConfig>{};
      for (final entry in next.entries.take(
        BotAvatarCacheService.maxBotAvatarConfigEntries,
      )) {
        trimmed[entry.key] = entry.value;
      }
      next
        ..clear()
        ..addAll(trimmed);
    }

    final changed = !_botAvatarMapsEqual(current, next);
    _botAvatarsMemory[key] = next;
    if (!changed) return;
    await _writeBotAvatarsDisk(key, next);
  }

  bool _botAvatarMapsEqual(
    Map<String, TaskBotAvatarConfig> a,
    Map<String, TaskBotAvatarConfig> b,
  ) {
    if (a.length != b.length) return false;
    for (final entry in a.entries) {
      final other = b[entry.key];
      if (other == null) return false;
      if (jsonEncode(entry.value.toJson()) != jsonEncode(other.toJson())) {
        return false;
      }
    }
    return true;
  }

  Future<Map<String, TaskBotAvatarConfig>> _readBotAvatarsDisk(
    String identityKey,
  ) async {
    try {
      final prefs = await _preferencesProvider();
      final raw = prefs.getString(_botAvatarMapPrefKey(identityKey));
      if (raw == null || raw.trim().isEmpty) return const {};
      final decoded = jsonDecode(raw);
      if (decoded is! Map) return const {};
      final rawBots = decoded['bots'];
      if (rawBots is! Map) return const {};
      final result = <String, TaskBotAvatarConfig>{};
      for (final entry in rawBots.entries) {
        final id = entry.key.toString().trim();
        final value = entry.value;
        if (id.isEmpty || value is! Map) continue;
        result[id] = TaskBotAvatarConfig.fromJson(
          value.cast<String, dynamic>(),
        );
        if (result.length >= BotAvatarCacheService.maxBotAvatarConfigEntries) {
          break;
        }
      }
      return result;
    } catch (_) {
      return const {};
    }
  }

  Future<void> _writeBotAvatarsDisk(
    String identityKey,
    Map<String, TaskBotAvatarConfig> map,
  ) async {
    try {
      final prefs = await _preferencesProvider();
      await prefs.setString(
        _botAvatarMapPrefKey(identityKey),
        jsonEncode({
          'updatedAt': _clock().toUtc().toIso8601String(),
          'bots': {
            for (final entry in map.entries) entry.key: entry.value.toJson(),
          },
        }),
      );
    } catch (_) {}
  }

  String _identityKey(AuthConfig config) {
    String base;
    try {
      base = GatewayEndpoint.normalizeBaseUrl(config.baseUrl);
    } on FormatException {
      base = config.baseUrl.trim();
    }
    return '$base|${config.username.trim()}';
  }

  String _presetPrefKey(String identityKey) =>
      '$_presetCachePrefix:${base64Url.encode(utf8.encode(identityKey))}';

  String _botAvatarMapPrefKey(String identityKey) =>
      '$_botAvatarMapPrefix:${base64Url.encode(utf8.encode(identityKey))}';
}
