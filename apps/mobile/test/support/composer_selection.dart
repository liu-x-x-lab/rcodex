import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

Future<void> verifyComposerSelection(
  WidgetTester tester,
  Finder field, {
  bool copyOnly = false,
}) async {
  var clipboard = '原始剪贴板';
  final messenger = tester.binding.defaultBinaryMessenger;
  messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
    switch (call.method) {
      case 'Clipboard.hasStrings':
        return {'value': clipboard.isNotEmpty};
      case 'Clipboard.getData':
        return {'text': clipboard};
      case 'Clipboard.setData':
        clipboard = (call.arguments as Map)['text'] as String;
    }
    return null;
  });
  addTearDown(
    () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
  );
  const text = '选择 中文 测试\n复制 第二行';
  await tester.enterText(field, text);
  await tester.pumpAndSettle();
  final editable = find.descendant(
    of: field,
    matching: find.byType(EditableText),
  );
  final widget = tester.widget<EditableText>(editable);
  final controller = widget.controller;
  final focus = widget.focusNode;
  final render = tester.state<EditableTextState>(editable).renderEditable;
  Offset point(int i) => render.localToGlobal(
    render.getLocalRectForCaret(TextPosition(offset: i)).center,
  );
  void log(String event) => debugPrint(
    '$event focus=${focus.hasFocus} selection=${controller.selection}',
  );
  final labels = MaterialLocalizations.of(tester.element(field));
  await tester.longPressAt(point(3) + const Offset(3, 0));
  await tester.pumpAndSettle();
  log('长按');
  expect(controller.selection.isCollapsed, isFalse);
  if (!copyOnly) {
    final endpoint = render
        .getEndpointsForSelection(controller.selection)
        .last
        .point;
    final handle = render.localToGlobal(endpoint) + const Offset(1, 1);
    final gesture = await tester.startGesture(handle);
    await tester.pump();
    log('按下选区手柄');
    await gesture.moveBy(const Offset(25, 0));
    await tester.pump();
    await gesture.moveTo(
      Offset(point(14).dx, handle.dy + render.preferredLineHeight * 1.3),
    );
    await tester.pump();
    await gesture.up();
    await tester.pumpAndSettle();
    log('拖动选区手柄');
    expect(focus.hasFocus, isTrue);
    expect(controller.selection.end, greaterThan(text.indexOf('\n')));
  }
  final selected = controller.selection.textInside(text);
  final copy = find.text(labels.copyButtonLabel);
  expect(copy, findsOneWidget);
  final tap = await tester.startGesture(tester.getCenter(copy));
  await tester.pump();
  log('按下复制');
  await tap.up();
  await tester.pumpAndSettle();
  log('松开复制');
  expect(focus.hasFocus, isTrue);
  expect(clipboard, selected);
  if (copyOnly) return;
  // 已聚焦的正文点击必须保留原生落点，不能被胶囊的留白点击重置到末尾。
  await tester.tapAt(point(2));
  await tester.pumpAndSettle();
  expect(controller.selection.baseOffset, 2);
  final cursor = await tester.startGesture(
    render.localToGlobal(
          render.getEndpointsForSelection(controller.selection).first.point,
        ) +
        const Offset(0, 8),
  );
  await cursor.moveBy(const Offset(30, 0));
  await tester.pump();
  await cursor.moveTo(point(7) + const Offset(0, 16));
  await tester.pump();
  await cursor.up();
  await tester.pumpAndSettle();
  log('光标拖动');
  expect(controller.selection.isCollapsed, isTrue);
  expect(controller.selection.baseOffset, greaterThan(2));
  await tester.longPressAt(point(3) + const Offset(3, 0));
  await tester.pumpAndSettle();
  // 窄屏下系统工具栏会将“全选”放入更多菜单。
  if (find.text(labels.selectAllButtonLabel).evaluate().isEmpty) {
    await tester.tap(find.byTooltip(labels.moreButtonTooltip));
    await tester.pumpAndSettle();
  }
  await tester.tap(find.text(labels.selectAllButtonLabel));
  await tester.pumpAndSettle();
  expect(controller.selection.textInside(controller.text), text);
  await tester.tap(find.text(labels.cutButtonLabel));
  await tester.pumpAndSettle();
  expect(controller.text, isEmpty);
  expect(clipboard, text);
  await tester.longPressAt(point(0));
  await tester.pumpAndSettle();
  await tester.tap(find.text(labels.pasteButtonLabel));
  await tester.pumpAndSettle();
  expect(controller.text, text);
  expect(focus.hasFocus, isTrue);
  messenger.setMockMethodCallHandler(SystemChannels.platform, null);
}
