import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_drawer_summary.dart';

import '../support/settings_review.dart';

void main() {
  setUpAll(loadSettingsReviewFonts);
  const cost = ValueKey('drawer-token-cost');
  const trend = ValueKey('drawer-token-trend');
  final card = find.byType(TokenUsageDrawerSummary);

  TokenUsageDashboardModel usage({
    int total = 4280000,
    double? amount = 2.46,
    int points = 12,
  }) => TokenUsageDashboardModel.fromJson({
    'period': 'today',
    'totalTokens': total,
    'comparisonPercent': 58.4,
    if (amount != null) 'estimatedCost': {'currency': 'USD', 'amount': amount},
    'trend': [
      for (var i = 0; i < points; i++)
        {'tokens': total == 0 ? 0 : (i * 7) % 13},
    ],
  });

  Future<void> render(
    WidgetTester tester,
    TokenUsageDashboardModel? data, {
    bool loading = false,
    double scale = 1,
    double width = 300,
    bool dark = false,
    VoidCallback? tap,
    GlobalKey? review,
  }) async {
    final theme = dark
        ? AppThemeFactory.warmCharcoal()
        : AppThemeFactory.warmPaper();
    await tester.pumpWidget(
      MaterialApp(
        theme: theme,
        home: Scaffold(
          body: MediaQuery(
            data: MediaQueryData(textScaler: TextScaler.linear(scale)),
            child: RepaintBoundary(
              key: review,
              child: ColoredBox(
                color: theme.scaffoldBackgroundColor,
                child: SizedBox(
                  width: width,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(14, 4, 14, 8),
                    child: TokenUsageDrawerSummary(
                      data: data,
                      loading: loading,
                      onTap: tap ?? () {},
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  for (final dark in [false, true]) {
    testWidgets('用量卡双行、趋势和整卡点击 dark=$dark', (tester) async {
      final key = GlobalKey();
      var taps = 0;
      await render(tester, usage(), dark: dark, review: key, tap: () => taps++);
      expect(tester.getSize(card).height, 76);
      expect(find.text('今日用量'), findsOneWidget);
      for (final label in ['今日', '昨日', '本周', '本月']) {
        expect(find.text(label), findsNothing);
      }
      expect(find.text('+58.4%'), findsOneWidget);
      expect(tester.getSize(find.byKey(trend)), const Size(68, 22));
      expect(tester.widget<Text>(find.text('4.28M')).style!.fontSize, 19);
      expect(tester.widget<Text>(find.byKey(cost)).style!.fontSize, 15.5);
      expect(
        tester.getRect(find.byKey(cost)).left,
        greaterThan(tester.getRect(find.text('4.28M')).right),
      );
      await tester.tap(find.byKey(cost));
      expect(taps, 1);
      await tester.pumpAndSettle();
      await captureSettingsReview(
        tester,
        key,
        dark ? 'usage-dark' : 'usage-light',
      );
    });
  }

  testWidgets('无定价和无效金额不报零价，单个趋势点隐藏', (tester) async {
    for (final amount in <double?>[null, double.nan]) {
      await render(tester, usage(amount: amount, points: 1));
      expect(find.text('未定价'), findsOneWidget);
      expect(find.byKey(cost), findsNothing);
      expect(find.byKey(trend), findsNothing);
      expect(tester.getSize(card).height, 76);
    }
  });

  testWidgets('零用量保留真实零金额和趋势基线，隐藏环比，可进入看板', (tester) async {
    var taps = 0;
    await render(tester, usage(total: 0, amount: 0), tap: () => taps++);
    expect(find.text('0'), findsOneWidget);
    expect(find.text(r'$0.00'), findsOneWidget);
    expect(find.text('+58.4%'), findsNothing);
    expect(find.byKey(trend), findsOneWidget);
    expect(tester.getSize(card).height, 76);
    await tester.tap(card);
    expect(taps, 1);
  });

  testWidgets('加载、失败重试、恢复与缓存刷新等高，骨架不持续调度', (tester) async {
    var taps = 0;
    await render(tester, null, loading: true, tap: () => taps++);
    await tester.pumpAndSettle();
    expect(tester.getSize(card).height, 76);
    expect(find.bySemanticsLabel('加载中'), findsOneWidget);
    await tester.tap(card);
    expect(taps, 0);
    await render(tester, null, tap: () => taps++);
    expect(tester.getSize(card).height, 76);
    expect(find.text('--'), findsOneWidget);
    await tester.tap(find.text('点击重试'));
    expect(taps, 1);
    await render(tester, usage(), loading: true);
    expect(find.text(r'$2.46'), findsOneWidget);
    expect(tester.getSize(card).height, 76);
  });

  testWidgets('大字或窄屏隐藏趋势，滚动更新长金额不溢出', (tester) async {
    final key = GlobalKey();
    for (final (width, scale) in [(300.0, 1.3), (300.0, 1.5), (240.0, 1.0)]) {
      for (final amount in [1.25, 1234567.89]) {
        await render(
          tester,
          usage(amount: amount),
          width: width,
          scale: scale,
          review: key,
        );
        await tester.pump(const Duration(milliseconds: 80));
        expect(find.byKey(cost), findsOneWidget);
        expect(tester.takeException(), isNull);
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        expect(find.byKey(trend), findsNothing);
        final pill = tester.renderObject<RenderParagraph>(find.text('+58.4%'));
        expect(pill.didExceedMaxLines, isFalse);
      }
      expect(find.text(r'$1234567.89'), findsOneWidget);
      if (scale == 1.5) await captureSettingsReview(tester, key, 'usage-large');
    }
  });
}
