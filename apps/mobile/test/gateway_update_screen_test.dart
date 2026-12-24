import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_update_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'support/gateway_update_test_api.dart';
import 'support/settings_review.dart';

const namespace = GatewayNamespace(
  id: 'b',
  name: '所选空间 B',
  config: updateConfig,
);
final captureKey = GlobalKey();
Future<void> mount(
  WidgetTester tester,
  UpdateTestApi api, {
  double scale = 1,
  bool dark = false,
}) async {
  await tester.pumpWidget(
    RepaintBoundary(
      key: captureKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: dark
            ? AppThemeFactory.developerDark()
            : AppThemeFactory.professionalLight(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(scale)),
          child: child!,
        ),
        home: GatewayUpdateScreen(namespace: namespace, api: api),
      ),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 300));
}

void main() {
  setUpAll(loadSettingsReviewFonts);
  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.system));

  testWidgets('安装完成等待确认，取消不重启，确认后重连并验证版本', (tester) async {
    final api = UpdateTestApi();
    await mount(tester, api);
    await tester.tap(find.text('下载并安装'));
    await tester.pump();
    expect(find.text('正在下载并安装'), findsWidgets);
    api.value = updateStatus('ready');
    await tester.pump(const Duration(seconds: 2));
    expect(find.text('安装完成，等待重启'), findsWidgets);
    expect(api.calls.where((e) => e == 'restart'), isEmpty);
    await tester.ensureVisible(find.widgetWithText(FilledButton, '重启并生效'));
    await tester.tap(find.widgetWithText(FilledButton, '重启并生效'));
    await tester.pumpAndSettle();
    expect(find.text('重启会短暂断开连接，正在运行的任务可能中断。是否继续？'), findsOneWidget);
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    expect(api.calls.where((e) => e == 'restart'), isEmpty);
    await tester.tap(find.widgetWithText(FilledButton, '重启并生效'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, '重启并生效').last);
    await tester.pump(const Duration(milliseconds: 250));
    api.value = updateStatus('idle');
    await tester.pump(const Duration(seconds: 2));
    expect(find.text('新版本已生效'), findsNothing);
    api.value = updateStatus('idle', currentVersion: '1.5.2');
    await tester.pump(const Duration(seconds: 2));
    expect(find.text('新版本已生效'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('更新失败内联展示并允许重试', (tester) async {
    final api = UpdateTestApi()
      ..read = () async => throw const GatewayApiException(
        statusCode: 404,
        message: '此 Gateway 暂不支持应用内更新，请先在部署设备上升级。',
      );
    await mount(tester, api);
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
    expect(find.text('重试'), findsOneWidget);
    api.read = null;
    await tester.tap(find.text('重试'));
    await tester.pumpAndSettle();
    expect(find.text('重试'), findsNothing);
    expect(find.text('下载并安装'), findsOneWidget);
  });

  testWidgets('源码部署同版本显示已是最新，不要求更新', (tester) async {
    final api = UpdateTestApi()
      ..value = updateStatus('idle', currentVersion: '1.5.2', supported: false)
      ..hasUpdate = false;
    await mount(tester, api);
    expect(find.text('已是最新版本'), findsOneWidget);
    expect(find.text('目标版本：1.5.2'), findsNothing);
    expect(find.text('请在部署设备上更新'), findsNothing);
    expect(find.text('当前服务端非托管安装，请在部署设备上手动更新。'), findsNothing);
    expect(find.text('下载并安装'), findsNothing);
    expect(find.text('重启并生效'), findsNothing);
    expect(api.calls, ['get', 'diagnostics']);
  });

  testWidgets('源码部署有新版时显示手动说明且不允许安装', (tester) async {
    final api = UpdateTestApi()..value = updateStatus('idle', supported: false);
    await mount(tester, api);
    expect(find.text('请在部署设备上更新'), findsOneWidget);
    expect(find.text('目标版本：1.5.2'), findsOneWidget);
    expect(find.text('已是最新版本'), findsNothing);
    expect(find.text('下载并安装'), findsNothing);
    expect(api.calls, ['get', 'diagnostics']);
  });

  testWidgets('源码部署检查版本失败时不显示最新或要求更新', (tester) async {
    final api = UpdateTestApi()
      ..value = updateStatus('idle', supported: false)
      ..infoError = const GatewayApiException(
        statusCode: 502,
        message: '版本源暂不可用',
      );
    await mount(tester, api);
    await tester.pumpAndSettle();
    expect(find.text('请重新检查更新状态'), findsOneWidget);
    expect(find.text('重试'), findsOneWidget);
    expect(find.text('已是最新版本'), findsNothing);
    expect(find.text('请在部署设备上更新'), findsNothing);
    expect(find.text('当前服务端非托管安装，请在部署设备上手动更新。'), findsNothing);
  });

  for (final option in [
    (320.0, 1.0, false, false),
    (320.0, 2.0, true, true),
    (390.0, 1.0, true, false),
    (390.0, 2.0, false, true),
  ]) {
    testWidgets(
      '更新与重启弹窗布局 ${option.$1}/${option.$2}/dark=${option.$3}/en=${option.$4}',
      (tester) async {
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = Size(option.$1, 844);
        addTearDown(tester.view.resetDevicePixelRatio);
        addTearDown(tester.view.resetPhysicalSize);
        AppText.setLocalePreset(
          option.$4 ? AppLocalePreset.en : AppLocalePreset.zh,
        );
        final api = UpdateTestApi()..value = updateStatus('ready');
        await mount(tester, api, scale: option.$2, dark: option.$3);
        expect(tester.takeException(), isNull);
        final button = find.widgetWithText(
          FilledButton,
          option.$4 ? 'Restart to apply' : '重启并生效',
        );
        await tester.ensureVisible(button);
        await tester.pumpAndSettle();
        await captureSettingsReview(
          tester,
          captureKey,
          'update-${option.$1}-${option.$2}-${option.$3}',
        );
        await tester.tap(button);
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        final dialog = find.byType(AlertDialog);
        expect(tester.getRect(dialog).width, lessThanOrEqualTo(option.$1));
        expect(
          tester
              .getRect(
                find
                    .widgetWithText(
                      FilledButton,
                      option.$4 ? 'Restart to apply' : '重启并生效',
                    )
                    .last,
              )
              .bottom,
          lessThanOrEqualTo(844),
        );
        await captureSettingsReview(
          tester,
          captureKey,
          'restart-${option.$1}-${option.$2}-${option.$3}',
        );
      },
    );
  }
}
