import 'di/app_scope.dart';
import 'theme/app_wallpaper_probe.dart';
import 'theme/app_window_layout.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'build_config.dart';
import 'l10n/app_localizations.dart';
import 'l10n/app_text.dart';
import 'screens/app_shell.dart';
import 'services/app_appearance_settings_service.dart';
import 'theme/app_system_ui.dart';
import 'theme/app_text_scale.dart';
import 'theme/app_density_tokens.dart';
import 'theme/app_theme_factory.dart';
import 'theme/app_theme_tokens.dart';
import 'widgets/relay_e2ee_trust_dialog.dart';

class RemoteVibeCodingApp extends StatefulWidget {
  const RemoteVibeCodingApp({super.key, this.dependencies});
  final AppDependencies? dependencies;

  @override
  State<RemoteVibeCodingApp> createState() => _RemoteVibeCodingAppState();
}

class _RemoteVibeCodingAppState extends State<RemoteVibeCodingApp> {
  final GlobalKey<NavigatorState> _navigatorKey = GlobalKey<NavigatorState>();
  late final _dependencies = widget.dependencies ?? AppDependencies.live();
  late final AppAppearanceSettingsService _appearanceSettingsService =
      _dependencies.appearanceSettings;

  @override
  void initState() {
    super.initState();
    configureAppWallpaperProbe(
      _dependencies.chatBackgroundSettings.hasActiveWallpaperFor,
    );
    _appearanceSettingsService.addListener(_handleAppearanceChanged);
    _appearanceSettingsService.initialize();
    _dependencies.chatBackgroundSettings.initialize();
    _dependencies.relayE2ee.configureTrustCallbacks(
      onVerifySafetyNumber:
          ({required gatewayId, required safetyNumber, required publicKey}) =>
              showRelayE2eeVerifyDialog(
                navigatorKey: _navigatorKey,
                gatewayId: gatewayId,
                safetyNumber: safetyNumber,
              ),
      onKeyMismatch:
          ({
            required gatewayId,
            required expectedSafetyNumber,
            required receivedSafetyNumber,
            required expectedPublicKey,
            required receivedPublicKey,
          }) => showRelayE2eeKeyMismatchDialog(
            navigatorKey: _navigatorKey,
            gatewayId: gatewayId,
            expectedSafetyNumber: expectedSafetyNumber,
            receivedSafetyNumber: receivedSafetyNumber,
          ),
    );
  }

  @override
  void dispose() {
    _appearanceSettingsService.removeListener(_handleAppearanceChanged);
    resetAppWallpaperProbe();
    super.dispose();
  }

  void _handleAppearanceChanged() {
    if (mounted) {
      setState(() {});
    }
  }

  @override
  Widget build(BuildContext context) {
    return AppScope(
      dependencies: _dependencies,
      child: MaterialApp(
        navigatorKey: _navigatorKey,
        title: BuildConfig.appTitle,
        debugShowCheckedModeBanner: false,
        builder: (context, child) {
          final scale = _appearanceSettingsService.textScalePreset.scale;
          final overlayStyle = AppSystemUi.overlayStyleFor(
            context.appThemeTokens,
          );
          return AnnotatedRegion<SystemUiOverlayStyle>(
            value: overlayStyle,
            child: AppWindowLayoutScope(
              // 仅局部覆盖文字缩放，键盘每帧更新时复用 Navigator 和窗口订阅层。
              child: Builder(
                builder: (context) => AppTextScale.apply(
                  MediaQuery.of(context),
                  scale,
                  child ?? const SizedBox.shrink(),
                  followSystemTextScale:
                      _appearanceSettingsService.followSystemTextScale,
                ),
              ),
            ),
          );
        },
        theme: AppDensityTokens(_appearanceSettingsService.displayDensity)
            .apply(
              _appearanceSettingsService.themePreset ==
                      AppThemePreset.professionalLight
                  ? AppThemeFactory.professionalLight()
                  : AppThemeFactory.warmPaper(),
            ),
        darkTheme: AppDensityTokens(_appearanceSettingsService.displayDensity)
            .apply(
              _appearanceSettingsService.themePreset ==
                      AppThemePreset.developerDark
                  ? AppThemeFactory.developerDark()
                  : AppThemeFactory.warmCharcoal(),
            ),
        themeMode: _appearanceSettingsService.themePreset.themeMode,
        // 语言偏好为空时跟随系统；系统语言不受支持时由 Flutter 回退到中文模板。
        locale: _appearanceSettingsService.resolvedLocale,
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        localeResolutionCallback: (locale, supportedLocales) {
          final resolved = _resolveLocale(locale, supportedLocales);
          AppText.setResolvedLocale(resolved);
          return resolved;
        },
        home: const AppShell(),
      ),
    );
  }

  Locale _resolveLocale(Locale? locale, Iterable<Locale> supportedLocales) {
    if (locale == null) {
      return const Locale('zh');
    }
    for (final supportedLocale in supportedLocales) {
      if (supportedLocale.languageCode == locale.languageCode) {
        return supportedLocale;
      }
    }
    return const Locale('zh');
  }
}
