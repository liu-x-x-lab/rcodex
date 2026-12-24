import '../../../theme/app_density_tokens.dart';
import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../l10n/app_locale_preset.dart';
import '../../../l10n/app_text.dart';
import '../../../models/app_icon_preset.dart';
import '../../../services/android_session_overlay_service.dart';
import '../../../utils/app_haptics.dart';
import '../../../services/app_appearance_settings_service.dart';
import '../../../services/background_guard_service.dart';
import '../../../services/sound_cue_service.dart';
import '../../../services/apns_push_service.dart';
import '../../../theme/app_motion.dart';
import '../../../di/app_scope.dart';
export '../../../services/app_appearance_settings_service.dart'
    show AppThemePreset, AppTextScalePreset;

part 'notification_preferences.dart';

class ExperiencePreferencesController extends ChangeNotifier {
  ExperiencePreferencesController(
    this.deps, {
    required this.notifications,
    ApnsPushService? liveService,
    required this.onError,
    required this.onSuccess,
    required this.notice,
  }) : liveService = liveService ?? deps.apnsPush;
  final AppDependencies deps;
  final bool notifications;
  final ApnsPushService liveService;
  final ValueChanged<String> onError, onSuccess, notice;
  bool _disposed = false;
  bool get mounted => !_disposed;
  int _liveRevision = 0;
  int _permissionRevision = 0;
  int _overlayRevision = 0;
  bool _loadingPreferences = false;
  void _change(VoidCallback update) {
    if (!mounted) return;
    update();
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  bool loading = true;
  AppLocalePreset localePreset = AppLocalePreset.system;
  AppThemePreset themePreset = AppThemePreset.system;
  AppTextScalePreset textScalePreset = AppTextScalePreset.standard;
  AppIconPreset appIconPreset = AppIconPreset.vermilionLight;
  AppMotionStylePreset motionStylePreset = AppMotionStylePreset.vivid;
  bool updatingAppIcon = false;
  bool soundCuesEnabled = true;
  (bool, bool, bool) live = (false, false, true);
  bool get androidLive => defaultTargetPlatform == TargetPlatform.android;
  bool get livePromotionRestricted =>
      androidLive &&
      live.$2 &&
      liveService.supportsLiveUpdates &&
      !liveService.canPromoteLive;

  String get liveTitle {
    if (!androidLive) return '灵动岛与锁屏实时进度';
    if (!liveService.supportsLiveUpdates || !liveService.canPromoteLive) {
      return '通知栏与锁屏实时进度';
    }
    return liveService.isVivoLive ? '原子岛与锁屏实时进度' : '状态栏与锁屏实时进度';
  }

  bool savingLive = false;
  bool? hidden;
  bool savingPrivacy = false;
  int _privacyRevision = 0;

  Future<void> setPrivacy(bool hidden) async {
    if (!mounted || savingPrivacy) return;
    final previous = this.hidden;
    _privacyRevision++;
    _change(() {
      savingPrivacy = true;
      this.hidden = hidden;
    });
    try {
      await liveService.setHideLockScreenDetails(hidden);
    } catch (_) {
      if (!mounted) return;
      bool? saved;
      try {
        saved = await liveService.loadHideLockScreenDetails();
      } catch (_) {
        saved = previous;
      }
      if (!mounted) return;
      _change(() => this.hidden = saved);
      onError(
        saved == hidden
            ? AppText.current('已保存在本机，通知设置尚未同步，请检查连接。')
            : AppText.current('保存失败，请重试。'),
      );
    } finally {
      if (mounted) _change(() => savingPrivacy = false);
    }
  }

  Future<void> readLive() async {
    if (!mounted) return;
    final request = ++_liveRevision;
    final revision = _privacyRevision;
    if ((defaultTargetPlatform == TargetPlatform.iOS || androidLive) &&
        !savingPrivacy) {
      final hidden = await liveService.loadHideLockScreenDetails();
      if (mounted && request == _liveRevision && revision == _privacyRevision) {
        _change(() => this.hidden = hidden);
      }
    }
    if (!mounted || request != _liveRevision) return;
    final settings = await liveService.activitySettings();
    if (mounted && request == _liveRevision) _change(() => live = settings);
  }

  Future<void> toggleLive(bool value) async {
    if (!mounted || savingLive) return;
    _liveRevision++;
    _change(() => savingLive = true);
    try {
      await liveService.setLiveEnabled(value);
      await readLive();
    } catch (_) {
      if (mounted) onError(AppText.current('保存失败，请重试。'));
    } finally {
      if (mounted) _change(() => savingLive = false);
    }
  }

  bool autoImages = true;
  bool enterToSend = false;
  bool sessionEdgeEnabled = true;
  bool updatingBackgroundGuard = false;
  bool updatingSessionOverlay = false;
  NotificationPermissionStatus? notificationPermissionStatus;
  BackgroundGuardStatus? backgroundGuardStatus;
  AndroidSessionOverlayStatus? sessionOverlayStatus;
  String? errorMessage;

  bool get supportsSystemOverlay {
    return defaultTargetPlatform == TargetPlatform.android;
  }

  Future<void> loadPreferences() async {
    if (!mounted || _loadingPreferences) return;
    _loadingPreferences = true;
    final permissionRevision = _permissionRevision,
        overlayRevision = _overlayRevision;
    _change(() {
      loading = true;
      errorMessage = null;
    });

    try {
      if (!notifications) {
        final autoImages = await deps.appearanceSettings
            .loadAutoLoadImagesOnCellular();
        final enterToSend = await deps.appearanceSettings.loadEnterToSend();
        final localePreset = await deps.appearanceSettings.loadLocalePreset();
        final themePreset = await deps.appearanceSettings.loadThemePreset();
        final textScalePreset = await deps.appearanceSettings
            .loadTextScalePreset();
        final appIconPreset = await deps.appearanceSettings.loadAppIconPreset();
        final motionStylePreset = await deps.appearanceSettings
            .loadMotionStylePreset();
        if (mounted) {
          _change(() {
            this.autoImages = autoImages;
            this.enterToSend = enterToSend;
            this.localePreset = localePreset;
            this.themePreset = themePreset;
            this.textScalePreset = textScalePreset;
            this.appIconPreset = appIconPreset;
            this.motionStylePreset = motionStylePreset;
          });
        }
        return;
      }
      final soundCuesEnabled = await deps.soundCueSettings.loadEnabled();
      final sessionEdgeEnabled = await deps.sessionEdgeSettings.loadEnabled();
      final notificationPermissionStatus = await deps.soundCue
          .getNotificationPermissionStatus();
      final backgroundGuardStatus = await deps.backgroundGuard.getStatus();
      final sessionOverlayStatus = supportsSystemOverlay
          ? await deps.sessionOverlay.getStatus()
          : null;

      if (!mounted) {
        return;
      }

      _change(() {
        this.soundCuesEnabled = soundCuesEnabled;
        this.sessionEdgeEnabled = sessionEdgeEnabled;
        if (permissionRevision == _permissionRevision) {
          this.notificationPermissionStatus = notificationPermissionStatus;
        }
        this.backgroundGuardStatus = backgroundGuardStatus;
        if (overlayRevision == _overlayRevision) {
          this.sessionOverlayStatus = sessionOverlayStatus;
        }
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      _change(() {
        errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      _loadingPreferences = false;
      if (mounted) {
        _change(() {
          loading = false;
        });
      }
    }
  }

  Future<void> saveIcon(AppIconPreset picked) async {
    if (!mounted || updatingAppIcon || picked == appIconPreset) return;
    final previous = appIconPreset;
    _change(() {
      updatingAppIcon = true;
      appIconPreset = picked;
    });
    try {
      await deps.appearanceSettings.saveAppIconPreset(picked);
      if (!mounted) {
        return;
      }
      if (defaultTargetPlatform == TargetPlatform.android) {
        onSuccess(AppText.current('桌面图标已切换，部分桌面可能需 1~2 秒刷新'));
      }
    } catch (error) {
      if (!mounted) {
        return;
      }
      _change(() {
        appIconPreset = previous;
      });
      onError(
        '${AppText.current('切换应用图标失败：')}${error.toString().replaceFirst('Exception: ', '')}',
      );
    } finally {
      if (mounted) {
        _change(() {
          updatingAppIcon = false;
        });
      }
    }
  }

  final _saving = <String>{};
  // 同一偏好只允许一笔写入。主题和语言由选择页同时恢复预览并提示。
  Future<void> _save<T>(
    String key,
    T previous,
    T value,
    ValueChanged<T> update,
    Future<void> Function(T) persist, {
    bool propagate = false,
  }) async {
    if (!mounted || previous == value) return;
    if (!_saving.add(key)) {
      if (propagate) throw StateError('保存中');
      return;
    }
    AppHaptics.tick();
    _change(() => update(value));
    try {
      await persist(value);
    } catch (_) {
      _change(() => update(previous));
      if (propagate) rethrow;
      if (mounted) onError(AppText.current('保存失败，请重试。'));
    } finally {
      _saving.remove(key);
    }
  }

  Future<void> selectLocalePreset(AppLocalePreset value) => _save(
    'locale',
    localePreset,
    value,
    (v) => localePreset = v,
    deps.appearanceSettings.saveLocalePreset,
    propagate: true,
  );
  Future<void> selectThemePreset(AppThemePreset value) => _save(
    'theme',
    themePreset,
    value,
    (v) => themePreset = v,
    deps.appearanceSettings.saveThemePreset,
    propagate: true,
  );
  Future<void> selectMotionStylePreset(AppMotionStylePreset value) => _save(
    'motion',
    motionStylePreset,
    value,
    (v) => motionStylePreset = v,
    deps.appearanceSettings.saveMotionStylePreset,
  );
  Future<void> toggleAutoLoadImagesOnCellular(bool value) => _save(
    'autoImages',
    autoImages,
    value,
    (v) => autoImages = v,
    deps.appearanceSettings.saveAutoLoadImagesOnCellular,
  );
  Future<void> toggleEnterToSend(bool value) => _save(
    'enterToSend',
    enterToSend,
    value,
    (v) => enterToSend = v,
    deps.appearanceSettings.saveEnterToSend,
  );
  Future<void> toggleSessionEdge(bool value) => _save(
    'edge',
    sessionEdgeEnabled,
    value,
    (v) => sessionEdgeEnabled = v,
    deps.sessionEdgeSettings.saveEnabled,
  );
  Future<void> selectDisplay(
    AppTextScalePreset preset,
    AppDisplayDensity density,
    bool follow,
  ) async {
    await deps.appearanceSettings.saveDisplay(preset, density, follow);
    _change(() => textScalePreset = preset);
  }

  Future<void> selectTextScalePreset(AppTextScalePreset value) => _save(
    'textScale',
    textScalePreset,
    value,
    (v) => textScalePreset = v,
    deps.appearanceSettings.saveTextScalePreset,
    propagate: true,
  );
}
