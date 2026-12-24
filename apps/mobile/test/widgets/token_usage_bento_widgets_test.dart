import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';
import 'package:remote_vibecoding_mobile/services/chat_image_save_service.dart';
import 'package:remote_vibecoding_mobile/services/token_usage_poster_share_service.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_breakdown_chart.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_heatmap_card.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_rhythm_card.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_share_poster.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_share_sheet.dart';

void main() {
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  testWidgets('12 周热力图支持点选格子切换固定读数槽并再点取消', (tester) async {
    final days = List<TokenUsageDailyActivityDayModel>.generate(
      84,
      (i) => TokenUsageDailyActivityDayModel(
        date: i == 0
            ? '2026-10-01'
            : '2026-10-${(i % 28 + 1).toString().padLeft(2, '0')}',
        tokens: i == 0 ? 1500 : 0,
        sessionCount: i == 0 ? 4 : 0,
      ),
    );
    final activity = TokenUsageDailyActivityModel(
      days: days,
      activeDays: 1,
      currentStreak: 1,
      longestStreak: 1,
      peakDay: const TokenUsageDailyActivityPeakModel(
        date: '2026-10-01',
        tokens: 1500,
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 340,
            child: TokenUsageHeatmapCard(activity: activity),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('最高单日 10/1'), findsOneWidget);

    final gridTopLeft = tester.getTopLeft(
      find.byKey(const ValueKey('token-usage-heatmap-grid')),
    );
    const firstCellOffset = Offset(32, 22);
    await tester.tapAt(gridTopLeft + firstCellOffset);
    await tester.pump();
    expect(find.text('10/1 · 1.5K · 4 个会话'), findsOneWidget);

    // 点中左侧星期轴区域应清除选中状态
    await tester.tapAt(gridTopLeft + const Offset(8, 22));
    await tester.pump();
    expect(find.textContaining('最高单日 10/1'), findsOneWidget);

    // 再次点同一格选中并再点同格取消
    await tester.tapAt(gridTopLeft + firstCellOffset);
    await tester.pump();
    expect(find.text('10/1 · 1.5K · 4 个会话'), findsOneWidget);
    await tester.tapAt(gridTopLeft + firstCellOffset);
    await tester.pump();
    expect(find.textContaining('最高单日 10/1'), findsOneWidget);
  });

  testWidgets('12 周热力缩略矩阵在分享海报内横向满宽填充', (tester) async {
    final days = List<TokenUsageDailyActivityDayModel>.generate(
      84,
      (i) => TokenUsageDailyActivityDayModel(
        date: '2026-10-${(i % 28 + 1).toString().padLeft(2, '0')}',
        tokens: (i + 1) * 100,
        sessionCount: 1,
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 288,
            child: TokenUsageHeatmapThumbnail(
              days: days,
              brightness: Brightness.dark,
              height: 98,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final size = tester.getSize(find.byType(TokenUsageHeatmapThumbnail));
    expect(size.width, 288);
    expect(size.height, closeTo(98.0, 1.0));
  });

  testWidgets('24H 昼夜节律支持轻点柱子更新顶栏读数槽', (tester) async {
    final rhythm = TokenUsageHourlyRhythmModel(
      buckets: List<TokenUsageHourlyBucketModel>.generate(
        24,
        (h) => TokenUsageHourlyBucketModel(
          hour: h,
          tokens: h == 23 ? 5000 : 100,
          sharePercent: h == 23 ? 68.5 : 1.4,
        ),
      ),
      peakHour: const TokenUsageHourlyBucketModel(
        hour: 23,
        tokens: 5000,
        sharePercent: 68.5,
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 340,
            child: TokenUsageRhythmCard(rhythm: rhythm),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('峰值 23:00 · 68.5%'), findsOneWidget);

    final barsFinder = find.byKey(const ValueKey('token-usage-rhythm-bars'));
    final rect = tester.getRect(barsFinder);
    await tester.tapAt(Offset(rect.left + 4, rect.center.dy));
    await tester.pump();
    expect(find.textContaining('00:00–01:00'), findsOneWidget);
  });

  testWidgets('多维环形图按 providerBreakdown 显隐引擎维度并合并 Top4+', (tester) async {
    final modelWithEngines = TokenUsageDashboardModel(
      period: TokenUsagePeriod.today,
      generatedAt: null,
      totalTokens: 10000,
      comparisonPercent: null,
      breakdownAvailable: true,
      breakdown: const TokenUsageBreakdownModel(
        totalTokens: 10000,
        inputTokens: 6000,
        cachedInputTokens: 2000,
        outputTokens: 2000,
        reasoningOutputTokens: 0,
      ),
      metrics: const TokenUsageMetricsModel(
        activeSessions: 5,
        averageTokensPerSession: 2000,
        medianTokensPerSession: 2000,
        peakLabel: '10:00',
        peakTokens: 4000,
        effectiveTokens: 8000,
        cacheHitRate: 20,
        outputRate: 20,
        topThreeRate: 80,
      ),
      trend: const [],
      topSessions: const [],
      sessionRankings: const [],
      workspaceRankings: const [],
      modelRankings: const [
        TokenUsageRankingModel(id: 'm1', label: 'M1', sublabel: '', tokens: 4000, count: 1),
        TokenUsageRankingModel(id: 'm2', label: 'M2', sublabel: '', tokens: 2500, count: 1),
        TokenUsageRankingModel(id: 'm3', label: 'M3', sublabel: '', tokens: 1500, count: 1),
        TokenUsageRankingModel(id: 'm4', label: 'M4', sublabel: '', tokens: 1000, count: 1),
        TokenUsageRankingModel(id: 'm5', label: 'M5', sublabel: '', tokens: 600, count: 1),
        TokenUsageRankingModel(id: 'm6', label: 'M6', sublabel: '', tokens: 400, count: 1),
      ],
      providerBreakdown: const [
        TokenUsageProviderBreakdownModel(
          id: 'codex',
          label: 'Codex',
          tokens: 10000,
          sharePercent: 100,
          sessionCount: 5,
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 380,
            child: TokenUsageBreakdownBentoCard(data: modelWithEngines),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('模型'), findsOneWidget);
    expect(find.text('引擎'), findsOneWidget);
    expect(find.text('M4'), findsOneWidget);
    expect(find.text('M5'), findsNothing);
    expect(find.text('其他'), findsOneWidget);

    await tester.tap(find.text('M1'));
    await tester.pumpAndSettle();
    expect(find.text('M1 · 4K'), findsOneWidget);
  });

  testWidgets('9:16 票根海报隐私脱敏、大字号免疫与老网关自动隐藏多模型条', (tester) async {
    expect(TokenUsageSharePoster.sanitizeDisplayName('bob@acme.io'), 'bob');
    const data = TokenUsageDashboardModel(
      period: TokenUsagePeriod.today,
      generatedAt: null,
      totalTokens: 50000,
      comparisonPercent: null,
      breakdownAvailable: true,
      breakdown: TokenUsageBreakdownModel(
        totalTokens: 50000,
        inputTokens: 30000,
        cachedInputTokens: 15000,
        outputTokens: 5000,
        reasoningOutputTokens: 0,
      ),
      metrics: TokenUsageMetricsModel(
        activeSessions: 4,
        averageTokensPerSession: 12500,
        medianTokensPerSession: 10000,
        peakLabel: '14:00',
        peakTokens: 20000,
        effectiveTokens: 35000,
        cacheHitRate: 42,
        outputRate: 10,
        topThreeRate: 100,
      ),
      trend: [],
      topSessions: [],
      sessionRankings: [],
      workspaceRankings: [],
      modelRankings: [],
      estimatedCost: TokenUsageEstimatedCostModel(
        currency: 'USD',
        amount: 3.5,
        cacheSavedAmount: 0.9,
        matchedTokenPercent: 100,
        pricingSource: 'models.dev',
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(2.0)),
          child: child!,
        ),
        home: const Scaffold(
          body: SizedBox(
            width: 300,
            child: TokenUsageSharePoster(
              data: data,
              period: TokenUsagePeriod.today,
              posterTheme: TokenUsagePosterTheme.warmPaper,
              hideCost: true,
              displayName: 'alice@secret.org',
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('50K'), findsOneWidget);
    expect(find.textContaining('alice'), findsOneWidget);
    expect(find.textContaining('alice@secret.org'), findsNothing);
    expect(find.textContaining('\$3.50'), findsNothing);
    expect(find.text('缓存命中 42%'), findsOneWidget);
    expect(find.text('rcodex.org'), findsOneWidget);
    final caption = find.text('扫码体验 rCodex');
    expect(tester.widget<Text>(caption).overflow, isNot(TextOverflow.ellipsis));
    expect(
      tester.getSize(find.byKey(const ValueKey('token-usage-poster-qr-code'))),
      const Size.square(66),
    );
    expect(
      find.byKey(const ValueKey('token-usage-poster-ticket-stub')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('token-usage-poster-qr-code')),
      findsOneWidget,
    );
    // 无模型与引擎数据时自动隐藏多模型协同条
    expect(
      find.byKey(const ValueKey('token-usage-poster-mix-card')),
      findsNothing,
    );
    final canvasSize = tester.getSize(
      find.byKey(const ValueKey('token-usage-share-poster-canvas')),
    );
    expect(canvasSize, const Size(360, 640));
    expect(tester.takeException(), isNull);
  });

  testWidgets('9:16 票根海报展示人设勋章/多模型条/英文切换且导出 >=1080px 与保存分享通道全通', (
    tester,
  ) async {
    final fullData = TokenUsageDashboardModel(
      period: TokenUsagePeriod.sevenDays,
      generatedAt: DateTime.utc(2026, 12, 15),
      totalTokens: 1280000,
      comparisonPercent: 18.0,
      breakdownAvailable: true,
      breakdown: const TokenUsageBreakdownModel(
        totalTokens: 1280000,
        inputTokens: 800000,
        cachedInputTokens: 320000,
        outputTokens: 160000,
        reasoningOutputTokens: 0,
      ),
      metrics: const TokenUsageMetricsModel(
        activeSessions: 14,
        averageTokensPerSession: 91400,
        medianTokensPerSession: 64000,
        peakLabel: '22:00',
        peakTokens: 310000,
        effectiveTokens: 960000,
        cacheHitRate: 40,
        outputRate: 12.5,
        topThreeRate: 88,
      ),
      trend: const [],
      topSessions: const [],
      sessionRankings: const [],
      workspaceRankings: const [],
      modelRankings: const [
        TokenUsageRankingModel(
          id: 'm1',
          label: 'gpt-6.1-sol',
          sublabel: 'Codex',
          tokens: 900000,
          count: 10,
        ),
        TokenUsageRankingModel(
          id: 'm2',
          label: 'claude-sonnet',
          sublabel: 'Claude',
          tokens: 380000,
          count: 4,
        ),
      ],
      dailyActivity: TokenUsageDailyActivityModel(
        days: List<TokenUsageDailyActivityDayModel>.generate(
          84,
          (i) => TokenUsageDailyActivityDayModel(
            date: '2026-10-${(i % 28 + 1).toString().padLeft(2, '0')}',
            tokens: (i + 1) * 1200,
            sessionCount: 2,
          ),
        ),
        activeDays: 42,
        currentStreak: 9,
        longestStreak: 14,
      ),
      hourlyRhythm: TokenUsageHourlyRhythmModel(
        buckets: List<TokenUsageHourlyBucketModel>.generate(
          24,
          (h) => TokenUsageHourlyBucketModel(
            hour: h,
            tokens: h == 22 ? 310000 : 12000,
            sharePercent: h == 22 ? 24.2 : 3.3,
          ),
        ),
        peakHour: const TokenUsageHourlyBucketModel(
          hour: 22,
          tokens: 310000,
          sharePercent: 24.2,
        ),
      ),
    );

    final boundaryKey = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: SizedBox(
              width: 240,
              child: RepaintBoundary(
                key: boundaryKey,
                child: TokenUsageSharePoster(
                  data: fullData,
                  period: TokenUsagePeriod.sevenDays,
                  posterTheme: TokenUsagePosterTheme.editorialDark,
                  displayName: 'tester',
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.text('随时随地，\n指挥你的 AI 团队。', findRichText: true),
      findsOneWidget,
    );
    expect(find.text('深夜攻坚 · 22:00 峰值'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('token-usage-poster-mix-card')),
      findsOneWidget,
    );
    expect(find.text('多模型协同'), findsOneWidget);
    expect(find.text('rcodex.org'), findsOneWidget);

    final service = TokenUsagePosterShareService(
      imageSaveService: ChatImageSaveService(
        supportedPlatform: true,
        temporaryDirectoryProvider: () =>
            Directory.systemTemp.createTemp('poster-test-'),
        nativeInvoker: (method, args) async => method == 'saveImage',
      ),
    );
    final captureFuture = service.capturePosterPng(boundaryKey);
    await tester.pump();
    final pngBytes = await tester.runAsync(() => captureFuture);
    expect(pngBytes, isNotNull);
    expect(pngBytes!.sublist(0, 4), [137, 80, 78, 71]);

    final dimensions = await tester.runAsync(() async {
      final codec = await ui.instantiateImageCodec(pngBytes);
      final frame = await codec.getNextFrame();
      final w = frame.image.width;
      final h = frame.image.height;
      frame.image.dispose();
      codec.dispose();
      return (w, h);
    });
    expect(dimensions!.$1, greaterThanOrEqualTo(1080));
    expect(dimensions.$2, greaterThanOrEqualTo(1920));

    // 校验相册保存与权限永久拒绝映射
    String? savedMethod;
    String? savedMime;
    final saveOkService = TokenUsagePosterShareService(
      imageSaveService: ChatImageSaveService(
        supportedPlatform: true,
        temporaryDirectoryProvider: () =>
            Directory.systemTemp.createTemp('poster-save-ok-'),
        nativeInvoker: (method, args) async {
          savedMethod = method;
          savedMime = args['mimeType'] as String?;
          return true;
        },
      ),
    );
    await tester.runAsync(
      () => saveOkService.savePosterToAlbum(
        pngBytes,
        fileName: 'rCodex-usage-7d.png',
      ),
    );
    expect(savedMethod, 'saveImage');
    expect(savedMime, 'image/png');

    final saveDeniedService = TokenUsagePosterShareService(
      imageSaveService: ChatImageSaveService(
        supportedPlatform: true,
        temporaryDirectoryProvider: () =>
            Directory.systemTemp.createTemp('poster-save-denied-'),
        nativeInvoker: (_, _) async {
          throw PlatformException(code: 'permission_permanently_denied');
        },
      ),
    );
    TokenUsagePosterActionException? deniedError;
    await tester.runAsync(() async {
      try {
        await saveDeniedService.savePosterToAlbum(
          pngBytes,
          fileName: 'rCodex-usage-7d.png',
        );
      } on TokenUsagePosterActionException catch (error) {
        deniedError = error;
      }
    });
    expect(deniedError, isNotNull);
    expect(deniedError!.needsSettingsAction, isTrue);

    // 切换英文模式验证零中文残留
    AppText.setLocalePreset(AppLocalePreset.en);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 360,
            child: TokenUsageSharePoster(
              data: fullData,
              period: TokenUsagePeriod.sevenDays,
              posterTheme: TokenUsagePosterTheme.warmPaper,
              displayName: 'tester',
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('AI DEV REPORT'), findsOneWidget);
    expect(find.text('Night Owl · 22:00 Peak'), findsOneWidget);
    expect(find.text('Multi-Model Mix'), findsOneWidget);
    expect(find.text('Scan for rCodex'), findsOneWidget);
    expect(
      find.text('Command your AI team,\nanywhere.', findRichText: true),
      findsOneWidget,
    );
    expect(find.text('深夜攻坚 · 22:00 峰值'), findsNothing);
  });

  testWidgets('分享海报弹窗按钮文案中英文显示「分享」/「Share」', (tester) async {
    final model = TokenUsageDashboardModel(
      period: TokenUsagePeriod.sevenDays,
      generatedAt: DateTime.utc(2026, 12, 16),
      totalTokens: 50000,
      comparisonPercent: 10.0,
      breakdownAvailable: false,
      breakdown: const TokenUsageBreakdownModel(
        totalTokens: 50000,
        inputTokens: 30000,
        cachedInputTokens: 10000,
        outputTokens: 10000,
        reasoningOutputTokens: 0,
      ),
      metrics: const TokenUsageMetricsModel(
        activeSessions: 3,
        averageTokensPerSession: 16666,
        medianTokensPerSession: 15000,
        peakLabel: '10:00',
        peakTokens: 20000,
        effectiveTokens: 40000,
        cacheHitRate: 20,
        outputRate: 20,
        topThreeRate: 100,
      ),
      trend: const [],
      topSessions: const [],
      sessionRankings: const [],
      workspaceRankings: const [],
      modelRankings: const [],
    );

    Future<void> openSheet(AppLocalePreset preset) async {
      AppText.setLocalePreset(preset);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (ctx) => FilledButton(
                onPressed: () => showTokenUsageShareSheet(
                  ctx,
                  initialData: model,
                  initialPeriod: TokenUsagePeriod.sevenDays,
                  onLoadPeriod: (_) async => model,
                ),
                child: const Text('open-share-sheet'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open-share-sheet'));
      await tester.pumpAndSettle();
    }

    await openSheet(AppLocalePreset.zh);
    // 直接使用弹窗的导出边界，避免独立渲染海报漏掉预览裁角。
    final boundary = tester.widget<RepaintBoundary>(
      find.byWidgetPredicate(
        (w) => w is RepaintBoundary && w.child is TokenUsageSharePoster,
      ),
    );
    final capture = const TokenUsagePosterShareService().capturePosterPng(
      boundary.key! as GlobalKey,
    );
    await tester.pump();
    final cornerAlpha = await tester.runAsync(() async {
      final codec = await ui.instantiateImageCodec(await capture);
      final image = (await codec.getNextFrame()).image;
      try {
        final rgba = (await image.toByteData())!;
        return [
          for (final y in [0, image.height - 1])
            for (final x in [0, image.width - 1])
              rgba.getUint8((y * image.width + x) * 4 + 3),
        ];
      } finally {
        image.dispose();
        codec.dispose();
      }
    });
    expect(cornerAlpha, [255, 255, 255, 255]);

    final saveBtn = find.byKey(const ValueKey('token-usage-poster-save-button'));
    final shareBtn = find.byKey(const ValueKey('token-usage-poster-share-button'));
    expect(find.descendant(of: saveBtn, matching: find.text('保存')), findsOneWidget);
    expect(find.descendant(of: shareBtn, matching: find.text('分享')), findsOneWidget);
    expect(find.text('保存相册'), findsNothing);
    expect(find.text('系统分享'), findsNothing);

    Navigator.of(tester.element(shareBtn)).pop();
    await tester.pumpAndSettle();

    await openSheet(AppLocalePreset.en);
    expect(find.descendant(of: saveBtn, matching: find.text('Save')), findsOneWidget);
    expect(find.descendant(of: shareBtn, matching: find.text('Share')), findsOneWidget);
  });
}
