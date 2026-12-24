part of 'experience_preferences_controller.dart';

/// 主动请求权限与恢复前台的只读刷新分开，避免系统设置返回时再次弹窗。
extension NotificationPreferences on ExperiencePreferencesController {
  Future<void> requestPermission() async {
    if (!mounted) return;
    try {
      await _requestPermission();
    } catch (_) {
      if (mounted) onError(AppText.current('无法读取设置'));
    }
  }

  Future<void> _requestPermission() async {
    final status = await deps.soundCue.ensureNotificationPermission();
    _permissionRevision++;
    _change(() => notificationPermissionStatus = status);
  }

  Future<void> toggleSoundCues(bool enabled) async {
    await _save(
      'sound',
      soundCuesEnabled,
      enabled,
      (v) => soundCuesEnabled = v,
      (v) async {
        if (v) await _requestPermission();
        await deps.soundCueSettings.saveEnabled(v);
        try {
          await deps.apnsPush.refresh();
        } catch (_) {
          if (mounted) onError(AppText.current('已保存在本机，通知设置尚未同步，请检查连接。'));
        }
      },
    );
  }

  Future<void> toggleSessionOverlay(bool enabled) async {
    if (!mounted || !supportsSystemOverlay || updatingSessionOverlay) {
      return;
    }
    AppHaptics.tick();
    _change(() {
      _overlayRevision++;
      updatingSessionOverlay = true;
    });
    try {
      final status = enabled
          ? await deps.sessionOverlay.requestEnable()
          : await deps.sessionOverlay.disable();
      if (!mounted) {
        return;
      }
      _change(() {
        sessionOverlayStatus = status;
      });
    } catch (_) {
      if (mounted) onError(AppText.current('保存失败，请重试。'));
    } finally {
      if (mounted) {
        _change(() {
          updatingSessionOverlay = false;
        });
      }
    }
  }

  void resume({bool initial = false}) {
    if (!mounted || !notifications) return;
    unawaited(_refresh(initial));
  }

  Future<void> _refresh(bool initial) async {
    try {
      await Future.wait([
        readLive(),
        if (!initial && androidLive) _refreshNotificationPermission(),
        if (!initial && supportsSystemOverlay) _refreshSessionOverlayStatus(),
      ]);
    } catch (_) {
      if (mounted) onError(AppText.current('无法读取设置'));
    }
  }

  Future<void> _refreshNotificationPermission() async {
    final revision = ++_permissionRevision;
    final status = await deps.soundCue.getNotificationPermissionStatus();
    if (!mounted || revision != _permissionRevision) return;
    final previous = notificationPermissionStatus;
    if (previous?.required == status.required &&
        previous?.granted == status.granted) {
      return;
    }
    _change(() => notificationPermissionStatus = status);
  }

  Future<void> _refreshSessionOverlayStatus() async {
    if (updatingSessionOverlay) return;
    final revision = ++_overlayRevision;
    final status = await deps.sessionOverlay.getStatus();
    if (updatingSessionOverlay || revision != _overlayRevision) return;
    if (!mounted) {
      return;
    }
    _change(() {
      sessionOverlayStatus = status;
    });
  }

  Future<void> previewSoundCue() async {
    if (!mounted) return;
    try {
      await deps.soundCue.playPreview();
      if (!mounted) return;
      await _refreshNotificationPermission();
      if (mounted) notice(AppText.current('已播放系统通知音，请确认通知音量和系统通知权限。'));
    } catch (_) {
      if (mounted) onError(AppText.current('无法读取设置'));
    }
  }

  Future<void> toggleBackgroundGuard(bool enabled) async {
    if (!mounted || updatingBackgroundGuard) return;
    AppHaptics.tick();
    _change(() {
      updatingBackgroundGuard = true;
    });

    try {
      if (enabled) {
        final permissionStatus = await deps.soundCue
            .ensureNotificationPermission();
        final status = await deps.backgroundGuard.start();
        if (!mounted) {
          return;
        }
        _change(() {
          _permissionRevision++;
          notificationPermissionStatus = permissionStatus;
          backgroundGuardStatus = status;
        });
      } else {
        final status = await deps.backgroundGuard.stop();
        if (!mounted) {
          return;
        }
        _change(() {
          backgroundGuardStatus = status;
        });
      }
    } catch (error) {
      if (!mounted) {
        return;
      }
      onError(
        '${AppText.current('后台保持连接切换失败：')}${error.toString().replaceFirst('Exception: ', '')}',
      );
    } finally {
      if (mounted) {
        _change(() {
          updatingBackgroundGuard = false;
        });
      }
    }
  }
}
