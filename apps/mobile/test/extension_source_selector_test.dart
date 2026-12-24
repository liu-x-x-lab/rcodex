import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/extension_center.dart';
import 'package:remote_vibecoding_mobile/theme/app_settings_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/codex_extension_center/extension_source_selector.dart';

import 'support/settings_review.dart';

const _longName = 'OpenAI Compatible 工作团队的主要 Provider（上海开发环境）';
const _englishName = 'Production OpenAI Compatible Provider for Engineering';
final _anchor = find.byKey(const ValueKey('extension-source-selector'));
final _menu = find.byKey(const ValueKey('extension-source-menu'));

Finder _option(String id) =>
    find.byKey(ValueKey('extension-source-option-codex:$id'));

void main() {
  setUpAll(loadSettingsReviewFonts);

  for (final name in ['我的 Provider', _longName]) {
    testWidgets('320dp 双倍字号完整显示来源 $name', (tester) async {
      await _pump(tester, sources: [_source('first', name)]);
      _expectCompleteText(tester, find.text(name));
      expect(tester.takeException(), isNull);
    });
  }

  final themes = {
    'light': AppThemeFactory.professionalLight(),
    'warmPaper': AppThemeFactory.warmPaper(),
    'dark': AppThemeFactory.developerDark(),
  };
  for (final entry in themes.entries) {
    for (final width in [320.0, 390.0]) {
      testWidgets('${entry.key} ${width.toInt()}dp 收起和展开都完整显示中英文名称', (
        tester,
      ) async {
        final harness = await _pump(
          tester,
          sources: [
            _source('first', _longName),
            _source('second', _englishName),
          ],
          theme: entry.value,
          size: Size(width, 844),
          scale: width == 320 ? 2 : 1,
        );
        final prefix = 'extension-source-${entry.key}-${width.toInt()}';
        _expectCompleteText(tester, find.text(_longName));
        await captureSettingsReview(
          tester,
          harness.repaintKey,
          '$prefix-closed',
        );
        final anchorRect = tester.getRect(_anchor);
        expect(
          tester.getRect(find.text(_longName)).bottom,
          lessThan(anchorRect.bottom - 16),
        );
        await tester.tap(_anchor);
        await tester.pumpAndSettle();
        expect(tester.getRect(_menu).top, closeTo(anchorRect.bottom + 6, 0.1));
        expect(tester.getRect(_menu).width, closeTo(anchorRect.width, 0.1));
        _expectCompleteText(
          tester,
          find.descendant(of: _menu, matching: find.text(_longName)),
        );
        final semantics = tester.ensureSemantics();
        await tester.pump();
        try {
          expect(
            tester.getSemantics(_option('first')).flagsCollection.isSelected,
            ui.Tristate.isTrue,
          );
        } finally {
          semantics.dispose();
        }
        await captureSettingsReview(tester, harness.repaintKey, '$prefix-open');
        await tester.scrollUntilVisible(
          _option('second'),
          100,
          scrollable: find.descendant(
            of: _menu,
            matching: find.byType(Scrollable),
          ),
        );
        await tester.pumpAndSettle();
        _expectCompleteText(
          tester,
          find.descendant(of: _menu, matching: find.text(_englishName)),
        );
        await tester.fling(
          find.byKey(const ValueKey('extension-source-menu-list')),
          const Offset(0, -500),
          1000,
        );
        await tester.pumpAndSettle();
        expect(
          tester
              .getRect(
                find.descendant(of: _menu, matching: find.text(_englishName)),
              )
              .bottom,
          lessThan(tester.getRect(_menu).bottom),
        );
        await tester.tapAt(
          tester
              .getRect(_option('second'))
              .intersect(tester.getRect(_menu))
              .center,
        );
        await tester.pumpAndSettle();
        expect(_menu, findsNothing);
        expect(harness.selections, ['codex:second']);
        _expectCompleteText(tester, find.text(_englishName));
        expect(tester.takeException(), isNull);
      });
    }
  }

  testWidgets('选当前来源、点外部及返回只关闭菜单，快速双击不弹出页面', (tester) async {
    final harness = await _pump(
      tester,
      sources: [_source('first', '当前来源'), _source('second', '其他来源')],
      scale: 1,
    );
    await tester.tap(_anchor);
    await tester.pumpAndSettle();
    await tester.tap(_option('first'));
    await tester.pumpAndSettle();
    expect(harness.selections, isEmpty);

    await tester.tap(_anchor);
    await tester.pumpAndSettle();
    await tester.tapAt(const Offset(310, 800));
    await tester.pumpAndSettle();
    expect(_menu, findsNothing);
    expect(harness.selections, isEmpty);

    await tester.tap(_anchor);
    await tester.pumpAndSettle();
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(_menu, findsNothing);
    expect(harness.selections, isEmpty);

    await tester.tap(_anchor);
    await tester.pumpAndSettle();
    final point = tester.getCenter(_option('second'));
    await tester.tapAt(point);
    await tester.tapAt(point);
    await tester.pumpAndSettle();
    expect(harness.selections, ['codex:second']);
    expect(_anchor, findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('刷新更新名称和选中值，菜单不回传期间删除的来源', (tester) async {
    final harness = await _pump(
      tester,
      sources: [_source('first', '来源一'), _source('second', '来源二')],
      scale: 1,
    );
    harness.replace([
      _source('first', '改名后的来源一'),
      _source('second', '来源二'),
    ], 'codex:second');
    await tester.pumpAndSettle();
    expect(find.text('来源二'), findsOneWidget);
    await tester.tap(_anchor);
    await tester.pumpAndSettle();
    harness.replace([_source('second', '来源二')], 'codex:second');
    await tester.pump();
    await tester.tap(_option('first'));
    await tester.pumpAndSettle();
    expect(harness.selections, isEmpty);
    expect(find.text('来源二'), findsOneWidget);
    expect(_menu, findsNothing);
  });

  testWidgets('200 个来源只构建附近选项，滚动后能选择末项', (tester) async {
    final harness = await _pump(
      tester,
      sources: List.generate(
        200,
        (index) => _source('$index', 'Provider $index'),
      ),
      size: const Size(390, 844),
      scale: 1,
    );
    expect(find.byType(Text).evaluate().length, 3);
    await tester.tap(_anchor);
    await tester.pumpAndSettle();
    final built = find
        .descendant(of: _menu, matching: find.byType(InkWell))
        .evaluate()
        .length;
    expect(built, lessThan(20));
    expect(tester.getRect(_menu).height, lessThanOrEqualTo(360));
    await tester.scrollUntilVisible(
      _option('199'),
      300,
      maxScrolls: 100,
      scrollable: find.descendant(of: _menu, matching: find.byType(Scrollable)),
    );
    await tester.tap(_option('199'));
    await tester.pumpAndSettle();
    expect(harness.selections, ['codex:199']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('320dp 短屏双倍字号与键盘下菜单可滚动，避开系统安全区', (tester) async {
    final harness = await _pump(
      tester,
      sources: [_source('first', '我的 Provider'), _source('second', _longName)],
      size: const Size(320, 640),
      keyboard: 280,
    );
    await tester.tap(_anchor);
    await tester.pumpAndSettle();
    final rect = tester.getRect(_menu);
    expect(rect.left, greaterThanOrEqualTo(20));
    expect(rect.right, lessThanOrEqualTo(300));
    expect(rect.top, greaterThanOrEqualTo(36));
    expect(rect.bottom, lessThanOrEqualTo(348));
    await tester.scrollUntilVisible(
      _option('second'),
      80,
      scrollable: find.descendant(of: _menu, matching: find.byType(Scrollable)),
    );
    // 单个长名称可高于剩余空间，文字仍完整布局并可滚动读到末尾。
    _expectCompleteText(
      tester,
      find.descendant(of: _menu, matching: find.text(_longName)),
    );
    await tester.fling(
      find.byKey(const ValueKey('extension-source-menu-list')),
      const Offset(0, -500),
      1000,
    );
    await tester.pumpAndSettle();
    await captureSettingsReview(
      tester,
      harness.repaintKey,
      'extension-source-keyboard',
    );
    await tester.tapAt(Offset(rect.center.dx, rect.bottom - 24));
    await tester.pumpAndSettle();
    expect(harness.selections, ['codex:second']);
    expect(tester.takeException(), isNull);
  });
}

// 检查实际排版高度，不能只用 find.text 存在来判断文字没有被裁掉。
void _expectCompleteText(WidgetTester tester, Finder finder) {
  final paragraph = tester.renderObject<RenderParagraph>(finder);
  final painter = TextPainter(
    text: paragraph.text,
    textDirection: paragraph.textDirection,
    textScaler: paragraph.textScaler,
    strutStyle: paragraph.strutStyle,
    textWidthBasis: paragraph.textWidthBasis,
    textHeightBehavior: paragraph.textHeightBehavior,
  )..layout(maxWidth: paragraph.size.width);
  expect(paragraph.didExceedMaxLines, isFalse);
  expect(
    paragraph.size.height,
    greaterThanOrEqualTo(painter.height - 0.1),
    reason:
        '来源名称需要完整容纳 ${painter.height}dp 的文字，实际只有 ${paragraph.size.height}dp',
  );
  painter.dispose();
}

ExtensionSourceModel _source(String id, String name) => ExtensionSourceModel(
  sourceId: 'codex:$id',
  providerId: id,
  runtime: ExtensionRuntimeType.codex,
  displayName: name,
  enabled: true,
  availability: ExtensionSourceAvailability.available,
  categories: const [],
);

class _Harness extends ChangeNotifier {
  _Harness(this.sources) : selected = sources.first.sourceId;
  List<ExtensionSourceModel> sources;
  String selected;
  final selections = <String>[];
  final repaintKey = GlobalKey();

  void select(String id) {
    selections.add(id);
    selected = id;
    notifyListeners();
  }

  void replace(List<ExtensionSourceModel> values, String id) {
    sources = values;
    selected = id;
    notifyListeners();
  }
}

Future<_Harness> _pump(
  WidgetTester tester, {
  required List<ExtensionSourceModel> sources,
  ThemeData? theme,
  Size size = const Size(320, 844),
  double scale = 2,
  double keyboard = 0,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  theme ??= AppThemeFactory.professionalLight();
  final harness = _Harness(sources);
  addTearDown(harness.dispose);
  await tester.pumpWidget(
    MaterialApp(
      theme: AppSettingsStyle.theme(theme, theme.extension<AppThemeTokens>()!),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(
          padding: const EdgeInsets.fromLTRB(8, 24, 8, 24),
          viewInsets: EdgeInsets.only(bottom: keyboard),
          textScaler: TextScaler.linear(scale),
        ),
        child: RepaintBoundary(key: harness.repaintKey, child: child!),
      ),
      home: Scaffold(
        body: SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: ListenableBuilder(
              listenable: harness,
              builder: (context, _) => ExtensionSourceSelector(
                sources: harness.sources,
                selectedSourceId: harness.selected,
                onSelected: harness.select,
              ),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return harness;
}
