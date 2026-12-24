import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../di/service_registry.dart';
import '../l10n/app_locale_preset.dart';
import '../l10n/app_text.dart';
import '../models/app_icon_preset.dart';
import '../theme/app_density_tokens.dart';
import '../theme/app_motion.dart';
import 'app_icon_service.dart';

enum AppThemePreset {
  system('system', ThemeMode.system),
  warmPaper('warmPaper', ThemeMode.light),
  warmCharcoal('warmCharcoal', ThemeMode.dark),
  professionalLight('professionalLight', ThemeMode.light),
  developerDark('developerDark', ThemeMode.dark);

  const AppThemePreset(this.storageValue, this.themeMode);

  final String storageValue;
  final ThemeMode themeMode;

  String get label {
    return switch (this) {
      AppThemePreset.system => AppText.current('跟随系统'),
      AppThemePreset.warmPaper => AppText.current('暖纸浅色'),
      AppThemePreset.warmCharcoal => AppText.current('暖炭深色'),
      AppThemePreset.professionalLight => AppText.current('专业浅色'),
      AppThemePreset.developerDark => AppText.current('开发者深色'),
    };
  }

  String get description {
    return switch (this) {
      AppThemePreset.system => AppText.current('自动匹配手机的浅色或深色外观。'),
      AppThemePreset.warmPaper => AppText.current('黑白灰层次，专注对话与代码。'),
      AppThemePreset.warmCharcoal => AppText.current('暖炭灰低眩光层次，与桌面端一致。'),
      AppThemePreset.professionalLight => AppText.current('清爽、可信，适合产品截图和日常使用。'),
      AppThemePreset.developerDark => AppText.current('深海蓝黑工作台，保留冷色调暗色风格。'),
    };
  }

  static AppThemePreset fromStorageValue(String? value) {
    final normalized = value?.trim();
    for (final preset in values) {
      if (preset.storageValue == normalized) {
        return preset;
      }
    }

    // 兼容试验期或手工写入的旧值；新增主题通过上方稳定存储值独立恢复。
    return switch (normalized) {
      // 旧版主题只在读取时映射，后续保存统一使用新名称。
      'paseoLight' => warmPaper,
      'paseoDark' => warmCharcoal,
      'dark' ||
      'developer' ||
      'developerDark' ||
      'midnight' ||
      'terminal' ||
      'black' => AppThemePreset.developerDark,
      _ => AppThemePreset.professionalLight,
    };
  }
}

enum AppTextScalePreset {
  compact('compact', .85),
  small('small', 0.92),
  standard('standard', 1.0),
  large('large', 1.12),
  extraLarge('extraLarge', 1.24);

  const AppTextScalePreset(this.storageValue, this.scale);

  final String storageValue;
  final double scale;

  String get label {
    return switch (this) {
      AppTextScalePreset.compact => AppText.current('紧凑'),
      AppTextScalePreset.small => AppText.current('小'),
      AppTextScalePreset.standard => AppText.current('标准'),
      AppTextScalePreset.large => AppText.current('大'),
      AppTextScalePreset.extraLarge => AppText.current('特大'),
    };
  }

  String get description {
    return switch (this) {
      AppTextScalePreset.compact ||
      AppTextScalePreset.small => AppText.current('更紧凑，适合小屏或信息密度优先。'),
      AppTextScalePreset.standard => AppText.current('使用 rCodex 默认字号。'),
      AppTextScalePreset.large => AppText.current('提高会话正文和设置页阅读舒适度。'),
      AppTextScalePreset.extraLarge => AppText.current('适合长文本阅读，界面会保留换行空间。'),
    };
  }

  static AppTextScalePreset fromStorageValue(String? value) {
    for (final preset in values) {
      if (preset.storageValue == value) {
        return preset;
      }
    }
    return AppTextScalePreset.standard;
  }
}

class AppAppearanceSettingsService extends ChangeNotifier {
  AppAppearanceSettingsService({this.appIcon});
  final AppIconService? appIcon;

  static const String _autoLoadImagesOnCellularKey =
      'auto_load_images_on_cellular';
  bool _autoLoadImagesOnCellular = true;
  bool get autoLoadImagesOnCellular => _autoLoadImagesOnCellular;
  static const String _enterToSendKey = 'app_enter_to_send';
  bool _enterToSend = false;
  bool get enterToSend => _enterToSend;

  static const String _themePresetKey = 'app_theme_preset';
  static const List<String> _legacyThemePresetKeys = <String>[
    'app_theme_mode',
    'app_theme_style',
  ];
  static const String _textScalePresetKey = 'app_text_scale_preset';
  static const String _localePresetKey = 'app_locale_preset';
  static const String _appIconPresetKey = 'app_icon_preset';
  static const String _motionStylePresetKey = 'app_motion_style_preset';

  AppThemePreset _themePreset = AppThemePreset.system;
  AppDisplayDensity displayDensity = AppDisplayDensity.platformDefault;
  bool followSystemTextScale = true;
  Future<void> saveDisplay(
    AppTextScalePreset preset,
    AppDisplayDensity density,
    bool follow,
  ) async {
    final prefs = await SharedPreferences.getInstance();
    if (!await prefs.setString('display_density', density.name) ||
        !await prefs.setBool('follow_system_text_scale', follow) ||
        !await prefs.setString(_textScalePresetKey, preset.storageValue)) {
      throw StateError('preferences');
    }
    displayDensity = density;
    followSystemTextScale = follow;
    _textScalePreset = preset;
    notifyListeners();
  }

  AppTextScalePreset _textScalePreset = AppTextScalePreset.standard;
  AppLocalePreset _localePreset = AppLocalePreset.system;
  AppIconPreset _appIconPreset = AppIconPreset.vermilionLight;
  AppMotionStylePreset _motionStylePreset = AppMotionStylePreset.vivid;

  AppThemePreset get themePreset => _themePreset;
  AppTextScalePreset get textScalePreset => _textScalePreset;
  AppLocalePreset get localePreset => _localePreset;
  AppIconPreset get appIconPreset => _appIconPreset;
  AppMotionStylePreset get motionStylePreset => _motionStylePreset;
  Locale? get resolvedLocale => _localePreset.locale;

  Future<void> initialize() async {
    _autoLoadImagesOnCellular = await loadAutoLoadImagesOnCellular();
    _enterToSend = await loadEnterToSend();
    _themePreset = await loadThemePreset();
    _textScalePreset = await loadTextScalePreset();
    _localePreset = await loadLocalePreset();
    _appIconPreset = await loadAppIconPreset();
    _motionStylePreset = await loadMotionStylePreset();
    AppMotion.styleNotifier.value = _motionStylePreset;
    AppText.setLocalePreset(_localePreset);
    notifyListeners();
  }

  Future<bool> loadAutoLoadImagesOnCellular() async {
    final preferences = await SharedPreferences.getInstance();
    return preferences.getBool(_autoLoadImagesOnCellularKey) ?? true;
  }

  Future<void> saveAutoLoadImagesOnCellular(bool value) async {
    final preferences = await SharedPreferences.getInstance();
    try {
      if (!await preferences.setBool(_autoLoadImagesOnCellularKey, value)) {
        throw StateError('保存失败');
      }
    } catch (_) {
      // SharedPreferences 先写内存再落盘，失败后重新读取，避免重进页面显示未保存值。
      await preferences.reload();
      rethrow;
    }
    if (_autoLoadImagesOnCellular == value) return;
    _autoLoadImagesOnCellular = value;
    notifyListeners();
  }

  Future<bool> loadEnterToSend() async {
    final preferences = await SharedPreferences.getInstance();
    return preferences.getBool(_enterToSendKey) ?? false;
  }

  Future<void> saveEnterToSend(bool value) async {
    final preferences = await SharedPreferences.getInstance();
    try {
      if (!await preferences.setBool(_enterToSendKey, value)) {
        throw StateError('保存失败');
      }
    } catch (_) {
      // SharedPreferences 先写内存再落盘，失败后重新读取，避免重进页面显示未保存值。
      await preferences.reload();
      rethrow;
    }
    if (_enterToSend == value) return;
    _enterToSend = value;
    notifyListeners();
  }

  Future<AppThemePreset> loadThemePreset() async {
    final preferences = await SharedPreferences.getInstance();
    final storedValue = preferences.getString(_themePresetKey);
    if (storedValue != null) {
      return AppThemePreset.fromStorageValue(storedValue);
    }
    for (final legacyKey in _legacyThemePresetKeys) {
      final legacyValue = preferences.getString(legacyKey);
      if (legacyValue != null) {
        return AppThemePreset.fromStorageValue(legacyValue);
      }
    }
    return AppThemePreset.system;
  }

  Future<AppTextScalePreset> loadTextScalePreset() async {
    final preferences = await SharedPreferences.getInstance();
    displayDensity = AppDisplayDensity.values.firstWhere(
      (d) => d.name == preferences.getString('display_density'),
      orElse: () => AppDisplayDensity.platformDefault,
    );
    followSystemTextScale =
        preferences.getBool('follow_system_text_scale') ?? true;
    return AppTextScalePreset.fromStorageValue(
      preferences.getString(_textScalePresetKey),
    );
  }

  Future<AppLocalePreset> loadLocalePreset() async {
    final preferences = await SharedPreferences.getInstance();
    return AppLocalePreset.fromStorageValue(
      preferences.getString(_localePresetKey),
    );
  }

  Future<AppIconPreset> loadAppIconPreset() async {
    final preferences = await SharedPreferences.getInstance();
    return AppIconPreset.fromStorageValue(
      preferences.getString(_appIconPresetKey),
    );
  }

  Future<AppMotionStylePreset> loadMotionStylePreset() async {
    final preferences = await SharedPreferences.getInstance();
    final preset = AppMotionStylePreset.fromStorageValue(
      preferences.getString(_motionStylePresetKey),
    );
    AppMotion.styleNotifier.value = preset;
    return preset;
  }

  Future<void> saveMotionStylePreset(AppMotionStylePreset preset) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString(_motionStylePresetKey, preset.storageValue);
    AppMotion.styleNotifier.value = preset;
    if (_motionStylePreset == preset) {
      return;
    }
    _motionStylePreset = preset;
    notifyListeners();
  }

  Future<void> saveAppIconPreset(
    AppIconPreset preset, {
    bool syncNative = true,
  }) async {
    if (syncNative) {
      await (appIcon ?? ServiceRegistry.appIcon).setLauncherIcon(preset);
    }
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString(_appIconPresetKey, preset.storageValue);
    if (_appIconPreset == preset) {
      return;
    }
    _appIconPreset = preset;
    notifyListeners();
  }

  Future<void> saveTextScalePreset(AppTextScalePreset preset) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString(_textScalePresetKey, preset.storageValue);
    if (_textScalePreset == preset) {
      return;
    }
    _textScalePreset = preset;
    notifyListeners();
  }

  Future<void> saveThemePreset(AppThemePreset preset) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString(_themePresetKey, preset.storageValue);
    if (_themePreset == preset) {
      return;
    }
    _themePreset = preset;
    notifyListeners();
  }

  Future<void> saveLocalePreset(AppLocalePreset preset) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString(_localePresetKey, preset.storageValue);
    if (_localePreset == preset) {
      return;
    }
    _localePreset = preset;
    AppText.setLocalePreset(preset);
    notifyListeners();
  }
}
