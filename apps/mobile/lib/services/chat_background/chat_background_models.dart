import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import '../../l10n/app_text.dart';
import '../../models/dynamic_glow_preset.dart';
import 'chat_background_builtin_wallpapers.dart';
import 'chat_background_presets.dart';

enum ChatBackgroundKind {
  defaultAmbient('defaultAmbient'),
  dynamicGlow('dynamicGlow'),
  builtinPreset('builtinPreset'),
  customPhoto('customPhoto');

  const ChatBackgroundKind(this.storageValue);
  final String storageValue;

  static ChatBackgroundKind fromStorageValue(String? raw) {
    for (final kind in values) {
      if (kind.storageValue == raw) return kind;
    }
    return ChatBackgroundKind.defaultAmbient;
  }
}

enum ChatBackgroundScrimLevel {
  light('light'),
  medium('medium'),
  strong('strong');

  const ChatBackgroundScrimLevel(this.storageValue);
  final String storageValue;

  String get label => switch (this) {
    ChatBackgroundScrimLevel.light => AppText.current('极淡'),
    ChatBackgroundScrimLevel.medium => AppText.current('柔和'),
    ChatBackgroundScrimLevel.strong => AppText.current('清晰'),
  };

  static ChatBackgroundScrimLevel fromStorageValue(String? raw) {
    for (final level in values) {
      if (level.storageValue == raw) return level;
    }
    return ChatBackgroundScrimLevel.medium;
  }
}

class ChatBackgroundConfig {
  const ChatBackgroundConfig({
    this.kind = ChatBackgroundKind.defaultAmbient,
    this.presetId,
    this.customPhotoPath,
    this.scrimLevel = ChatBackgroundScrimLevel.medium,
  });

  final ChatBackgroundKind kind;
  final String? presetId;
  final String? customPhotoPath;
  final ChatBackgroundScrimLevel scrimLevel;

  DynamicGlowPreset? resolveDynamicGlowPreset() {
    if (kind != ChatBackgroundKind.dynamicGlow || presetId == null) {
      return null;
    }
    for (final item in kDynamicGlowPresets) {
      if (item.id == presetId) return item;
    }
    return null;
  }

  BuiltinChatWallpaper? resolveBuiltinWallpaper() {
    if (kind != ChatBackgroundKind.builtinPreset || presetId == null) {
      return null;
    }
    for (final item in kBuiltinChatWallpapers) {
      if (item.id == presetId) return item;
    }
    return null;
  }

  bool get hasValidCustomPhoto {
    if (kind != ChatBackgroundKind.customPhoto) return false;
    final p = customPhotoPath?.trim() ?? '';
    if (p.isEmpty) return false;
    return File(p).existsSync();
  }

  bool get hasActiveWallpaper {
    if (kind == ChatBackgroundKind.dynamicGlow) {
      return resolveDynamicGlowPreset() != null;
    }
    if (kind == ChatBackgroundKind.builtinPreset) {
      return resolveBuiltinWallpaper() != null;
    }
    if (kind == ChatBackgroundKind.customPhoto) {
      return hasValidCustomPhoto;
    }
    return false;
  }

  String get displayName {
    if (kind == ChatBackgroundKind.dynamicGlow) {
      final glow = resolveDynamicGlowPreset();
      if (glow != null) return glow.displayName;
    }
    if (kind == ChatBackgroundKind.builtinPreset) {
      final preset = resolveBuiltinWallpaper();
      if (preset != null) return preset.displayName;
    }
    if (kind == ChatBackgroundKind.customPhoto && hasValidCustomPhoto) {
      return AppText.current('相册图片');
    }
    return AppText.current('默认光晕');
  }

  /// 动态流光背景不盖浑浊灰膜，3 档强度直接映射光团 alpha 倍率。
  double dynamicGlowIntensityMultiplier() {
    return switch (scrimLevel) {
      ChatBackgroundScrimLevel.light => 1.12,
      ChatBackgroundScrimLevel.medium => 0.94,
      ChatBackgroundScrimLevel.strong => 0.62,
    };
  }

  /// 静态壁纸/相册图均匀保护蒙层透明度。
  double scrimAlphaFor({required bool isDark}) {
    if (kind == ChatBackgroundKind.dynamicGlow) {
      return 0.0;
    }
    if (kind == ChatBackgroundKind.customPhoto) {
      return switch (scrimLevel) {
        ChatBackgroundScrimLevel.light => isDark ? 0.56 : 0.48,
        ChatBackgroundScrimLevel.medium => isDark ? 0.74 : 0.68,
        ChatBackgroundScrimLevel.strong => isDark ? 0.86 : 0.82,
      };
    }
    return switch (scrimLevel) {
      ChatBackgroundScrimLevel.light => isDark ? 0.20 : 0.12,
      ChatBackgroundScrimLevel.medium => isDark ? 0.34 : 0.24,
      ChatBackgroundScrimLevel.strong => isDark ? 0.56 : 0.46,
    };
  }

  ChatBackgroundConfig copyWith({
    ChatBackgroundKind? kind,
    String? presetId,
    bool clearPresetId = false,
    String? customPhotoPath,
    bool clearCustomPhotoPath = false,
    ChatBackgroundScrimLevel? scrimLevel,
  }) {
    return ChatBackgroundConfig(
      kind: kind ?? this.kind,
      presetId: clearPresetId ? null : (presetId ?? this.presetId),
      customPhotoPath: clearCustomPhotoPath
          ? null
          : (customPhotoPath ?? this.customPhotoPath),
      scrimLevel: scrimLevel ?? this.scrimLevel,
    );
  }

  @override
  bool operator ==(Object other) {
    if (identical(this, other)) return true;
    return other is ChatBackgroundConfig &&
        other.kind == kind &&
        other.presetId == presetId &&
        other.customPhotoPath == customPhotoPath &&
        other.scrimLevel == scrimLevel;
  }

  @override
  int get hashCode => Object.hash(kind, presetId, customPhotoPath, scrimLevel);
}

typedef ChatBackgroundDirectoryProvider = Future<Directory> Function();
typedef ChatBackgroundBytesWriter =
    Future<void> Function(File file, Uint8List bytes);
typedef ChatBackgroundBrightnessResolver = Brightness Function();
