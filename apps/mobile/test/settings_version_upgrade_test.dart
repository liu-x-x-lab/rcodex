import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/screens/settings_screen.dart';
import 'package:remote_vibecoding_mobile/screens/version_upgrade_screen.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/namespace_management_fixture.dart';

void main() {
  const channel = MethodChannel('rcodex/widget');
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (_) async => true);
  });
  tearDown(() {
    AppToast.dismiss();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  for (final switchSpace in [false, true]) {
    testWidgets('设置页传入${switchSpace ? '切换后的当前空间' : '当前空间刚保存的连接配置'}', (
      tester,
    ) async {
      final fixture = await NamespaceManagementFixture.create();
      await tester.pumpWidget(
        MaterialApp(
          home: SettingsScreen(
            namespace: fixture.first,
            namespaceRepository: fixture.repository,
            storageService: LocalStorageService(),
            onNamespaceChanged: fixture.changes.add,
            serviceStatusLabel: '已连接',
            lastRefreshAt: null,
          ),
        ),
      );
      await tester.pumpAndSettle();
      final gatewayRow = find.byKey(const ValueKey('settings-space-row'));
      await tester.scrollUntilVisible(
        gatewayRow,
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      await tester.tap(gatewayRow);
      await tester.pumpAndSettle();
      if (switchSpace) {
        await tapNamespaceControl(
          tester,
          find.byKey(ValueKey('namespace-header-${fixture.second.id}')),
        );
        await tester.pumpAndSettle();
      } else {
        await toggleNamespace(tester, fixture.first);
        await editNamespaceField(tester, fixture.first, '空间名称', '当前新名称');
        await editNamespaceField(
          tester,
          fixture.first,
          '主地址',
          'https://changed.example.test',
        );
        await tapNamespaceControl(tester, namespaceAction(fixture.first, '保存'));
      }
      await tester.pumpAndSettle();
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('关于 rCodex'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      expect(find.text('关于 rCodex').hitTestable(), findsOneWidget);
      await tester.tap(find.text('关于 rCodex'));
      await tester.pumpAndSettle();
      final page = tester.widget<VersionUpgradeScreen>(
        find.byType(VersionUpgradeScreen),
      );
      final expected = (await fixture.repository.load()).active!;
      expect(page.namespace!.id, expected.id);
      expect(page.namespace!.name, expected.name);
      expect(page.namespace!.toJson(), expected.toJson());
      expect(page.namespace!.config.token, switchSpace ? 'token-b' : 'token-a');
      expect(
        page.namespace!.config.baseUrl,
        switchSpace
            ? fixture.second.config.baseUrl
            : 'https://changed.example.test',
      );
    });
  }
}
