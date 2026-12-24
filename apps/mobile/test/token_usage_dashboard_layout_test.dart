import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';
import 'package:remote_vibecoding_mobile/screens/token_usage_dashboard_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/token_usage_dashboard_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_drawer_summary.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_share_poster.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_heatmap_card.dart';
import 'support/settings_review.dart';

void main() {
  test('Token 十进制缩写、半值进位及末尾零', () {
    const cases = {
      0: '0',
      999: '999',
      1000: '1K',
      12500: '12.5K',
      999949: '999.9K',
      999950: '1M',
      1005000: '1.01M',
      12300000: '12.3M',
      999994999: '999.99M',
      999995000: '1B',
      1235000000: '1.24B',
      -1200000000: '-1.2B',
    };
    cases.forEach((value, expected) {
      expect(formatTokenCount(value), expected, reason: '$value');
    });
  });

  setUpAll(loadSettingsReviewFonts);
  testWidgets('320dp 日历选择前天并步进归一到昨日', (tester) async {
    tester.view.physicalSize=const Size(320,720);
    tester.view.devicePixelRatio=1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        home: TokenUsageDashboardScreen(
          namespaceId: 'dates',
          config: const AuthConfig(
            baseUrl: 'https://one.example.com',
            username: 'alice',
            token: 'a',
          ),
          service: TokenUsageDashboardService(api: _FakeBentoGatewayApi()),
        ),
      ),
    );
    await tester.pumpAndSettle();
    for (final label in ['今日', '昨日', '本周', '本月']) {
      expect(find.text(label).hitTestable(), findsOneWidget);
    }
    await tester.tap(find.byTooltip('选择日期'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('前天'));
    await tester.pumpAndSettle();
    expect(find.text('回今日'), findsOneWidget);
    await tester.tap(find.byTooltip('后一天'));
    await tester.pumpAndSettle();
    expect(find.text('昨日消耗'), findsOneWidget);
    expect(find.text('回今日'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  testWidgets('Token Bento 顶栏严格双图标且默认折叠效率与单价区', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: TokenUsageDashboardScreen(
          namespaceId: 'space-a',
          config: const AuthConfig(
            baseUrl: 'https://one.example.com',
            username: 'alice',
            token: 'token-a',
          ),
          service: TokenUsageDashboardService(api: _FakeBentoGatewayApi()),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 120));

    expect(
      find.byKey(const ValueKey('token-usage-summary-card')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('token-usage-share-button')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('token-usage-refresh-button')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('token-usage-streak-badge')),
      findsOneWidget,
    );
    expect(find.text('12.3K'), findsOneWidget);
    expect(find.text('今日消耗'), findsOneWidget);
    expect(find.text('较上一周期 +12.5%'), findsOneWidget);
    // 效率明细默认折叠，同步价格不在顶栏暴露
    expect(
      find.byKey(const ValueKey('token-usage-sync-pricing-button')),
      findsNothing,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('折叠效率与单价区展开后支持更新参考单价及查看账号额度', (tester) async {
    final api = _FakeBentoGatewayApi(withCost: true);
    await tester.pumpWidget(
      MaterialApp(
        home: TokenUsageDashboardScreen(
          namespaceId: 'space-a',
          config: const AuthConfig(
            baseUrl: 'https://one.example.com',
            username: 'alice',
            token: 'token-a',
          ),
          service: TokenUsageDashboardService(api: api),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 120));

    expect(find.text('估算费用 \$1.25'), findsOneWidget);

    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('token-usage-efficiency-toggle')),
      220,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const ValueKey('token-usage-efficiency-toggle')),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('token-usage-sync-pricing-button')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('token-usage-quota-button')),
      findsOneWidget,
    );

    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('token-usage-quota-button')),
      180,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('token-usage-quota-button')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));

    expect(
      find.byKey(const ValueKey('provider-quota-floating-card')),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('老版 Gateway 30 天回退 7 天与字段缺失优雅降级', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: TokenUsageDashboardScreen(
          namespaceId: 'space-old',
          config: const AuthConfig(
            baseUrl: 'https://old.example.com',
            username: 'alice',
            token: 'token-old',
          ),
          service: TokenUsageDashboardService(api: _FakeOldGatewayApi()),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 缺失新字段时隐藏热力图、24H 节律、Streak 与引擎 Tab
    expect(
      find.byKey(const ValueKey('token-usage-heatmap-card')),
      findsNothing,
    );
    expect(find.byKey(const ValueKey('token-usage-rhythm-card')), findsNothing);
    expect(
      find.byKey(const ValueKey('token-usage-streak-badge')),
      findsNothing,
    );

    await tester.ensureVisible(find.text('近 30 天').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('近 30 天').first);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('token-usage-period-fallback-banner')),
      findsOneWidget,
    );
    expect(find.text('当前服务端暂不支持 30 天，已展示近 7 天'), findsOneWidget);
    expect(find.text('近 7 天消耗'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('战报双主题、隐藏费用与旧网关空数据', (tester) async {
    const config = AuthConfig(
      baseUrl: 'https://example.com',
      username: 'a',
      token: 'a',
    );
    final full = await _FakeBentoGatewayApi(
      withCost: true,
    ).fetchTokenUsageDashboard(config, TokenUsagePeriod.sevenDays);
    for (final theme in TokenUsagePosterTheme.values) {
      Future<void> render(TokenUsageDashboardModel data, bool hide) async {
        await tester.pumpWidget(
          MaterialApp(
            home: Scaffold(
              body: Center(
                child: SizedBox(
                  width: 360,
                  height: 640,
                  child: TokenUsageSharePoster(
                    data: data,
                    period: data.period,
                    posterTheme: theme,
                    hideCost: hide,
                    displayName: 'alice@secret.internal',
                  ),
                ),
              ),
            ),
          ),
        );
        expect(tester.takeException(), isNull);
        expect(find.textContaining('secret.internal'), findsNothing);
      }

      for (final hide in [false, true]) {
        await render(full, hide);
        expect(
          tester.getSize(find.byType(TokenUsageHeatmapThumbnail)).height,
          greaterThanOrEqualTo(88),
        );
        for (final label in [
          '↗',
          '精读',
          '深度思考',
          '24H 昼夜节律',
          '峰值',
          '智能体 24%',
          '均次',
          '最长',
        ]) {
          expect(find.textContaining(label), findsNothing);
        }
        expect(find.textContaining(RegExp(r'^省 ')), findsNothing);
        final qr = find.byKey(const ValueKey('token-usage-poster-qr-code'));
        expect(qr, findsOneWidget);
        // 仅检查二维码直接外层，票根本身仍需绘制虚线。
        tester.element(qr).visitAncestorElements((parent) {
          expect(parent.widget, isNot(isA<CustomPaint>()));
          return false;
        });
        expect(find.text('多模型协同'), findsOneWidget);
        expect(
          tester
              .widget<Text>(find.text(formatTokenCount(full.totalTokens)))
              .style
              ?.fontSize,
          50,
        );
        expect(
          find.textContaining('等价算力'),
          hide ? findsNothing : findsOneWidget,
        );
      }
      final groups = await _FakeBentoGatewayApi(
        withGroup: true,
        withCost: true,
      ).fetchTokenUsageDashboard(config, TokenUsagePeriod.today);
      await render(groups, false);
      expect(find.text('协作群 76%'), findsNothing);
      AppText.setLocalePreset(AppLocalePreset.en);
      await render(groups, false);
      expect(find.text('Multi-Model Mix'), findsOneWidget);
      expect(find.text('Group 76%'), findsNothing);
      expect(find.textContaining('technical articles'), findsNothing);
      AppText.setLocalePreset(AppLocalePreset.zh);
      await render(
        TokenUsageDashboardModel.fromJson({'comparisonPercent': -5}),
        false,
      );
      for (final label in ['↗', '精读', '深度思考', '24H 昼夜节律', '智能体 24%', '最长']) {
        expect(find.textContaining(label), findsNothing);
      }
    }
  });

  testWidgets('点击顶栏分享战绩打开 9:16 战绩海报弹窗且脱敏路径/邮箱', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: TokenUsageDashboardScreen(
          namespaceId: 'space-a',
          config: const AuthConfig(
            baseUrl: 'https://one.example.com',
            username: 'alice@secret.internal',
            token: 'token-a',
          ),
          service: TokenUsageDashboardService(
            api: _FakeBentoGatewayApi(withCost: true),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('token-usage-share-button')));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('token-usage-share-sheet')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('token-usage-share-poster-canvas')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('token-usage-hide-cost-toggle')),
      findsOneWidget,
    );

    // 隐私脱敏检查：绝不泄露路径、会话标题、完整邮箱或服务器地址
    final canvasFinder = find.byKey(
      const ValueKey('token-usage-share-poster-canvas'),
    );
    expect(
      find.descendant(
        of: canvasFinder,
        matching: find.textContaining('/secret/workspace'),
      ),
      findsNothing,
    );
    expect(
      find.descendant(
        of: canvasFinder,
        matching: find.textContaining('机密重构会话'),
      ),
      findsNothing,
    );
    expect(
      find.descendant(
        of: canvasFinder,
        matching: find.textContaining('alice@secret.internal'),
      ),
      findsNothing,
    );
    expect(
      find.descendant(
        of: canvasFinder,
        matching: find.textContaining('one.example.com'),
      ),
      findsNothing,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('Token 用量页面英文模式不混入固定中文', (tester) async {
    AppText.setLocalePreset(AppLocalePreset.en);
    await tester.pumpWidget(
      MaterialApp(
        home: TokenUsageDashboardScreen(
          namespaceId: 'space-a',
          config: const AuthConfig(
            baseUrl: 'https://one.example.com',
            username: 'alice',
            token: 'token-a',
          ),
          service: TokenUsageDashboardService(api: _FakeBentoGatewayApi()),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 120));

    expect(find.text('Token usage'), findsOneWidget);
    expect(find.text("Today's usage"), findsOneWidget);
    expect(find.text('+12.5% vs previous period'), findsOneWidget);
    expect(find.text('12-Week Activity'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('Token breakdown'),
      180,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(find.text('Token breakdown'), findsOneWidget);
    expect(find.text('消耗趋势'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  for (final dark in [false, true]) {
    for (final scale in [1.0, 2.0]) {
      testWidgets('Token 320dp ${dark ? "深色" : "浅色"} 字号 $scale 全分区可读可操作', (
        tester,
      ) async {
        tester.view.physicalSize = const Size(320, 844);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        final key = GlobalKey();
        await tester.pumpWidget(
          MaterialApp(
            theme: dark
                ? AppThemeFactory.developerDark()
                : AppThemeFactory.professionalLight(),
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(context).copyWith(
                textScaler: TextScaler.linear(scale),
                padding: const EdgeInsets.only(top: 24, bottom: 24),
              ),
              child: child!,
            ),
            home: RepaintBoundary(
              key: key,
              child: TokenUsageDashboardScreen(
                namespaceId: 'review',
                config: const AuthConfig(
                  baseUrl: 'https://example.com',
                  username: 'review',
                  token: 'test',
                ),
                service: TokenUsageDashboardService(
                  api: _FakeBentoGatewayApi(withCost: true),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await captureSettingsReview(
          tester,
          key,
          'token-${dark ? "dark" : "light"}-$scale',
        );
        await tester.ensureVisible(find.text('近 7 天').first);
        await tester.pumpAndSettle();
        await tester.tap(find.text('近 7 天').first);
        await tester.pumpAndSettle();
        expect(find.text('近 7 天消耗'), findsOneWidget);
        expect(find.text('999.99B'), findsOneWidget);
        for (final label in [
          '12 周活跃热力',
          '24H 昼夜节律',
          'Token 构成',
          '消耗趋势',
          '输入 / 输出',
          '消耗排行',
          '效率明细与参考单价',
        ]) {
          await tester.scrollUntilVisible(
            find.text(label),
            240,
            scrollable: find.byType(Scrollable).first,
            maxScrolls: 60,
          );
          await tester.pumpAndSettle();
          expect(find.text(label).hitTestable(), findsOneWidget);
          if (label == '输入 / 输出') {
            await tester.tap(find.text(label));
            await tester.pumpAndSettle();
          }
          expect(tester.takeException(), isNull);
        }
      });
    }
  }
}

class _FakeBentoGatewayApi extends GatewayApi {
  _FakeBentoGatewayApi({this.withCost = false, this.withGroup = false});

  final bool withGroup;

  final bool withCost;

  @override
  Future<TokenUsageDashboardModel> fetchTokenUsageDashboard(
    AuthConfig config,
    TokenUsagePeriod period, {
    String? selectedDate,
  }) async {
    return TokenUsageDashboardModel(
      period: period,
      selectedDate: selectedDate,
      generatedAt: DateTime.utc(2026, 12, 15, 10, 0),
      totalTokens: period == TokenUsagePeriod.sevenDays ? 999990000000 : 12300,
      comparisonPercent: 12.5,
      breakdownAvailable: true,
      breakdown: const TokenUsageBreakdownModel(
        totalTokens: 12300,
        inputTokens: 6000,
        cachedInputTokens: 3000,
        outputTokens: 2300,
        reasoningOutputTokens: 1000,
      ),
      metrics: const TokenUsageMetricsModel(
        activeSessions: 3,
        averageTokensPerSession: 4100,
        medianTokensPerSession: 3800,
        peakLabel: '16:00',
        peakTokens: 5000,
        effectiveTokens: 9300,
        cacheHitRate: 33.3,
        outputRate: 18.7,
        topThreeRate: 100,
      ),
      trend: const [
        TokenUsageTrendPointModel(
          key: 'd1',
          label: '12/14',
          tokens: 4300,
          inputTokens: 3000,
          cachedInputTokens: 1200,
          outputTokens: 1300,
        ),
        TokenUsageTrendPointModel(
          key: 'd2',
          label: '12/15',
          tokens: 8000,
          inputTokens: 5000,
          cachedInputTokens: 2200,
          outputTokens: 3000,
        ),
      ],
      topSessions: const [
        TokenUsageSessionRankModel(
          sessionId: 's-1',
          title: '机密重构会话',
          workspacePath: '/secret/workspace',
          tokens: 8000,
        ),
      ],
      sessionRankings: const [
        TokenUsageRankingModel(
          id: 's-1',
          label: '机密重构会话',
          sublabel: '/secret/workspace',
          tokens: 8000,
          count: 1,
          sessionId: 's-1',
        ),
      ],
      workspaceRankings: const [
        TokenUsageRankingModel(
          id: 'w-1',
          label: 'secret',
          sublabel: '/secret/workspace',
          tokens: 12300,
          count: 3,
        ),
      ],
      modelRankings: const [
        TokenUsageRankingModel(
          id: 'm-1',
          label: 'gpt-6.1-sol',
          sublabel: 'Codex',
          tokens: 9000,
          count: 2,
        ),
      ],
      sourceBreakdown: [
        TokenUsageSourceBreakdownModel(
          id: withGroup ? 'botgroup' : 'codex',
          label: 'Codex',
          tokens: 9300,
          sharePercent: 75.6,
          sessionCount: 2,
        ),
        const TokenUsageSourceBreakdownModel(
          id: 'taskbot',
          label: '智能体',
          tokens: 3000,
          sharePercent: 24.4,
          sessionCount: 1,
        ),
      ],
      providerBreakdown: const [
        TokenUsageProviderBreakdownModel(
          id: 'codex',
          label: 'Codex',
          tokens: 9000,
          sharePercent: 73.2,
          sessionCount: 2,
        ),
        TokenUsageProviderBreakdownModel(
          id: 'claude',
          label: 'Claude',
          tokens: 3300,
          sharePercent: 26.8,
          sessionCount: 1,
        ),
      ],
      dailyActivity: TokenUsageDailyActivityModel(
        days: List<TokenUsageDailyActivityDayModel>.generate(
          84,
          (i) => TokenUsageDailyActivityDayModel(
            date: '2026-10-${(i % 28 + 1).toString().padLeft(2, '0')}',
            tokens: (i + 1) * 1000,
            sessionCount: 2,
          ),
        ),
        activeDays: 60,
        currentStreak: 5,
        longestStreak: 12,
        peakDay: const TokenUsageDailyActivityPeakModel(
          date: '2026-12-12',
          tokens: 84000,
        ),
      ),
      hourlyRhythm: TokenUsageHourlyRhythmModel(
        buckets: List<TokenUsageHourlyBucketModel>.generate(
          24,
          (h) => TokenUsageHourlyBucketModel(
            hour: h,
            tokens: h == 16 ? 5000 : h * 100,
            sharePercent: h == 16 ? 28.4 : 2.0,
          ),
        ),
        peakHour: const TokenUsageHourlyBucketModel(
          hour: 16,
          tokens: 5000,
          sharePercent: 28.4,
        ),
      ),
      estimatedCost: withCost
          ? const TokenUsageEstimatedCostModel(
              currency: 'USD',
              amount: 1.25,
              cacheSavedAmount: 0.35,
              matchedTokenPercent: 98,
              pricingSource: 'models.dev',
            )
          : null,
    );
  }
}

class _FakeOldGatewayApi extends GatewayApi {
  @override
  Future<TokenUsageDashboardModel> fetchTokenUsageDashboard(
    AuthConfig config,
    TokenUsagePeriod period, {
    String? selectedDate,
  }) async {
    final resolvedPeriod = period == TokenUsagePeriod.thirtyDays
        ? TokenUsagePeriod.sevenDays
        : period;
    return TokenUsageDashboardModel(
      period: resolvedPeriod,
      generatedAt: null,
      totalTokens: 12300,
      comparisonPercent: 12.5,
      breakdownAvailable: true,
      breakdown: const TokenUsageBreakdownModel(
        totalTokens: 12300,
        inputTokens: 6000,
        cachedInputTokens: 3000,
        outputTokens: 2300,
        reasoningOutputTokens: 1000,
      ),
      metrics: const TokenUsageMetricsModel(
        activeSessions: 3,
        averageTokensPerSession: 4100,
        medianTokensPerSession: 3800,
        peakLabel: '16:00',
        peakTokens: 5000,
        effectiveTokens: 9300,
        cacheHitRate: 33.3,
        outputRate: 18.7,
        topThreeRate: 100,
      ),
      trend: const [],
      topSessions: const [],
      sessionRankings: const [],
      workspaceRankings: const [],
      modelRankings: const [],
      isPeriodFallback: period == TokenUsagePeriod.thirtyDays,
    );
  }
}
