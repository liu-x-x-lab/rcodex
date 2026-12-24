import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/account_cooldown.dart';
import 'package:remote_vibecoding_mobile/models/antigravity_account.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/codex_official_account.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/provider_quota_summary.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_event_message_mapper.dart';
import 'package:remote_vibecoding_mobile/widgets/antigravity_account_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_live_trace_parser.dart';
import 'package:remote_vibecoding_mobile/widgets/official_codex_account_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/provider_quota_card.dart';

const _config = AuthConfig(
  baseUrl: 'https://gw.example.com',
  username: 'tester',
  token: 'test-token',
);

String _futureIso([Duration delta = const Duration(minutes: 25)]) =>
    DateTime.now().add(delta).toUtc().toIso8601String();

String _pastIso() => DateTime.now()
    .subtract(const Duration(minutes: 5))
    .toUtc()
    .toIso8601String();

void main() {
  testWidgets('账号冷却按本地日历展示周窗口、明日、跨年和旧接口长时长', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: Scaffold()));
    final context = tester.element(find.byType(Scaffold));
    final now = DateTime(2026, 12, 19, 17, 52);
    String label(int hours, [String? type]) {
      final slot = CodexOfficialAccountSlot.fromJson({
        'id': 'a',
        'cooldown': {
          'active': true,
          'windowType': type,
          'remainingSeconds': hours * 3600,
          'cooldownUntil': now
              .add(Duration(hours: hours))
              .toUtc()
              .toIso8601String(),
        },
      });
      return slot.cooldown!.formatRecoveryLabel(context, now: now);
    }

    expect(label(95, 'weekly'), '周冷却中 · 预计 12/23 16:52 恢复（约3天23时）');
    expect(label(24), contains('12/20'));
    expect(label(8), contains('明日 01:52'));
    expect(label(1, '5h'), startsWith('5h 冷却中'));
    expect(label(336), contains('2027/01/02'));
    expect(label(0), contains('即将解除'));
  });
  group('冷却与多账号模型解析', () {
    test('AccountCooldownView 过滤过期记录并按模型组格式化恢复时间', () {
      final future = DateTime(2026, 12, 14, 14, 20);
      final view = AccountCooldownView(
        active: true,
        scopeKey: 'gemini',
        scopeLabel: 'Gemini',
        cooldownUntil: future.toIso8601String(),
        remainingSeconds: 600,
      );
      expect(view.isActiveAt(DateTime(2026, 12, 14, 14, 10)), isTrue);
      expect(view.isActiveAt(DateTime(2026, 12, 14, 14, 25)), isFalse);

      final inactive = AccountCooldownView.tryParse({
        'active': true,
        'scopeKey': '*',
        'cooldownUntil': _pastIso(),
        'remainingSeconds': 0,
      });
      expect(inactive?.isActiveAt(), isFalse);
    });

    test(
      'CodexOfficialAccountState / AntigravityAccountState / ProviderQuotaSummaryItem 正确解析冷却与开关',
      () {
        final until = _futureIso();
        final codex = CodexOfficialAccountState.fromJson({
          'loggedIn': true,
          'activeAccountId': 'c1',
          'autoFailoverEnabled': false,
          'accounts': [
            {
              'id': 'c1',
              'label': '主账号',
              'loggedIn': true,
              'isActive': true,
              'cooldown': {
                'active': true,
                'scopeKey': '*',
                'cooldownUntil': until,
                'remainingSeconds': 1500,
              },
            },
            {'id': 'c2', 'label': '备用号', 'hasCredentials': true},
          ],
        });
        expect(codex.autoFailoverEnabled, isFalse);
        expect(codex.loggedInCount, 2);
        expect(codex.accounts.first.resolveActiveCooldowns().length, 1);

        final agy = AntigravityAccountState.fromJson({
          'installed': true,
          'loggedIn': true,
          'activeAccountId': 'a1',
          'autoFailoverEnabled': true,
          'accounts': [
            {
              'id': 'a1',
              'label': 'Pro',
              'loggedIn': true,
              'cooldown': {
                'active': true,
                'scopeKey': 'gemini',
                'scopeLabel': 'Gemini',
                'cooldownUntil': until,
                'remainingSeconds': 900,
              },
              'cooldowns': [
                {
                  'active': true,
                  'scopeKey': 'gemini',
                  'scopeLabel': 'Gemini',
                  'cooldownUntil': until,
                  'remainingSeconds': 900,
                },
                {
                  'active': true,
                  'scopeKey': 'claude',
                  'scopeLabel': 'Claude',
                  'cooldownUntil': _pastIso(),
                  'remainingSeconds': 0,
                },
              ],
            },
          ],
        });
        expect(agy.autoFailoverEnabled, isTrue);
        expect(agy.accounts.first.resolveActiveCooldowns().length, 1);
        expect(
          agy.accounts.first.resolveActiveCooldowns().first.scopeKey,
          'gemini',
        );

        final quota = ProviderQuotaSummaryItem.fromJson({
          'providerId': 'agy-1',
          'providerName': 'Antigravity',
          'providerType': 'antigravity',
          'kind': 'antigravity',
          'accountId': 'a1',
          'antigravity': {
            'installed': true,
            'loggedIn': true,
            'cooldowns': [
              {
                'active': true,
                'scopeKey': 'gemini',
                'scopeLabel': 'Gemini',
                'cooldownUntil': until,
                'remainingSeconds': 900,
              },
            ],
          },
        });
        expect(quota.resolveActiveCooldowns().single.scopeLabel, 'Gemini');
      },
    );

    test(
      'matchCodexRateLimitItem 精确匹配槽位并兼容 default/空 accountId 与 resetCreditsAvailable',
      () {
        final summary = ProviderQuotaSummaryModel.fromJson({
          'fetchedAt': '2026-12-14T08:00:00Z',
          'items': [
            {
              'providerId': 'codex-1',
              'providerType': 'codex',
              'kind': 'rate-limits',
              'snapshot': {
                'resetCreditsAvailable': 2,
                'windows': [
                  {
                    'period': 'primary',
                    'usedPercent': 35,
                    'windowDurationMins': 300,
                  },
                  {
                    'period': 'secondary',
                    'usedPercent': 12,
                    'windowDurationMins': 10080,
                  },
                ],
              },
            },
            {
              'providerId': 'codex-1',
              'providerType': 'codex',
              'kind': 'rate-limits',
              'accountId': 'slot-2',
              'snapshot': {
                'windows': [
                  {
                    'period': 'primary',
                    'usedPercent': 80,
                    'windowDurationMins': 300,
                  },
                ],
              },
            },
          ],
        });

        final defaultSlot = summary.matchCodexSlot(
          providerId: 'codex-1',
          slotId: 'default',
          isDefaultSlot: true,
        );
        expect(defaultSlot?.resetCreditsAvailable, 2);
        expect(defaultSlot?.windows.length, 2);

        final secondSlot = summary.matchCodexSlot(
          providerId: 'codex-1',
          slotId: 'slot-2',
        );
        expect(secondSlot?.windows.single.usedPercent, 80);

        final missingSlot = summary.matchCodexSlot(
          providerId: 'codex-1',
          slotId: 'slot-3',
        );
        expect(missingSlot, isNull);
      },
    );
  });

  group('账号面板与额度卡交互', () {
    testWidgets('Codex 多账号在 320px 窄屏无溢出，支持开关与解除冷却', (tester) async {
      tester.view.physicalSize = const Size(320, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      final api = _FakeFailoverApi();
      final repo = AgentProviderRepository(api: api);

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: OfficialCodexAccountPanel(
                config: _config,
                providerId: 'codex-1',
                repository: repo,
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('额度受限自动切号'), findsOneWidget);
      expect(find.textContaining('冷却中 · 预计'), findsOneWidget);
      expect(find.text('解除冷却'), findsOneWidget);
      expect(find.text('5h · 剩余 75%'), findsOneWidget);
      expect(find.text('周额度 · 剩余 90%'), findsOneWidget);
      expect(find.text('可重置 2 次'), findsOneWidget);
      expect(find.text('尚未完成 ChatGPT 授权登录，无法读取额度。'), findsOneWidget);
      expect(api.quotaRefreshCalls, [false]);

      await tester.tap(
        find.byKey(const Key('codex-account-refresh-quota-btn')),
      );
      await tester.pumpAndSettle();
      expect(api.quotaRefreshCalls, [false, true]);

      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();
      expect(api.codexAutoFailoverUpdates, [false]);

      await tester.tap(find.text('解除冷却'));
      await tester.pumpAndSettle();
      expect(api.clearedCodexCooldowns, ['codex-1:c1:*']);
      expect(find.text('解除冷却'), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('Antigravity 多账号支持自动切号开关与解除分组冷却', (tester) async {
      final api = _FakeFailoverApi();
      final repo = AgentProviderRepository(api: api);

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: AntigravityAccountPanel(
                config: _config,
                providerId: 'agy-1',
                repository: repo,
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('额度受限自动切号'), findsOneWidget);
      expect(find.textContaining('Gemini 冷却中'), findsOneWidget);

      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();
      expect(api.agyAutoFailoverUpdates, [false]);

      await tester.tap(find.text('解除冷却'));
      await tester.pumpAndSettle();
      expect(api.clearedAgyCooldowns, ['agy-1:a1:gemini']);
      expect(find.text('解除冷却'), findsNothing);
    });

    testWidgets('ProviderQuotaCard 展示冷却并在解除冷却后回调刷新', (tester) async {
      final api = _FakeFailoverApi();
      var clearedCount = 0;
      final item = ProviderQuotaSummaryItem.fromJson({
        'providerId': 'agy-1',
        'providerName': 'Antigravity',
        'providerType': 'antigravity',
        'kind': 'antigravity',
        'accountId': 'a1',
        'accountLabel': '主账号',
        'isActive': true,
        'antigravity': {
          'installed': true,
          'loggedIn': true,
          'groups': const [],
        },
        'cooldown': {
          'active': true,
          'scopeKey': 'gemini',
          'scopeLabel': 'Gemini',
          'cooldownUntil': _futureIso(),
          'remainingSeconds': 900,
        },
      });

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Padding(
              padding: const EdgeInsets.all(12),
              child: ProviderQuotaCard(
                item: item,
                compact: true,
                config: _config,
                gatewayApi: api,
                onCooldownCleared: () => clearedCount += 1,
              ),
            ),
          ),
        ),
      );

      expect(find.textContaining('Gemini 冷却中'), findsOneWidget);
      await tester.tap(find.text('解除冷却'));
      await tester.pumpAndSettle();

      expect(api.clearedAgyCooldowns, ['agy-1:a1:gemini']);
      expect(clearedCount, 1);
    });
  });

  group('会话与协作群 account/failover 轻量提示', () {
    test('SessionEventMessageMapper 将 account/failover 映射为系统提示条并去重', () {
      const mapper = SessionEventMessageMapper();
      const session = RemoteSessionModel(
        id: 's-1',
        provider: 'codex',
        title: 'Codex',
        workspacePath: '/tmp',
        status: 'running',
        command: 'codex',
        args: [],
        canResume: true,
        resumeStatus: 'resumable',
        prompt: '继续',
        createdAt: '2026-12-14T12:00:00Z',
        lastUpdatedAt: '2026-12-14T12:00:10Z',
      );
      final events = [
        const GatewayEvent(
          type: 'session-output',
          sessionId: 's-1',
          timestamp: '2026-12-14T12:00:01Z',
          payload: {
            'eventType': 'account/failover',
            'jsonPayload': {
              'provider': 'codex',
              'fromAccountId': 'c1',
              'fromAccountLabel': '主号',
              'toAccountId': 'c2',
              'toAccountLabel': '备用号',
              'retried': true,
              'turnId': 'turn-1',
              'message': '账号 主号 额度受限，已自动切换至 备用号 继续',
            },
          },
        ),
        const GatewayEvent(
          type: 'session-output',
          sessionId: 's-1',
          timestamp: '2026-12-14T12:00:02Z',
          payload: {
            'eventType': 'account/failover',
            'jsonPayload': {
              'provider': 'codex',
              'fromAccountId': 'c1',
              'fromAccountLabel': '主号',
              'toAccountId': 'c2',
              'toAccountLabel': '备用号',
              'retried': true,
              'turnId': 'turn-1',
              'message': '账号 主号 额度受限，已自动切换至 备用号 继续',
            },
          },
        ),
      ];

      final messages = mapper.buildMessages(session: session, events: events);
      final notices = messages.where((m) => m.type == 'system').toList();
      expect(notices.length, 1);
      expect(notices.first.eventType, 'notice');
      expect(notices.first.text, '账号 主号 额度受限，已自动切换至 备用号 继续');
    });

    test('extractBotGroupLiveTrace 消费 account/failover 并更新协作群过程步', () {
      final parsed = extractBotGroupLiveTrace([
        const GatewayEvent(
          type: 'session-output',
          sessionId: 'bg-s1',
          timestamp: '2026-12-14T12:00:03Z',
          payload: {
            'eventType': 'account/failover',
            'jsonPayload': {
              'provider': 'antigravity',
              'fromAccountId': 'a1',
              'toAccountId': 'a2',
              'message': '账号 Pro 额度受限，已自动切换至 备用 继续',
            },
          },
        ),
      ]);
      expect(parsed.currentLabel, '账号 Pro 额度受限，已自动切换至 备用 继续');
      expect(parsed.steps.length, 1);
      expect(parsed.steps.first.status, 'done');
    });
  });
}

class _FakeFailoverApi extends GatewayApi {
  _FakeFailoverApi();

  final List<bool> codexAutoFailoverUpdates = [];
  final List<bool> agyAutoFailoverUpdates = [];
  final List<String> clearedCodexCooldowns = [];
  final List<String> clearedAgyCooldowns = [];
  final List<bool> quotaRefreshCalls = [];

  bool _codexAutoFailover = true;
  bool _codexCooldownActive = true;
  bool _agyAutoFailover = true;
  bool _agyCooldownActive = true;

  Map<String, dynamic> _codexSnapshot() => {
    'loggedIn': true,
    'email': 'a@example.com',
    'planType': 'Pro',
    'activeAccountId': 'c1',
    'autoFailoverEnabled': _codexAutoFailover,
    'accounts': [
      {
        'id': 'c1',
        'label': '主账号',
        'email': 'a@example.com',
        'loggedIn': true,
        'isDefault': true,
        'isActive': true,
        if (_codexCooldownActive)
          'cooldown': {
            'active': true,
            'scopeKey': '*',
            'cooldownUntil': _futureIso(),
            'remainingSeconds': 1200,
          },
      },
      {
        'id': 'c2',
        'label': '备用号',
        'email': 'b@example.com',
        'loggedIn': true,
        'isActive': false,
      },
      {'id': 'c3', 'label': '未登录槽位', 'loggedIn': false, 'isActive': false},
    ],
  };

  @override
  Future<ProviderQuotaSummaryModel> fetchProviderQuotaSummary(
    AuthConfig config, {
    bool refresh = false,
    QuotaQuery? query,
  }) async {
    quotaRefreshCalls.add(refresh);
    return ProviderQuotaSummaryModel.fromJson({
      'fetchedAt': '2026-12-14T08:00:00Z',
      'items': [
        {
          'providerId': 'codex-1',
          'providerType': 'codex',
          'kind': 'rate-limits',
          'snapshot': {
            'resetCreditsAvailable': 2,
            'windows': [
              {
                'period': 'primary',
                'usedPercent': 25,
                'windowDurationMins': 300,
                'resetsAt': _futureIso(const Duration(hours: 3)),
              },
              {
                'period': 'secondary',
                'usedPercent': 10,
                'windowDurationMins': 10080,
                'resetsAt': _futureIso(const Duration(days: 5)),
              },
            ],
          },
        },
      ],
    });
  }

  Map<String, dynamic> _agySnapshot() => {
    'installed': true,
    'loggedIn': true,
    'activeAccountId': 'a1',
    'autoFailoverEnabled': _agyAutoFailover,
    'accounts': [
      {
        'id': 'a1',
        'label': 'Pro 主号',
        'loggedIn': true,
        'isDefault': true,
        if (_agyCooldownActive)
          'cooldowns': [
            {
              'active': true,
              'scopeKey': 'gemini',
              'scopeLabel': 'Gemini',
              'cooldownUntil': _futureIso(),
              'remainingSeconds': 900,
            },
          ],
      },
      {'id': 'a2', 'label': '备用号', 'loggedIn': true},
    ],
  };

  @override
  Future<Map<String, dynamic>> fetchOfficialCodexAccount(
    AuthConfig config,
    String providerId,
  ) async => _codexSnapshot();

  @override
  Future<Map<String, dynamic>> setCodexAutoFailover(
    AuthConfig config,
    String providerId,
    bool enabled,
  ) async {
    codexAutoFailoverUpdates.add(enabled);
    _codexAutoFailover = enabled;
    return _codexSnapshot();
  }

  @override
  Future<Map<String, dynamic>> clearCodexCooldown(
    AuthConfig config,
    String providerId,
    String accountId, {
    String? scopeKey,
  }) async {
    clearedCodexCooldowns.add('$providerId:$accountId:${scopeKey ?? '*'}');
    _codexCooldownActive = false;
    return _codexSnapshot();
  }

  @override
  Future<Map<String, dynamic>> fetchAntigravityAccount(
    AuthConfig config,
    String providerId, {
    bool forceRefresh = false,
  }) async => _agySnapshot();

  @override
  Future<Map<String, dynamic>> setAntigravityAutoFailover(
    AuthConfig config,
    String providerId,
    bool enabled,
  ) async {
    agyAutoFailoverUpdates.add(enabled);
    _agyAutoFailover = enabled;
    return _agySnapshot();
  }

  @override
  Future<Map<String, dynamic>> clearAntigravityCooldown(
    AuthConfig config,
    String providerId,
    String accountId, {
    String? scopeKey,
  }) async {
    clearedAgyCooldowns.add('$providerId:$accountId:${scopeKey ?? '*'}');
    _agyCooldownActive = false;
    return _agySnapshot();
  }
}
