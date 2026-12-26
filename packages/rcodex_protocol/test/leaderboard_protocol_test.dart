import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart' show sha256;
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/contracts/gateway_transport.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';
import 'package:rcodex_protocol/models/leaderboard_settings.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:test/test.dart';

const _directConfig = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'alice',
  token: 'secret-user-token',
);

final Uint8List _validPng = Uint8List.fromList(<int>[
  0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
  0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
]);

final Uint8List _validWebp = Uint8List.fromList(<int>[
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

Map<String, dynamic> _boardFixture({
  bool telemetryEnabled = true,
  bool lockedByEnv = false,
  bool includeMe = true,
  bool publicOptIn = true,
  String? avatarHash,
}) {
  return <String, dynamic>{
    'period': 'week',
    'windowLabel': '近 7 天',
    'updatedAt': '2026-12-26T09:00:00.000Z',
    'totalParticipants': 860,
    'publicCount': 428,
    'maxTokensInBoard': 1200000000,
    'page': 2,
    'pageSize': 20,
    'telemetryEnabled': telemetryEnabled,
    'lockedByEnv': lockedByEnv,
    'tokenReportIntervalMinutes': 360,
    'lastSyncedAt': '2026-12-26T08:55:00.000Z',
    'syncCooldownRemainingSec': 18,
    'unknownExtraField': 'ignored',
    'crowns': <Map<String, dynamic>>[
      <String, dynamic>{
        'id': 'crown_daily_sovereign',
        'name': '当日算力王冠',
        'seats': 1,
        'ruleText': '当日总 Token 榜首',
        'holders': <Map<String, dynamic>>[
          <String, dynamic>{
            'slot': 1,
            'displayName': 'Alice',
            'isMe': true,
            'metricValue': 90000000,
            'metricLabel': '90M',
            'avatarMode': avatarHash != null ? 'custom' : 'default',
            'avatarPresetId': null,
            'avatarHash': avatarHash,
            'avatarUrl': avatarHash != null
                ? '/console-api/leaderboard/avatars/$avatarHash'
                : null,
          },
        ],
        'myHistory': <String, dynamic>{
          'holding': true,
          'heldCount': 3,
          'bestDays': 2,
          'gapToSeatLabel': null,
        },
      },
    ],
    'lostCrowns': <Map<String, dynamic>>[
      <String, dynamic>{
        'crownId': 'crown_weekly_consul',
        'crownName': '周度执政官',
        'takenByName': 'Bob',
        'gapLabel': '120M',
        'lostAt': '2026-12-26T08:00:00.000Z',
      },
    ],
    'items': <Map<String, dynamic>>[
      <String, dynamic>{
        'rank': 21,
        'isMe': true,
        'rankTierId': 'tier_artisan_bronze',
        'rankTierName': '青铜匠师',
        'rankWarning': false,
        'displayName': 'Alice',
        'avatarMode': 'custom',
        'avatarPresetId': null,
        'avatarHash': avatarHash,
        'avatarUrl': avatarHash != null
            ? '/console-api/leaderboard/avatars/$avatarHash'
            : null,
        'heldCrownIds': <String>['crown_daily_sovereign'],
        'totalTokens': 350000000,
        'cacheHitRate': 0.724,
        'streakDays': 9,
        'equippedBadges': <Map<String, dynamic>>[
          <String, dynamic>{'id': 'mastery_forge', 'name': '算力熔炉', 'stage': 3},
        ],
      },
    ],
    'me': includeMe
        ? <String, dynamic>{
            'publicOptIn': publicOptIn,
            'rank': publicOptIn ? 21 : null,
            'simulatedRank': publicOptIn ? null : 21,
            'beatPercent': 95.4,
            'gapToAbove': 12500000,
            'displayName': 'Alice',
            'avatarMode': 'default',
            'avatarPresetId': null,
            'avatarHash': null,
            'avatarUrl': null,
            'heldCrownIds': <String>['crown_daily_sovereign'],
            'totalTokens': 350000000,
            'cacheHitRate': 0.724,
            'streakDays': 9,
            'equippedBadges': <Map<String, dynamic>>[],
            'rankStatus': <String, dynamic>{
              'tierId': 'tier_artisan_bronze',
              'tierName': '青铜匠师',
              'rolling7dTokens': 350000000,
              'percentileTop': 4.6,
              'nextTierId': 'tier_chief_obsidian',
              'nextTierName': '黑曜总师',
              'nextTierGapTokens': 150000000,
              'warning': null,
              'freeze': <String, dynamic>{
                'active': false,
                'frozenUntil': null,
                'remainingMs': 0,
                'quotaRemaining': 2,
                'quotaTotal': 2,
              },
              'seasonHistory': <Map<String, dynamic>>[
                <String, dynamic>{
                  'month': '2026-12',
                  'peakTierId': 'tier_artisan_bronze',
                  'peakTierName': '青铜匠师',
                },
              ],
            },
          }
        : null,
  };
}

Map<String, dynamic> _showcaseFixture() {
  return <String, dynamic>{
    'version': 3,
    'unlockedCount': 4,
    'equippedIds': <String>['mastery_forge'],
    'masteryTotalStages': 25,
    'masteryUnlockedStages': 6,
    'challengeTotal': 6,
    'challengeUnlocked': 1,
    'rankStatus': <String, dynamic>{
      'tierId': 'tier_artisan_bronze',
      'tierName': '青铜匠师',
      'rolling7dTokens': 350000000,
      'freeze': <String, dynamic>{
        'active': false,
        'remainingMs': 0,
        'quotaRemaining': 2,
        'quotaTotal': 2,
      },
      'seasonHistory': <Map<String, dynamic>>[],
    },
    'masteryBadges': <Map<String, dynamic>>[
      <String, dynamic>{
        'id': 'mastery_forge',
        'name': '算力熔炉',
        'description': '累计 Token 消耗',
        'ruleHint': '所有会话累计计算',
        'stage': 3,
        'maxStage': 5,
        'equipped': true,
        'unlockedAt': '2026-12-20T00:00:00.000Z',
        'unlockRate': 12.5,
        'currentValue': 68400000000,
        'nextStageTarget': 150000000000,
        'progressRatio': 0.456,
        'progressLabel': '68.4B / 150B → IV',
        'stages': <Map<String, dynamic>>[
          <String, dynamic>{
            'stage': 1,
            'numeral': 'I',
            'target': 1000000000,
            'targetLabel': '1B',
            'materialName': '钛银',
            'reached': true,
          },
        ],
      },
    ],
    'challengeBadges': <Map<String, dynamic>>[
      <String, dynamic>{
        'id': 'challenge_cache_master',
        'name': '缓存奇才',
        'description': '高缓存命中',
        'ruleHint': '周命中率 ≥ 75%',
        'unlocked': true,
        'equipped': false,
        'unlockedAt': '2026-12-21T00:00:00.000Z',
        'unlockRate': 8.2,
        'progress': <String, dynamic>{
          'current': 78,
          'target': 75,
          'ratio': 1,
          'label': '78% / 75%',
        },
      },
    ],
  };
}

http.Response _jsonRes(Object payload, [int status = 200]) => http.Response.bytes(
  utf8.encode(jsonEncode(payload)),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

void main() {
  test('9 项接口请求路径、查询参数、鉴权头、Relay 前缀单次出现与远程节点路径正确', () async {
    final hash = sha256.convert(_validPng).toString();
    final requests = <http.Request>[];
    final client = MockClient((request) async {
      requests.add(request);
      expect(request.followRedirects, isFalse);
      expect(request.headers['authorization'], 'Bearer secret-user-token');
      final p = request.url.path;
      if (p.endsWith('/console-api/leaderboard')) {
        return _jsonRes(_boardFixture(avatarHash: hash));
      }
      if (p.endsWith('/console-api/leaderboard/badges')) {
        return _jsonRes(_showcaseFixture());
      }
      if (p.endsWith('/console-api/leaderboard/sync')) {
        return _jsonRes(<String, dynamic>{
          'ok': true,
          'syncedAt': '2026-12-26T09:05:00.000Z',
          'lostCrowns': <Object>[],
          'newlyUnlockedBadges': <Map<String, dynamic>>[
            <String, dynamic>{'id': 'mastery_forge', 'name': '算力熔炉', 'stage': 4},
          ],
          'reportedDays': 2,
        });
      }
      if (p.endsWith('/console-api/leaderboard/freeze')) {
        return _jsonRes(<String, dynamic>{
          'ok': true,
          'rank': <String, dynamic>{
            'tierId': 'tier_artisan_bronze',
            'tierName': '青铜匠师',
            'rolling7dTokens': 350000000,
            'freeze': <String, dynamic>{
              'active': true,
              'frozenUntil': '2026-12-27T09:00:00.000Z',
              'remainingMs': 86400000,
              'quotaRemaining': 1,
              'quotaTotal': 2,
            },
            'seasonHistory': <Object>[],
          },
        });
      }
      if (p.endsWith('/console-api/leaderboard/profile')) {
        return _jsonRes(<String, dynamic>{
          'ok': true,
          'profile': <String, dynamic>{'publicOptIn': false},
        });
      }
      if (p.endsWith('/console-api/leaderboard/avatar')) {
        return _jsonRes(<String, dynamic>{'ok': true, 'avatarHash': hash});
      }
      if (p.endsWith('/console-api/leaderboard/avatars/$hash')) {
        return http.Response.bytes(
          _validPng,
          200,
          headers: {'content-type': 'image/png'},
        );
      }
      if (p.endsWith('/console-api/usage-report')) {
        return _jsonRes(<String, dynamic>{
          'enabled': true,
          'lockedByEnv': false,
          'tokenReportIntervalMinutes': 180,
        });
      }
      return _jsonRes(<String, dynamic>{'error': 'not_found'}, 404);
    });
    addTearDown(client.close);

    final api = GatewayApi(
      environment: _TestEnvironment(client),
    ).forProvider('prov-1');

    // 1. 直连 + Provider 头 + 查询参数
    final board = await api.fetchLeaderboardBoard(
      _directConfig,
      period: LeaderboardPeriod.week,
      page: 2,
    );
    expect(board.period, LeaderboardPeriod.week);
    expect(board.totalPages, 5);
    expect(board.items.single.cacheHitPercent, 72);
    expect(
      board.items.single.identity.validatedAvatarProxyPath,
      '/console-api/leaderboard/avatars/$hash',
    );
    expect(requests.last.url.path, '/console-api/leaderboard');
    expect(requests.last.url.queryParameters, {
      'period': 'week',
      'page': '2',
      'pageSize': '20',
    });
    expect(requests.last.headers['x-rcodex-provider-id'], 'prov-1');

    // 2. Relay 前缀只出现一次
    final relayConfig = _directConfig.copyWith(
      baseUrl: 'https://relay.rcodex.org/gw-0123456789abcdef',
    );
    await api.fetchLeaderboardBadges(relayConfig);
    expect(
      requests.last.url.path,
      '/gw-0123456789abcdef/console-api/leaderboard/badges',
    );

    // 3. 远程节点前缀自动挂载
    final nodeConfig = _directConfig.copyWith(activeRemoteNodeId: 'mac mini');
    await api.fetchUsageReportSettings(nodeConfig);
    expect(
      requests.last.url.path,
      '/nodes/mac%20mini/api/console-api/usage-report',
    );

    // 4. 其余 6 项调用（含撤榜局部响应与二进制头像上传/校验下载）
    final syncRes = await api.syncLeaderboard(_directConfig);
    expect(syncRes.reportedDays, 2);
    expect(syncRes.newlyUnlockedBadges.single.stage, 4);

    final freezeRes = await api.freezeLeaderboardRank(_directConfig);
    expect(freezeRes.rank.freeze.active, isTrue);
    expect(freezeRes.rank.freeze.quotaRemaining, 1);

    final patchRes = await api.patchLeaderboardProfile(
      _directConfig,
      const LeaderboardProfilePatchInput(publicOptIn: false),
    );
    expect(patchRes.publicOptIn, isFalse);
    expect(patchRes.displayName, isNull);
    expect(patchRes.equippedBadgeIds, isNull);

    final uploadRes = await api.uploadLeaderboardAvatar(
      _directConfig,
      bytes: _validWebp,
      contentType: 'image/webp',
    );
    expect(uploadRes.avatarHash, hash);
    expect(requests.last.headers['content-type'], 'image/webp');
    expect(requests.last.bodyBytes, _validWebp);

    final avatarRes = await api.fetchLeaderboardAvatar(_directConfig, hash);
    expect(avatarRes.sha256Hex, hash);
    expect(avatarRes.contentType, 'image/png');

    final reportRes = await api.updateUsageReportSettings(
      _directConfig,
      const UsageReportPatchInput(enabled: true, tokenReportIntervalMinutes: 180),
    );
    expect(reportRes.tokenReportIntervalMinutes, 180);
  });

  test('写请求失败仅发一次，禁止触发 primary 回退重放；重定向被拦截', () async {
    var attempts = 0;
    final client = MockClient((request) async {
      attempts += 1;
      throw http.ClientException('network drop');
    });
    addTearDown(client.close);

    final api = GatewayApi(
      resolver: _AlwaysRetryResolver(),
      environment: _TestEnvironment(client),
    );

    // GET 允许回退（2 次）
    await expectLater(
      api.fetchLeaderboardBoard(_directConfig),
      throwsA(isA<http.ClientException>()),
    );
    expect(attempts, 2);

    // 5 个写接口全部严禁重放（各仅 1 次）
    for (final call in <Future<Object?> Function()>[
      () => api.syncLeaderboard(_directConfig),
      () => api.freezeLeaderboardRank(_directConfig),
      () => api.patchLeaderboardProfile(
        _directConfig,
        const LeaderboardProfilePatchInput(publicOptIn: false),
      ),
      () => api.uploadLeaderboardAvatar(
        _directConfig,
        bytes: _validPng,
        contentType: 'image/png',
      ),
      () => api.updateUsageReportSettings(
        _directConfig,
        const UsageReportPatchInput(enabled: false),
      ),
    ]) {
      attempts = 0;
      await expectLater(call(), throwsA(isA<http.ClientException>()));
      expect(attempts, 1);
    }

    // 3xx 跨源重定向必须被拦截
    final redirectClient = MockClient(
      (request) async => http.Response(
        '',
        302,
        headers: {'location': 'https://evil.example/steal'},
      ),
    );
    addTearDown(redirectClient.close);
    final redirectApi = GatewayApi(
      environment: _TestEnvironment(redirectClient),
    );
    await expectLater(
      redirectApi.fetchLeaderboardBoard(_directConfig),
      throwsA(
        isA<GatewayApiException>().having((e) => e.code, 'code', 'redirect_rejected'),
      ),
    );
  });

  test('错误码映射（401/403/404/409/413/429/502/503/非JSON）与头像安全校验', () async {
    final hash = sha256.convert(_validPng).toString();
    final responses = <http.Response>[
      http.Response('{"error":"unauthorized"}', 401),
      http.Response('{"error":"forbidden"}', 403),
      http.Response('<html>404 Not Found</html>', 404),
      http.Response('{"error":"already_frozen"}', 409),
      http.Response('{"error":"avatar_too_large"}', 413),
      http.Response('{"error":"sync_cooldown","retryAfterSec":47}', 429),
      http.Response('Bad Gateway', 502),
      http.Response('{"error":"relay_unavailable"}', 503),
      http.Response('{"broken":true}', 200),
      http.Response.bytes(
        _validWebp,
        200,
        headers: {'content-type': 'image/webp'},
      ),
    ];
    var idx = 0;
    final client = MockClient((request) async => responses[idx++]);
    addTearDown(client.close);
    final api = GatewayApi(environment: _TestEnvironment(client));

    Future<GatewayApiException> expectApiError(
      Future<Object?> Function() run,
    ) async {
      try {
        await run();
        fail('expected GatewayApiException');
      } on GatewayApiException catch (e) {
        return e;
      }
    }

    final e401 = await expectApiError(() => api.fetchLeaderboardBoard(_directConfig));
    expect(e401.statusCode, 401);
    expect(e401.code, 'unauthorized');

    final e403 = await expectApiError(() => api.fetchLeaderboardBoard(_directConfig));
    expect(e403.statusCode, 403);

    final e404 = await expectApiError(() => api.fetchLeaderboardBoard(_directConfig));
    expect(e404.statusCode, 404);
    expect(e404.message, isNot(contains('<html>')));

    final e409 = await expectApiError(() => api.freezeLeaderboardRank(_directConfig));
    expect(e409.statusCode, 409);
    expect(e409.code, 'already_frozen');

    final e413 = await expectApiError(
      () => api.patchLeaderboardProfile(
        _directConfig,
        const LeaderboardProfilePatchInput(displayName: 'ok'),
      ),
    );
    expect(e413.statusCode, 413);

    final e429 = await expectApiError(() => api.syncLeaderboard(_directConfig));
    expect(e429.statusCode, 429);
    expect(e429.code, 'sync_cooldown');
    expect(e429.retryAfterSec, 47);

    final e502 = await expectApiError(() => api.fetchLeaderboardBoard(_directConfig));
    expect(e502.statusCode, 502);
    expect(e502.message, isNot(contains('Bad Gateway')));

    final e503 = await expectApiError(() => api.fetchLeaderboardBoard(_directConfig));
    expect(e503.statusCode, 503);
    expect(e503.code, 'relay_unavailable');

    final eBadSchema = await expectApiError(
      () => api.fetchLeaderboardBoard(_directConfig),
    );
    expect(eBadSchema.code, 'leaderboard_incompatible_payload');

    // 下载头像 SHA-256 不匹配必须拦截
    final eHashMismatch = await expectApiError(
      () => api.fetchLeaderboardAvatar(_directConfig, hash),
    );
    expect(eHashMismatch.code, 'avatar_hash_mismatch');

    // 上传本地前校验：拒绝 JPEG、超 32KiB、魔数不符
    final eJpeg = await expectApiError(
      () => api.uploadLeaderboardAvatar(
        _directConfig,
        bytes: Uint8List.fromList(<int>[0xFF, 0xD8, 0xFF, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
        contentType: 'image/jpeg',
      ),
    );
    expect(eJpeg.code, 'invalid_avatar');

    final eBig = await expectApiError(
      () => api.uploadLeaderboardAvatar(
        _directConfig,
        bytes: Uint8List(32769),
        contentType: 'image/png',
      ),
    );
    expect(eBig.code, 'avatar_too_large');

    // avatarUrl 严禁跟随任意外部 URL
    expect(
      validateLeaderboardAvatarProxyPath(
        avatarHash: hash,
        avatarUrl: 'https://evil.example/$hash',
      ),
      isNull,
    );
  });

  test('昵称校验与 Console validPublicName / validNickname 同源对齐', () {
    expect(LeaderboardNameValidator.validPublicName('铁血战马'), isTrue);
    expect(LeaderboardNameValidator.validPublicName('🚀AB'), isTrue);
    expect(LeaderboardNameValidator.validPublicName('管理员'), isFalse);
    expect(LeaderboardNameValidator.validPublicName('　管理员　'), isFalse);
    expect(LeaderboardNameValidator.validPublicName('a'), isFalse);
    expect(LeaderboardNameValidator.validPublicName('a' * 25), isFalse);
    expect(LeaderboardNameValidator.validPublicName('a' * 24), isTrue);
    expect(LeaderboardNameValidator.validPublicName('https://a.com'), isFalse);
    expect(LeaderboardNameValidator.validPublicName('ｈｔｔｐｓ：／／a.com'), isFalse);
    expect(LeaderboardNameValidator.validPublicName('visit foo.cn'), isFalse);
    expect(LeaderboardNameValidator.validPublicName('代开发票助手'), isFalse);
    expect(LeaderboardNameValidator.validPublicName('bad\u2028name'), isFalse);

    final unchanged = LeaderboardNameValidator.buildPublicProfilePatch(
      name: 'Alice',
      originalName: 'Alice',
      enableTelemetry: true,
    );
    expect(unchanged?.toJson(), <String, dynamic>{
      'publicOptIn': true,
      'enableTelemetry': true,
      'syncFromAccountProfile': true,
    });
    final renamed = LeaderboardNameValidator.buildPublicProfilePatch(
      name: 'Alice Dev',
      originalName: 'Alice',
    );
    expect(renamed?.toJson(), <String, dynamic>{
      'publicOptIn': true,
      'syncFromAccountProfile': true,
      'displayName': 'Alice Dev',
    });
  });
}

final class _TestEnvironment extends GatewayApiEnvironment {
  _TestEnvironment(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}

final class _AlwaysRetryResolver implements GatewayTransportResolver {
  @override
  Future<AuthConfig> resolve(AuthConfig config) async =>
      config.copyWith(baseUrl: 'http://192.168.1.9:8787');

  @override
  AuthConfig primaryConfig(AuthConfig config) => config;

  @override
  bool shouldRetryPrimary(AuthConfig original, AuthConfig effective) =>
      original.baseUrl != effective.baseUrl;

  @override
  bool isP2pDirectConfig(AuthConfig original, AuthConfig effective) =>
      original.baseUrl != effective.baseUrl;

  @override
  void reportSelectedTransportFailure(
    AuthConfig original,
    AuthConfig effective,
  ) {}
}
