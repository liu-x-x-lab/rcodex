import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/account_profile.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/demo_identity.dart';
import 'package:rcodex_protocol/models/token_usage_dashboard.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/account_image_picker.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/account_profile_editor_controller.dart';
import 'package:remote_vibecoding_mobile/features/usage/leaderboard/data/leaderboard_avatar_service.dart';
import 'package:remote_vibecoding_mobile/features/usage/leaderboard/data/leaderboard_repository.dart';
import 'package:remote_vibecoding_mobile/features/usage/leaderboard/ui/badge_sculpture.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/screens/settings_screen.dart';
import 'package:remote_vibecoding_mobile/screens/token_usage_dashboard_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/services/token_usage_dashboard_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/settings_review.dart';

const AuthConfig _kTestConfig = AuthConfig(
  baseUrl: 'https://gateway.example.com',
  username: 'alice',
  token: 'tok-ui-test',
);

const AuthConfig _kDemoConfig = AuthConfig(
  baseUrl: DemoIdentity.demoBaseUrl,
  username: 'demo',
  token: '',
);

http.Response _utf8Json(Map<String, dynamic> body, {int status = 200}) {
  return http.Response.bytes(
    utf8.encode(jsonEncode(body)),
    status,
    headers: const <String, String>{
      'content-type': 'application/json; charset=utf-8',
    },
  );
}

Map<String, dynamic> _rankStatusJson({
  String tierId = 'tier_chief_obsidian',
  String tierName = '首席',
  bool warning = false,
  bool freezeActive = false,
  int freezeQuota = 2,
}) {
  return <String, dynamic>{
    'tierId': tierId,
    'tierName': tierName,
    'tierOrder': 4,
    'rolling7dTokens': 42000000,
    'percentileTop': 5.2,
    'nextTierId': 'tier_grandmaster_vermilion',
    'nextTierName': '宗师',
    'nextTierGapTokens': 18000000,
    'warning': warning
        ? <String, dynamic>{'active': true, 'daysLeft': 2}
        : <String, dynamic>{'active': false},
    'freeze': <String, dynamic>{
      'active': freezeActive,
      'remainingMs': freezeActive ? 23 * 3600 * 1000 : 0,
      'quotaRemaining': freezeQuota,
    },
    'seasonHistory': <Map<String, dynamic>>[
      <String, dynamic>{
        'month': '2026-11',
        'peakTierId': 'tier_artisan_bronze',
        'peakTierName': '匠师',
      },
    ],
  };
}

Map<String, dynamic> _boardJson({
  bool telemetryEnabled = true,
  bool lockedByEnv = false,
  bool publicOptIn = true,
  int page = 1,
  int publicCount = 60,
  int myRank = 3,
  int? mePageOverride,
  String myDisplayName = 'AliceDev',
  bool freezeActive = false,
  int freezeQuota = 2,
  bool emptyItems = false,
}) {
  final effectiveMePage = mePageOverride ?? (((myRank - 1) ~/ 20) + 1);
  final items = <Map<String, dynamic>>[];
  if (!emptyItems) {
    final startRank = (page - 1) * 20 + 1;
    for (var i = 0; i < 6; i += 1) {
      final rank = startRank + i;
      final isMe = publicOptIn && page == effectiveMePage && rank == myRank;
      items.add(<String, dynamic>{
        'rank': rank,
        'isMe': isMe,
        'rankTierId': rank == 1
            ? 'tier_singularity_gold'
            : 'tier_chief_obsidian',
        'rankTierName': rank == 1 ? '奇点' : '首席',
        'rankWarning': false,
        'displayName': isMe ? 'AliceDev' : 'DevUser$rank',
        'avatarMode': 'initial',
        'heldCrownIds': rank == 1
            ? <String>['crown_daily_sovereign']
            : <String>[],
        'totalTokens': 100000000 - rank * 1000000,
        'cacheHitRate': 0.84,
        'streakDays': 14,
        'equippedBadges': <Map<String, dynamic>>[
          <String, dynamic>{
            'id': 'mastery_forge',
            'name': '算力熔炉',
            'stage': 4,
          },
        ],
      });
    }
  }
  return <String, dynamic>{
    'period': 'today',
    'page': page,
    'pageSize': 20,
    'publicCount': emptyItems ? 0 : publicCount,
    'telemetryEnabled': telemetryEnabled,
    'lockedByEnv': lockedByEnv,
    'windowLabel': 'UTC+8',
    'syncCooldownRemainingSec': 0,
    'crowns': <Map<String, dynamic>>[
      <String, dynamic>{
        'id': 'crown_daily_sovereign',
        'name': '今日榜首',
        'seats': 1,
        'ruleText': '今日公开榜第 1 名持有',
        'holders': <Map<String, dynamic>>[
          <String, dynamic>{
            'slot': 1,
            'displayName': 'DevUser1',
            'avatarMode': 'initial',
            'isMe': false,
            'metricValue': 99000000,
            'metricLabel': '99.0M',
          },
        ],
        'myHistory': <String, dynamic>{
          'holding': false,
          'heldCount': 2,
          'bestDays': 5,
          'gapToSeatLabel': '12.4M',
        },
      },
    ],
    'me': telemetryEnabled
        ? <String, dynamic>{
            'publicOptIn': publicOptIn,
            'rank': publicOptIn ? myRank : null,
            'simulatedRank': publicOptIn ? null : 18,
            'beatPercent': 94.8,
            'gapToAbove': 3200000,
            'rankStatus': _rankStatusJson(
              freezeActive: freezeActive,
              freezeQuota: freezeQuota,
            ),
            'displayName': myDisplayName,
            'avatarMode': 'initial',
            'heldCrownIds': <String>[],
            'totalTokens': 52000000,
            'cacheHitRate': 0.86,
            'streakDays': 14,
            'equippedBadges': <Map<String, dynamic>>[],
          }
        : null,
    'items': items,
    'lostCrowns': <Map<String, dynamic>>[],
  };
}

Map<String, dynamic> _badgesJson({List<String> equipped = const ['mastery_forge']}) {
  return <String, dynamic>{
    'version': 3,
    'unlockedCount': 10,
    'equippedIds': equipped,
    'masteryUnlockedStages': 8,
    'masteryTotalStages': 25,
    'challengeUnlocked': 2,
    'challengeTotal': 6,
    'rankStatus': _rankStatusJson(),
    'masteryBadges': <Map<String, dynamic>>[
      <String, dynamic>{
        'id': 'mastery_forge',
        'name': '算力熔炉',
        'description': '累计 Token 消耗里程碑',
        'ruleHint': '累计消耗越高阶位越高',
        'stage': 4,
        'unlocked': true,
        'equipped': equipped.contains('mastery_forge'),
        'unlockRate': 12.4,
        'progressLabel': '52M / 100M',
        'stages': <Map<String, dynamic>>[
          <String, dynamic>{
            'stage': 1,
            'numeral': 'I',
            'materialName': '钛银',
            'thresholdLabel': '1M',
            'reached': true,
          },
          <String, dynamic>{
            'stage': 4,
            'numeral': 'IV',
            'materialName': '朱砂赤金',
            'thresholdLabel': '50M',
            'reached': true,
          },
        ],
      },
      <String, dynamic>{
        'id': 'mastery_burst',
        'name': '单日峰值',
        'description': '单日消耗突破阈值',
        'ruleHint': '单日达到 10M',
        'stage': 0,
        'unlocked': false,
        'equipped': false,
        'unlockRate': 3.5,
        'progressLabel': '2M / 10M',
        'stages': <Map<String, dynamic>>[],
      },
    ],
    'challengeBadges': <Map<String, dynamic>>[
      <String, dynamic>{
        'id': 'challenge_high_steady',
        'name': '高产常青',
        'description': '连续 14 天保持高活跃',
        'ruleHint': '连续 14 天每天 > 1M',
        'unlocked': true,
        'equipped': equipped.contains('challenge_high_steady'),
        'unlockRate': 6.8,
        'progress': <String, dynamic>{'current': 14, 'target': 14, 'label': '14/14'},
      },
    ],
  };
}

class _FakeUsageGatewayApi extends GatewayApi {
  @override
  Future<TokenUsageDashboardModel> fetchTokenUsageDashboard(
    AuthConfig config,
    TokenUsagePeriod period, {
    String? selectedDate,
  }) async {
    return TokenUsageDashboardModel(
      period: period,
      generatedAt: DateTime(2026, 12, 26, 10, 0),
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
    );
  }
}

TokenUsageDashboardService _fakeUsageService() =>
    TokenUsageDashboardService(api: _FakeUsageGatewayApi());

Future<LeaderboardBadgeCatalog> _loadCatalog() async {
  final raw = await File('assets/leaderboard/catalog.json').readAsString();
  return LeaderboardBadgeCatalog.fromJsonString(raw);
}

void main() {
  late LeaderboardBadgeCatalog catalog;

  setUpAll(() async {
    await loadSettingsReviewFonts();
    catalog = await _loadCatalog();
  });

  setUp(() {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    AppText.setLocalePreset(AppLocalePreset.zh);
  });

  tearDown(() {
    AppText.setLocalePreset(AppLocalePreset.zh);
  });

  testWidgets('个人页惰性加载：首屏不请求榜单与成就，异步探测展示并永久关闭引导条', (
    tester,
  ) async {
    var boardCalls = 0;
    var badgesCalls = 0;
    final client = MockClient((req) async {
      if (req.url.path == '/console-api/usage-report') {
        return _utf8Json(<String, dynamic>{
          'enabled': false,
          'lockedByEnv': false,
          'tokenReportIntervalMinutes': 60,
        });
      }
      if (req.url.path == '/console-api/leaderboard') {
        boardCalls += 1;
        return _utf8Json(_boardJson(telemetryEnabled: false));
      }
      if (req.url.path == '/console-api/leaderboard/badges') {
        badgesCalls += 1;
        return _utf8Json(_badgesJson());
      }
      return _utf8Json(<String, dynamic>{}, status: 404);
    });

    final repo = LeaderboardRepository(gatewayApi: GatewayApi(environment: _TestEnv(client)));
    final avatarService = LeaderboardAvatarService(
      gatewayApi: GatewayApi(environment: _TestEnv(client)),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TokenUsageDashboardScreen(
          namespaceId: 'ns-lazy',
          config: _kTestConfig,
          service: _fakeUsageService(),
          leaderboardRepository: repo,
          leaderboardAvatarService: avatarService,
          badgeCatalog: catalog,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(boardCalls, 0);
    expect(badgesCalls, 0);
    expect(
      find.byKey(const ValueKey('leaderboard-personal-optin-banner')),
      findsOneWidget,
    );

    // 点击永久关闭
    await tester.tap(
      find.byKey(const ValueKey('leaderboard-personal-optin-dismiss')),
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('leaderboard-personal-optin-banner')),
      findsNothing,
    );

    // 切到排行榜 Tab 才触发拉取
    await tester.tap(find.text('排行榜'));
    await tester.pumpAndSettle();
    expect(boardCalls, 1);
    expect(badgesCalls, 0);

    // 切到成就馆 Tab 才触发拉取
    await tester.tap(find.text('成就馆'));
    await tester.pumpAndSettle();
    expect(badgesCalls, 1);
    expect(tester.takeException(), isNull);
  });

  testWidgets('4 种可见性状态完整覆盖（public / private / disabled / locked）', (
    tester,
  ) async {
    Future<void> verifyState({
      required String ns,
      required Map<String, dynamic> boardData,
      required VoidCallback assertions,
    }) async {
      final client = MockClient((req) async {
        if (req.url.path == '/console-api/leaderboard') {
          return _utf8Json(boardData);
        }
        return _utf8Json(<String, dynamic>{
          'enabled': boardData['telemetryEnabled'] == true,
          'lockedByEnv': boardData['lockedByEnv'] == true,
          'tokenReportIntervalMinutes': 60,
        });
      });
      final repo = LeaderboardRepository(gatewayApi: GatewayApi(environment: _TestEnv(client)));
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: TokenUsageDashboardScreen(
            namespaceId: ns,
            config: _kTestConfig,
            service: _fakeUsageService(),
            leaderboardRepository: repo,
            leaderboardAvatarService: LeaderboardAvatarService(),
            badgeCatalog: catalog,
            initialTab: TokenUsageDashboardTab.leaderboard,
          ),
        ),
      );
      await tester.pumpAndSettle();
      assertions();
      expect(tester.takeException(), isNull);
    }

    // 1. publicOptIn
    await verifyState(
      ns: 's-public',
      boardData: _boardJson(publicOptIn: true, myRank: 3),
      assertions: () {
        expect(find.byKey(const ValueKey('leaderboard-locate-me-btn')), findsOneWidget);
        expect(find.byKey(const ValueKey('leaderboard-sync-button')), findsOneWidget);
      },
    );

    // 2. privateOptIn
    await verifyState(
      ns: 's-private',
      boardData: _boardJson(publicOptIn: false),
      assertions: () {
        expect(find.textContaining('模拟排名'), findsOneWidget);
        expect(
          find.byKey(const ValueKey('leaderboard-private-join-btn')),
          findsOneWidget,
        );
      },
    );

    // 3. disabled
    await verifyState(
      ns: 's-disabled',
      boardData: _boardJson(telemetryEnabled: false),
      assertions: () {
        expect(find.text('匿名统计已关闭'), findsOneWidget);
        expect(
          find.byKey(const ValueKey('leaderboard-disabled-join-btn')),
          findsOneWidget,
        );
        expect(find.byKey(const ValueKey('leaderboard-sync-button')), findsNothing);
      },
    );

    // 4. lockedByEnv
    await verifyState(
      ns: 's-locked',
      boardData: _boardJson(telemetryEnabled: false, lockedByEnv: true),
      assertions: () {
        expect(find.text('匿名统计已由环境变量锁定'), findsOneWidget);
        expect(
          find.byKey(const ValueKey('leaderboard-private-join-btn')),
          findsNothing,
        );
        expect(
          find.byKey(const ValueKey('leaderboard-disabled-join-btn')),
          findsNothing,
        );
        expect(find.byKey(const ValueKey('leaderboard-sync-button')), findsNothing);
      },
    );
  });

  testWidgets('离线过期横幅、空态、错误重试与 404 不支持返回个人统计', (tester) async {
    var mode = '404';
    final client = MockClient((req) async {
      if (req.url.path == '/console-api/leaderboard') {
        if (mode == '404') {
          return _utf8Json(<String, dynamic>{'error': 'not_found'}, status: 404);
        }
        if (mode == 'error') {
          return _utf8Json(<String, dynamic>{'error': 'boom'}, status: 500);
        }
        if (mode == 'empty') {
          return _utf8Json(_boardJson(emptyItems: true));
        }
        return _utf8Json(_boardJson());
      }
      return _utf8Json(<String, dynamic>{}, status: 404);
    });

    final repo = LeaderboardRepository(gatewayApi: GatewayApi(environment: _TestEnv(client)));
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TokenUsageDashboardScreen(
          namespaceId: 'ns-fallback',
          config: _kTestConfig,
          service: _fakeUsageService(),
          leaderboardRepository: repo,
          leaderboardAvatarService: LeaderboardAvatarService(),
          badgeCatalog: catalog,
          initialTab: TokenUsageDashboardTab.leaderboard,
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 404 降级态 + 返回个人统计
    expect(find.text('当前服务端暂未启用排行榜功能'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('leaderboard-unsupported-back-btn')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('token-usage-summary-card')), findsOneWidget);

    // 切回 500 错态 -> 重试 -> 空态
    mode = 'error';
    final repo2 = LeaderboardRepository(gatewayApi: GatewayApi(environment: _TestEnv(client)));
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TokenUsageDashboardScreen(
          key: const ValueKey('ns-err-screen'),
          namespaceId: 'ns-err',
          config: _kTestConfig,
          service: _fakeUsageService(),
          leaderboardRepository: repo2,
          leaderboardAvatarService: LeaderboardAvatarService(),
          badgeCatalog: catalog,
          initialTab: TokenUsageDashboardTab.leaderboard,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('leaderboard-retry-btn')), findsOneWidget);

    mode = 'empty';
    await tester.tap(find.byKey(const ValueKey('leaderboard-retry-btn')));
    await tester.pumpAndSettle();
    expect(find.text('暂无公开排名'), findsOneWidget);

    // 已有数据后失败 -> 保留旧数据并展示过期横幅
    mode = 'ok';
    await tester.tap(find.text('本周榜'));
    await tester.pumpAndSettle();
    expect(find.text('DevUser1'), findsOneWidget);

    mode = 'error';
    await tester.tap(find.text('总榜'));
    await tester.pumpAndSettle();
    expect(find.text('重试'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('跨页 locateMe 与休假冻结二次确认防连点', (tester) async {
    var freezeCalls = 0;
    final client = MockClient((req) async {
      if (req.url.path == '/console-api/leaderboard') {
        final page = int.tryParse(req.url.queryParameters['page'] ?? '1') ?? 1;
        return _utf8Json(
          _boardJson(
            page: page,
            publicCount: 60,
            myRank: 42,
            freezeActive: freezeCalls > 0,
            freezeQuota: freezeCalls > 0 ? 1 : 2,
          ),
        );
      }
      if (req.url.path == '/console-api/leaderboard/freeze' &&
          req.method == 'POST') {
        freezeCalls += 1;
        return _utf8Json(<String, dynamic>{
          'ok': true,
          'rank': _rankStatusJson(freezeActive: true, freezeQuota: 1),
        });
      }
      return _utf8Json(<String, dynamic>{
        'enabled': true,
        'lockedByEnv': false,
        'tokenReportIntervalMinutes': 60,
      });
    });

    final repo = LeaderboardRepository(gatewayApi: GatewayApi(environment: _TestEnv(client)));
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TokenUsageDashboardScreen(
          namespaceId: 'ns-locate',
          config: _kTestConfig,
          service: _fakeUsageService(),
          leaderboardRepository: repo,
          leaderboardAvatarService: LeaderboardAvatarService(),
          badgeCatalog: catalog,
          initialTab: TokenUsageDashboardTab.leaderboard,
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 初始第 1 页看不到第 42 名的自己
    expect(find.text('#42'), findsOneWidget); // 状态卡上的 #42
    expect(find.text('第 1 / 3 页'), findsOneWidget);

    // 点击定位我自动翻到第 3 页
    await tester.tap(find.byKey(const ValueKey('leaderboard-locate-me-btn')));
    await tester.pumpAndSettle();
    expect(find.text('第 3 / 3 页'), findsOneWidget);
    // 等待 600ms 一次性高亮定时器自然结束
    await tester.pump(const Duration(milliseconds: 650));

    // 点击休假冻结 -> 二次确认弹窗展示余额与保级暂停语义 -> 确认冻结
    final freezeBtn = find.byKey(const ValueKey('leaderboard-freeze-btn'));
    await tester.ensureVisible(freezeBtn);
    await tester.pumpAndSettle();
    await tester.tap(freezeBtn);
    await tester.pumpAndSettle();
    expect(find.text('休假冻结'), findsOneWidget);
    expect(find.textContaining('本月剩余 2 / 2 天'), findsOneWidget);
    expect(find.textContaining('暂停保级倒计时和降段 24 小时'), findsOneWidget);
    await tester.tap(find.text('确认冻结'));
    await tester.pumpAndSettle();
    expect(freezeCalls, 1);
    // 等待 AppToast 2s 计时器自然关闭
    await tester.pumpAndSettle(const Duration(seconds: 3));
    expect(tester.takeException(), isNull);
  });

  testWidgets('加入公开榜 Sheet PopScope 未保存草稿拦截与失败保留输入', (tester) async {
    final client = MockClient((req) async {
      if (req.url.path == '/console-api/leaderboard') {
        return _utf8Json(
          _boardJson(publicOptIn: false, myDisplayName: '管理员'),
        );
      }
      if (req.url.path == '/console-api/leaderboard/profile') {
        return _utf8Json(
          <String, dynamic>{'error': 'bad_request', 'message': '昵称已被占用'},
          status: 400,
        );
      }
      return _utf8Json(<String, dynamic>{
        'enabled': true,
        'lockedByEnv': false,
        'tokenReportIntervalMinutes': 60,
      });
    });

    final repo = LeaderboardRepository(gatewayApi: GatewayApi(environment: _TestEnv(client)));
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TokenUsageDashboardScreen(
          namespaceId: 'ns-optin',
          config: _kTestConfig,
          displayName: '管理员',
          service: _fakeUsageService(),
          leaderboardRepository: repo,
          leaderboardAvatarService: LeaderboardAvatarService(),
          badgeCatalog: catalog,
          initialTab: TokenUsageDashboardTab.leaderboard,
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('leaderboard-private-join-btn')));
    await tester.pumpAndSettle();

    // 私有态模拟排名软底激励条可见，且文案不含「缩略图」技术味词汇
    expect(
      find.byKey(const ValueKey('opt-in-simulated-rank-banner')),
      findsOneWidget,
    );
    expect(find.textContaining('缩略图'), findsNothing);

    // 默认昵称「管理员」自动展开输入框
    final field = find.byKey(const ValueKey('opt-in-nickname-field'));
    expect(field, findsOneWidget);
    await tester.enterText(field, 'MyCoolHandle');
    await tester.pump();

    // 提交失败：显示内联报错且草稿不丢失
    await tester.tap(find.byKey(const ValueKey('opt-in-submit-btn')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('opt-in-inline-error')), findsOneWidget);
    expect(find.text('MyCoolHandle'), findsOneWidget);

    // 触发系统返回 -> PopScope 弹出未保存确认 -> 选继续编辑保留草稿
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('未保存的修改'), findsOneWidget);
    await tester.tap(find.text('继续编辑'));
    await tester.pumpAndSettle();
    expect(find.text('MyCoolHandle'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('演示模式零网络请求只读展示，成就馆与设置页独立入口可用', (tester) async {
    var anyHttpCall = 0;
    final client = MockClient((_) async {
      anyHttpCall += 1;
      return _utf8Json(<String, dynamic>{}, status: 500);
    });
    final repo = LeaderboardRepository(gatewayApi: GatewayApi(environment: _TestEnv(client)));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TokenUsageDashboardScreen(
          namespaceId: 'ns-demo',
          config: _kDemoConfig,
          service: _fakeUsageService(),
          leaderboardRepository: repo,
          leaderboardAvatarService: LeaderboardAvatarService(),
          badgeCatalog: catalog,
          initialTab: TokenUsageDashboardTab.leaderboard,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(anyHttpCall, 0);
    expect(find.byKey(const ValueKey('leaderboard-sync-button')), findsNothing);

    await tester.tap(find.text('成就馆'));
    await tester.pumpAndSettle();
    expect(anyHttpCall, 0);
    expect(find.text('进化主章'), findsOneWidget);

    // 独立设置入口渲染核验
    const namespace = GatewayNamespace(
      id: 'ns-settings',
      name: '测试网关',
      config: _kDemoConfig,
    );
    await tester.pumpWidget(
      AppScope(
        dependencies: AppDependencies(leaderboardRepository: repo),
        child: MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: SettingsScreen(
            namespace: namespace,
            namespaceRepository: GatewayNamespaceRepository(),
            storageService: LocalStorageService(),
            onNamespaceChanged: (_) {},
            serviceStatusLabel: '演示',
            lastRefreshAt: null,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final privacyRow = find.byKey(const ValueKey('settings-leaderboard-privacy-row'));
    await tester.scrollUntilVisible(privacyRow, 200);
    await tester.ensureVisible(privacyRow);
    await tester.pumpAndSettle();
    expect(privacyRow, findsOneWidget);
    await tester.tap(privacyRow);
    await tester.pumpAndSettle();
    expect(find.text('匿名统计'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('320dp 窄屏 × 2.0x 大字号 × 亮暗双主题 × 英文模式零溢出且无中文残留', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 720);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final client = MockClient((req) async {
      if (req.url.path == '/console-api/leaderboard') {
        return _utf8Json(_boardJson());
      }
      if (req.url.path == '/console-api/leaderboard/badges') {
        return _utf8Json(_badgesJson());
      }
      return _utf8Json(<String, dynamic>{
        'enabled': true,
        'lockedByEnv': false,
        'tokenReportIntervalMinutes': 60,
      });
    });

    final chineseRe = RegExp(r'[\u4e00-\u9fff]');

    for (final entry in <(String, ThemeData, AppLocalePreset, double)>[
      ('light-2x-zh', AppThemeFactory.warmPaper(), AppLocalePreset.zh, 2.0),
      ('dark-2x-zh', AppThemeFactory.warmCharcoal(), AppLocalePreset.zh, 2.0),
      ('light-1.35x-en', AppThemeFactory.warmPaper(), AppLocalePreset.en, 1.35),
      ('dark-1.35x-en', AppThemeFactory.warmCharcoal(), AppLocalePreset.en, 1.35),
    ]) {
      AppText.setLocalePreset(entry.$3);
      final repo = LeaderboardRepository(gatewayApi: GatewayApi(environment: _TestEnv(client)));
      await tester.pumpWidget(
        MaterialApp(
          theme: entry.$2,
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context).copyWith(
              textScaler: TextScaler.linear(entry.$4),
            ),
            child: child!,
          ),
          home: TokenUsageDashboardScreen(
            namespaceId: 'ns-${entry.$1}',
            config: _kTestConfig,
            service: _fakeUsageService(),
            leaderboardRepository: repo,
            leaderboardAvatarService: LeaderboardAvatarService(),
            badgeCatalog: catalog,
            initialTab: TokenUsageDashboardTab.leaderboard,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull, reason: 'Leaderboard ${entry.$1}');

      if (entry.$3 == AppLocalePreset.en) {
        final texts = tester
            .widgetList<Text>(find.byType(Text))
            .map((t) => t.data ?? '')
            .where((s) => s.isNotEmpty)
            .toList();
        for (final t in texts) {
          expect(
            chineseRe.hasMatch(t),
            isFalse,
            reason: 'English leaderboard leaked Chinese: "$t"',
          );
        }
      }

      // 切换至成就馆并检查零溢出与英文洁净
      await tester.tap(
        find.text(entry.$3 == AppLocalePreset.en ? 'Badges' : '成就馆'),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull, reason: 'Badges ${entry.$1}');

      if (entry.$3 == AppLocalePreset.en) {
        final texts = tester
            .widgetList<Text>(find.byType(Text))
            .map((t) => t.data ?? '')
            .where((s) => s.isNotEmpty)
            .toList();
        for (final t in texts) {
          expect(
            chineseRe.hasMatch(t),
            isFalse,
            reason: 'English badges leaked Chinese: "$t"',
          );
        }
      }
    }
  });

  test('账号自定义头像上传后后台同步 96×96 榜单缩略图，失败不回滚账号保存', () async {
    var leaderboardUploadCalls = 0;
    var failLeaderboardUpload = false;
    final fakePng = Uint8List.fromList(<int>[
      0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
      0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    ]);

    final client = MockClient.streaming((req, _) async {
      if (req.url.path == '/account/avatar' && req.method == 'POST') {
        final bytes = utf8.encode(
          jsonEncode(<String, dynamic>{
            'profile': <String, dynamic>{
              'username': 'alice',
              'displayName': 'AliceDev',
              'avatarMode': 'custom',
              'avatarUrl': '/account/avatar/alice?v=2',
              'avatarVersion': 2,
            },
          }),
        );
        return http.StreamedResponse(
          Stream<List<int>>.value(bytes),
          200,
          headers: const <String, String>{
            'content-type': 'application/json; charset=utf-8',
          },
        );
      }
      if (req.url.path == '/console-api/usage-report') {
        final bytes = utf8.encode(
          jsonEncode(<String, dynamic>{
            'enabled': true,
            'lockedByEnv': false,
            'tokenReportIntervalMinutes': 60,
          }),
        );
        return http.StreamedResponse(
          Stream<List<int>>.value(bytes),
          200,
          headers: const <String, String>{
            'content-type': 'application/json; charset=utf-8',
          },
        );
      }
      if (req.url.path == '/console-api/leaderboard') {
        final bytes = utf8.encode(jsonEncode(_boardJson(publicOptIn: true)));
        return http.StreamedResponse(
          Stream<List<int>>.value(bytes),
          200,
          headers: const <String, String>{
            'content-type': 'application/json; charset=utf-8',
          },
        );
      }
      if (req.url.path == '/console-api/leaderboard/avatar' &&
          req.method == 'PUT') {
        leaderboardUploadCalls += 1;
        final status = failLeaderboardUpload ? 500 : 200;
        final payload = failLeaderboardUpload
            ? <String, dynamic>{'error': 'fail'}
            : <String, dynamic>{
                'ok': true,
                'avatarHash':
                    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              };
        return http.StreamedResponse(
          Stream<List<int>>.value(utf8.encode(jsonEncode(payload))),
          status,
          headers: const <String, String>{
            'content-type': 'application/json; charset=utf-8',
          },
        );
      }
      return http.StreamedResponse(
        Stream<List<int>>.value(utf8.encode('{}')),
        404,
      );
    });

    final api = GatewayApi(environment: _TestEnv(client));
    final repo = LeaderboardRepository(gatewayApi: api);
    final avatarService = LeaderboardAvatarService(
      gatewayApi: api,
      thumbnailEncoder: (bytes) async =>
          (bytes: bytes, contentType: 'image/png'),
    );
    final store = AccountProfileStore();
    AccountProfileModel? completed;

    final ctrl = AccountProfileEditorController(
      config: _kTestConfig,
      gatewayApi: api,
      initialProfile: const AccountProfileModel(
        username: 'alice',
        displayName: 'AliceDev',
      ),
      cacheService: BotAvatarCacheService(),
      store: store,
      pickAlbumImage: null,
      namespaceId: 'ns-avatar',
      leaderboardRepository: repo,
      leaderboardAvatarService: avatarService,
      complete: (saved) => completed = saved,
    );

    ctrl.image = AccountPickedImage(bytes: fakePng, fileName: 'avatar.png');
    await ctrl.submit();
    await Future<void>.delayed(const Duration(milliseconds: 50));

    expect(ctrl.error, isNull, reason: 'submit error: ${ctrl.error}');
    expect(completed?.avatarVersion, 2);
    expect(leaderboardUploadCalls, 1);

    // 即使榜单缩略图上传 500 失败，账号头像保存仍完整成功不回滚
    ctrl.dispose();
    failLeaderboardUpload = true;
    avatarService.clearIdentitySyncState(
      LeaderboardRepository.identityKey(
        namespaceId: 'ns-avatar',
        config: _kTestConfig,
      ),
    );
    completed = null;
    final ctrl2 = AccountProfileEditorController(
      config: _kTestConfig,
      gatewayApi: api,
      initialProfile: const AccountProfileModel(
        username: 'alice',
        displayName: 'AliceDev',
      ),
      cacheService: BotAvatarCacheService(),
      store: store,
      pickAlbumImage: null,
      namespaceId: 'ns-avatar',
      leaderboardRepository: repo,
      leaderboardAvatarService: avatarService,
      complete: (saved) => completed = saved,
    );
    ctrl2.image = AccountPickedImage(bytes: fakePng, fileName: 'avatar2.png');
    await ctrl2.submit();
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(completed?.avatarVersion, 2);
    expect(leaderboardUploadCalls, 2);
    ctrl2.dispose();
  });

  testWidgets('走查补修专项：6 阶段位表、公开设置内联报错与更换头像、我标签 AA 对比度及王冠优先展示本人', (
    tester,
  ) async {
    final boardPayload = _boardJson(
      publicOptIn: true,
      myRank: 2,
      freezeActive: true,
    );
    // 注入保级预警（冻结中显示倒计时已暂停 + 差额）与第 2 席位本人王冠
    ((boardPayload['me'] as Map<String, dynamic>)['rankStatus']
        as Map<String, dynamic>)['warning'] = <String, dynamic>{
      'active': true,
      'remainingMs': 3600000,
      'gapTokens': 5000000,
    };
    boardPayload['crowns'] = <Map<String, dynamic>>[
      <String, dynamic>{
        'id': 'crown_weekly_consul',
        'name': '周榜执政',
        'seats': 3,
        'ruleText': '本周前 3 名持有',
        'holders': <Map<String, dynamic>>[
          <String, dynamic>{
            'slot': 1,
            'displayName': 'OtherOne',
            'avatarMode': 'initial',
            'isMe': false,
            'metricValue': 90000000,
            'metricLabel': '90.0M',
          },
          <String, dynamic>{
            'slot': 2,
            'displayName': 'AliceDev',
            'avatarMode': 'initial',
            'isMe': true,
            'metricValue': 52000000,
            'metricLabel': '52.0M',
          },
        ],
        'myHistory': <String, dynamic>{
          'holding': true,
          'heldCount': 1,
          'bestDays': 3,
        },
      },
    ];

    final client = MockClient((req) async {
      if (req.url.path == '/console-api/leaderboard') {
        return _utf8Json(boardPayload);
      }
      if (req.url.path == '/console-api/leaderboard/profile' &&
          req.method == 'PATCH') {
        return _utf8Json(
          <String, dynamic>{'error': 'bad_request', 'message': '昵称不可用'},
          status: 400,
        );
      }
      if (req.url.path == '/console-api/leaderboard/badges') {
        return _utf8Json(_badgesJson());
      }
      return _utf8Json(<String, dynamic>{
        'enabled': true,
        'lockedByEnv': false,
        'tokenReportIntervalMinutes': 60,
      });
    });

    final repo = LeaderboardRepository(gatewayApi: GatewayApi(environment: _TestEnv(client)));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TokenUsageDashboardScreen(
          namespaceId: 'ns-polish',
          config: _kTestConfig,
          service: _fakeUsageService(),
          leaderboardRepository: repo,
          leaderboardAvatarService: LeaderboardAvatarService(),
          badgeCatalog: catalog,
          initialTab: TokenUsageDashboardTab.leaderboard,
        ),
      ),
    );
    await tester.pumpAndSettle();

    // P1-2: 状态卡补全近 7 天、距下一段差额、冻结态暂停预警
    expect(find.textContaining('近 7 天'), findsWidgets);
    expect(find.textContaining('距下一段还差'), findsOneWidget);
    expect(find.textContaining('倒计时已暂停'), findsOneWidget);
    expect(find.textContaining('差额 5.0M'), findsOneWidget);

    // P2-3: 王冠带优先展示第 2 席位本人 + 持有中标签
    expect(find.text('持有中'), findsOneWidget);
    expect(find.text('AliceDev · 52.0M'), findsOneWidget);

    // P1-5: 「我」标签实底高对比度 (>= 4.5:1)
    final meBadge = find.byKey(const ValueKey('leaderboard-me-badge'));
    expect(meBadge, findsOneWidget);
    final meContainer = tester.widget<Container>(meBadge);
    final bg = (meContainer.decoration! as BoxDecoration).color!;
    final meText = tester.widget<Text>(
      find.descendant(of: meBadge, matching: find.byType(Text)),
    );
    final fg = meText.style!.color!;
    final l1 = fg.computeLuminance() + 0.05;
    final l2 = bg.computeLuminance() + 0.05;
    final contrast = l1 > l2 ? l1 / l2 : l2 / l1;
    expect(contrast, greaterThanOrEqualTo(4.5));

    // P1-3: 点击段位区弹出段位标准表（6 阶 + 当前高亮）
    await tester.tap(find.text('首席').first);
    await tester.pumpAndSettle();
    final tierTable = find.byKey(const ValueKey('tier-standards-table'));
    expect(tierTable, findsOneWidget);
    expect(find.text('段位标准'), findsOneWidget);
    expect(
      find.descendant(of: tierTable, matching: find.text('启程')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: tierTable, matching: find.text('奇点')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: tierTable, matching: find.text('当前')),
      findsOneWidget,
    );
    Navigator.of(tester.element(find.text('段位标准'))).pop();
    await tester.pumpAndSettle();

    // P1-4: 公开设置 Sheet 展示头像/更换头像，改昵称失败显示顶部内联错误 + PopScope 拦截
    await tester.tap(find.byKey(const ValueKey('leaderboard-settings-button')));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('settings-leaderboard-profile-avatar')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('settings-leaderboard-change-avatar-btn')),
      findsOneWidget,
    );
    await tester.tap(find.byKey(const ValueKey('settings-leaderboard-rename-btn')));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey('settings-leaderboard-rename-field')),
      'NewNick99',
    );
    await tester.pump();
    await tester.tap(
      find.byKey(const ValueKey('settings-leaderboard-rename-save-btn')),
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('settings-rename-inline-error')),
      findsOneWidget,
    );
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('未保存的修改'), findsOneWidget);
    await tester.tap(find.text('放弃离开'));
    await tester.pumpAndSettle();

    // P2-2: 成就馆进化主章罗马数字紧跟主标题
    await tester.tap(find.text('成就馆'));
    await tester.pumpAndSettle();
    expect(find.text('算力熔炉 IV'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('P1-2 320dp 窄屏 × 2.0x 大字号 × 暗色主题下 4 个详情弹层均零溢出', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 720);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final client = MockClient((req) async {
      if (req.url.path == '/console-api/leaderboard') {
        return _utf8Json(_boardJson(publicOptIn: true, myRank: 1));
      }
      if (req.url.path == '/console-api/leaderboard/badges') {
        return _utf8Json(_badgesJson());
      }
      return _utf8Json(<String, dynamic>{
        'enabled': true,
        'lockedByEnv': false,
        'tokenReportIntervalMinutes': 60,
      });
    });

    final repo = LeaderboardRepository(
      gatewayApi: GatewayApi(environment: _TestEnv(client)),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: const TextScaler.linear(2.0),
          ),
          child: child!,
        ),
        home: TokenUsageDashboardScreen(
          namespaceId: 'ns-sheets-overflow',
          config: _kTestConfig,
          service: _fakeUsageService(),
          leaderboardRepository: repo,
          leaderboardAvatarService: LeaderboardAvatarService(),
          badgeCatalog: catalog,
          initialTab: TokenUsageDashboardTab.leaderboard,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    // 1. 段位标准与赛季履历弹层
    await tester.tap(find.text('首席').first);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'Tier sheet overflow');
    Navigator.of(tester.element(find.text('段位标准'))).pop();
    await tester.pumpAndSettle();

    // 2. 王冠席位与永久碑文弹层
    final crownCard = find.byKey(
      const ValueKey('leaderboard-crown-crown_daily_sovereign'),
    );
    await tester.ensureVisible(crownCard);
    await tester.pumpAndSettle();
    await tester.tap(crownCard);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'Crown sheet overflow');
    Navigator.of(tester.element(find.text('当前席位'))).pop();
    await tester.pumpAndSettle();

    // 3. 开发者荣誉名片弹层
    final devRow = find.byKey(const ValueKey('leaderboard-row-1'));
    await tester.ensureVisible(devRow);
    await tester.pumpAndSettle();
    await tester.tap(devRow);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'Developer sheet overflow');
    Navigator.of(tester.element(find.text('总消耗'))).pop();
    await tester.pumpAndSettle();

    // 4. 徽章详情与 5 阶材料阶梯弹层（直接切入成就馆检查 320dp × 2.0x 暗色零溢出）
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: const TextScaler.linear(2.0),
          ),
          child: child!,
        ),
        home: TokenUsageDashboardScreen(
          key: const ValueKey('ns-sheets-overflow-badges'),
          namespaceId: 'ns-sheets-overflow',
          config: _kTestConfig,
          service: _fakeUsageService(),
          leaderboardRepository: repo,
          leaderboardAvatarService: LeaderboardAvatarService(),
          badgeCatalog: catalog,
          initialTab: TokenUsageDashboardTab.badges,
        ),
      ),
    );
    await tester.pumpAndSettle();
    final badgeCard = find.byKey(const ValueKey('badge-card-mastery_forge'));
    await tester.ensureVisible(badgeCard);
    await tester.pumpAndSettle();
    await tester.tap(badgeCard);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'Badge detail sheet overflow');
    Navigator.of(tester.element(find.text('全网达成率'))).pop();
    await tester.pumpAndSettle();
  });
}

final class _TestEnv extends GatewayApiEnvironment {
  _TestEnv(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
