import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/app_icon_preset.dart';
import 'package:remote_vibecoding_mobile/screens/experience_preferences_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/services/apns_push_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const soundCueChannel = MethodChannel('rcodex/sound_cue');
  const backgroundGuardChannel = MethodChannel('rcodex/background_guard');
  const sessionOverlayChannel = MethodChannel('rcodex/session_overlay');
  const appIconChannel = MethodChannel('rcodex/app_icon');

  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(soundCueChannel, (call) async {
          if (call.method == 'playCue') {
            return true;
          }
          return {'required': false, 'granted': true};
        });
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(backgroundGuardChannel, (call) async {
          return {
            'supported': true,
            'enabled': false,
            'running': false,
            'message': '后台守候未开启',
          };
        });
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(sessionOverlayChannel, (call) async {
          return {
            'supported': true,
            'permissionGranted': false,
            'enabled': false,
            'running': false,
            'message': '未显示在其他应用上层',
          };
        });
  });

  tearDown(() {
    AppToast.dismiss();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(soundCueChannel, null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(backgroundGuardChannel, null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(sessionOverlayChannel, null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(appIconChannel, null);
    debugDefaultTargetPlatformOverride = null;
  });

  testWidgets('外观与显示切换回车直接发送并写入本机', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(
      const MaterialApp(home: ExperiencePreferencesScreen()),
    );
    await tester.pumpAndSettle();
    final row = find.byKey(const ValueKey('settings-enter-to-send-switch'));
    await tester.ensureVisible(row);
    await tester.pumpAndSettle();
    final toggle = find.descendant(of: row, matching: find.byType(Switch));
    expect(tester.widget<Switch>(toggle).value, isFalse);
    for (final value in [true, false]) {
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      expect(tester.widget<Switch>(toggle).value, value);
      expect(ServiceRegistry.appAppearanceSettings.enterToSend, value);
      expect(
        (await SharedPreferences.getInstance()).getBool('app_enter_to_send'),
        value,
      );
    }
  });

  testWidgets('关闭提示音时试听不写入偏好', (tester) async {
    SharedPreferences.setMockInitialValues({'sound_cues_enabled': false});
    await tester.pumpWidget(
      const MaterialApp(home: ExperiencePreferencesScreen(notifications: true)),
    );
    await tester.pumpAndSettle();
    final play = find.byTooltip('试听通知音');
    await tester.ensureVisible(play);
    await tester.pumpAndSettle();
    await tester.tap(play);
    await tester.pump();
    await tester.pump(const Duration(seconds: 3));
    expect(
      (await SharedPreferences.getInstance()).getBool('sound_cues_enabled'),
      false,
    );
  });
  testWidgets('体验偏好展示并保存字体大小档位', (tester) async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
      'app_text_scale_preset': 'large',
    });

    await tester.pumpWidget(
      const MaterialApp(home: ExperiencePreferencesScreen()),
    );
    await tester.pumpAndSettle();

    expect(find.text('外观与显示'), findsOneWidget);
    expect(find.text('主题'), findsOneWidget);
    expect(find.text('字体与显示'), findsOneWidget);
    expect(find.textContaining('大'), findsWidgets);

    await tester.tap(find.text('字体与显示'));
    await tester.pumpAndSettle();
    expect(find.text('小'), findsOneWidget);
    expect(find.text('标准'), findsNWidgets(2));
    expect(find.byType(Slider), findsOneWidget);
    expect(find.byType(BottomSheet), findsNothing);
    await tester.tap(find.text('标准').last);
    await tester.pump();
    expect(
      (await SharedPreferences.getInstance()).getString(
        'app_text_scale_preset',
      ),
      'large',
    );
    expect(
      MediaQuery.textScalerOf(
        tester.element(find.text('排查到网关未配置外网代理，启用后即可恢复连接。')),
      ).scale(10),
      closeTo(9.3, .01),
    );
    await tester.tap(find.text('应用'));
    await tester.pumpAndSettle();

    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('app_text_scale_preset'), 'standard');
  });

  testWidgets('体验偏好展示并保存界面主题', (tester) async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
      'app_text_scale_preset': 'standard',
    });

    await tester.pumpWidget(
      const MaterialApp(home: ExperiencePreferencesScreen()),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('主题'));
    await tester.pumpAndSettle();
    expect(find.text('专业浅色'), findsWidgets);
    expect(find.text('开发者深色'), findsOneWidget);
    expect(find.text('跟随系统'), findsOneWidget);

    await tester.tap(find.text('跟随系统'));
    await tester.pumpAndSettle();

    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('app_theme_preset'), 'system');
  });

  testWidgets('聊天背景选择器从外观页打开并可返回', (tester) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(320, 720);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      const MaterialApp(home: ExperiencePreferencesScreen()),
    );
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const ValueKey('settings-chat-background-row')),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.byKey(const ValueKey('chat-bg-apply-btn')), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('外观与显示'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('小屏大字号可选择并保存 暖纸浅色主题', (tester) async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
      'app_locale_preset': 'zh',
    });
    tester.view.physicalSize = const Size(320, 720);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(1.3)),
          child: child!,
        ),
        home: const ExperiencePreferencesScreen(),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('主题'));
    await tester.pumpAndSettle();
    final option = find.text('暖纸浅色');
    expect(option, findsOneWidget);
    await tester.ensureVisible(option);
    await tester.pumpAndSettle();
    await tester.tap(option);
    await tester.pumpAndSettle();

    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('app_theme_preset'), 'warmPaper');
    expect(tester.takeException(), isNull);
  });

  testWidgets('Android 展示会话快速切换和系统悬浮开关', (tester) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    SharedPreferences.setMockInitialValues({});

    await tester.pumpWidget(
      const MaterialApp(home: ExperiencePreferencesScreen(notifications: true)),
    );
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.text('会话快速切换'),
      500,
      scrollable: find.byType(Scrollable).first,
    );

    expect(find.text('会话快速切换'), findsOneWidget);
    expect(find.text('显示在其他应用上层'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('关键状态提示音'),
      250,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('锁屏隐藏详情'), findsOneWidget);
    debugDefaultTargetPlatformOverride = null;
  });

  for (final (vendor, backend, label) in [
    ('vivo', 'android_live_updates', '原子岛与锁屏实时进度'),
    ('android', 'android_live_updates', '状态栏与锁屏实时进度'),
    ('vivo', 'progress_notification', '通知栏与锁屏实时进度'),
  ]) {
    testWidgets('Android 展示$label与授权入口', (tester) async {
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      const live = MethodChannel('rcodex/live_activity');
      final messenger = tester.binding.defaultBinaryMessenger;
      var opened = false;
      var notificationsEnabled = false;
      final permissionCalls = <String>[];
      messenger.setMockMethodCallHandler(soundCueChannel, (call) async {
        permissionCalls.add(call.method);
        return {'required': true, 'granted': notificationsEnabled};
      });
      var promoted = false;
      final english = vendor == 'android';
      if (english) {
        AppText.setResolvedLocale(const Locale('en'));
        addTearDown(() => AppText.setResolvedLocale(const Locale('zh')));
      }
      final denied = find.text(AppText.current('开启通知权限'));
      final granted = find.text(AppText.current('关键状态提示音'));
      messenger.setMockMethodCallHandler(live, (call) async {
        if (call.method == 'openSettings') {
          opened = true;
          return null;
        }
        return {
          'supported': true,
          'enabled': notificationsEnabled,
          'vendor': vendor,
          'backend': backend,
          'canPostPromoted': promoted,
        };
      });
      addTearDown(() {
        messenger.setMockMethodCallHandler(live, null);
        debugDefaultTargetPlatformOverride = null;
      });
      SharedPreferences.setMockInitialValues({});
      await tester.pumpWidget(
        MaterialApp(
          home: ExperiencePreferencesScreen(
            notifications: true,
            liveService: ApnsPushService(enabled: false, liveEnabled: true),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final action = find.text(AppText.current('前往系统设置开启通知'));
      await tester.scrollUntilVisible(
        action,
        250,
        scrollable: find.byType(Scrollable).first,
      );
      final notice = find.text(
        english
            ? 'Live Updates are currently unavailable. You can still check task progress in notifications.'
            : '系统暂未允许实时更新，仍可在通知栏查看任务进度。',
      );
      final fallback = find.text(AppText.current('通知栏与锁屏实时进度'));
      expect(denied, findsOneWidget);
      permissionCalls.clear();
      expect(action, findsOneWidget);
      expect(notice, findsNothing);
      expect(fallback, findsOneWidget);
      await Scrollable.ensureVisible(tester.element(action), alignment: 0.5);
      await tester.pumpAndSettle();
      await tester.tap(action);
      await tester.pump();
      expect(opened, isTrue);
      if (backend == 'android_live_updates') {
        notificationsEnabled = true;
        final settings = find.text(
          english ? 'View notification settings' : '查看通知设置',
        );
        for (final allowed in [false, true]) {
          promoted = allowed;
          tester.binding.handleAppLifecycleStateChanged(
            AppLifecycleState.paused,
          );
          tester.binding.handleAppLifecycleStateChanged(
            AppLifecycleState.resumed,
          );
          await tester.pumpAndSettle();
          expect(notice, allowed ? findsNothing : findsOneWidget);
          expect(granted, findsOneWidget);
          expect(denied, findsNothing);
          expect(action, findsNothing);
          expect(settings, allowed ? findsNothing : findsOneWidget);
          if (!allowed) {
            expect(fallback, findsOneWidget);
            opened = false;
            await tester.ensureVisible(settings);
            await tester.pumpAndSettle();
            await tester.tap(settings);
            await tester.pump();
            expect(opened, isTrue);
          }
        }
        expect(find.text(AppText.current(label)), findsOneWidget);

        notificationsEnabled = false;
        promoted = false;
        tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
        tester.binding.handleAppLifecycleStateChanged(
          AppLifecycleState.resumed,
        );
        await tester.pumpAndSettle();
        expect(action, findsOneWidget);
        expect(denied, findsOneWidget);
        expect(granted, findsOneWidget);
        expect(
          permissionCalls,
          List.filled(3, 'getNotificationPermissionStatus'),
        );
      }
      debugDefaultTargetPlatformOverride = null;
    });
  }

  testWidgets('iOS 只展示 App 内会话快速切换开关', (tester) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    SharedPreferences.setMockInitialValues({});

    await tester.pumpWidget(
      const MaterialApp(home: ExperiencePreferencesScreen(notifications: true)),
    );
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.text('会话快速切换'),
      500,
      scrollable: find.byType(Scrollable).first,
    );

    expect(find.text('会话快速切换'), findsOneWidget);
    expect(find.text('显示在其他应用上层'), findsNothing);
    await tester.scrollUntilVisible(
      find.text('锁屏隐藏详情'),
      250,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('锁屏隐藏详情'), findsOneWidget);
    debugDefaultTargetPlatformOverride = null;
  });

  testWidgets('全页 3×2 应用图标选择器并同步持久化与原生通道', (tester) async {
    SharedPreferences.setMockInitialValues({});
    Map<Object?, Object?>? invokedArgs;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(appIconChannel, (call) async {
          if (call.method == 'setIcon') {
            invokedArgs = call.arguments as Map<Object?, Object?>?;
            return true;
          }
          return null;
        });

    await tester.pumpWidget(
      const MaterialApp(home: ExperiencePreferencesScreen()),
    );
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(
      find.text('应用图标'),
      220,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(find.text('暖纸朱砂'), findsOneWidget);

    await tester.tap(find.text('应用图标'));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('app-icon-option-cobalt_light')),
      findsOneWidget,
    );
    expect(find.byType(BottomSheet), findsNothing);
    final check = find.byIcon(Icons.check_rounded);
    expect(
      tester.widget<Icon>(check).color,
      Theme.of(tester.element(check)).colorScheme.onPrimary,
    );
    await tester.tap(
      find.byKey(const ValueKey('app-icon-option-cobalt_light')),
    );
    await tester.pumpAndSettle();

    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('app_icon_preset'), 'cobalt_light');
    expect(invokedArgs?['iconId'], 'cobalt_light');
    expect(invokedArgs?['androidAliasSuffix'], 'CobaltLight');
    expect(invokedArgs?['iosAlternateName'], 'AppIconCobaltLight');
    expect(
      ServiceRegistry.appAppearanceSettings.appIconPreset,
      AppIconPreset.cobaltLight,
    );

    // 复位单例与待处理提示定时器，避免影响测试框架不变量校验。
    AppToast.dismiss();
    await tester.pump();
    await ServiceRegistry.appAppearanceSettings.saveAppIconPreset(
      AppIconPreset.vermilionLight,
      syncNative: false,
    );
  });
}
