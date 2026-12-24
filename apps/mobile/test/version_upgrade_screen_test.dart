import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/version_upgrade_panels.dart';

void main() {
  testWidgets('version actions use primary download and document rows', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: VersionActionPanel(
            onDownloadPackage: () {},
            onOpenReleaseNotes: () {},
            onOpenGatewayUpgrade: () {},
          ),
        ),
      ),
    );

    expect(find.widgetWithText(FilledButton, '下载更新'), findsOneWidget);
    expect(find.widgetWithText(OutlinedButton, '更新说明'), findsNothing);
    expect(find.widgetWithText(OutlinedButton, '服务端升级指引'), findsNothing);
    expect(find.text('更新说明'), findsOneWidget);
    expect(find.text('服务端升级指引'), findsOneWidget);
    expect(find.text('查看本次 App 版本变化'), findsNothing);
    expect(find.text('查看服务端部署和回滚说明'), findsNothing);
  });

  testWidgets('version actions show unavailable state without apk url', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: VersionActionPanel(
            onDownloadPackage: null,
            onOpenReleaseNotes: () {},
            onOpenGatewayUpgrade: () {},
          ),
        ),
      ),
    );

    expect(find.widgetWithText(FilledButton, '下载更新'), findsNothing);
    expect(find.text('暂无可下载 安装包'), findsOneWidget);
    expect(find.text('更新说明'), findsOneWidget);
    expect(find.text('服务端升级指引'), findsOneWidget);
  });

  testWidgets('version actions hide download when app is already latest', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: VersionActionPanel(
            unavailableText: '当前已是最新版本',
            onDownloadPackage: null,
            onOpenReleaseNotes: () {},
            onOpenGatewayUpgrade: () {},
          ),
        ),
      ),
    );

    expect(find.widgetWithText(FilledButton, '下载更新'), findsNothing);
    expect(find.text('当前已是最新版本'), findsOneWidget);
    expect(find.text('暂无可下载 安装包'), findsNothing);
  });

  testWidgets('iOS shows release notes without external downloads', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: VersionActionPanel(
            packageLabel: 'IPA',
            showPackage: false,
            onDownloadPackage: () {},
            onOpenReleaseNotes: () {},
            onOpenGatewayUpgrade: () {},
          ),
        ),
      ),
    );

    expect(find.widgetWithText(FilledButton, '下载 IPA'), findsNothing);
    expect(find.widgetWithText(FilledButton, '下载更新'), findsNothing);
    expect(find.text("更新说明"), findsOneWidget);
  });

  testWidgets('version actions show apk download progress', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: VersionActionPanel(
            isPackageDownloading: true,
            packageDownloadProgress: 0.42,
            onDownloadPackage: () {},
            onOpenReleaseNotes: () {},
            onOpenGatewayUpgrade: () {},
          ),
        ),
      ),
    );

    final button = tester.widget<FilledButton>(
      find.widgetWithText(FilledButton, '正在下载 安装包 42%'),
    );
    expect(button.onPressed, isNull);
    expect(find.byType(LinearProgressIndicator), findsOneWidget);
  });

  testWidgets('version actions show IPA unavailable state', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: VersionActionPanel(
            packageLabel: 'IPA',
            onDownloadPackage: null,
            onOpenReleaseNotes: () {},
            onOpenGatewayUpgrade: () {},
          ),
        ),
      ),
    );

    expect(find.text('暂无可下载 IPA'), findsOneWidget);
    expect(find.text('暂无可下载 安装包'), findsNothing);
  });
}
