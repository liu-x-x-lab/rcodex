import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/diagnostics_info.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/models/update_manifest.dart';
import 'package:remote_vibecoding_mobile/screens/version_upgrade_screen.dart';
import 'package:remote_vibecoding_mobile/services/update_manifest_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

import 'gateway_update_test_api.dart';

const versionNamespace = GatewayNamespace(
  id: 'current',
  name: '当前工作空间',
  config: updateConfig,
);
const releaseNotesUrl = 'https://dl.rcodex.org/rcodex/releases/latest.html';
const upgradeGuideUrl = 'https://example.test/deploy.html';
const versionDocument = RemoteDocumentModel(
  title: '版本说明',
  markdown: '# 版本说明\n\n更新内容。',
  sourceUrl: releaseNotesUrl,
);

class VersionTestApi extends UpdateTestApi {
  GatewayUpdateInfoModel? gatewayInfo;
  Completer<DiagnosticsInfoModel>? diagnosticsGate;
  Object? diagnosticsError;
  Completer<RemoteDocumentModel>? documentGate;
  final documentUrls = <String>[];

  @override
  Future<GatewayUpdateInfoModel> fetchGatewayUpdateInfo(
    AuthConfig config,
  ) async => gatewayInfo ?? await super.fetchGatewayUpdateInfo(config);

  @override
  Future<DiagnosticsInfoModel> fetchDiagnostics(AuthConfig config) async {
    calls.add('version-diagnostics');
    configs.add(config);
    if (diagnosticsError != null) throw diagnosticsError!;
    if (diagnosticsGate != null) return diagnosticsGate!.future;
    return DiagnosticsInfoModel.fromJson({
      'gatewayVersion': value.currentVersion,
      'updateSourceUrl': 'https://example.test/version.json',
      'gatewayUpdate': {
        'latestVersion': '1.5.2',
        'hasUpdate': hasUpdate,
        'upgradeDocUrl': upgradeGuideUrl,
      },
      'agentProviders': {'items': <Object>[]},
    });
  }

  @override
  Future<RemoteDocumentModel> fetchRenderedDocument(
    AuthConfig config, {
    required String url,
  }) async {
    documentUrls.add(url);
    configs.add(config);
    return documentGate == null ? versionDocument : documentGate!.future;
  }
}

class VersionTestManifestApi extends UpdateManifestApi {
  Completer<UpdateManifestModel>? gate;
  Object? error;
  final urls = <String>[];
  int reads = 0;

  @override
  Future<UpdateManifestModel> fetchManifest(String url) async {
    urls.add(url);
    reads++;
    if (error != null) throw error!;
    return gate == null ? UpdateManifestModel.fromJson({}) : gate!.future;
  }

  @override
  Future<AppUpdateStatusModel> buildAppStatus(
    UpdateManifestModel manifest,
  ) async => const AppUpdateStatusModel(
    currentVersion: '1.5.1',
    latestVersion: '1.5.2',
    minSupportedVersion: '1.0.0',
    hasUpdate: true,
    forceUpgrade: false,
    apkUrl: 'https://example.test/latest.apk',
    ipaUrl: 'https://example.test/latest.ipa',
    releaseNotesUrl: releaseNotesUrl,
  );
}

Future<void> mountVersionPage(
  WidgetTester tester,
  VersionTestApi api, {
  VersionTestManifestApi? manifestApi,
  GatewayNamespace namespace = versionNamespace,
  NavigatorObserver? observer,
  GlobalKey? captureKey,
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
        navigatorObservers: [?observer],
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(scale)),
          child: child!,
        ),
        home: VersionUpgradeScreen(
          namespace: namespace,
          gatewayApi: api,
          updateManifestApi: manifestApi ?? VersionTestManifestApi(),
        ),
      ),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 300));
}

Future<void> tapVersionAction(WidgetTester tester, String label) async {
  final target = find.text(label);
  if (target.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      target,
      200,
      scrollable: find.byType(Scrollable).first,
    );
  }
  await tester.ensureVisible(target);
  await tester.pump();
  await tester.tap(target);
  await tester.pump();
}
