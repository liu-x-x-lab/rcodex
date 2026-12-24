import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/app_cache_usage.dart';
import 'package:remote_vibecoding_mobile/screens/cache_management_screen.dart';
import 'package:remote_vibecoding_mobile/services/app_cache_management_service.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';

void main() {
  tearDown(AppToast.dismiss);

  testWidgets('展示缓存分类并确认清理当前空间', (tester) async {
    final cache = _FakeCacheManagement();
    await tester.pumpWidget(
      MaterialApp(
        home: CacheManagementScreen(
          namespaceId: 'space-a',
          cacheManagement: cache,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('存储与缓存'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('cache-overview-section')),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('cache-current-section')), findsNothing);
    expect(find.byKey(const ValueKey('cache-all-section')), findsOneWidget);
    expect(find.text('会话历史'), findsNothing);
    expect(find.text('生成图片'), findsOneWidget);
    expect(find.text('附件缓存'), findsOneWidget);
    expect(find.text('3 个文件'), findsOneWidget);
    expect(find.text('321 B'), findsOneWidget);
    expect(find.text('2 个会话 · 120 条记录'), findsNothing);
    expect(find.text('6 个文件'), findsOneWidget);

    final clearCurrentButton = find.byKey(
      const ValueKey('cache-clear-current-action'),
    );
    await tester.scrollUntilVisible(
      clearCurrentButton,
      180,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.byKey(const ValueKey('cache-cleanup-section')), findsOneWidget);
    await tester.pumpAndSettle();
    await tester.tap(clearCurrentButton);
    await tester.pumpAndSettle();
    expect(find.textContaining('不会删除服务端会话'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, '清理'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(cache.clearedNamespaces, ['space-a']);
    expect(find.text('缓存已清理'), findsOneWidget);
    AppToast.dismiss();
    await tester.pump();
  });

  testWidgets('窄屏下缓存分组保持完整且无布局溢出', (tester) async {
    tester.view.physicalSize = const Size(320, 720);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      MaterialApp(
        home: CacheManagementScreen(
          namespaceId: 'space-a',
          cacheManagement: _FakeCacheManagement(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('cache-overview-section')),
      findsOneWidget,
    );
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('cache-clear-current-action')),
      180,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('cache-cleanup-section')), findsOneWidget);
    expect(
      find.byKey(const ValueKey('cache-clear-current-action')).hitTestable(),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
  });
}

class _FakeCacheManagement implements AppCacheManagement {
  final List<String> clearedNamespaces = [];
  bool cleared = false;

  @override
  Future<AppCacheUsage> loadUsage({required String namespaceId}) async {
    return AppCacheUsage(
      attachmentBytes: cleared ? 0 : 321,
      attachmentFileCount: cleared ? 0 : 3,
      imageBytes: cleared ? 0 : 3 * 1024 * 1024,
      imageFileCount: cleared ? 0 : 6,
      currentNamespaceImageBytes: cleared ? 0 : 512 * 1024,
      currentNamespaceImageFileCount: cleared ? 0 : 2,
      lastClearedAt: cleared ? DateTime.utc(2026, 7, 28, 8, 30) : null,
    );
  }

  @override
  Future<void> clearNamespace(String namespaceId) async {
    clearedNamespaces.add(namespaceId);
    cleared = true;
  }

  @override
  Future<void> clearAll() async {
    cleared = true;
  }
}
