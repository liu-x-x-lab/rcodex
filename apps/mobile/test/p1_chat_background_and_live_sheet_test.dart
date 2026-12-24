import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/screens/chat_background_settings_screen.dart';
import 'package:remote_vibecoding_mobile/screens/taskbot_detail_screen.dart';
import 'package:remote_vibecoding_mobile/services/chat_background_settings_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_ambient_background.dart';
import 'package:remote_vibecoding_mobile/widgets/running_mascot_indicator.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_live_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_live_trace_parser.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_chat_cards.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_live_panel.dart';
import 'package:shared_preferences/shared_preferences.dart';

// 1x1 合法 PNG 像素字节，确保测试环境图片解码无异常。
final Uint8List _samplePngBytes = Uint8List.fromList([
  0x89,
  0x50,
  0x4E,
  0x47,
  0x0D,
  0x0A,
  0x1A,
  0x0A,
  0x00,
  0x00,
  0x00,
  0x0D,
  0x49,
  0x48,
  0x44,
  0x52,
  0x00,
  0x00,
  0x00,
  0x01,
  0x00,
  0x00,
  0x00,
  0x01,
  0x08,
  0x06,
  0x00,
  0x00,
  0x00,
  0x1F,
  0x15,
  0xC4,
  0x89,
  0x00,
  0x00,
  0x00,
  0x0A,
  0x49,
  0x44,
  0x41,
  0x54,
  0x78,
  0x9C,
  0x63,
  0x00,
  0x01,
  0x00,
  0x00,
  0x05,
  0x00,
  0x01,
  0x0D,
  0x0A,
  0x2D,
  0xB4,
  0x00,
  0x00,
  0x00,
  0x00,
  0x49,
  0x45,
  0x4E,
  0x44,
  0xAE,
  0x42,
  0x60,
  0x82,
]);

void main() {
  const auth = AuthConfig(
    baseUrl: 'http://127.0.0.1:8787',
    username: 'admin',
    token: 'tok',
  );

  tearDown(() {
    ServiceRegistry.chatBackgroundSettings.resetForTesting();
  });

  test('ChatBackgroundConfig Scrim 与动态流光强度严格匹配亮暗标尺矩阵', () {
    const builtinLight = ChatBackgroundConfig(
      kind: ChatBackgroundKind.builtinPreset,
      presetId: 'warm_paper',
      scrimLevel: ChatBackgroundScrimLevel.light,
    );
    const builtinMed = ChatBackgroundConfig(
      kind: ChatBackgroundKind.builtinPreset,
      presetId: 'warm_paper',
      scrimLevel: ChatBackgroundScrimLevel.medium,
    );
    const builtinStrong = ChatBackgroundConfig(
      kind: ChatBackgroundKind.builtinPreset,
      presetId: 'warm_paper',
      scrimLevel: ChatBackgroundScrimLevel.strong,
    );
    expect(builtinLight.scrimAlphaFor(isDark: false), 0.12);
    expect(builtinLight.scrimAlphaFor(isDark: true), 0.20);
    expect(builtinMed.scrimAlphaFor(isDark: false), 0.24);
    expect(builtinMed.scrimAlphaFor(isDark: true), 0.34);
    expect(builtinStrong.scrimAlphaFor(isDark: false), 0.46);
    expect(builtinStrong.scrimAlphaFor(isDark: true), 0.56);

    const glowLight = ChatBackgroundConfig(
      kind: ChatBackgroundKind.dynamicGlow,
      presetId: 'luminous_nebula',
      scrimLevel: ChatBackgroundScrimLevel.light,
    );
    const glowMed = ChatBackgroundConfig(
      kind: ChatBackgroundKind.dynamicGlow,
      presetId: 'luminous_nebula',
      scrimLevel: ChatBackgroundScrimLevel.medium,
    );
    const glowStrong = ChatBackgroundConfig(
      kind: ChatBackgroundKind.dynamicGlow,
      presetId: 'luminous_nebula',
      scrimLevel: ChatBackgroundScrimLevel.strong,
    );
    expect(glowMed.scrimAlphaFor(isDark: false), 0.0);
    expect(glowMed.scrimAlphaFor(isDark: true), 0.0);
    expect(glowLight.dynamicGlowIntensityMultiplier(), 1.12);
    expect(glowMed.dynamicGlowIntensityMultiplier(), 0.94);
    expect(glowStrong.dynamicGlowIntensityMultiplier(), 0.62);

    expect(
      dynamicGlowPresetsForSlot(Brightness.light).map((p) => p.id).toList(),
      [
        'dynamic_liquid_caustics',
        'dynamic_kinetic_contours',
        'luminous_sunset',
        'luminous_aurora',
        'dynamic_aurora_silk',
        'dynamic_stardust_drift',
        'luminous_nebula',
      ],
    );
    expect(
      dynamicGlowPresetsForSlot(Brightness.dark).map((p) => p.id).toList(),
      [
        'dynamic_aurora_silk',
        'dynamic_stardust_drift',
        'luminous_nebula',
        'luminous_aurora',
        'dynamic_liquid_caustics',
        'dynamic_kinetic_contours',
        'luminous_sunset',
      ],
    );

    // 旧版 3 套流光主光团上移至 0.68~0.86 脱离底栏遮挡，且周期提速至 8.5s
    for (final legacyId in [
      'luminous_nebula',
      'luminous_sunset',
      'luminous_aurora',
    ]) {
      final preset = kDynamicGlowPresets.firstWhere((p) => p.id == legacyId);
      expect(preset.effectStyle, DynamicEffectStyle.liquidOrbs);
      expect(preset.cycleSeconds, 8.5);
      for (final p in [preset.lightPalette, preset.darkPalette]) {
        expect(p.orbA.anchorY, inInclusiveRange(0.68, 0.86));
        expect(p.orbB.anchorY, inInclusiveRange(0.68, 0.86));
        expect(p.orbC.anchorY, inInclusiveRange(0.68, 0.86));
      }
    }

    const customMed = ChatBackgroundConfig(
      kind: ChatBackgroundKind.customPhoto,
      scrimLevel: ChatBackgroundScrimLevel.medium,
    );
    expect(customMed.scrimAlphaFor(isDark: false), 0.68);
    expect(customMed.scrimAlphaFor(isDark: true), 0.74);
  });

  test('v1 单槽平滑迁移至 v2 双槽，且双槽引用计数防误删托管文件', () async {
    SharedPreferences.setMockInitialValues(<String, Object>{
      'rcodex.chat_bg_kind': 'builtinPreset',
      'rcodex.chat_bg_preset_id': 'obsidian_silk',
      'rcodex.chat_bg_scrim': 'strong',
    });
    final tempDir = Directory.systemTemp.createTempSync('chat_bg_migrate_');
    addTearDown(() {
      if (tempDir.existsSync()) tempDir.deleteSync(recursive: true);
    });

    final service1 = ChatBackgroundSettingsService(
      directoryProvider: () async => tempDir,
      brightnessResolver: () => Brightness.light,
    );
    await service1.initialize();
    expect(service1.lightConfig.kind, ChatBackgroundKind.defaultAmbient);
    expect(service1.darkConfig.kind, ChatBackgroundKind.builtinPreset);
    expect(service1.darkConfig.presetId, 'obsidian_silk');
    expect(service1.darkConfig.scrimLevel, ChatBackgroundScrimLevel.strong);

    // v1 自定义图片在暗色生效态下迁入深色槽
    final legacyFile = File('${tempDir.path}/legacy_custom.png')
      ..writeAsBytesSync(_samplePngBytes);
    SharedPreferences.setMockInitialValues(<String, Object>{
      'rcodex.chat_bg_kind': 'customPhoto',
      'rcodex.chat_bg_custom_path': legacyFile.path,
      'rcodex.chat_bg_scrim': 'light',
    });
    final service2 = ChatBackgroundSettingsService(
      directoryProvider: () async => tempDir,
      brightnessResolver: () => Brightness.dark,
    );
    await service2.initialize();
    expect(service2.lightConfig.kind, ChatBackgroundKind.defaultAmbient);
    expect(service2.darkConfig.kind, ChatBackgroundKind.customPhoto);
    expect(service2.darkConfig.customPhotoPath, legacyFile.path);

    // 双槽各自上传独立文件后，仅移除浅槽不误删深槽文件
    final lightPath = await service2.saveCustomWallpaperBytes(
      _samplePngBytes,
      fileName: 'day.png',
      slot: Brightness.light,
    );
    final darkPath = await service2.saveCustomWallpaperBytes(
      _samplePngBytes,
      fileName: 'night.png',
      slot: Brightness.dark,
    );
    await service2.applyDualConfig(
      light: ChatBackgroundConfig(
        kind: ChatBackgroundKind.customPhoto,
        customPhotoPath: lightPath,
      ),
      dark: ChatBackgroundConfig(
        kind: ChatBackgroundKind.customPhoto,
        customPhotoPath: darkPath,
      ),
    );
    await service2.applyDualConfig(
      light: const ChatBackgroundConfig(),
      dark: service2.darkConfig,
    );
    expect(File(lightPath).existsSync(), isFalse);
    expect(File(darkPath).existsSync(), isTrue);
  });

  for (final theme in [
    AppThemeFactory.warmPaper(),
    AppThemeFactory.warmCharcoal(),
  ]) {
    testWidgets('320dp ${theme.brightness} 预览固定且同步开关不覆盖另一份草稿', (tester) async {
      tester.view.physicalSize = const Size(320, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      SharedPreferences.setMockInitialValues({});
      final service = ChatBackgroundSettingsService();
      await service.initialize();
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: ChatBackgroundSettingsScreen(service: service),
        ),
      );
      await tester.pump();
      final preview = find.byKey(const ValueKey('chat-bg-live-preview'));
      final gallery = find.byKey(const ValueKey('chat-bg-gallery'));
      final sync = find.byKey(const ValueKey('chat-bg-sync-both-switch'));
      expect(tester.widget<Switch>(sync).value, false);
      expect(
        tester.getRect(preview).bottom,
        lessThanOrEqualTo(tester.getRect(gallery).top),
      );
      expect(
        tester.getTopLeft(find.byKey(const ValueKey('chat-bg-tile-custom'))).dy,
        tester
            .getTopLeft(find.byKey(const ValueKey('chat-bg-tile-default')))
            .dy,
      );
      await tester.tap(
        find.byKey(
          ValueKey(
            'chat-bg-tile-${dynamicGlowPresetsForSlot(theme.brightness).first.id}',
          ),
        ),
      );
      await tester.pump();
      await tester.tap(sync);
      await tester.pump();
      await tester.tap(sync);
      await tester.pump();
      await tester.tap(
        find.byKey(
          ValueKey(
            theme.brightness == Brightness.dark
                ? 'chat-bg-slot-light'
                : 'chat-bg-slot-dark',
          ),
        ),
      );
      await tester.pump();
      expect(
        find.byKey(const ValueKey('chat-bg-scrim-controls')),
        findsNothing,
      );
      final before = tester.getTopLeft(preview);
      await tester.drag(gallery, const Offset(0, -168));
      await tester.pump(const Duration(milliseconds: 300));
      expect(tester.getTopLeft(preview), before);
      expect(tester.takeException(), isNull);
    });
  }
  testWidgets('ChatBackgroundSettingsScreen 双槽切换、草稿保留、动态置前、脏点提示与一次应用生效', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    final tempDir = Directory.systemTemp.createTempSync('chat_bg_test_');
    addTearDown(() {
      if (tempDir.existsSync()) {
        tempDir.deleteSync(recursive: true);
      }
    });
    final service = ChatBackgroundSettingsService(
      directoryProvider: () async => tempDir,
      bytesWriter: (file, bytes) async => file.writeAsBytesSync(bytes),
    );
    await service.initialize();

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: ChatBackgroundSettingsScreen(
          service: service,
          pickImage: () async =>
              (bytes: _samplePngBytes, fileName: 'vacation.png'),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    // 默认选中浅色槽且无脏点；默认光晕下无蒙层条；动态流光带角标
    expect(find.byKey(const ValueKey('chat-bg-slot-light')), findsOneWidget);
    expect(find.byKey(const ValueKey('chat-bg-slot-dark')), findsOneWidget);
    expect(find.byKey(const ValueKey('chat-bg-dirty-dot-light')), findsNothing);
    expect(find.byKey(const ValueKey('chat-bg-dirty-dot-dark')), findsNothing);
    expect(find.byKey(const ValueKey('chat-bg-live-preview')), findsOneWidget);
    expect(find.byKey(const ValueKey('chat-bg-scrim-controls')), findsNothing);
    expect(find.byKey(const ValueKey('chat-bg-tile-default')), findsOneWidget);
    for (final glow in kDynamicGlowPresets) {
      expect(find.byKey(ValueKey('chat-bg-tile-${glow.id}')), findsOneWidget);
    }
    expect(find.text('动态'), findsNWidgets(kDynamicGlowPresets.length));
    final preview = find.byKey(const ValueKey('chat-bg-live-preview'));
    final gallery = find.byKey(const ValueKey('chat-bg-gallery'));
    expect(
      tester.getRect(preview).right,
      lessThan(tester.getRect(gallery).left),
    );
    final position = tester.getTopLeft(preview);
    await tester.drag(gallery, const Offset(0, -160));
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(preview), position);
    await tester.drag(gallery, const Offset(0, -500));
    await tester.pumpAndSettle();
    for (final preset in kBuiltinChatWallpapers) {
      expect(find.byKey(ValueKey('chat-bg-tile-${preset.id}')), findsOneWidget);
    }
    await tester.drag(gallery, const Offset(0, 180));
    await tester.pumpAndSettle();
    // 浅色槽下「日落熔金」排在「星海极光」前面，「宣纸暖曦」排在「曜石流光」前面
    final sunsetLightY = tester
        .getTopLeft(find.byKey(const ValueKey('chat-bg-tile-luminous_sunset')))
        .dy;
    final nebulaLightY = tester
        .getTopLeft(find.byKey(const ValueKey('chat-bg-tile-luminous_nebula')))
        .dy;
    expect(sunsetLightY, lessThan(nebulaLightY));

    final warmLightY = tester
        .getTopLeft(find.byKey(const ValueKey('chat-bg-tile-warm_paper')))
        .dy;
    final obsidianLightY = tester
        .getTopLeft(find.byKey(const ValueKey('chat-bg-tile-obsidian_silk')))
        .dy;
    expect(warmLightY, lessThanOrEqualTo(obsidianLightY));

    // 点选浅色槽内置壁纸「宣纸暖曦」-> 出现蒙层条与浅色脏点（深色无脏点）
    final warmTile = find.byKey(const ValueKey('chat-bg-tile-warm_paper'));
    await tester.ensureVisible(warmTile);
    await tester.pump();
    await tester.tap(warmTile);
    await tester.pump();
    expect(
      find.byKey(const ValueKey('chat-bg-scrim-controls')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('chat-bg-dirty-dot-light')),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('chat-bg-dirty-dot-dark')), findsNothing);

    await tester.binding.handlePopRoute();
    await tester.pump(const Duration(milliseconds: 350));
    expect(find.text('放弃修改'), findsOneWidget);
    await tester.tap(find.text('继续编辑'));
    await tester.pump(const Duration(milliseconds: 350));
    expect(
      find.byKey(const ValueKey('chat-bg-dirty-dot-light')),
      findsOneWidget,
    );
    final strongScrimBtn = find.byKey(const ValueKey('chat-bg-scrim-strong'));
    await tester.ensureVisible(strongScrimBtn);
    await tester.pump();
    await tester.tap(strongScrimBtn);
    await tester.pump();

    // 切到深色槽 -> 先滚回可见区，保留浅色草稿，深色槽「星海极光」「曜石流光」分别置前且预览主题切暗
    final darkSlot = find.byKey(const ValueKey('chat-bg-slot-dark'));
    await tester.ensureVisible(darkSlot);
    await tester.pump();
    await tester.tap(darkSlot);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 160));
    expect(find.byKey(const ValueKey('chat-bg-scrim-controls')), findsNothing);
    await tester.drag(gallery, const Offset(0, 650));
    await tester.pumpAndSettle();
    final nebulaDarkY = tester
        .getTopLeft(find.byKey(const ValueKey('chat-bg-tile-luminous_nebula')))
        .dy;
    final sunsetDarkY = tester
        .getTopLeft(find.byKey(const ValueKey('chat-bg-tile-luminous_sunset')))
        .dy;
    expect(nebulaDarkY, lessThan(sunsetDarkY));
    await tester.drag(gallery, const Offset(0, -450));
    await tester.pumpAndSettle();
    final obsidianDarkY = tester
        .getTopLeft(find.byKey(const ValueKey('chat-bg-tile-obsidian_silk')))
        .dy;
    final warmDarkY = tester
        .getTopLeft(find.byKey(const ValueKey('chat-bg-tile-warm_paper')))
        .dy;
    expect(obsidianDarkY, lessThanOrEqualTo(warmDarkY));
    await tester.drag(gallery, const Offset(0, 650));
    await tester.pumpAndSettle();

    // 在深色槽上传相册图片 -> 双槽均显脏点，点「应用」同时生效
    final customTile = find.byKey(const ValueKey('chat-bg-tile-custom'));
    await tester.ensureVisible(customTile);
    await tester.pump();
    await tester.tap(customTile);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('chat-bg-remove-custom')), findsOneWidget);
    expect(
      find.byKey(const ValueKey('chat-bg-dirty-dot-dark')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const ValueKey('chat-bg-apply-btn')));
    await tester.pumpAndSettle();

    expect(service.lightConfig.kind, ChatBackgroundKind.builtinPreset);
    expect(service.lightConfig.presetId, 'warm_paper');
    expect(service.lightConfig.scrimLevel, ChatBackgroundScrimLevel.strong);
    expect(service.darkConfig.kind, ChatBackgroundKind.customPhoto);
    expect(service.darkConfig.hasValidCustomPhoto, isTrue);

    // 深色槽自定义文件丢失后重新 initialize()，仅深色槽静默回退默认光晕，浅色槽完好保留
    final savedDarkFile = File(service.darkConfig.customPhotoPath!);
    savedDarkFile.deleteSync();
    final reloaded = ChatBackgroundSettingsService(
      directoryProvider: () async => tempDir,
    );
    await reloaded.initialize();
    expect(reloaded.lightConfig.kind, ChatBackgroundKind.builtinPreset);
    expect(reloaded.lightConfig.presetId, 'warm_paper');
    expect(reloaded.darkConfig.kind, ChatBackgroundKind.defaultAmbient);
  });

  testWidgets('AppAmbientBackground 随主题明暗交替自动切换对应槽位壁纸', (tester) async {
    ServiceRegistry.chatBackgroundSettings.resetForTesting(
      light: const ChatBackgroundConfig(
        kind: ChatBackgroundKind.builtinPreset,
        presetId: 'warm_paper',
      ),
      dark: const ChatBackgroundConfig(
        kind: ChatBackgroundKind.builtinPreset,
        presetId: 'obsidian_silk',
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        darkTheme: AppThemeFactory.warmCharcoal(),
        themeMode: ThemeMode.light,
        home: const Scaffold(body: AppAmbientBackground()),
      ),
    );
    await tester.pump();
    final lightImage = tester.widget<Image>(find.byType(Image));
    final lightProvider =
        (lightImage.image as ResizeImage).imageProvider as AssetImage;
    expect(
      lightProvider.assetName,
      'assets/wallpapers/wallpaper_warm_paper.webp',
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        darkTheme: AppThemeFactory.warmCharcoal(),
        themeMode: ThemeMode.dark,
        home: const Scaffold(body: AppAmbientBackground()),
      ),
    );
    await tester.pumpAndSettle();
    final darkImage = tester.widget<Image>(find.byType(Image));
    final darkProvider =
        (darkImage.image as ResizeImage).imageProvider as AssetImage;
    expect(
      darkProvider.assetName,
      'assets/wallpapers/wallpaper_obsidian_silk.webp',
    );
  });

  testWidgets('TaskBotDetailScreen 实时过程直接展示在流水并支持悬浮弹窗与 3s 二次确认取消任务', (
    tester,
  ) async {
    String? cancelledTaskId;
    final bot = TaskBotModel.fromJson({
      'id': 'bot-live',
      'name': '全栈小助手',
      'provider': 'codex',
    });
    final liveView = TaskBotPrimaryChatView.fromJson({
      'thread': {
        'id': 'thr-1',
        'botId': 'bot-live',
        'title': '工作对话',
        'status': 'running',
        'messages': const [],
      },
      'liveActivity': {
        'kind': 'task',
        'taskId': 'task-99',
        'taskTitle': '构建移动端版本',
        'status': 'running',
        'label': '正在执行测试…',
        'steps': [
          {
            'id': 's1',
            'kind': 'command',
            'title': 'flutter test',
            'status': 'running',
          },
        ],
        'reasoning': '先核对所有测试通过情况',
        'preview': '测试正在进行',
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotDetailScreen(
          config: auth,
          bot: bot,
          fetchChat: (_) async => liveView,
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));

    expect(find.byType(TaskBotLiveActivityCard), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-live-capsule')), findsNothing);
    expect(find.text('flutter test'), findsOneWidget);
    expect(find.text('先核对所有测试通过情况'), findsOneWidget);
    expect(find.text('测试正在进行'), findsOneWidget);
    await tester.pump(const Duration(seconds: 3));
    await tester.pump();
    expect(find.text('flutter test'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('taskbot-live-details')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(find.byKey(const ValueKey('taskbot-live-sheet')), findsOneWidget);
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('taskbot-live-sheet')),
        matching: find.text('构建移动端版本'),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('taskbot-live-sheet')),
        matching: find.text('先核对所有测试通过情况'),
      ),
      findsOneWidget,
    );

    // 验证宽屏限宽 520dp 居中（10dp 安全外距之上居中）
    final sheetRect = tester.getRect(
      find.byKey(const ValueKey('taskbot-live-sheet')),
    );
    expect(sheetRect.width, lessThanOrEqualTo(520.0));
    expect(sheetRect.left, greaterThanOrEqualTo(10.0));

    // 先卸载前一个路由树（释放弹窗遮罩与轮询器），再单独验证取消任务 3s 二次确认逻辑
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();

    // 直接验证 showTaskBotLiveSheet 取消任务 3s 二次确认逻辑
    final snap = ValueNotifier(
      TaskBotLiveSheetSnapshot(
        bot: bot,
        activity: liveView.liveActivity,
        startedAt: DateTime.now(),
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: Builder(
            builder: (ctx) => FilledButton(
              onPressed: () => showTaskBotLiveSheet(
                ctx,
                snapshotListenable: snap,
                onCancelTask: (taskId) async {
                  cancelledTaskId = taskId;
                },
              ),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(find.text('取消任务'), findsOneWidget);
    await tester.tap(
      find.byKey(const ValueKey('taskbot-live-cancel-task-btn')),
    );
    await tester.pump();
    expect(find.text('确认取消'), findsOneWidget);
    expect(cancelledTaskId, isNull);

    // 3 秒无操作自动复位
    await tester.pump(const Duration(seconds: 3));
    expect(find.text('取消任务'), findsOneWidget);

    // 连续两次点击确认取消
    await tester.tap(
      find.byKey(const ValueKey('taskbot-live-cancel-task-btn')),
    );
    await tester.pump();
    await tester.tap(
      find.byKey(const ValueKey('taskbot-live-cancel-task-btn')),
    );
    await tester.pump();
    expect(cancelledTaskId, 'task-99');

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('智能体实时流水与计划浮条并存，结束后展示归档计划', (tester) async {
    var running = true;
    const plan = {
      'steps': [
        {'step': '分析接口', 'status': 'completed'},
        {'step': '构建视图', 'status': 'inProgress'},
      ],
    };
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotDetailScreen(
          config: auth,
          bot: const TaskBotModel(id: 'plan', name: '测试'),
          fetchChat: (_) async => TaskBotPrimaryChatView.fromJson({
            'thread': {
              'id': 'thread',
              'botId': 'plan',
              'status': running ? 'running' : 'idle',
              'messages': [
                if (!running)
                  {
                    'id': 'final',
                    'role': 'assistant',
                    'content': '已完成',
                    'plan': plan,
                  },
              ],
            },
            if (running)
              'liveActivity': {
                'kind': 'chat',
                'status': 'running',
                'label': '正在处理',
                'preview': '已读取接口',
                'plan': plan,
              },
          }),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    final bar = find.byKey(const ValueKey('taskbot-plan-collapsed-bar'));
    expect(find.text('已读取接口'), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-live-capsule')), findsNothing);
    await tester.tap(bar);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(
      find.byKey(const ValueKey('taskbot-plan-open-process-btn')),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.byKey(const ValueKey('plan-sheet-section')), findsOneWidget);
    running = false;
    await tester.pump(const Duration(seconds: 3));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('taskbot-live-sheet')), findsNothing);
    expect(find.byType(TaskBotLiveActivityCard), findsNothing);
    expect(bar, findsNothing);
    expect(find.byKey(const ValueKey('archived-plan-card')), findsOneWidget);
  });

  testWidgets('窄屏智能体流水保留审批操作且相同摘要和正文只显示一次', (tester) async {
    await tester.binding.setSurfaceSize(const Size(340, 720));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: TaskBotDetailScreen(
          config: auth,
          bot: const TaskBotModel(id: 'bot', name: '测试'),
          fetchChat: (_) async => const TaskBotPrimaryChatView(
            thread: TaskBotChatThread(
              id: 'thread',
              botId: 'bot',
              title: '测试',
              status: 'waiting_approval',
              pendingApproval: TaskBotPendingApproval(
                approvalId: 'a',
                sessionId: 's',
                summary: '确认操作',
              ),
            ),
            liveActivity: TaskBotLiveActivity(
              kind: 'task',
              status: 'running',
              label: '执行中',
              reasoning: '准备就绪',
              preview: '准备就绪',
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('准备就绪'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('taskbot-thread-approval-a')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('taskbot-composer-stop-button')),
      findsOneWidget,
    );
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('快照更新跟随底部，上翻保持历史位置，结束后正式回复替换预览', (tester) async {
    var stage = 0;
    final messages = List.generate(
      15,
      (i) => TaskBotChatMessage(id: 'm$i', role: 'user', content: '历史消息 $i'),
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotDetailScreen(
          config: auth,
          bot: const TaskBotModel(id: 'task', name: '测试'),
          fetchChat: (_) async => TaskBotPrimaryChatView(
            thread: TaskBotChatThread(
              id: 'primary',
              botId: 'task',
              title: '测试',
              messages: [
                ...messages,
                if (stage == 3)
                  const TaskBotChatMessage(
                    id: 'final',
                    role: 'assistant',
                    content: '正式回复',
                  ),
              ],
            ),
            liveActivity: stage == 3
                ? null
                : TaskBotLiveActivity(
                    kind: 'chat',
                    status: 'running',
                    label: '正在执行',
                    preview: stage == 2 ? '最新预览\n第二行\n第三行' : '预览 $stage',
                  ),
          ),
        ),
      ),
    );
    Future<void> refresh(int next) async {
      stage = next;
      await tester.pump(const Duration(milliseconds: 2600));
      await tester.pump();
    }

    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    final list = find.byWidgetPredicate(
      (w) => w is CustomScrollView && w.reverse,
    );
    final scroll = tester.widget<CustomScrollView>(list).controller!;
    await refresh(1);
    expect(scroll.offset, 0);
    expect(find.text('预览 1'), findsOneWidget);
    scroll.jumpTo(230);
    await tester.pump();
    final anchor = find.byKey(const ValueKey('taskbot-msg-m12'));
    final before = tester.getTopLeft(anchor).dy;
    await refresh(2);
    expect(tester.getTopLeft(anchor).dy, closeTo(before, 1));
    expect(find.text('预览 1'), findsNothing);
    await refresh(3);
    expect(tester.getTopLeft(anchor).dy, closeTo(before, 1));
    expect(scroll.offset, greaterThan(40));
    scroll.jumpTo(0);
    await tester.pump();
    expect(find.byType(TaskBotLiveActivityCard), findsNothing);
    expect(find.byKey(const ValueKey('taskbot-msg-final')), findsOneWidget);
  });

  testWidgets('BotGroupLiveSheet 窄屏保留左右 10dp 外距且宽屏居中限宽 520dp', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final snapshot = ValueNotifier(
      BotGroupLiveSheetSnapshot(
        activities: [
          BotGroupLiveActivityModel.fromJson({
            'botId': 'dev-1',
            'botName': '前端',
            'status': 'running',
            'label': '编码中',
          }),
        ],
        members: [
          BotGroupMemberModel.fromJson({
            'botId': 'dev-1',
            'role': 'dev',
            'handle': 'dev',
            'name': '前端',
          }),
        ],
        tracesBySession: const <String, BotGroupLiveTrace>{},
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (ctx) => FilledButton(
              onPressed: () => showBotGroupLiveSheet(
                ctx,
                snapshotListenable: snapshot,
                onFocusSessionChanged: (_) {},
                onInterrupt: ({botId}) async {},
                onResolveApproval: (_, _, _) async {},
              ),
              child: const Text('open-group-live'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open-group-live'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    final narrowRect = tester.getRect(
      find.byKey(const ValueKey('botgroup-live-sheet')),
    );
    expect(narrowRect.left, closeTo(12.0, 0.5));
    expect(390.0 - narrowRect.right, closeTo(12.0, 0.5));

    // 切至宽屏 800px 验证居中限宽 520dp
    tester.view.physicalSize = const Size(800, 600);
    await tester.pump();
    final wideRect = tester.getRect(
      find.byKey(const ValueKey('botgroup-live-sheet')),
    );
    expect(wideRect.width, closeTo(520.0, 0.5));
    expect(wideRect.left, closeTo(140.0, 0.5));

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('AppAmbientBackground 在文件缺失时静默回退默认光晕渲染', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: const Scaffold(
          body: AppAmbientBackground(
            configOverride: ChatBackgroundConfig(
              kind: ChatBackgroundKind.customPhoto,
              customPhotoPath: '/nonexistent/missing_wallpaper.jpg',
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(find.byType(CustomPaint), findsWidgets);
  });

  testWidgets('动态流光背景仅在 dynamicGlow 时驱动动画，静态帧与减弱动效零 Ticker 开销', (tester) async {
    // 1) staticPhase 非空（网格缩略图模式）：pumpAndSettle 零帧直接完成
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: const Scaffold(
          body: AppAmbientBackground(
            staticPhase: 0.25,
            configOverride: ChatBackgroundConfig(
              kind: ChatBackgroundKind.dynamicGlow,
              presetId: 'luminous_nebula',
            ),
          ),
        ),
      ),
    );
    expect(await tester.pumpAndSettle(), 1);
    expect(tester.takeException(), isNull);

    // 2) disableAnimations=true：pumpAndSettle 零帧直接完成
    await tester.pumpWidget(
      MediaQuery(
        data: const MediaQueryData(disableAnimations: true),
        child: MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: const Scaffold(
            body: AppAmbientBackground(
              configOverride: ChatBackgroundConfig(
                kind: ChatBackgroundKind.dynamicGlow,
                presetId: 'luminous_sunset',
              ),
            ),
          ),
        ),
      ),
    );
    expect(await tester.pumpAndSettle(), 1);
    expect(tester.takeException(), isNull);

    // 3) 真实对话页激活态：持续动画可稳定步进且无异常；切回 defaultAmbient 后立即停表
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: const Scaffold(
          body: AppAmbientBackground(
            configOverride: ChatBackgroundConfig(
              kind: ChatBackgroundKind.dynamicGlow,
              presetId: 'luminous_aurora',
            ),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 500));
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: const Scaffold(
          body: AppAmbientBackground(configOverride: ChatBackgroundConfig()),
        ),
      ),
    );
    expect(await tester.pumpAndSettle(), 1);
    expect(tester.takeException(), isNull);
  });

  testWidgets('4 套全新动态特效在亮/暗双主题、静态帧、减弱动效与思考加速态下均正常绘制', (tester) async {
    for (final presetId in [
      'dynamic_aurora_silk',
      'dynamic_stardust_drift',
      'dynamic_liquid_caustics',
      'dynamic_kinetic_contours',
    ]) {
      for (final dark in [false, true]) {
        // 缩略图定格帧：零 Ticker（使用独立 Key 避免 MaterialApp 主题插值帧干扰）
        await tester.pumpWidget(
          MaterialApp(
            key: ValueKey('static-$presetId-$dark'),
            theme: dark
                ? AppThemeFactory.warmCharcoal()
                : AppThemeFactory.warmPaper(),
            home: Scaffold(
              body: AppAmbientBackground(
                staticPhase: 0.25,
                configOverride: ChatBackgroundConfig(
                  kind: ChatBackgroundKind.dynamicGlow,
                  presetId: presetId,
                ),
              ),
            ),
          ),
        );
        expect(await tester.pumpAndSettle(), 1);
        expect(tester.takeException(), isNull);

        // 实时对话 + 智能体思考加速态
        await tester.pumpWidget(
          MaterialApp(
            key: ValueKey('live-$presetId-$dark'),
            theme: dark
                ? AppThemeFactory.warmCharcoal()
                : AppThemeFactory.warmPaper(),
            home: Scaffold(
              body: AppAmbientBackground(
                mascotState: SessionMascotState.working,
                configOverride: ChatBackgroundConfig(
                  kind: ChatBackgroundKind.dynamicGlow,
                  presetId: presetId,
                  scrimLevel: ChatBackgroundScrimLevel.light,
                ),
              ),
            ),
          ),
        );
        await tester.pump(const Duration(milliseconds: 300));
        expect(tester.takeException(), isNull);
      }
    }
  });

  testWidgets('ChatBackgroundSettingsScreen 支持「同时应用到浅色与深色」双槽一键同步动态壁纸', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    final tempDir = Directory.systemTemp.createTempSync('chat_bg_sync_');
    addTearDown(() {
      if (tempDir.existsSync()) tempDir.deleteSync(recursive: true);
    });
    final service = ChatBackgroundSettingsService(
      directoryProvider: () async => tempDir,
      bytesWriter: (file, bytes) async => file.writeAsBytesSync(bytes),
    );
    await service.initialize();

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: ChatBackgroundSettingsScreen(service: service),
      ),
    );
    await tester.pump();

    // 先开启双槽同步开关
    final syncSwitch = find.byKey(const ValueKey('chat-bg-sync-both-switch'));
    await tester.ensureVisible(syncSwitch);
    await tester.tap(syncSwitch);
    await tester.pump();

    // 选择「极光丝带」并应用，浅/深双槽同时生效
    final auroraTile = find.byKey(
      const ValueKey('chat-bg-tile-dynamic_aurora_silk'),
    );
    await tester.ensureVisible(auroraTile);
    await tester.tap(auroraTile);
    await tester.pump(const Duration(milliseconds: 120));

    expect(
      find.byKey(const ValueKey('chat-bg-dirty-dot-light')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('chat-bg-dirty-dot-dark')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const ValueKey('chat-bg-apply-btn')));
    await tester.pump(const Duration(milliseconds: 100));

    expect(service.lightConfig.kind, ChatBackgroundKind.dynamicGlow);
    expect(service.lightConfig.presetId, 'dynamic_aurora_silk');
    expect(service.darkConfig.kind, ChatBackgroundKind.dynamicGlow);
    expect(service.darkConfig.presetId, 'dynamic_aurora_silk');
  });
}
