import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart' show sha256;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/account_profile.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';
import 'package:rcodex_protocol/models/leaderboard_settings.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:remote_vibecoding_mobile/features/usage/leaderboard/data/leaderboard_avatar_service.dart';
import 'package:remote_vibecoding_mobile/features/usage/leaderboard/data/leaderboard_repository.dart';
import 'package:remote_vibecoding_mobile/features/usage/leaderboard/state/badges_controller.dart';
import 'package:remote_vibecoding_mobile/features/usage/leaderboard/state/board_controller.dart';
import 'package:remote_vibecoding_mobile/features/usage/leaderboard/state/public_profile_controller.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _cfg = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'alice',
  token: 'tok-secret-123',
);

const _demoCfg = AuthConfig(
  baseUrl: 'demo://local',
  username: 'demo',
  token: 'demo',
);

http.Response _jsonRes(Object body, [int status = 200]) => http.Response.bytes(
  utf8.encode(jsonEncode(body)),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Map<String, dynamic> _boardJson({
  String period = 'today',
  int page = 1,
  bool telemetryEnabled = true,
  bool lockedByEnv = false,
  bool publicOptIn = true,
  int? rank = 1,
  int cooldown = 0,
  List<Map<String, dynamic>> lostCrowns = const [],
}) {
  return <String, dynamic>{
    'period': period,
    'windowLabel': period,
    'updatedAt': '2026-12-26T09:00:00.000Z',
    'totalParticipants': 120,
    'publicCount': 40,
    'maxTokensInBoard': 1000000,
    'page': page,
    'pageSize': 20,
    'telemetryEnabled': telemetryEnabled,
    'lockedByEnv': lockedByEnv,
    'tokenReportIntervalMinutes': 360,
    'lastSyncedAt': '2026-12-26T08:50:00.000Z',
    'syncCooldownRemainingSec': cooldown,
    'crowns': <Object>[],
    'lostCrowns': lostCrowns,
    'items': <Map<String, dynamic>>[
      <String, dynamic>{
        'rank': rank ?? 1,
        'isMe': publicOptIn,
        'rankTierId': 'tier_artisan_bronze',
        'rankTierName': '匠师',
        'rankWarning': false,
        'displayName': 'Alice',
        'avatarMode': 'default',
        'heldCrownIds': <String>[],
        'totalTokens': 500000,
        'cacheHitRate': 0.75,
        'streakDays': 5,
        'equippedBadges': <Object>[],
      },
    ],
    'me': telemetryEnabled
        ? <String, dynamic>{
            'publicOptIn': publicOptIn,
            'rank': publicOptIn ? rank : null,
            'simulatedRank': publicOptIn ? null : 12,
            'beatPercent': 88.5,
            'gapToAbove': 10000,
            'displayName': 'Alice',
            'avatarMode': 'default',
            'heldCrownIds': <String>[],
            'totalTokens': 500000,
            'cacheHitRate': 0.75,
            'streakDays': 5,
            'equippedBadges': <Object>[],
            'rankStatus': <String, dynamic>{
              'tierId': 'tier_artisan_bronze',
              'tierName': '匠师',
              'rolling7dTokens': 500000,
              'freeze': <String, dynamic>{
                'active': false,
                'remainingMs': 0,
                'quotaRemaining': 2,
                'quotaTotal': 2,
              },
              'seasonHistory': <Object>[],
            },
          }
        : null,
  };
}

Map<String, dynamic> _showcaseJson({
  List<String> equipped = const <String>['m1', 'm2', 'm3'],
}) {
  return <String, dynamic>{
    'version': 3,
    'unlockedCount': 4,
    'equippedIds': equipped,
    'masteryTotalStages': 25,
    'masteryUnlockedStages': 4,
    'challengeTotal': 6,
    'challengeUnlocked': 1,
    'rankStatus': <String, dynamic>{
      'tierId': 'tier_artisan_bronze',
      'tierName': '匠师',
      'rolling7dTokens': 500000,
      'freeze': <String, dynamic>{
        'active': false,
        'remainingMs': 0,
        'quotaRemaining': 2,
        'quotaTotal': 2,
      },
      'seasonHistory': <Object>[],
    },
    'masteryBadges': <Map<String, dynamic>>[
      for (final id in <String>['m1', 'm2', 'm3'])
        <String, dynamic>{
          'id': id,
          'name': id,
          'description': id,
          'ruleHint': '',
          'stage': 1,
          'maxStage': 5,
          'equipped': equipped.contains(id),
          'unlockRate': 10,
          'currentValue': 100,
          'progressRatio': 0.5,
          'progressLabel': '100',
          'stages': <Object>[],
        },
    ],
    'challengeBadges': <Map<String, dynamic>>[
      <String, dynamic>{
        'id': 'c1',
        'name': 'c1',
        'description': 'c1',
        'ruleHint': '',
        'unlocked': true,
        'equipped': equipped.contains('c1'),
        'unlockRate': 5,
        'progress': <String, dynamic>{
          'current': 1,
          'target': 1,
          'ratio': 1,
          'label': '1/1',
        },
      },
    ],
  };
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues(<String, Object>{});
  });

  test('快速切周期乱序返回丢弃旧结果，身份键不含明文 token，切换身份清缓存', () async {
    final todayCompleter = Completer<http.Response>();
    final weekCompleter = Completer<http.Response>();
    final client = MockClient((req) {
      if (req.url.queryParameters['period'] == 'today') {
        return todayCompleter.future;
      }
      return weekCompleter.future;
    });
    addTearDown(client.close);

    final idKey = LeaderboardRepository.identityKey(
      namespaceId: 'ns-1',
      config: _cfg,
    );
    expect(idKey, isNot(contains('tok-secret-123')));

    final repo = LeaderboardRepository(
      gatewayApi: GatewayApi(environment: _TestEnv(client)),
    );
    addTearDown(repo.dispose);
    final ctrl = LeaderboardBoardController(
      identityKey: idKey,
      config: _cfg,
      repository: repo,
    );
    addTearDown(ctrl.dispose);

    final f1 = ctrl.load();
    final f2 = ctrl.selectPeriod(LeaderboardPeriod.week);

    // 故意让 week 先返回、旧 today 后返回
    weekCompleter.complete(_jsonRes(_boardJson(period: 'week')));
    await f2;
    expect(ctrl.board?.period, LeaderboardPeriod.week);

    todayCompleter.complete(_jsonRes(_boardJson(period: 'today')));
    await f1;
    expect(ctrl.board?.period, LeaderboardPeriod.week);

    // 清理身份应清空控制器状态
    repo.clearIdentity(idKey);
    await Future<void>.delayed(Duration.zero);
    expect(ctrl.board, isNull);
    expect(ctrl.status, LeaderboardLoadStatus.idle);
  });

  test('演示模式零网络请求且截断写入', () async {
    var networkCalls = 0;
    final client = MockClient((req) async {
      networkCalls += 1;
      return _jsonRes(<String, dynamic>{'error': 'unexpected'}, 500);
    });
    addTearDown(client.close);

    final repo = LeaderboardRepository(
      gatewayApi: GatewayApi(environment: _TestEnv(client)),
    );
    addTearDown(repo.dispose);
    final idKey = LeaderboardRepository.identityKey(
      namespaceId: 'demo',
      config: _demoCfg,
    );

    final board = await repo.fetchBoard(idKey: idKey, config: _demoCfg);
    final badges = await repo.fetchBadges(idKey: idKey, config: _demoCfg);
    expect(board.items, isNotEmpty);
    expect(badges.masteryBadges.length, 5);
    expect(badges.challengeBadges.length, 6);
    expect(networkCalls, 0);

    await expectLater(
      repo.sync(idKey: idKey, config: _demoCfg),
      throwsA(isA<LeaderboardDemoReadOnlyException>()),
    );
    expect(networkCalls, 0);
  });

  test('加入部分成功自动回读真实状态；撤榜抢占取消未发公开写', () async {
    var telemetryEnabled = false;
    final firstPatchStarted = Completer<void>();
    final releaseFirstPatch = Completer<void>();
    final patchBodies = <Map<String, dynamic>>[];

    final client = MockClient((req) async {
      final path = req.url.path;
      if (path.endsWith('/console-api/usage-report') && req.method == 'GET') {
        return _jsonRes(<String, dynamic>{
          'enabled': telemetryEnabled,
          'lockedByEnv': false,
          'tokenReportIntervalMinutes': 360,
        });
      }
      if (path.endsWith('/console-api/leaderboard') && req.method == 'GET') {
        return _jsonRes(
          _boardJson(telemetryEnabled: telemetryEnabled, publicOptIn: false),
        );
      }
      if (path.endsWith('/console-api/leaderboard/profile') &&
          req.method == 'PATCH') {
        final body = jsonDecode(req.body) as Map<String, dynamic>;
        patchBodies.add(body);
        if (patchBodies.length == 1) {
          // 模拟服务端已开启统计，但转发公开名片失败（503）
          telemetryEnabled = true;
          return _jsonRes(<String, dynamic>{'error': 'relay_unavailable'}, 503);
        }
        if (patchBodies.length == 2) {
          firstPatchStarted.complete();
          await releaseFirstPatch.future;
          return _jsonRes(<String, dynamic>{
            'ok': true,
            'profile': <String, dynamic>{'publicOptIn': true},
          });
        }
        return _jsonRes(<String, dynamic>{
          'ok': true,
          'profile': <String, dynamic>{'publicOptIn': false},
        });
      }
      return _jsonRes(<String, dynamic>{'error': 'not_found'}, 404);
    });
    addTearDown(client.close);

    final repo = LeaderboardRepository(
      gatewayApi: GatewayApi(environment: _TestEnv(client)),
    );
    addTearDown(repo.dispose);
    final idKey = LeaderboardRepository.identityKey(
      namespaceId: 'ns-1',
      config: _cfg,
    );
    final profileCtrl = LeaderboardPublicProfileController(
      namespaceId: 'ns-1',
      identityKey: idKey,
      config: _cfg,
      repository: repo,
    );
    addTearDown(profileCtrl.dispose);

    // 1. 部分成功：统计已开但公开失败 -> 自动回读体现真实开关
    final res = await profileCtrl.joinLeaderboard(
      displayName: '铁血战马',
      originalAccountName: '管理员',
      enableTelemetryIfNeeded: true,
    );
    expect(res.ok, isFalse);
    expect(profileCtrl.telemetryEnabled, isTrue);
    expect(profileCtrl.publicOptIn, isFalse);
    expect(profileCtrl.partialNotice, isNotNull);

    // 2. 撤榜抢占取消排队中未发送的公开写入
    final inFlightJoin = repo.patchProfile(
      idKey: idKey,
      config: _cfg,
      input: const LeaderboardProfilePatchInput(publicOptIn: true),
    );
    await firstPatchStarted.future;

    final queuedJoin = repo.patchProfile(
      idKey: idKey,
      config: _cfg,
      input: const LeaderboardProfilePatchInput(displayName: '会被取消'),
    );
    final preemptOptOut = repo.patchProfile(
      idKey: idKey,
      config: _cfg,
      input: const LeaderboardProfilePatchInput(publicOptIn: false),
      preemptPrevious: true,
    );

    releaseFirstPatch.complete();
    await inFlightJoin;
    await expectLater(
      queuedJoin,
      throwsA(isA<LeaderboardWriteSupersededException>()),
    );
    final out = await preemptOptOut;
    expect(out.publicOptIn, isFalse);
    // 被抢占的那条改名请求根本没发到网络
    expect(patchBodies.any((b) => b['displayName'] == '会被取消'), isFalse);
  });

  test('佩戴上限本地拦截、失败回滚、429 冷却按假时钟恢复与事件去重', () async {
    var clockNow = DateTime.utc(2026, 12, 26, 9, 0, 0);
    var patchCount = 0;

    final client = MockClient((req) async {
      final path = req.url.path;
      if (path.endsWith('/console-api/leaderboard/badges')) {
        return _jsonRes(_showcaseJson());
      }
      if (path.endsWith('/console-api/leaderboard/profile')) {
        patchCount += 1;
        return _jsonRes(<String, dynamic>{'error': 'profile_busy'}, 429);
      }
      if (path.endsWith('/console-api/leaderboard/sync')) {
        return _jsonRes(<String, dynamic>{
          'error': 'sync_cooldown',
          'retryAfterSec': 45,
        }, 429);
      }
      if (path.endsWith('/console-api/leaderboard')) {
        return _jsonRes(
          _boardJson(
            lostCrowns: <Map<String, dynamic>>[
              <String, dynamic>{
                'crownId': 'crown_daily_sovereign',
                'crownName': '当日算力王冠',
                'takenByName': 'Bob',
                'gapLabel': '10M',
                'lostAt': '2026-12-26T08:00:00.000Z',
              },
            ],
          ),
        );
      }
      return _jsonRes(<String, dynamic>{'error': 'not_found'}, 404);
    });
    addTearDown(client.close);

    final repo = LeaderboardRepository(
      gatewayApi: GatewayApi(environment: _TestEnv(client)),
      clock: () => clockNow,
    );
    addTearDown(repo.dispose);
    final idKey = LeaderboardRepository.identityKey(
      namespaceId: 'ns-1',
      config: _cfg,
    );

    final badgesCtrl = LeaderboardBadgesController(
      identityKey: idKey,
      config: _cfg,
      repository: repo,
    );
    addTearDown(badgesCtrl.dispose);
    await badgesCtrl.load();

    // 第 4 枚本地直接拦截，0 HTTP 请求
    final limitRes = await badgesCtrl.togglePin('c1');
    expect(limitRes.ok, isFalse);
    expect(limitRes.limitReached, isTrue);
    expect(patchCount, 0);

    // 取消 1 枚但后端报错 -> 乐观状态必须回滚回 3 枚
    final failRes = await badgesCtrl.togglePin('m1');
    expect(failRes.ok, isFalse);
    expect(patchCount, 1);
    expect(badgesCtrl.showcase?.equippedIds, <String>['m1', 'm2', 'm3']);

    // 429 冷却按假时钟推进后恢复 + lostCrowns 去重仅回调一次
    final receivedLost = <LeaderboardLostCrownEventModel>[];
    final boardCtrl = LeaderboardBoardController(
      identityKey: idKey,
      config: _cfg,
      repository: repo,
      onLostCrowns: receivedLost.addAll,
    );
    addTearDown(boardCtrl.dispose);

    await boardCtrl.load();
    await boardCtrl.load(forceRefresh: true);
    expect(receivedLost.length, 1);

    final syncRes = await boardCtrl.syncNow();
    expect(syncRes.ok, isFalse);
    expect(boardCtrl.syncCooldownSeconds, 45);

    clockNow = clockNow.add(const Duration(seconds: 46));
    boardCtrl.onAppResumed();
    expect(boardCtrl.syncCooldownSeconds, 0);
  });

  test('头像缩略图同步：同 hash 跳过、avatarVersion 变更中止且校验并发与代理路径', () async {
    final fakePng = Uint8List.fromList(<int>[
      0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
      0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    ]);
    final thumbHash = sha256.convert(fakePng).toString();
    var uploadCalls = 0;

    final client = MockClient((req) async {
      if (req.method == 'PUT' && req.url.path.endsWith('/leaderboard/avatar')) {
        uploadCalls += 1;
        return _jsonRes(<String, dynamic>{'ok': true, 'avatarHash': thumbHash});
      }
      return _jsonRes(<String, dynamic>{'error': 'not_found'}, 404);
    });
    addTearDown(client.close);

    final encodeCompleter = Completer<({Uint8List bytes, String contentType})?>();
    var stillCurrent = true;
    final service = LeaderboardAvatarService(
      gatewayApi: GatewayApi(environment: _TestEnv(client)),
      thumbnailEncoder: (src) => encodeCompleter.future,
    );

    const profile = AccountProfileModel(
      username: 'alice',
      displayName: 'Alice',
      avatarMode: AccountAvatarMode.custom,
      avatarVersion: 2,
    );

    // 1. 编码完成前头像版本变化 -> 不上传
    final abortedFuture = service.syncAccountAvatarThumbnail(
      identityKey: 'id-1',
      config: _cfg,
      profile: profile,
      sourceBytes: fakePng,
      telemetryEnabled: true,
      lockedByEnv: false,
      isPublicOptIn: true,
      isStillCurrent: () => stillCurrent,
    );
    stillCurrent = false;
    encodeCompleter.complete((bytes: fakePng, contentType: 'image/png'));
    final aborted = await abortedFuture;
    expect(aborted.uploaded, isFalse);
    expect(uploadCalls, 0);

    // 2. 正常上传一次，随后相同版本与 hash 自动跳过
    final service2 = LeaderboardAvatarService(
      gatewayApi: GatewayApi(environment: _TestEnv(client)),
      thumbnailEncoder: (src) async => (bytes: fakePng, contentType: 'image/png'),
    );
    final first = await service2.syncAccountAvatarThumbnail(
      identityKey: 'id-1',
      config: _cfg,
      profile: profile,
      sourceBytes: fakePng,
      telemetryEnabled: true,
      lockedByEnv: false,
      isPublicOptIn: true,
      isStillCurrent: () => true,
    );
    expect(first.uploaded, isTrue);
    expect(uploadCalls, 1);

    final second = await service2.syncAccountAvatarThumbnail(
      identityKey: 'id-1',
      config: _cfg,
      profile: profile,
      sourceBytes: fakePng,
      telemetryEnabled: true,
      lockedByEnv: false,
      isPublicOptIn: true,
      isStillCurrent: () => true,
    );
    expect(second.uploaded, isFalse);
    expect(uploadCalls, 1);
    // P1-3c: 默认装配磁盘缓存目录提供器
    expect(service2.cacheDirectoryProvider, isNotNull);
  });

  test('P1-1 失效事件驱动榜单与成就馆按可见态立即刷新或切入强刷', () async {
    var boardLoads = 0;
    var badgesLoads = 0;
    final client = MockClient((req) async {
      if (req.url.path == '/console-api/leaderboard') {
        boardLoads += 1;
        return _jsonRes(_boardJson());
      }
      if (req.url.path == '/console-api/leaderboard/badges') {
        badgesLoads += 1;
        return _jsonRes(_showcaseJson());
      }
      if (req.url.path == '/console-api/leaderboard/profile') {
        return _jsonRes(<String, dynamic>{
          'ok': true,
          'publicOptIn': true,
          'displayName': 'AliceRenamed',
        });
      }
      return _jsonRes(<String, dynamic>{
        'enabled': true,
        'lockedByEnv': false,
        'tokenReportIntervalMinutes': 60,
      });
    });

    final repo = LeaderboardRepository(
      gatewayApi: GatewayApi(environment: _TestEnv(client)),
    );
    final idKey = LeaderboardRepository.identityKey(
      namespaceId: 'ns-invalidation',
      config: _cfg,
    );
    final boardCtrl = LeaderboardBoardController(
      identityKey: idKey,
      config: _cfg,
      repository: repo,
    );
    final badgesCtrl = LeaderboardBadgesController(
      identityKey: idKey,
      config: _cfg,
      repository: repo,
    );

    // 榜单前台可见，成就馆后台不可见
    boardCtrl.setActive(true);
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(boardLoads, 1);
    expect(badgesLoads, 0);

    // 触发资料更新失效：前台榜单立刻刷新，后台成就馆置 dirty
    await repo.patchProfile(
      idKey: idKey,
      config: _cfg,
      input: const LeaderboardProfilePatchInput(displayName: 'AliceRenamed'),
    );
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(boardLoads, 2);
    expect(badgesCtrl.dirty, isTrue);
    expect(badgesLoads, 0);

    // 切入成就馆 -> 按 dirty 自动强刷
    badgesCtrl.setActive(true);
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(badgesLoads, 1);
    expect(badgesCtrl.dirty, isFalse);

    boardCtrl.dispose();
    badgesCtrl.dispose();
    repo.dispose();
  });

  test('P1-2 首次加入部分失败且回读榜单再失败时，仍正确写入 partialNotice 不抛空断言', () async {
    var reportCalls = 0;
    final client = MockClient((req) async {
      if (req.url.path == '/console-api/usage-report') {
        reportCalls += 1;
        // 首次为关闭，部分失败后回读变为已开启
        return _jsonRes(<String, dynamic>{
          'enabled': reportCalls > 1,
          'lockedByEnv': false,
          'tokenReportIntervalMinutes': 60,
        });
      }
      if (req.url.path == '/console-api/leaderboard/profile') {
        return _jsonRes(<String, dynamic>{'error': 'upstream_fail'}, 502);
      }
      if (req.url.path == '/console-api/leaderboard') {
        return _jsonRes(<String, dynamic>{'error': 'board_down'}, 503);
      }
      return _jsonRes(<String, dynamic>{}, 404);
    });

    final repo = LeaderboardRepository(
      gatewayApi: GatewayApi(environment: _TestEnv(client)),
    );
    final idKey = LeaderboardRepository.identityKey(
      namespaceId: 'ns-partial',
      config: _cfg,
    );
    final ctrl = LeaderboardPublicProfileController(
      namespaceId: 'ns-partial',
      identityKey: idKey,
      config: _cfg,
      repository: repo,
    );

    await ctrl.loadSettings();
    expect(ctrl.telemetryEnabled, isFalse);
    expect(ctrl.latestBoardProbe, isNull);

    final res = await ctrl.joinLeaderboard(
      displayName: 'NewHandle',
      originalAccountName: '管理员',
      enableTelemetryIfNeeded: true,
    );
    expect(res.ok, isFalse);
    expect(ctrl.telemetryEnabled, isTrue);
    expect(ctrl.latestBoardProbe, isNull);
    expect(ctrl.partialNotice, isNotNull);
    expect(ctrl.partialNotice, contains('匿名统计已开启'));

    ctrl.dispose();
    repo.dispose();
  });

  test('P1-1 英文模式下控制器提示、partialNotice 与协议错误码映射均零中文残留', () async {
    final chineseRe = RegExp(r'[\u4e00-\u9fff]');
    AppText.setLocalePreset(AppLocalePreset.en);
    addTearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

    var statusToReturn = 400;
    var codeToReturn = 'display_name_required';
    var reportCalls = 0;

    final client = MockClient((req) async {
      if (req.url.path == '/console-api/leaderboard/badges') {
        return _jsonRes(_showcaseJson());
      }
      if (req.url.path == '/console-api/leaderboard/sync') {
        return _jsonRes(
          <String, dynamic>{'error': 'sync_cooldown', 'retryAfterSec': 42},
          429,
        );
      }
      if (req.url.path == '/console-api/usage-report') {
        reportCalls += 1;
        return _jsonRes(<String, dynamic>{
          'enabled': reportCalls > 1,
          'lockedByEnv': false,
          'tokenReportIntervalMinutes': 60,
        });
      }
      if (req.url.path == '/console-api/leaderboard/profile') {
        return _jsonRes(<String, dynamic>{'error': codeToReturn}, statusToReturn);
      }
      if (req.url.path == '/console-api/leaderboard') {
        return _jsonRes(_boardJson(publicOptIn: false));
      }
      return _jsonRes(<String, dynamic>{'error': codeToReturn}, statusToReturn);
    });

    final api = GatewayApi(environment: _TestEnv(client));
    final repo = LeaderboardRepository(gatewayApi: api);
    final idKey = LeaderboardRepository.identityKey(
      namespaceId: 'ns-en-i18n',
      config: _cfg,
    );

    // 1. 成就佩戴上限第 4 枚拦截提示零中文
    final badgesCtrl = LeaderboardBadgesController(
      identityKey: idKey,
      config: _cfg,
      repository: repo,
    );
    await badgesCtrl.load();
    final pinRes = await badgesCtrl.togglePin('c1');
    expect(pinRes.limitReached, isTrue);
    expect(pinRes.errorMessage, isNotNull);
    expect(chineseRe.hasMatch(pinRes.errorMessage!), isFalse);

    // 2. 429 与冷却倒计时提示零中文
    final boardCtrl = LeaderboardBoardController(
      identityKey: idKey,
      config: _cfg,
      repository: repo,
    );
    final sync429 = await boardCtrl.syncNow();
    expect(sync429.ok, isFalse);
    expect(chineseRe.hasMatch(sync429.errorMessage ?? ''), isFalse);
    final cooling = await boardCtrl.syncNow();
    expect(cooling.ok, isFalse);
    expect(cooling.errorMessage, contains('42s'));
    expect(chineseRe.hasMatch(cooling.errorMessage ?? ''), isFalse);

    // 3. 非法昵称、partialNotice 与 display_name_required 及全量协议错误码映射零中文
    final profileCtrl = LeaderboardPublicProfileController(
      namespaceId: 'ns-en-i18n',
      identityKey: idKey,
      config: _cfg,
      repository: repo,
    );
    await profileCtrl.loadSettings();
    final badName = await profileCtrl.joinLeaderboard(
      displayName: '管理员',
      originalAccountName: '管理员',
      enableTelemetryIfNeeded: true,
    );
    expect(badName.ok, isFalse);
    expect(chineseRe.hasMatch(badName.errorMessage ?? ''), isFalse);

    final partial = await profileCtrl.joinLeaderboard(
      displayName: 'ValidEnglishHandle',
      originalAccountName: '管理员',
      enableTelemetryIfNeeded: true,
    );
    expect(partial.ok, isFalse);
    expect(chineseRe.hasMatch(partial.errorMessage ?? ''), isFalse);
    expect(profileCtrl.partialNotice, isNotNull);
    expect(chineseRe.hasMatch(profileCtrl.partialNotice!), isFalse);

    const errorCases = <(int, String)>[
      (401, 'unauthorized'),
      (403, 'forbidden'),
      (409, 'telemetry_disabled'),
      (403, 'usage_report_locked'),
      (429, 'sync_cooldown'),
      (409, 'already_frozen'),
      (409, 'freeze_quota_exhausted'),
      (400, 'invalid_nickname'),
      (400, 'display_name_required'),
      (400, 'invalid_report_interval'),
      (413, 'avatar_too_large'),
      (400, 'invalid_avatar'),
      (409, 'avatar_changed'),
      (409, 'identity_conflict'),
      (429, 'profile_busy'),
      (429, 'rate_limited'),
      (503, 'relay_unavailable'),
      (413, 'unknown_413'),
    ];
    for (final (status, code) in errorCases) {
      statusToReturn = status;
      codeToReturn = code;
      try {
        await api.patchLeaderboardProfile(
          _cfg,
          const LeaderboardProfilePatchInput(publicOptIn: true),
        );
        fail('Expected GatewayApiException for $status/$code');
      } on GatewayApiException catch (e) {
        expect(
          chineseRe.hasMatch(e.message),
          isFalse,
          reason: 'Leaked Chinese for $status/$code: ${e.message}',
        );
      }
    }

    badgesCtrl.dispose();
    boardCtrl.dispose();
    profileCtrl.dispose();
    repo.dispose();
  });
}

final class _TestEnv extends GatewayApiEnvironment {
  _TestEnv(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
