import 'dart:async';
import 'package:remote_vibecoding_mobile/screens/version_upgrade_screen.dart';
import 'package:remote_vibecoding_mobile/services/app_update_service.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/diagnostics_info.dart';
import 'package:remote_vibecoding_mobile/models/gateway_update_status.dart';
import 'package:remote_vibecoding_mobile/models/update_manifest.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_update_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_version_section.dart';

import 'package:remote_vibecoding_mobile/features/settings/state/space_version_probe.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_namespace_card.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'support/gateway_update_test_api.dart';
import 'support/version_upgrade_fixture.dart';

Future<void> mountSpace(WidgetTester tester, VersionTestApi api) async {
  await mountCard(tester, api, versionNamespace, false);
  await tester.pump();
  expect(api.calls, isEmpty);
  await tester.tap(find.byKey(const ValueKey('namespace-edit-current')));
  await tester.pumpAndSettle();
}

Future<void> mountCard(
  WidgetTester tester,
  VersionTestApi api,
  GatewayNamespace space,
  bool selected,
) async {
  await tester.pumpWidget(
    MaterialApp(
      theme: AppThemeFactory.warmPaper(),
      home: Scaffold(
        body: GatewayNamespaceCard(
          namespace: space,
          api: api,
          selected: selected,
          actionsDisabled: false,
          storageService: LocalStorageService(),
          onSwitch: () {},
          onDelete: () async => false,
          onSave: (name, config) async => versionNamespace,
        ),
      ),
    ),
  );
}

void main() {
  testWidgets('空间卡只探测活跃空间，改账号后旧状态不串入，更新只打开对应页面', (tester) async {
    await tester.binding.setSurfaceSize(const Size(320, 740));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final api = VersionTestApi();
    final gate = Completer<GatewayUpdateStatus>();
    api.read = () => gate.future;
    await mountCard(tester, api, versionNamespace, true);
    expect(find.text('正在检查服务端版本…'), findsOneWidget);
    final other = versionNamespace.copyWith(
      config: versionNamespace.config.copyWith(username: 'other'),
    );
    await mountCard(tester, api, other, false);
    gate.complete(updateStatus('ready'));
    await tester.pumpAndSettle();
    expect(find.text('查看 ›'), findsNothing);
    expect(api.calls, ['get']);
    api.read = null;
    await mountCard(tester, api, other, true);
    await tester.pumpAndSettle();
    await tester.tap(find.text('更新 ›'));
    await tester.pumpAndSettle();
    expect(
      tester
          .widget<GatewayUpdateScreen>(find.byType(GatewayUpdateScreen))
          .namespace,
      same(other),
    );
    expect(api.calls, isNot(contains('download')));
  });
  testWidgets('iOS 无空间仅引导 TestFlight，反馈可选择不复制', (tester) async {
    final service = AppUpdateService(platformOverride: TargetPlatform.iOS);
    final manifest = VersionTestManifestApi();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: VersionUpgradeScreen(
          updateManifestApi: manifest,
          appUpdateService: service,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(manifest.urls, ['https://dl.rcodex.org/rcodex/version.json']);
    expect(find.text('前往 TestFlight 更新'), findsOneWidget);
    expect(find.text('下载更新'), findsNothing);
    expect(find.text('立即安装'), findsNothing);
    await tapVersionAction(tester, '问题反馈');
    await tester.pumpAndSettle();
    expect(find.text('直接打开反馈页面'), findsOneWidget);
    expect(find.text('复制环境信息并前往反馈'), findsOneWidget);
  });

  for (final malformed in [
    <String, dynamic>{},
    {
      'latestVersion': '1.5.2',
      'hasUpdate': false,
      'errorMessage': 'unavailable',
    },
  ]) {
    testWidgets('版本缺失或返回检查错误时不能当作最新 $malformed', (tester) async {
      final api = VersionTestApi()
        ..gatewayInfo = GatewayUpdateInfoModel.fromJson(malformed);
      await mountSpace(tester, api);
      expect(find.text('暂未获取到服务端版本'), findsOneWidget);
      expect(find.text('已是最新版本'), findsNothing);
      expect(find.text('更新服务端'), findsNothing);
    });
  }

  testWidgets('进入版本页自动检查当前空间，新版入口沿用当前凭据且不写入', (tester) async {
    final api = VersionTestApi();
    await mountSpace(tester, api);
    expect(api.calls, containsAll(['get', 'diagnostics']));
    expect(api.calls.where((call) => call == 'get'), hasLength(1));
    expect(api.calls.where((call) => call == 'diagnostics'), hasLength(1));
    expect(find.text('服务端版本'), findsOneWidget);
    expect(find.text('发现新版本'), findsOneWidget);
    await tester.pump(const Duration(seconds: 15));
    expect(api.calls, hasLength(2));

    await tapVersionAction(tester, '更新服务端');
    await tester.pumpAndSettle();
    final page = tester.widget<GatewayUpdateScreen>(
      find.byType(GatewayUpdateScreen),
    );
    expect(page.namespace, same(versionNamespace));
    expect(
      api.configs.every((config) => identical(config, versionNamespace.config)),
      isTrue,
    );
    expect(api.calls, isNot(contains('download')));
    expect(api.calls, isNot(contains('restart')));

    api.hasUpdate = false;
    api.value = updateStatus('idle', currentVersion: '1.5.2');
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('更新服务端'), findsNothing);
    expect(find.text('已是最新版本'), findsOneWidget);
  });

  for (final supported in [true, false]) {
    for (final current in ['1.5.2', '1.5.3']) {
      testWidgets('同版或本机较新 $current supported=$supported 不提示更新', (
        tester,
      ) async {
        final api = VersionTestApi()
          ..hasUpdate = false
          ..value = updateStatus(
            'idle',
            currentVersion: current,
            supported: supported,
          );
        await mountSpace(tester, api);
        expect(find.text('已是最新版本'), findsOneWidget);
        expect(find.text('更新服务端'), findsNothing);
        expect(find.text('目标版本'), findsNothing);
        expect(find.text('请在部署设备上更新'), findsNothing);
      });
    }
  }

  testWidgets('源码部署真实新版展示手动升级说明，进入后没有安装按钮', (tester) async {
    final api = VersionTestApi()
      ..value = updateStatus('idle', supported: false);
    await mountSpace(tester, api);
    expect(find.text('请在部署设备上更新'), findsOneWidget);
    expect(find.text('更新服务端'), findsNothing);
    await tapVersionAction(tester, '查看服务端升级指引');
    await tester.pumpAndSettle();
    expect(api.documentUrls, ['https://dl.rcodex.org/rcodex/deploy.html']);
    expect(find.widgetWithText(FilledButton, '下载并安装'), findsNothing);
    expect(api.calls, isNot(contains('download')));
  });

  testWidgets('检查失败不显示最新或更新按钮，可重新检查恢复', (tester) async {
    final api = VersionTestApi()..infoError = Exception('offline');
    await mountSpace(tester, api);
    expect(find.text('暂未获取到服务端版本'), findsOneWidget);
    expect(find.text('已是最新版本'), findsNothing);
    expect(find.text('更新服务端'), findsNothing);
    api.infoError = null;
    await tapVersionAction(tester, '重新检查');
    await tester.pumpAndSettle();
    expect(find.text('更新服务端'), findsOneWidget);
  });

  testWidgets('状态读取失败可恢复且不把旧版检查结果当最新', (tester) async {
    final api = VersionTestApi()..read = () async => throw Exception('offline');
    await mountSpace(tester, api);
    expect(find.text('暂未获取到服务端版本'), findsOneWidget);
    expect(find.text('已是最新版本'), findsNothing);
    api.read = null;
    await tapVersionAction(tester, '重新检查');
    await tester.pumpAndSettle();
    expect(find.text('更新服务端'), findsOneWidget);
  });

  for (final phase in ['ready', 'installing', 'restarting']) {
    testWidgets('已有 $phase 任务不依赖版本源，保留继续入口', (tester) async {
      final api = VersionTestApi()
        ..hasUpdate = false
        ..infoError = Exception('offline')
        ..value = updateStatus(phase);
      await mountSpace(tester, api);
      expect(find.text('查看更新状态'), findsOneWidget);
      expect(find.text('已是最新版本'), findsNothing);
      expect(api.calls, isNot(contains('diagnostics')));
      await tester.pump(const Duration(seconds: 15));
      expect(api.calls.where((call) => call == 'get'), hasLength(1));
      expect(api.calls, isNot(contains('restart')));
    });
  }

  testWidgets('Demo 不发诊断，应用检查失败仅行内重试', (tester) async {
    final api = VersionTestApi();
    final manifest = VersionTestManifestApi()
      ..gate = Completer<UpdateManifestModel>();
    await mountVersionPage(
      tester,
      api,
      manifestApi: manifest,
      namespace: versionNamespace.copyWith(
        config: versionNamespace.config.copyWith(baseUrl: 'demo://local'),
      ),
    );
    expect(find.text('关于 rCodex'), findsOneWidget);
    expect(find.byType(GatewayVersionSection), findsNothing);
    manifest.gate!.completeError(Exception('offline'));
    await tester.pumpAndSettle();
    expect(find.text('暂未获取到最新版本'), findsOneWidget);
    manifest.gate = null;
    await tapVersionAction(tester, '重试');
    await tester.pumpAndSettle();
    expect(find.text('下载更新'), findsOneWidget);
    expect(api.calls, isEmpty);
    expect(
      manifest.urls,
      List.filled(2, 'https://dl.rcodex.org/rcodex/version.json'),
    );
  });

  test('后发检查先完成，旧结果不覆盖当前状态', () async {
    final api = VersionTestApi();
    final p = SpaceVersionProbe(versionNamespace, api);
    final gate = Completer<GatewayUpdateStatus>();
    api.read = () => gate.future;
    final old = p.refresh();
    api.read = null;
    await p.refresh(supersede: true);
    gate.complete(updateStatus('ready'));
    await old;
    expect(p.status!.phase, 'idle');
    expect(p.hasUpdate, isTrue);
    p.dispose();
  });

  testWidgets('检查期间重复刷新共用一个请求，不显示过期更新入口', (tester) async {
    final api = VersionTestApi();
    await mountSpace(tester, api);
    final state = tester.state<GatewayVersionSectionState>(
      find.byType(GatewayVersionSection),
    );
    final gate = Completer<GatewayUpdateStatus>();
    api.read = () => gate.future;
    final first = state.refresh();
    await state.refresh();
    await tester.pump();
    expect(api.calls.where((call) => call == 'get'), hasLength(2));
    expect(find.text('更新服务端'), findsNothing);
    api.hasUpdate = false;
    gate.complete(updateStatus('idle', currentVersion: '1.5.2'));
    await first;
    await tester.pumpAndSettle();
    expect(find.text('已是最新版本'), findsOneWidget);
  });
}
