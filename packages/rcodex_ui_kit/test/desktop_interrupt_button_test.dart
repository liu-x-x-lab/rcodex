import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  for (final brightness in Brightness.values) {
    testWidgets('输入框 $brightness 默认边线、聚焦与拖拽优先级', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(brightness),
          home: const Scaffold(
            body: Column(
              children: [
                DesktopComposerShell(child: Text('默认')),
                DesktopComposerShell(focused: true, child: Text('聚焦')),
                DesktopComposerShell(
                  focused: true,
                  dragging: true,
                  child: Text('拖拽'),
                ),
              ],
            ),
          ),
        ),
      );
      final tokens = RcodexDesktopTokens.of(tester.element(find.text('默认')));
      Color border(String label) {
        final container = tester.widget<AnimatedContainer>(
          find
              .ancestor(
                of: find.text(label),
                matching: find.byType(AnimatedContainer),
              )
              .first,
        );
        return ((container.decoration! as BoxDecoration).border! as Border)
            .top
            .color;
      }

      expect(
        border('默认'),
        tokens.dark
            ? tokens.textPrimary.withValues(alpha: 0.22)
            : tokens.border.withValues(alpha: tokens.border.a * 0.90),
      );
      expect(border('聚焦'), tokens.textPrimary.withValues(alpha: 0.30));
      expect(border('拖拽'), tokens.primary.withValues(alpha: 0.60));
    });

    testWidgets('打断草稿按钮 $brightness 默认中性底，悬停浅红，方块和文字间距 4px', (tester) async {
      const key = ValueKey('interrupt');
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(brightness),
          home: Scaffold(
            body: DesktopComposerActionCluster(
              busy: true,
              hasDraft: true,
              sending: false,
              canSend: true,
              interruptButtonKey: key,
              interruptLabel: '打断并新开',
              onInterruptAndSend: () {},
            ),
          ),
        ),
      );
      final button = find.byKey(key);
      final tokens = RcodexDesktopTokens.of(tester.element(button));
      final ink = tester.widget<Ink>(
        find.descendant(of: button, matching: find.byType(Ink)),
      );
      final icon = find.descendant(
        of: button,
        matching: find.byType(DesktopIcon),
      );
      expect(
        (ink.decoration! as BoxDecoration).color,
        tokens.dark ? tokens.muted.withValues(alpha: 0.30) : tokens.canvas,
      );
      expect(
        tester.widget<InkWell>(button).hoverColor,
        tokens.semantic(DesktopTone.danger).base.withValues(alpha: 0.10),
      );
      expect(tester.getSize(button).height, 28);
      expect(tester.widget<DesktopIcon>(icon).glyph, DesktopGlyph.squareFilled);
      expect(
        tester.getTopLeft(find.text('打断并新开')).dx - tester.getTopRight(icon).dx,
        4,
      );
    });
  }
}
