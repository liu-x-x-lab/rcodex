import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/provider_quota_summary.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_render_row.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/models/session_turn_speed.dart';
import 'package:remote_vibecoding_mobile/screens/provider_quota_summary_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_render_projection.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_turn_grouper.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_message_bubble.dart';
import 'package:remote_vibecoding_mobile/widgets/provider_quota_summary_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_drawer_floating_header.dart';

void main() {
  setUp(() {
    AppText.setLocalePreset(AppLocalePreset.zh);
  });

  group('ProviderQuotaSummary 额度查询模型、接口与面板', () {
    test('解析 Codex 限额窗口、兼容余额与 Antigravity 分组额度', () {
      final summary = ProviderQuotaSummaryModel.fromJson({
        'fetchedAt': '2026-11-28T01:00:00Z',
        'items': [
          {
            'providerId': 'codex-1',
            'providerName': 'Codex 官方',
            'providerType': 'codex',
            'kind': 'rate-limits',
            'snapshot': {
              'email': 'codex@example.com',
              'planType': 'Pro',
              'windows': [
                {
                  'id': 'w1',
                  'period': 'primary',
                  'usedPercent': 25,
                  'windowDurationMins': 300,
                },
              ],
            },
          },
          {
            'providerId': 'openai-1',
            'providerName': 'NewAPI 中转',
            'providerType': 'openai-compatible',
            'kind': 'balance',
            'snapshot': {
              'unit': 'USD',
              'unlimited': false,
              'limit': 50.0,
              'remaining': 32.5,
            },
          },
          {
            'providerId': 'agy-1',
            'providerName': 'Antigravity',
            'providerType': 'antigravity',
            'kind': 'antigravity',
            'antigravity': {
              'installed': true,
              'version': '1.2.3',
              'tierName': 'Google AI Pro',
              'accountLabel': '个人 Pro 号',
              'groups': [
                {
                  'name': 'Gemini',
                  'buckets': [
                    {
                      'id': 'b1',
                      'name': '5h',
                      'window': '5h',
                      'remainingPercent': 80,
                      'usedPercent': 20,
                    },
                  ],
                },
              ],
            },
          },
        ],
      });

      expect(summary.items, hasLength(3));
      expect(summary.items[0].email, 'codex@example.com');
      expect(summary.items[0].planType, 'Pro');
      expect(summary.items[0].windows.single.usedPercent, 25);
      expect(summary.items[1].balance?.remaining, 32.5);
      expect(summary.items[2].antigravity?.version, '1.2.3');
      expect(summary.items[2].antigravity?.tierName, 'Google AI Pro');
      expect(summary.items[2].antigravity?.accountLabel, '个人 Pro 号');
      expect(
        summary
            .items[2]
            .antigravity
            ?.groups
            .single
            .buckets
            .single
            .remainingPercent,
        80,
      );
    });

    testWidgets('打开额度浮层渲染多 Provider 卡片并支持手动刷新', (tester) async {
      const config = AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'tester',
        token: 'tok-1',
      );
      var callCount = 0;
      final api = _FakeQuotaGatewayApi((bool refresh) async {
        callCount += 1;
        expect(refresh, callCount > 1);
        return ProviderQuotaSummaryModel.fromJson({
          'fetchedAt': '2026-11-28T01:00:00Z',
          'items': [
            {
              'providerId': 'codex-1',
              'providerName': 'Codex 官方',
              'providerType': 'codex',
              'kind': 'rate-limits',
              'snapshot': {
                'email': 'codex@example.com',
                'planType': 'Pro',
                'windows': [
                  {
                    'id': 'w1',
                    'period': 'primary',
                    'usedPercent': 25,
                    'windowDurationMins': 300,
                  },
                ],
              },
            },
            {
              'providerId': 'openai-1',
              'providerName': '中转站',
              'providerType': 'openai-compatible',
              'kind': 'balance',
              'snapshot': {
                'unit': 'CNY',
                'unlimited': false,
                'limit': 100,
                'remaining': 88.5,
              },
            },
            {
              'providerId': 'openai-unlimited',
              'providerName': '不限额站',
              'providerType': 'openai-compatible',
              'kind': 'balance',
              'snapshot': {'unit': 'USD', 'unlimited': true},
            },
            {
              'providerId': 'agy-1',
              'providerName': 'Antigravity',
              'providerType': 'antigravity',
              'kind': 'antigravity',
              'antigravity': {
                'installed': true,
                'version': '2.0.0',
                'tierName': 'Google AI Pro',
                'accountLabel': '个人 Pro',
                'groups': [
                  {
                    'name': 'Claude',
                    'buckets': [
                      {
                        'id': 'w',
                        'name': 'weekly',
                        'window': 'weekly',
                        'remainingPercent': 100,
                        'usedPercent': 0,
                      },
                    ],
                  },
                ],
              },
            },
          ],
        });
      });

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: ProviderQuotaSummarySheet(config: config, gatewayApi: api),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(callCount, 1);
      expect(find.text('模型额度'), findsOneWidget);
      expect(find.text('Codex 官方'), findsOneWidget);
      expect(find.text('codex@example.com'), findsOneWidget);
      expect(find.text('5h · 剩余 75%'), findsOneWidget);
      expect(find.text('中转站'), findsOneWidget);
      expect(find.text('剩余 ¥88.50 / ¥100.00'), findsOneWidget);
      expect(find.text('不限额站'), findsNothing);
      expect(find.text('Antigravity'), findsOneWidget);
      expect(find.text('Pro'), findsNWidgets(2));
      expect(find.text('个人 Pro · v2.0.0'), findsOneWidget);
      expect(find.text('周额度 · 剩余 100%'), findsOneWidget);
      expect(find.text('满额'), findsOneWidget);
      expect(find.text('25%'), findsNothing);

      final meters = tester
          .widgetList<LinearProgressIndicator>(
            find.byType(LinearProgressIndicator),
          )
          .toList();
      expect(meters, hasLength(2));
      expect(meters[0].value, closeTo(0.75, 0.001));
      expect(
        (meters[0].valueColor as AlwaysStoppedAnimation<Color>).value,
        AppThemeTokens.professionalLight.success,
      );
      expect(meters[1].value, closeTo(1.0, 0.001));
      expect(
        (meters[1].valueColor as AlwaysStoppedAnimation<Color>).value,
        AppThemeTokens.professionalLight.success,
      );

      await tester.tap(
        find.byKey(const ValueKey('provider-quota-refresh-button')),
      );
      await tester.pumpAndSettle();
      expect(callCount, 2);
    });

    testWidgets('AI 额度进度条在 10%~30% 显示琥珀色，<=10% 与 0% 显示红色且按剩余比例填充', (
      tester,
    ) async {
      const config = AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'tester',
        token: 'tok-1',
      );
      final api = _FakeQuotaGatewayApi((_) async {
        return ProviderQuotaSummaryModel.fromJson({
          'fetchedAt': '2026-11-28T01:00:00Z',
          'items': [
            {
              'providerId': 'codex-1',
              'providerName': 'Codex 官方',
              'providerType': 'codex',
              'kind': 'rate-limits',
              'snapshot': {
                'windows': [
                  {
                    'id': 'w-warn',
                    'period': 'primary',
                    'usedPercent': 75,
                    'windowDurationMins': 300,
                  },
                  {
                    'id': 'w-empty',
                    'period': 'secondary',
                    'usedPercent': 100,
                    'windowDurationMins': 10080,
                  },
                ],
              },
            },
          ],
        });
      });

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: ProviderQuotaSummarySheet(config: config, gatewayApi: api),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('5h · 剩余 25%'), findsOneWidget);
      expect(find.text('7d · 剩余 0%'), findsOneWidget);
      expect(find.text('75%'), findsNothing);
      expect(find.text('100%'), findsNothing);

      final meters = tester
          .widgetList<LinearProgressIndicator>(
            find.byType(LinearProgressIndicator),
          )
          .toList();
      expect(meters, hasLength(2));
      expect(meters[0].value, closeTo(0.25, 0.001));
      expect(
        (meters[0].valueColor as AlwaysStoppedAnimation<Color>).value,
        AppThemeTokens.professionalLight.warning,
      );
      expect(meters[1].value, closeTo(0.0, 0.001));
      expect(
        (meters[1].valueColor as AlwaysStoppedAnimation<Color>).value,
        AppThemeTokens.professionalLight.danger,
      );
    });

    testWidgets('侧栏顶部提供模型额度小浮窗入口并按需锚定打开', (tester) async {
      var tapped = false;
      const config = AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'tester',
        token: 'tok-1',
      );
      final api = _FakeQuotaGatewayApi((_) async {
        return ProviderQuotaSummaryModel.fromJson({
          'fetchedAt': '2026-11-28T01:00:00Z',
          'items': [
            {
              'providerId': 'openai-unlimited',
              'providerName': '不限额站',
              'providerType': 'openai-compatible',
              'kind': 'balance',
              'snapshot': {'unit': 'USD', 'unlimited': true},
            },
          ],
        });
      });

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (rootContext) => SessionDrawerFloatingHeader(
                brand: const Icon(Icons.bolt),
                status: '已连接',
                onOpenQuota: (anchorContext) {
                  tapped = true;
                  showProviderQuotaSummarySheet(
                    rootContext,
                    config: config,
                    gatewayApi: api,
                    anchorContext: anchorContext,
                  );
                },
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.byKey(const ValueKey('drawer-quota-button')));
      await tester.pumpAndSettle();
      expect(tapped, isTrue);
      final card = find.byKey(const ValueKey('provider-quota-floating-card'));
      expect(card, findsOneWidget);
      expect(tester.getSize(card).width, lessThanOrEqualTo(308));
      expect(find.text('当前没有有限额度的 Provider'), findsOneWidget);
      expect(find.text('不限额站'), findsNothing);
    });

    testWidgets('设置子页 ProviderQuotaSummaryScreen 展示有限额度卡片并支持刷新', (
      tester,
    ) async {
      const config = AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'tester',
        token: 'tok-1',
      );
      var callCount = 0;
      final api = _FakeQuotaGatewayApi((refresh) async {
        callCount += 1;
        expect(refresh, callCount > 1);
        return ProviderQuotaSummaryModel.fromJson({
          'fetchedAt': '2026-11-28T01:00:00Z',
          'items': [
            {
              'providerId': 'openai-limited',
              'providerName': '有限额度站',
              'providerType': 'openai-compatible',
              'kind': 'balance',
              'snapshot': {
                'unit': 'USD',
                'unlimited': false,
                'limit': 20,
                'remaining': 12.5,
              },
            },
            {
              'providerId': 'openai-unlimited',
              'providerName': '不限额站',
              'providerType': 'openai-compatible',
              'kind': 'balance',
              'snapshot': {'unit': 'USD', 'unlimited': true},
            },
          ],
        });
      });

      await tester.pumpWidget(
        MaterialApp(
          home: ProviderQuotaSummaryScreen(config: config, gatewayApi: api),
        ),
      );
      await tester.pumpAndSettle();

      expect(callCount, 1);
      expect(find.text('模型额度'), findsOneWidget);
      expect(find.text('有限额度站'), findsOneWidget);
      expect(find.text(r'剩余 $12.50 / $20.00'), findsOneWidget);
      expect(find.text('不限额站'), findsNothing);

      await tester.tap(
        find.byKey(const ValueKey('provider-quota-page-refresh-button')),
      );
      await tester.pumpAndSettle();
      expect(callCount, 2);
    });

    testWidgets('适配官方 Codex 多槽位展示与 Antigravity 缓存/单次补拉', (tester) async {
      const config = AuthConfig(
        baseUrl: 'http://127.0.0.1:8787',
        username: 'tester',
        token: 'tok-1',
      );
      final refreshArgs = <bool>[];
      final nowIso = DateTime.now().toIso8601String();
      final api = _FakeQuotaGatewayApi((bool refresh) async {
        refreshArgs.add(refresh);
        final isFollowup = refreshArgs.length > 1;
        return ProviderQuotaSummaryModel.fromJson({
          'fetchedAt': nowIso,
          'items': [
            {
              'providerId': 'codex-1',
              'providerName': 'Codex 官方',
              'providerType': 'codex',
              'kind': 'rate-limits',
              'accountId': 'default',
              'accountLabel': '工作主号',
              'isActive': true,
              'loggedIn': true,
              'snapshot': {
                'email': 'work@example.com',
                'planType': 'Pro',
                'windows': [
                  {
                    'id': 'w1',
                    'period': 'primary',
                    'usedPercent': 25,
                    'windowDurationMins': 300,
                  },
                ],
              },
            },
            {
              'providerId': 'codex-1',
              'providerName': 'Codex 官方',
              'providerType': 'codex',
              'kind': 'rate-limits',
              'accountId': 'slot-2',
              'accountLabel': '个人号',
              'isActive': false,
              'loggedIn': true,
              'snapshot': {
                'email': 'me@example.com',
                'planType': 'Plus',
                'windows': [
                  {
                    'id': 'w2',
                    'period': 'primary',
                    'usedPercent': 10,
                    'windowDurationMins': 300,
                  },
                ],
              },
            },
            {
              'providerId': 'codex-1',
              'providerName': 'Codex 官方',
              'providerType': 'codex',
              'kind': 'rate-limits',
              'accountId': 'slot-unauth',
              'loggedIn': false,
              'snapshot': {'windows': const []},
            },
            {
              'providerId': 'agy-1',
              'providerName': 'Antigravity',
              'providerType': 'antigravity',
              'kind': 'antigravity',
              'accountId': 'default',
              'accountLabel': 'Agy 主号',
              'isActive': true,
              'loggedIn': true,
              'checkedAt': nowIso,
              'stale': !isFollowup,
              'refreshing': !isFollowup,
              'antigravity': {
                'installed': true,
                'loggedIn': true,
                'tierName': 'Google AI Pro',
                'checkedAt': nowIso,
                'stale': !isFollowup,
                'refreshing': !isFollowup,
                'groups': [
                  {
                    'name': 'Gemini',
                    'buckets': [
                      {
                        'id': 'b1',
                        'window': '5h',
                        'remainingPercent': isFollowup ? 95 : 80,
                      },
                    ],
                  },
                ],
              },
            },
          ],
        });
      });

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: ProviderQuotaSummarySheet(config: config, gatewayApi: api),
          ),
        ),
      );
      await tester.pump();
      await tester.pump();

      expect(refreshArgs, [false]);
      expect(find.text('工作主号 · work@example.com'), findsOneWidget);
      expect(find.text('个人号 · me@example.com'), findsOneWidget);
      expect(find.text('当前生效'), findsNWidgets(2));
      expect(find.text('刷新中'), findsOneWidget);
      expect(find.text('5h · 剩余 80%'), findsOneWidget);

      // 触发单次短延迟补拉（1.8s）后不再继续轮询
      await tester.pump(const Duration(milliseconds: 1900));
      await tester.pump();
      expect(refreshArgs, [false, false]);
      expect(find.text('5h · 剩余 95%'), findsOneWidget);
      expect(find.text('刷新中'), findsNothing);

      // 确认无常驻轮询
      await tester.pump(const Duration(seconds: 5));
      expect(refreshArgs, [false, false]);
    });
  });

  group('SessionTurnSpeed 每轮 tok/s 提取与回复展示', () {
    const grouper = SessionConversationTurnGrouper();
    const projection = SessionConversationRenderProjection();

    const user = ChatMessageModel(
      id: 'user-1',
      type: 'user',
      text: '你好',
      timestamp: '2026-11-28T01:00:00Z',
      isComplete: true,
    );
    const finalAnswer = ChatMessageModel(
      id: 'ans-1',
      type: 'assistant',
      assistantPhase: 'final_answer',
      text: '已整理完成。',
      timestamp: '2026-11-28T01:00:04Z',
      isComplete: true,
      turnId: 'turn-1',
    );
    const speedEvent = GatewayEvent(
      type: 'session-output',
      sessionId: 's-1',
      timestamp: '2026-11-28T01:00:04Z',
      payload: {
        'eventType': 'thread/tokenUsage/updated',
        'jsonPayload': {
          'turnId': 'turn-1',
          'tokenUsage': {
            'turnSpeed': {
              'tokensPerSecond': 74.2,
              'outputTokens': 224,
              'generationMs': 3020,
              'totalMs': 5100,
              'nonLlmMs': 2080,
              'ttftMs': 410,
            },
          },
        },
      },
    );

    test('仅在轮次结束且非流式最终回复上附着 turnSpeed', () {
      final completed =
          grouper
                  .group(
                    messages: const [user, finalAnswer],
                    events: const [speedEvent],
                    sessionStatus: 'completed',
                    now: DateTime.utc(2026, 11, 28, 1, 0, 5),
                  )
                  .single
              as SessionConversationTurnEntry;
      expect(completed.turnSpeed?.tokensPerSecond, 74.2);
      expect(completed.turnSpeed?.outputTokens, 224);

      final rows = projection.project(
        entries: [completed],
        isStageProcessExpanded: (_) => false,
      );
      final finalRow = rows.whereType<SessionConversationMessageRow>().last;
      expect(finalRow.turnSpeed?.tokensPerSecond, 74.2);

      final streamingAnswer = finalAnswer.copyWith(
        isComplete: false,
        assistantPhase: 'commentary',
      );
      final running =
          grouper
                  .group(
                    messages: [user, streamingAnswer],
                    events: const [speedEvent],
                    activeTurnId: 'turn-1',
                    sessionStatus: 'running',
                    now: DateTime.utc(2026, 11, 28, 1, 0, 5),
                  )
                  .single
              as SessionConversationTurnEntry;
      expect(running.turnSpeed, isNull);
    });

    testWidgets('ChatMessageBubble 在最终回复底部渲染 tok/s 与耗时提示', (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(
            body: ChatMessageBubble(
              message: finalAnswer,
              turnSpeed: SessionTurnSpeedModel(
                tokensPerSecond: 74.2,
                outputTokens: 224,
                generationMs: 3020,
                totalMs: 5100,
                nonLlmMs: 2080,
                ttftMs: 410,
              ),
            ),
          ),
        ),
      );

      expect(find.text('74.2 tok/s · 3.0s · 224 tok'), findsOneWidget);
      final tooltip = tester.widget<Tooltip>(find.byType(Tooltip).first);
      expect(tooltip.message, '总耗时 5.1s · 工具与等待 2.1s · TTFT 0.41s');
    });
  });
}

class _FakeQuotaGatewayApi extends GatewayApi {
  const _FakeQuotaGatewayApi(this._loader);

  final Future<ProviderQuotaSummaryModel> Function(bool refresh) _loader;

  @override
  Future<ProviderQuotaSummaryModel> fetchProviderQuotaSummary(
    AuthConfig config, {
    bool refresh = false,
    QuotaQuery? query,
  }) {
    return _loader(refresh);
  }
}
