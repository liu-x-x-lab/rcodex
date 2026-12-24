import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  testWidgets(
    'Windows 对齐 Console 字体，macOS 保留原字体栈',
    (tester) async {
      final windows = defaultTargetPlatform == TargetPlatform.windows;
      final fallback = windows
          ? ['Microsoft YaHei', 'Microsoft YaHei UI', 'Noto Sans CJK SC']
          : [
              'PingFang SC',
              'Hiragino Sans GB',
              'Microsoft YaHei UI',
              'Microsoft YaHei',
              'Noto Sans CJK SC',
            ];
      for (final brightness in Brightness.values) {
        final theme = rcodexDesktopTheme(brightness);
        for (final style in [
          theme.textTheme.bodyMedium!,
          theme.textTheme.titleLarge!,
        ]) {
          expect(style.fontFamily, 'packages/rcodex_ui_kit/Geist');
          expect(style.fontFamilyFallback, fallback);
        }
      }
      expect(
        DesktopType.code.fontFamily,
        windows ? 'Consolas' : 'packages/rcodex_ui_kit/JetBrains Mono',
      );
      expect(
        DesktopType.code.fontFamilyFallback,
        windows
            ? ['Liberation Mono', 'Courier New', ...fallback]
            : [
                'SF Mono',
                'Menlo',
                'Consolas',
                'PingFang SC',
                'Microsoft YaHei UI',
              ],
      );
    },
    variant: TargetPlatformVariant(const {
      TargetPlatform.windows,
      TargetPlatform.macOS,
    }),
  );

  test('tokens expose stable light and dark semantic palettes', () {
    const light = RcodexDesktopTokens(brightness: Brightness.light);
    const dark = RcodexDesktopTokens(brightness: Brightness.dark);

    expect(light.canvas, const Color(0xFFFAFAF9));
    expect(dark.canvas, const Color(0xFF0A0C0E));
    expect(light.semantic(DesktopTone.success).base, const Color(0xFF1F7A4D));
    expect(
      dark.semantic(DesktopTone.danger).foreground,
      const Color(0xFFFFB3B3),
    );
    expect(
      const RcodexDesktopTokens(
        brightness: Brightness.dark,
        accent: DesktopAccent.blue,
      ).primary,
      const Color(0xFF5398FF),
    );
  });

  testWidgets('theme and controls keep compact desktop interaction defaults', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: const Row(
          children: [
            DesktopButton(onPressed: _noop, child: Text('执行')),
            DesktopBadge('正常', tone: DesktopTone.success),
            DesktopIcon(DesktopGlyph.server),
          ],
        ),
      ),
    );

    expect(find.text('执行'), findsOneWidget);
    expect(find.text('正常'), findsOneWidget);
    expect(find.byType(DesktopIcon), findsOneWidget);
    expect(
      Theme.of(tester.element(find.text('执行'))).splashFactory,
      NoSplash.splashFactory,
    );
    expect(
      Theme.of(tester.element(find.text('执行'))).visualDensity,
      VisualDensity.compact,
    );
  });

  testWidgets('shared desktop components render bounded content', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.light),
        home: SingleChildScrollView(
          child: Column(
            children: [
              const DesktopTabBar(
                tabs: [DesktopSessionTab(id: 'one', title: '会话一')],
                activeId: 'one',
                onSelect: _noopString,
              ),
              const DesktopTrendChart(
                points: [
                  DesktopChartPoint(label: '一', value: 1),
                  DesktopChartPoint(label: '二', value: 3),
                ],
              ),
              const DesktopCodeBlock(code: 'print("ok");'),
              const DesktopDiffBlock(diff: '- old\n+ new'),
              SizedBox(
                height: 360,
                child: DesktopFormDrawer(
                  title: '编辑',
                  child: const Text('内容'),
                  actions: [DesktopButton(onPressed: _noop, child: Text('保存'))],
                ),
              ),
              const DesktopCard(child: Text('扁平卡片')),
              DesktopSegmentedControl<String>(
                value: 'a',
                onChanged: _noopString,
                options: const [
                  (value: 'a', label: '分段一', icon: null),
                  (value: 'b', label: '分段二', icon: null),
                ],
              ),
              const DesktopSwitch(value: true, onChanged: _noopBool),
              const DesktopSpinner(),
            ],
          ),
        ),
      ),
    );
    expect(find.text('会话一'), findsOneWidget);
    expect(find.text('编辑'), findsOneWidget);
    expect(find.text('内容'), findsOneWidget);
    expect(find.text('扁平卡片'), findsOneWidget);
    expect(find.text('分段一'), findsOneWidget);
    expect(find.byType(DesktopSwitch), findsOneWidget);
    expect(find.byType(CustomPaint), findsWidgets);
  });

  testWidgets('DesktopPopover anchors bottom-left to bottom-right of bottom trigger', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    await tester.pumpWidget(
      MaterialApp(
        theme: rcodexDesktopTheme(Brightness.dark),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomLeft,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: DesktopPopover(
                width: 288,
                triggerBuilder: (context, toggle, open) => SizedBox(
                  width: 160,
                  height: 30,
                  child: DesktopButton(
                    onPressed: toggle,
                    child: const Text('外观偏好'),
                  ),
                ),
                contentBuilder: (context, close) => const SizedBox(
                  height: 180,
                  child: Center(child: Text('弹窗内容')),
                ),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('外观偏好'));
    await tester.pump();

    final triggerRect = tester.getRect(find.text('外观偏好').hitTestable());
    final popoverFinder = find.ancestor(
      of: find.text('弹窗内容'),
      matching: find.byType(Container),
    );
    final popoverRect = tester.getRect(popoverFinder.first);

    expect(popoverRect.bottom, closeTo(784, 12));
    expect(popoverRect.top, greaterThan(400));
    expect(popoverRect.left, greaterThanOrEqualTo(triggerRect.right));
  });
}

void _noop() {}
void _noopString(String value) {}
void _noopBool(bool value) {}
