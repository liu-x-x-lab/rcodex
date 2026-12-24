import 'package:flutter/material.dart';

import '../l10n/app_text.dart';

/// 桌面应用图标与 App 内品牌 Logo 双同步预设（严格对齐 mobile-app-icons/icons-manifest.json）。
enum AppIconPreset {
  vermilionLight(
    iconId: 'vermilion_light',
    nameZh: '暖纸朱砂',
    nameEn: 'Warm Vermilion',
    bgColor: Color(0xFFFAF9F6),
    inkColor: Color(0xFF141413),
    dotColor: Color(0xFFD94E2A),
    dotColorLight: Color(0xFFD94E2A),
    dotColorDark: Color(0xFFF06440),
    iosAlternateName: null,
    androidAliasSuffix: 'Default',
    isLightBackground: true,
  ),
  vermilionDark(
    iconId: 'vermilion_dark',
    nameZh: '暗夜朱砂',
    nameEn: 'Obsidian Vermilion',
    bgColor: Color(0xFF161615),
    inkColor: Color(0xFFF4F4F2),
    dotColor: Color(0xFFF06440),
    dotColorLight: Color(0xFFD94E2A),
    dotColorDark: Color(0xFFF06440),
    iosAlternateName: 'AppIconVermilionDark',
    androidAliasSuffix: 'VermilionDark',
    isLightBackground: false,
  ),
  cobaltLight(
    iconId: 'cobalt_light',
    nameZh: '极光蓝纸',
    nameEn: 'Cobalt Paper',
    bgColor: Color(0xFFF5F7FA),
    inkColor: Color(0xFF111827),
    dotColor: Color(0xFF2563EB),
    dotColorLight: Color(0xFF2563EB),
    dotColorDark: Color(0xFF60A5FA),
    iosAlternateName: 'AppIconCobaltLight',
    androidAliasSuffix: 'CobaltLight',
    isLightBackground: true,
  ),
  emeraldDark(
    iconId: 'emerald_dark',
    nameZh: '深林翡翠',
    nameEn: 'Deep Emerald',
    bgColor: Color(0xFF141715),
    inkColor: Color(0xFFF2F4F2),
    dotColor: Color(0xFF34D399),
    dotColorLight: Color(0xFF16A34A),
    dotColorDark: Color(0xFF34D399),
    iosAlternateName: 'AppIconEmeraldDark',
    androidAliasSuffix: 'EmeraldDark',
    isLightBackground: false,
  ),
  irisDark(
    iconId: 'iris_dark',
    nameZh: '星云深紫',
    nameEn: 'Nebula Iris',
    bgColor: Color(0xFF15141B),
    inkColor: Color(0xFFF4F3FA),
    dotColor: Color(0xFF818CF8),
    dotColorLight: Color(0xFF4F46E5),
    dotColorDark: Color(0xFFA5B4FC),
    iosAlternateName: 'AppIconIrisDark',
    androidAliasSuffix: 'IrisDark',
    isLightBackground: false,
  ),
  terracottaSolid(
    iconId: 'terracotta_solid',
    nameZh: '满彩赤陶',
    nameEn: 'Terracotta Studio',
    bgColor: Color(0xFFC84322),
    inkColor: Color(0xFFFAF9F6),
    dotColor: Color(0xFFFDE68A),
    dotColorLight: Color(0xFFD94E2A),
    dotColorDark: Color(0xFFF06440),
    iosAlternateName: 'AppIconTerracottaSolid',
    androidAliasSuffix: 'TerracottaSolid',
    isLightBackground: false,
  );

  const AppIconPreset({
    required this.iconId,
    required this.nameZh,
    required this.nameEn,
    required this.bgColor,
    required this.inkColor,
    required this.dotColor,
    required this.dotColorLight,
    required this.dotColorDark,
    required this.iosAlternateName,
    required this.androidAliasSuffix,
    required this.isLightBackground,
  });

  final String iconId;
  final String nameZh;
  final String nameEn;
  final Color bgColor;
  final Color inkColor;
  final Color dotColor;
  final Color dotColorLight;
  final Color dotColorDark;
  final String? iosAlternateName;
  final String androidAliasSuffix;
  final bool isLightBackground;

  String get storageValue => iconId;

  String get displayName => AppText.isCurrentEnglish ? nameEn : nameZh;

  static AppIconPreset fromStorageValue(String? value) {
    final normalized = value?.trim();
    for (final preset in values) {
      if (preset.iconId == normalized) {
        return preset;
      }
    }
    return AppIconPreset.vermilionLight;
  }
}
