import '../di/platform_binding.dart';
import '../di/service_registry.dart';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as path;
import 'package:shared_preferences/shared_preferences.dart';

import 'app_appearance_settings_service.dart';
import 'chat_background/chat_background_models.dart';

export '../models/dynamic_glow_preset.dart';
export 'chat_background/chat_background_models.dart';
export 'chat_background/chat_background_presets.dart';
export 'chat_background/chat_background_builtin_wallpapers.dart';

/// 全局聊天背景双槽持久化服务（浅/深独立配置，研发会话 / 协作群 / 智能体三端共享）。
class ChatBackgroundSettingsService extends ChangeNotifier {
  ChatBackgroundSettingsService({
    Future<SharedPreferences> Function()? preferencesProvider,
    ChatBackgroundDirectoryProvider? directoryProvider,
    ChatBackgroundBytesWriter? bytesWriter,
    ChatBackgroundBrightnessResolver? brightnessResolver,
    AppAppearanceSettingsService? appearance,
    Brightness Function() platformBrightness =
        PlatformBinding.platformBrightness,
  }) : _preferencesProvider =
           preferencesProvider ?? SharedPreferences.getInstance,
       _directoryProvider = directoryProvider ?? _defaultDirectoryProvider,
       _bytesWriter = bytesWriter ?? _defaultBytesWriter,
       _brightnessResolver =
           brightnessResolver ??
           (() => _defaultBrightnessResolver(appearance, platformBrightness));

  // v1 单槽历史键（用于首次升级平滑迁入 v2 双槽）
  static const String _legacyKindKey = 'rcodex.chat_bg_kind';
  static const String _legacyPresetKey = 'rcodex.chat_bg_preset_id';
  static const String _legacyCustomPathKey = 'rcodex.chat_bg_custom_path';
  static const String _legacyScrimKey = 'rcodex.chat_bg_scrim';

  // v2 双槽持久化键
  static const String _schemaV2Key = 'rcodex.chat_bg_schema_v2';
  static const String _lightKindKey = 'rcodex.chat_bg_light_kind';
  static const String _lightPresetKey = 'rcodex.chat_bg_light_preset_id';
  static const String _lightCustomPathKey = 'rcodex.chat_bg_light_custom_path';
  static const String _lightScrimKey = 'rcodex.chat_bg_light_scrim';
  static const String _darkKindKey = 'rcodex.chat_bg_dark_kind';
  static const String _darkPresetKey = 'rcodex.chat_bg_dark_preset_id';
  static const String _darkCustomPathKey = 'rcodex.chat_bg_dark_custom_path';
  static const String _darkScrimKey = 'rcodex.chat_bg_dark_scrim';

  static const String _wallpaperFolder = 'chat-wallpapers';
  static const MethodChannel _galleryChannel = MethodChannel(
    'rcodex/image_gallery',
  );

  final Future<SharedPreferences> Function() _preferencesProvider;
  final ChatBackgroundDirectoryProvider _directoryProvider;
  final ChatBackgroundBytesWriter _bytesWriter;
  final ChatBackgroundBrightnessResolver _brightnessResolver;

  ChatBackgroundConfig _lightConfig = const ChatBackgroundConfig();
  ChatBackgroundConfig _darkConfig = const ChatBackgroundConfig();
  bool _initialized = false;
  Future<void>? _initFuture;

  ChatBackgroundConfig get lightConfig => _lightConfig;
  ChatBackgroundConfig get darkConfig => _darkConfig;

  ChatBackgroundConfig configFor(Brightness brightness) =>
      brightness == Brightness.dark ? _darkConfig : _lightConfig;

  bool hasActiveWallpaperFor(Brightness brightness) =>
      configFor(brightness).hasActiveWallpaper;

  ChatBackgroundConfig get config => configFor(_brightnessResolver());
  bool get hasActiveWallpaper => config.hasActiveWallpaper;

  static Future<void> _defaultBytesWriter(File file, Uint8List bytes) =>
      file.writeAsBytes(bytes, flush: true);

  static Brightness _defaultBrightnessResolver(
    AppAppearanceSettingsService? appearance,
    Brightness Function() platformBrightness,
  ) {
    try {
      final mode = (appearance ?? ServiceRegistry.appAppearanceSettings)
          .themePreset
          .themeMode;
      if (mode == ThemeMode.dark) return Brightness.dark;
      if (mode == ThemeMode.light) return Brightness.light;
      return platformBrightness();
    } catch (_) {
      return Brightness.light;
    }
  }

  static Future<Directory> _defaultDirectoryProvider() async {
    if (!kIsWeb && Platform.isAndroid) {
      try {
        final raw = await _galleryChannel.invokeMethod<String>(
          'getAppFilesDirectory',
        );
        if (raw != null && raw.trim().isNotEmpty) {
          return Directory(raw.trim());
        }
      } on MissingPluginException {
        // 测试或非宿主平台兜底临时目录
      } on PlatformException {
        // 通道异常时兜底临时目录
      }
    }
    return Directory.systemTemp;
  }

  Future<void> initialize() {
    if (_initialized) return Future<void>.value();
    return _initFuture ??= _loadInternal();
  }

  ChatBackgroundConfig _sanitizeSlotConfig(ChatBackgroundConfig raw) {
    if (raw.kind == ChatBackgroundKind.dynamicGlow &&
        raw.resolveDynamicGlowPreset() == null) {
      return raw.copyWith(
        kind: ChatBackgroundKind.defaultAmbient,
        clearPresetId: true,
      );
    }
    if (raw.kind == ChatBackgroundKind.builtinPreset &&
        raw.resolveBuiltinWallpaper() == null) {
      return raw.copyWith(
        kind: ChatBackgroundKind.defaultAmbient,
        clearPresetId: true,
      );
    }
    if (raw.kind == ChatBackgroundKind.customPhoto &&
        !raw.hasValidCustomPhoto) {
      return raw.copyWith(
        kind: ChatBackgroundKind.defaultAmbient,
        clearCustomPhotoPath: true,
      );
    }
    return raw;
  }

  ChatBackgroundConfig _readSlot(
    SharedPreferences prefs, {
    required String kindKey,
    required String presetKey,
    required String customPathKey,
    required String scrimKey,
  }) {
    final loaded = ChatBackgroundConfig(
      kind: ChatBackgroundKind.fromStorageValue(prefs.getString(kindKey)),
      presetId: prefs.getString(presetKey),
      customPhotoPath: prefs.getString(customPathKey),
      scrimLevel: ChatBackgroundScrimLevel.fromStorageValue(
        prefs.getString(scrimKey),
      ),
    );
    return _sanitizeSlotConfig(loaded);
  }

  Future<void> _writeSlot(
    SharedPreferences prefs,
    ChatBackgroundConfig value, {
    required String kindKey,
    required String presetKey,
    required String customPathKey,
    required String scrimKey,
  }) async {
    await prefs.setString(kindKey, value.kind.storageValue);
    if (value.presetId != null && value.presetId!.isNotEmpty) {
      await prefs.setString(presetKey, value.presetId!);
    } else {
      await prefs.remove(presetKey);
    }
    if (value.customPhotoPath != null && value.customPhotoPath!.isNotEmpty) {
      await prefs.setString(customPathKey, value.customPhotoPath!);
    } else {
      await prefs.remove(customPathKey);
    }
    await prefs.setString(scrimKey, value.scrimLevel.storageValue);
  }

  Future<void> _loadInternal() async {
    try {
      final prefs = await _preferencesProvider();
      final hasV2 = prefs.getBool(_schemaV2Key) == true;
      if (hasV2) {
        _lightConfig = _readSlot(
          prefs,
          kindKey: _lightKindKey,
          presetKey: _lightPresetKey,
          customPathKey: _lightCustomPathKey,
          scrimKey: _lightScrimKey,
        );
        _darkConfig = _readSlot(
          prefs,
          kindKey: _darkKindKey,
          presetKey: _darkPresetKey,
          customPathKey: _darkCustomPathKey,
          scrimKey: _darkScrimKey,
        );
      } else {
        // v1 单槽 → v2 双槽平滑迁移
        var nextLight = const ChatBackgroundConfig();
        var nextDark = const ChatBackgroundConfig();
        if (prefs.containsKey(_legacyKindKey)) {
          final legacy = _sanitizeSlotConfig(
            ChatBackgroundConfig(
              kind: ChatBackgroundKind.fromStorageValue(
                prefs.getString(_legacyKindKey),
              ),
              presetId: prefs.getString(_legacyPresetKey),
              customPhotoPath: prefs.getString(_legacyCustomPathKey),
              scrimLevel: ChatBackgroundScrimLevel.fromStorageValue(
                prefs.getString(_legacyScrimKey),
              ),
            ),
          );
          if (legacy.kind == ChatBackgroundKind.dynamicGlow) {
            final glow = legacy.resolveDynamicGlowPreset();
            if (glow?.preferredBrightness == Brightness.dark) {
              nextDark = legacy;
            } else if (glow != null) {
              nextLight = legacy;
            }
          } else if (legacy.kind == ChatBackgroundKind.builtinPreset) {
            final preset = legacy.resolveBuiltinWallpaper();
            if (preset?.preferredBrightness == Brightness.dark) {
              nextDark = legacy;
            } else if (preset != null) {
              nextLight = legacy;
            }
          } else if (legacy.kind == ChatBackgroundKind.customPhoto &&
              legacy.hasValidCustomPhoto) {
            final activeBrightness = _brightnessResolver();
            if (activeBrightness == Brightness.dark) {
              nextDark = legacy;
            } else {
              nextLight = legacy;
            }
          }
        }
        _lightConfig = nextLight;
        _darkConfig = nextDark;
        await _persistDualSlots(prefs);
      }
      _initialized = true;
      notifyListeners();
    } catch (_) {
      _initialized = true;
    } finally {
      _initFuture = null;
    }
  }

  Future<void> _persistDualSlots(SharedPreferences prefs) async {
    await _writeSlot(
      prefs,
      _lightConfig,
      kindKey: _lightKindKey,
      presetKey: _lightPresetKey,
      customPathKey: _lightCustomPathKey,
      scrimKey: _lightScrimKey,
    );
    await _writeSlot(
      prefs,
      _darkConfig,
      kindKey: _darkKindKey,
      presetKey: _darkPresetKey,
      customPathKey: _darkCustomPathKey,
      scrimKey: _darkScrimKey,
    );
    await prefs.setBool(_schemaV2Key, true);
  }

  /// 一次性应用双槽配置并持久化，按双槽引用计数安全清理不再被引用的托管壁纸文件。
  Future<void> applyDualConfig({
    required ChatBackgroundConfig light,
    required ChatBackgroundConfig dark,
  }) async {
    final prevPaths = <String>{
      if (_lightConfig.customPhotoPath != null &&
          _lightConfig.customPhotoPath!.trim().isNotEmpty)
        _lightConfig.customPhotoPath!,
      if (_darkConfig.customPhotoPath != null &&
          _darkConfig.customPhotoPath!.trim().isNotEmpty)
        _darkConfig.customPhotoPath!,
    };

    _lightConfig = _sanitizeSlotConfig(light);
    _darkConfig = _sanitizeSlotConfig(dark);
    _initialized = true;
    notifyListeners();

    final prefs = await _preferencesProvider();
    await _persistDualSlots(prefs);

    final nextPaths = <String>{
      if (_lightConfig.customPhotoPath != null &&
          _lightConfig.customPhotoPath!.trim().isNotEmpty)
        _lightConfig.customPhotoPath!,
      if (_darkConfig.customPhotoPath != null &&
          _darkConfig.customPhotoPath!.trim().isNotEmpty)
        _darkConfig.customPhotoPath!,
    };
    for (final oldPath in prevPaths) {
      if (!nextPaths.contains(oldPath)) {
        await deleteCustomFileIfManaged(oldPath);
      }
    }
  }

  /// 仅更新单个明暗槽并保持另一槽独立不变。
  Future<void> applyConfig(ChatBackgroundConfig next, {Brightness? slot}) {
    final targetSlot = slot ?? _brightnessResolver();
    return applyDualConfig(
      light: targetSlot == Brightness.light ? next : _lightConfig,
      dark: targetSlot == Brightness.dark ? next : _darkConfig,
    );
  }

  Future<String> saveCustomWallpaperBytes(
    Uint8List bytes, {
    required String fileName,
    Brightness? slot,
  }) async {
    final root = await _directoryProvider();
    final dir = Directory(path.join(root.path, _wallpaperFolder));
    if (!dir.existsSync()) {
      dir.createSync(recursive: true);
    }
    final rawExt = path.extension(fileName).toLowerCase();
    final safeExt = switch (rawExt) {
      '.png' || '.jpg' || '.jpeg' || '.webp' => rawExt,
      _ => '.jpg',
    };
    final slotTag = slot == Brightness.dark ? 'dark' : 'light';
    final target = File(
      path.join(
        dir.path,
        'wallpaper_${slotTag}_${DateTime.now().microsecondsSinceEpoch}$safeExt',
      ),
    );
    await _bytesWriter(target, bytes);
    return target.path;
  }

  /// 仅当文件路径处于托管目录且不再被任意生效槽位引用时才删除磁盘文件。
  Future<void> deleteCustomFileIfManaged(
    String? filePath, {
    Set<String> protectedPaths = const <String>{},
  }) async {
    if (filePath == null || filePath.trim().isEmpty) return;
    if (protectedPaths.contains(filePath)) return;
    if (_lightConfig.customPhotoPath == filePath ||
        _darkConfig.customPhotoPath == filePath) {
      return;
    }
    try {
      final root = await _directoryProvider();
      final managedDir = path.normalize(path.join(root.path, _wallpaperFolder));
      final normalized = path.normalize(filePath);
      if (!path.isWithin(managedDir, normalized)) return;
      final file = File(normalized);
      if (file.existsSync()) {
        await file.delete();
      }
    } catch (_) {
      // 清理失败不影响主流程
    }
  }

  @visibleForTesting
  void resetForTesting({
    ChatBackgroundConfig light = const ChatBackgroundConfig(),
    ChatBackgroundConfig dark = const ChatBackgroundConfig(),
  }) {
    _lightConfig = light;
    _darkConfig = dark;
    _initialized = true;
    _initFuture = null;
    notifyListeners();
  }
}
