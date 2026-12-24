import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  for (final brightness in Brightness.values) {
    testWidgets('抽屉外壳与底栏分层，640 以下强制满宽 $brightness', (tester) async {
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(brightness, accent: DesktopAccent.graphite),
          home: Scaffold(
            body: DesktopSheetShell(
              width: 400,
              header: const Text('标题'),
              body: const Text('正文'),
              footer: const Text('底部'),
              onClose: () {},
            ),
          ),
        ),
      );
      final shell = find.byType(DesktopSheetShell);
      final tokens = RcodexDesktopTokens.of(tester.element(shell));
      final material = tester.widget<Material>(
        find
            .ancestor(of: find.text('标题'), matching: find.byType(Material))
            .first,
      );
      expect(
        material.color,
        brightness == Brightness.dark ? const Color(0xff2a2d32) : Colors.white,
      );
      final footer = tester.widget<Container>(
        find
            .ancestor(of: find.text('底部'), matching: find.byType(Container))
            .first,
      );
      expect(
        (footer.decoration as BoxDecoration).color,
        tokens.canvas.withValues(alpha: .8),
      );
      for (final width in [600.0, 639.0, 640.0, 1440.0]) {
        tester.view.physicalSize = Size(width, 700);
        await tester.pumpAndSettle();
        expect(tester.getSize(shell).width, width < 640 ? width : 400);
      }
    });
  }

  testWidgets('全窗遮罩、Esc 与关闭按钮共享关闭请求，拒绝后保留正文', (tester) async {
    var requests = 0;
    void close() => requests++;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 100,
            child: DesktopSheetOverlay(
              onClose: close,
              child: DesktopSheetShell(
                width: 400,
                onClose: close,
                header: const Text('标题'),
                body: const Text('正文'),
                footer: const Text('底部'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      tester.getSize(find.byType(DesktopSheetShell)),
      const Size(400, 600),
    );
    await tester.tapAt(const Offset(20, 100));
    await tester.pump();
    expect(requests, 1);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    expect(requests, 2);
    await tester.tap(find.byTooltip('关闭'));
    expect(requests, 3);
    expect(find.text('正文'), findsOneWidget);
  });
}
