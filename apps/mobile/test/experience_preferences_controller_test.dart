import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/services/app_appearance_settings_service.dart';
import 'package:remote_vibecoding_mobile/services/apns_push_service.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/experience_preferences_controller.dart';

class _Appearance extends Fake implements AppAppearanceSettingsService {
  final saved = Completer<void>();
  final scaleSaved = Completer<void>();

  @override
  Future<void> saveTextScalePreset(AppTextScalePreset preset) {
    calls++;
    return calls == 1 ? scaleSaved.future : Future.value();
  }

  int calls = 0;
  @override
  Future<void> saveThemePreset(AppThemePreset preset) {
    calls++;
    return saved.future;
  }
}

class _Push extends Fake implements ApnsPushService {
  int calls = 0;
  final pending = Completer<void>();
  @override
  Future<void> setHideLockScreenDetails(bool hidden) {
    calls++;
    return pending.future;
  }

  @override
  Future<bool> loadHideLockScreenDetails() async => false;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('主题预览立即更新，保存失败回滚且阻止并行写入', () async {
    final a = _Appearance();
    final c = ExperiencePreferencesController(
      AppDependencies(appearanceSettings: a, apnsPush: _Push()),
      notifications: false,
      onError: fail,
      onSuccess: fail,
      notice: fail,
    );
    addTearDown(c.dispose);
    final first = c.selectThemePreset(AppThemePreset.warmCharcoal);
    expect(c.themePreset, AppThemePreset.warmCharcoal);
    await expectLater(
      c.selectThemePreset(AppThemePreset.warmPaper),
      throwsStateError,
    );
    expect(a.calls, 1);
    a.saved.completeError(Exception('写入失败'));
    await expectLater(first, throwsException);
    expect(c.themePreset, AppThemePreset.system);
  });
  test('字号保存阻止并发，失败时回滚并允许重试', () async {
    final appearance = _Appearance();
    final c = ExperiencePreferencesController(
      AppDependencies(appearanceSettings: appearance, apnsPush: _Push()),
      notifications: false,
      onError: fail,
      onSuccess: fail,
      notice: fail,
    );
    addTearDown(c.dispose);
    final first = c.selectTextScalePreset(AppTextScalePreset.large);
    expect(c.textScalePreset, AppTextScalePreset.large);
    await expectLater(
      c.selectTextScalePreset(AppTextScalePreset.small),
      throwsStateError,
    );
    expect(appearance.calls, 1);
    appearance.scaleSaved.completeError(Exception('写入失败'));
    await expectLater(first, throwsException);
    expect(c.textScalePreset, AppTextScalePreset.standard);
    await c.selectTextScalePreset(AppTextScalePreset.small);
    expect(c.textScalePreset, AppTextScalePreset.small);
    expect(appearance.calls, 2);
  });

  test('隐私开关失败按本机值恢复并允许重试', () async {
    final push = _Push(), errors = <String>[];
    final c = ExperiencePreferencesController(
      AppDependencies(apnsPush: push),
      notifications: true,
      onError: errors.add,
      onSuccess: fail,
      notice: fail,
    );
    addTearDown(c.dispose);
    final first = c.setPrivacy(true);
    await c.setPrivacy(false);
    expect(push.calls, 1);
    expect(c.hidden, isTrue);
    push.pending.completeError(Exception('failed'));
    await first;
    expect(c.savingPrivacy, isFalse);
    expect(c.hidden, isFalse);
    expect(errors, hasLength(1));
  });
  test('退出后不再提示或通知', () async {
    final push = _Push();
    final c = ExperiencePreferencesController(
      AppDependencies(apnsPush: push),
      notifications: true,
      onError: fail,
      onSuccess: fail,
      notice: fail,
    );
    var count = 0;
    c.addListener(() => count++);
    final first = c.setPrivacy(true);
    c.dispose();
    push.pending.completeError(Exception('failed'));
    await first;
    expect(count, 1);
  });
}
