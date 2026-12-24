import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/screens/document_viewer_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';

import 'support/version_upgrade_fixture.dart';

void main() {
  tearDown(AppToast.dismiss);
  testWidgets('复制环境串仅包含版本及设备字段，不包含连接凭据', (tester) async {
    PackageInfo.setMockInitialValues(
      appName: 'rCodex',
      packageName: 'test',
      version: '1.5.1',
      buildNumber: '612211234',
      buildSignature: '',
    );
    String? copied;
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        copied = (call.arguments as Map<Object?, Object?>)['text'] as String;
      }
      return null;
    });
    addTearDown(
      () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
    );
    await mountVersionPage(tester, VersionTestApi());
    await tester.tap(find.text('v1.5.1 (612211234)'));
    await tester.pump();
    expect(copied, 'rCodex v1.5.1 (Build 612211234)');
    AppToast.dismiss();
    await tester.pumpAndSettle();
  });

  testWidgets('同一帧排队的两个说明回调也只发送一次请求', (tester) async {
    final api = VersionTestApi()
      ..documentGate = Completer<RemoteDocumentModel>();
    await mountVersionPage(tester, api);
    await tester.scrollUntilVisible(
      find.text('更新日志'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    final notes = tester.widget<SettingsActionRow>(
      find.widgetWithText(SettingsActionRow, '更新日志'),
    );
    notes.onTap!();
    notes.onTap!();
    notes.onTap!();
    api.documentGate!.complete(versionDocument);
    await tester.pumpAndSettle();
    expect(api.documentUrls, [releaseNotesUrl]);
    expect(
      find.byType(DocumentViewerScreen, skipOffstage: false),
      findsOneWidget,
    );
    notes.onTap!();
    await tester.pump();
    expect(api.documentUrls, hasLength(1));
  });

  for (final labels in [
    ['更新日志', '更新日志', '更新日志'],
    ['更新日志', '更新日志'],
  ]) {
    testWidgets('慢网络下说明入口 ${labels.join('/')} 只打开一页', (tester) async {
      final api = VersionTestApi()
        ..documentGate = Completer<RemoteDocumentModel>();
      final observer = _RouteObserver();
      await mountVersionPage(tester, api, observer: observer);
      for (final label in labels) {
        await tapVersionAction(tester, label);
      }
      api.documentGate!.complete(versionDocument);
      await tester.pumpAndSettle();
      expect(
        find.byType(DocumentViewerScreen, skipOffstage: false),
        findsOneWidget,
      );
      expect(api.documentUrls, hasLength(1));
      expect(observer.depth, 2);

      await tester.pageBack();
      await tester.pumpAndSettle();
      await tapVersionAction(tester, '更新日志');
      await tester.pumpAndSettle();
      expect(api.documentUrls, hasLength(2));
      expect(api.documentUrls.last, releaseNotesUrl);
      expect(observer.depth, 2);
      expect(
        find.byType(DocumentViewerScreen, skipOffstage: false),
        findsOneWidget,
      );
    });
  }

  testWidgets('说明请求失败后入口都可以重新打开', (tester) async {
    final api = VersionTestApi()
      ..documentGate = Completer<RemoteDocumentModel>();
    await mountVersionPage(tester, api);
    await tapVersionAction(tester, '更新日志');
    api.documentGate!.completeError(Exception('暂时无法加载说明'));
    await tester.pumpAndSettle();
    expect(find.byType(DocumentViewerScreen), findsNothing);
    AppToast.dismiss();
    await tester.pumpAndSettle();
    api.documentGate = null;
    await tapVersionAction(tester, '更新日志');
    await tester.pumpAndSettle();
    expect(api.documentUrls, [releaseNotesUrl, releaseNotesUrl]);
    expect(find.byType(DocumentViewerScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('离开版本页后返回的说明不会再打开页面', (tester) async {
    final api = VersionTestApi()
      ..documentGate = Completer<RemoteDocumentModel>();
    await mountVersionPage(tester, api);
    await tapVersionAction(tester, '更新日志');
    await tester.pumpWidget(const MaterialApp(home: Text('其他页面')));
    api.documentGate!.complete(versionDocument);
    await tester.pumpAndSettle();
    expect(find.byType(DocumentViewerScreen), findsNothing);
    expect(find.text('其他页面'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

class _RouteObserver extends NavigatorObserver {
  int depth = 0;

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) => depth++;

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) => depth--;
}
