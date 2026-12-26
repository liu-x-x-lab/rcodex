import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/usage/leaderboard/ui/badge_sculpture.dart';
import 'package:remote_vibecoding_mobile/theme/warm_charcoal_theme.dart';
import 'package:remote_vibecoding_mobile/theme/warm_paper_theme.dart';

void main() {
  late LeaderboardBadgeCatalog catalog;
  late File assetFile;

  setUpAll(() {
    assetFile = File('assets/leaderboard/catalog.json');
    expect(assetFile.existsSync(), isTrue, reason: '离线徽章资产文件必须存在');
    catalog = LeaderboardBadgeCatalog.fromJsonString(assetFile.readAsStringSync());
  });

  test('catalog.json 同源校验：567 节点、21 套 47 帧、<= 64 KiB、双尺寸零悬空渐变', () async {
    final bytes = assetFile.lengthSync();
    expect(bytes, lessThanOrEqualTo(64 * 1024));
    expect(catalog.nodes.length, 567);
    expect(catalog.shapes.length, 21);
    expect(catalog.totalFrameCount, 47);

    final urlRefRe = RegExp(r'url\(#([^)]+)\)');
    final idDefRe = RegExp(r'id="([^"]+)"');
    final cache = LeaderboardPictureCache(maxEntries: 48);
    addTearDown(cache.clear);

    var renderedCount = 0;
    for (final shape in catalog.shapes.values) {
      for (var f = 0; f < shape.frames.length; f += 1) {
        final isDualFrame = shape.frames.length == 2;
        final stage = isDualFrame ? 1 : f + 1;
        final warning = isDualFrame && f == 1;

        for (final size in <double>[24, 25, 64]) {
          final svg = catalog.buildSvg(
            id: shape.id,
            stage: stage,
            warning: warning,
            size: size,
          );
          expect(svg, isNotNull);
          expect(svg, contains('viewBox="0 0 120 120"'));
          expect(svg, isNot(contains('@')));

          // 校验每个 url(#...) 都在同幅 SVG 中存在对应 id 定义
          final definedIds = idDefRe
              .allMatches(svg!)
              .map((m) => m.group(1)!)
              .toSet();
          for (final match in urlRefRe.allMatches(svg)) {
            expect(
              definedIds.contains(match.group(1)),
              isTrue,
              reason: '${shape.id} frame $f size $size 存在悬空渐变引用 ${match.group(1)}',
            );
          }

          if (size == 24 || size == 64) {
            final key = catalog.cacheKey(
              id: shape.id,
              frameIndex: f,
              smallMode: size <= 24,
            );
            final info = await cache.getOrLoad(key, svg);
            expect(info.size.width, greaterThan(0));
            renderedCount += 1;
          }
        }
      }
    }

    expect(renderedCount, 94);
    // 验证 48 项有界 LRU 淘汰生效
    expect(cache.length, lessThanOrEqualTo(48));

    // 24dp 与 25dp 边界：24dp 递归跳过 rcb-detail-lg，25dp 保留
    final svg24 = catalog.buildSvg(id: 'tier_origin', size: 24)!;
    final svg25 = catalog.buildSvg(id: 'tier_origin', size: 25)!;
    expect(svg24.length, lessThan(svg25.length));

    // 未知 id 返回 null
    expect(catalog.buildSvg(id: 'unknown_badge_id', size: 32), isNull);
  });

  testWidgets('多尺寸（18/24/25/36/64dp）、锁定/警告、非法 id 与亮暗双主题渲染正常', (
    tester,
  ) async {
    final cache = LeaderboardPictureCache(maxEntries: 16);
    addTearDown(cache.clear);

    for (final brightness in <Brightness>[Brightness.light, Brightness.dark]) {
      final theme = brightness == Brightness.light
          ? WarmPaperTheme.apply(ThemeData.light())
          : WarmCharcoalTheme.apply(ThemeData.dark());
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: Scaffold(
            body: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: <Widget>[
                LeaderboardBadgeSculpture(
                  id: 'tier_singularity_gold',
                  size: 18,
                  catalog: catalog,
                  pictureCache: cache,
                ),
                LeaderboardBadgeSculpture(
                  id: 'tier_origin',
                  size: 24,
                  warning: true,
                  catalog: catalog,
                  pictureCache: cache,
                ),
                LeaderboardBadgeSculpture(
                  id: 'tier_origin',
                  size: 25,
                  catalog: catalog,
                  pictureCache: cache,
                ),
                LeaderboardBadgeSculpture(
                  id: 'crown_daily_sovereign',
                  size: 36,
                  catalog: catalog,
                  pictureCache: cache,
                ),
                LeaderboardBadgeSculpture(
                  id: 'mastery_forge',
                  size: 64,
                  stage: 5,
                  catalog: catalog,
                  pictureCache: cache,
                ),
                LeaderboardBadgeSculpture(
                  id: 'challenge_high_steady',
                  size: 64,
                  stage: 0,
                  locked: true,
                  catalog: catalog,
                  pictureCache: cache,
                ),
                LeaderboardBadgeSculpture(
                  id: 'unknown_future_badge',
                  name: '神秘勋章',
                  size: 36,
                  catalog: catalog,
                  pictureCache: cache,
                ),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('神秘勋章'), findsOneWidget);
      expect(find.bySemanticsLabel('算力熔炉'), findsOneWidget);
      expect(tester.takeException(), isNull);
    }
  });
}
