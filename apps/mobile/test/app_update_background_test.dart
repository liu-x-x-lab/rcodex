import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/diagnostics_info.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/models/update_manifest.dart';
import 'package:remote_vibecoding_mobile/screens/version_upgrade_screen.dart';
import 'package:remote_vibecoding_mobile/services/apk_update_installer.dart';
import 'package:remote_vibecoding_mobile/services/app_update_service.dart';
import 'package:remote_vibecoding_mobile/services/update_manifest_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/widgets/app_update_dialog.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/version_upgrade_fixture.dart';

class _FakeApkUpdateInstaller extends ApkUpdateInstaller {
  Completer<File>? downloadCompleter;
  ApkDownloadProgress? lastProgress;
  String? lastDownloadUrl;
  String? lastNotifiedApkPath;
  final List<String> installedPaths = <String>[];

  @override
  Future<File> downloadApkFile(
    String url, {
    ApkDownloadProgress? onProgress,
  }) async {
    lastDownloadUrl = url;
    lastProgress = onProgress;
    if (downloadCompleter != null) {
      return downloadCompleter!.future;
    }
    return File('/tmp/rCodex-latest.apk');
  }

  @override
  Future<void> installApkFile(String path) async {
    installedPaths.add(path);
  }

  @override
  Future<void> notifyDownloadProgress({
    required String title,
    required String body,
    int? progressPercent,
  }) async {}

  @override
  Future<void> notifyDownloadComplete({
    required String title,
    required String body,
    String? apkPath,
  }) async {
    lastNotifiedApkPath = apkPath;
  }

  @override
  Future<void> cancelDownloadNotification() async {}
}

class _FixedManifestApi extends UpdateManifestApi {
  _FixedManifestApi(this.status);

  final AppUpdateStatusModel status;

  @override
  Future<UpdateManifestModel> fetchManifest(String url) async {
    return UpdateManifestModel.fromJson({
      'channel': 'stable',
      'publishedAt': '2026-12-08T00:00:00Z',
      'gateway': {'latestVersion': '2.0.2', 'upgradeDocUrl': upgradeGuideUrl},
      'app': {
        'latestVersion': status.latestVersion,
        'apkUrl': status.apkUrl,
        'ipaUrl': status.ipaUrl,
        'releaseNotesUrl': status.releaseNotesUrl,
      },
      'compatibility': {'minAppVersion': status.minSupportedVersion},
    });
  }

  @override
  Future<AppUpdateStatusModel> buildAppStatus(
    UpdateManifestModel manifest,
  ) async {
    return status;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    AppToast.dismiss();
  });

  tearDown(AppToast.dismiss);

  test('语义版本忽略构建号，按预发布顺序比较，非法输入不触发更新', () {
    final compare = UpdateManifestApi.compareAppVersions;
    expect(compare('v2.0.9+612180000', '2.0.9+2'), 0);
    expect(compare('2.0.10', '2.0.9'), greaterThan(0));
    expect(compare('2.0.9-rc.2', '2.0.9-rc.10'), lessThan(0));
    expect(compare('2.0.9-rc.1', '2.0.9'), lessThan(0));
    for (final invalid in ['', '2.x.9', '02.0.9', '2.0.9-rc.01', '2.0.9+']) {
      expect(compare(invalid, '2.0.9'), isNull);
    }
  });

  testWidgets('iOS 即使有 IPA 和强制升级标志也不弹站外更新', (tester) async {
    const available = AppUpdateStatusModel(
      currentVersion: '2.0.1',
      latestVersion: '2.0.3',
      minSupportedVersion: '2.0.2',
      hasUpdate: true,
      forceUpgrade: true,
      apkUrl: '',
      ipaUrl: 'https://example.org/latest.ipa',
      releaseNotesUrl: releaseNotesUrl,
    );
    final service = AppUpdateService(
      gatewayApi: VersionTestApi(),
      updateManifestApi: _FixedManifestApi(available),
      platformOverride: TargetPlatform.iOS,
    );
    final status = await service.checkOnStartup(
      versionNamespace.config,
      namespaceId: versionNamespace.id,
    );
    expect(status?.releaseNotesUrl, releaseNotesUrl);
    expect(service.shouldShowAutoDialog, isFalse);
    await tester.pumpWidget(const MaterialApp(home: Scaffold()));
    unawaited(
      showAppUpdateDialog(
        tester.element(find.byType(Scaffold)),
        service: service,
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
    expect(find.byKey(const ValueKey('app-update-start-button')), findsNothing);
  });

  testWidgets('更新弹窗点击立即更新展示实时进度，转入后台后仍持续下载至待安装', (tester) async {
    final installer = _FakeApkUpdateInstaller()
      ..downloadCompleter = Completer<File>();
    const availableStatus = AppUpdateStatusModel(
      currentVersion: '2.0.1',
      latestVersion: '2.0.3',
      minSupportedVersion: '2.0.0',
      hasUpdate: true,
      forceUpgrade: false,
      apkUrl: 'https://dl.rcodex.org/rcodex/rCodex-latest.apk',
      ipaUrl: '',
      releaseNotesUrl: releaseNotesUrl,
    );
    final service = AppUpdateService(
      gatewayApi: VersionTestApi(),
      updateManifestApi: _FixedManifestApi(availableStatus),
      installer: installer,
      platformOverride: TargetPlatform.android,
    );

    final status = await service.checkOnStartup(
      versionNamespace.config,
      namespaceId: versionNamespace.id,
    );
    expect(status?.hasUpdate, isTrue);
    expect(service.shouldShowAutoDialog, isTrue);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () =>
                  unawaited(showAppUpdateDialog(context, service: service)),
              child: const Text('打开更新弹窗'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开更新弹窗'));
    await tester.pumpAndSettle();
    expect(find.text('发现新版本'), findsOneWidget);
    expect(find.text('2.0.1 -> 2.0.3'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('app-update-start-button')));
    await tester.pump();
    expect(
      find.byKey(const ValueKey('app-update-dialog-progress')),
      findsOneWidget,
    );

    // 推送部分进度，弹窗进度条同步更新
    installer.lastProgress?.call(15 * 1024 * 1024, 30 * 1024 * 1024);
    await tester.pump(const Duration(milliseconds: 200));
    expect(find.textContaining('50%'), findsOneWidget);

    // 点击后台下载，弹窗关闭但下载任务持续保持在 downloading
    await tester.tap(
      find.byKey(const ValueKey('app-update-background-button')),
    );
    await tester.pumpAndSettle();
    expect(find.text('发现新版本'), findsNothing);
    expect(service.isDownloading, isTrue);

    // 后台下载完成 -> 状态转为 readyToInstall
    installer.downloadCompleter!.complete(
      File('/data/cache/updates/rCodex.apk'),
    );
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 3));
    expect(service.isReadyToInstall, isTrue);
    expect(service.downloadedApkPath, '/data/cache/updates/rCodex.apk');
    expect(installer.lastNotifiedApkPath, '/data/cache/updates/rCodex.apk');

    final installed = await service.installDownloadedApk();
    expect(installed, isTrue);
    expect(installer.installedPaths, ['/data/cache/updates/rCodex.apk']);
  });

  testWidgets('跳过版本持久化生效，刷新后不再重复弹出非强更弹窗', (tester) async {
    const availableStatus = AppUpdateStatusModel(
      currentVersion: '2.0.1',
      latestVersion: '2.0.3',
      minSupportedVersion: '2.0.0',
      hasUpdate: true,
      forceUpgrade: false,
      apkUrl: 'https://dl.rcodex.org/rcodex/rCodex-latest.apk',
      ipaUrl: '',
      releaseNotesUrl: releaseNotesUrl,
    );
    final service = AppUpdateService(
      gatewayApi: VersionTestApi(),
      updateManifestApi: _FixedManifestApi(availableStatus),
      installer: _FakeApkUpdateInstaller(),
      platformOverride: TargetPlatform.android,
    );

    await service.checkOnStartup(
      versionNamespace.config,
      namespaceId: versionNamespace.id,
    );
    expect(service.shouldShowAutoDialog, isTrue);
    await service.skipVersion('2.0.3');
    expect(service.shouldShowAutoDialog, isFalse);

    // 新实例读取 SharedPreferences 后同样跳过 2.0.3
    final secondService = AppUpdateService(
      gatewayApi: VersionTestApi(),
      updateManifestApi: _FixedManifestApi(availableStatus),
      installer: _FakeApkUpdateInstaller(),
      platformOverride: TargetPlatform.android,
    );
    await secondService.checkOnStartup(
      versionNamespace.config,
      namespaceId: versionNamespace.id,
    );
    expect(secondService.shouldShowAutoDialog, isFalse);
  });

  testWidgets('版本升级页已有缓存时直接展示版本信息，消除首屏整块 Loading 闪烁与多重转圈', (tester) async {
    final api = VersionTestApi();
    final manifest = VersionTestManifestApi()
      ..gate = Completer<UpdateManifestModel>();
    const cachedApp = AppUpdateStatusModel(
      currentVersion: '2.0.1',
      latestVersion: '2.0.2',
      minSupportedVersion: '2.0.0',
      hasUpdate: true,
      forceUpgrade: false,
      apkUrl: 'https://dl.rcodex.org/rcodex/rCodex-latest.apk',
      ipaUrl: '',
      releaseNotesUrl: releaseNotesUrl,
    );
    final service = AppUpdateService(
      gatewayApi: api,
      installer: _FakeApkUpdateInstaller(),
      platformOverride: TargetPlatform.android,
    );
    const cachedNamespace = GatewayNamespace(
      id: 'current',
      name: '当前工作空间',
      config: AuthConfig(
        baseUrl: 'https://gateway.example.test',
        username: 'tester',
        token: 'tok',
      ),
    );
    service.saveOverviewSnapshot(
      namespaceId: cachedNamespace.id,
      config: cachedNamespace.config,
      diagnostics: DiagnosticsInfoModel.fromJson({
        'gatewayVersion': '2.0.1',
        'updateSourceUrl': 'https://example.test/version.json',
        'agentProviders': {'items': <Object>[]},
      }),
      appStatus: cachedApp,
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: VersionUpgradeScreen(
          namespace: cachedNamespace,
          updateManifestApi: manifest,
          gatewayApi: api,
          appUpdateService: service,
        ),
      ),
    );
    await tester.pump();

    expect(api.calls, isEmpty);
    expect(manifest.urls, ['https://example.test/version.json']);
    expect(find.text('发现 v2.0.2'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    manifest.gate!.completeError(Exception('offline'));
    manifest.gate = null;
    await tester.pumpAndSettle();
    expect(manifest.urls.last, 'https://dl.rcodex.org/rcodex/version.json');
    expect(find.byType(CircularProgressIndicator), findsNothing);
  });
}
