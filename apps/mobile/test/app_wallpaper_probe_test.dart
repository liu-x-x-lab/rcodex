import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_wallpaper_probe.dart';
import 'package:remote_vibecoding_mobile/theme/app_floating_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_modal_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';

void main() {
  tearDown(resetAppWallpaperProbe);
  for (final dark in [false, true]) {
    test('亮暗壁纸探针与材质同步 dark=$dark', () {
      final brightness = dark ? Brightness.dark : Brightness.light;
      final tokens = dark
          ? AppThemeTokens.developerDark
          : AppThemeTokens.professionalLight;
      expect(hasActiveAppWallpaper(brightness), isFalse);
      final plain = AppFloatingStyle.surface(tokens);
      configureAppWallpaperProbe((b) => b == brightness);
      expect(AppModalStyle.hasWallpaper(dark), isTrue);
      expect(AppModalStyle.hasWallpaper(!dark), isFalse);
      expect(AppFloatingStyle.surface(tokens), isNot(plain));
      resetAppWallpaperProbe();
      expect(AppFloatingStyle.surface(tokens), plain);
    });
  }
}
