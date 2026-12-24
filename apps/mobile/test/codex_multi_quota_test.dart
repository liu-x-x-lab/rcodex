import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/provider_quota_summary.dart';
import 'package:remote_vibecoding_mobile/screens/agent_provider_list_screen.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/official_codex_account_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/provider_quota_summary_sheet.dart';

const config = AuthConfig(
  baseUrl: 'https://example.invalid',
  username: 'test',
  token: 'test',
);
const failed = '读取额度失败，请确认授权或网络后重试。';
const stale = '刷新失败，当前显示上次读取的数据。';

class _Api extends GatewayApi {
  final requests = <bool>[];
  String active = 'a0';
  bool offline = false;
  Completer<ProviderQuotaSummaryModel>? pending;

  @override
  Future<List<AgentProviderConfigModel>> fetchProviders(
    AuthConfig config,
  ) async => [
    for (final id in ['p', 'q'])
      AgentProviderConfigModel.fromJson({
        'type': 'codex',
        'id': id,
        'displayName': id,
      }),
  ];

  @override
  Future<ProviderQuotaSummaryModel> fetchProviderQuotaSummary(
    AuthConfig config, {
    bool refresh = false,
    QuotaQuery? query,
  }) async {
    requests.add(refresh);
    if (offline) throw Exception('断网');
    if (pending != null) return pending!.future;
    return ProviderQuotaSummaryModel.fromJson({
      'items': [
        for (var i = 0; i < 7; i++)
          {
            'providerId': i == 6 ? 'q' : 'p',
            'providerName': 'Codex',
            'providerType': 'codex',
            'kind': 'rate-limits',
            'accountId': 'a${i % 6}',
            'accountLabel': '账号$i',
            'isActive': 'a${i % 6}' == active,
            if (i == 4) 'error': failed,
            if (i == 5) 'stale': true,
            'snapshot': {
              if (i == 5) 'error': failed,
              if (i != 4) 'resetCreditsAvailable': i,
              'windows': [
                if (i != 4)
                  for (final mins in [300, 10080])
                    {
                      'windowDurationMins': mins,
                      'usedPercent': 20 + i,
                      'resetsAt': DateTime.now()
                          .add(const Duration(hours: 3))
                          .toIso8601String(),
                    },
              ],
            },
          },
      ],
    });
  }

  @override
  Future<Map<String, dynamic>> fetchOfficialCodexAccount(
    AuthConfig config,
    String providerId,
  ) async => {
    'loggedIn': true,
    'activeAccountId': active,
    'accounts': [
      for (var i = 0; i < 6; i++)
        {'id': 'a$i', 'label': '账号$i', 'loggedIn': true},
    ],
  };
  @override
  Future<Map<String, dynamic>> switchOfficialCodexAccount(
    AuthConfig config,
    String providerId,
    String accountId,
  ) {
    active = accountId;
    return fetchOfficialCodexAccount(config, providerId);
  }
}

void main() {
  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  for (final dark in [false, true]) {
    testWidgets('窄屏额度浮窗可滚到第六账号，单账号失败及断网保留旧窗口 dark=$dark', (tester) async {
      await tester.binding.setSurfaceSize(const Size(320, 480));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final api = _Api();
      await tester.pumpWidget(
        MaterialApp(
          theme: dark ? ThemeData.dark() : ThemeData.light(),
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () => showProviderQuotaSummarySheet(
                  context,
                  config: config,
                  gatewayApi: api,
                  anchorContext: context,
                ),
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('打开'));
      await tester.pumpAndSettle();
      expect(api.requests, [false]);
      await tester.scrollUntilVisible(find.text('5h · 剩余 75%'), 90);
      await tester.pumpAndSettle();
      expect(find.text(failed), findsOneWidget);
      expect(find.text(stale), findsOneWidget);
      expect(find.text('5h · 剩余 75%'), findsOneWidget);
      api.offline = true;
      await tester.tap(
        find.byKey(const ValueKey('provider-quota-refresh-button')),
      );
      await tester.pumpAndSettle();
      expect(api.requests, [false, true]);
      expect(find.text(stale), findsNWidgets(2));
      expect(find.text('5h · 剩余 75%'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
  testWidgets('两个 Provider 只请求一次，账号同名也按 Provider 区分', (tester) async {
    final api = _Api();
    await tester.pumpWidget(
      MaterialApp(
        home: AgentProviderListScreen(
          namespaceId: 'quota',
          config: config,
          gatewayApi: api,
          loadRuntimes: (_) async => [],
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(api.requests, [false]);
    final p = find.byKey(const ValueKey('agent-provider-card-p'));
    expect(
      find.descendant(of: p, matching: find.textContaining('账号0')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: p, matching: find.textContaining('账号6')),
      findsNothing,
    );
    expect(find.textContaining('账号5'), findsNothing);
    expect(find.text(stale), findsOneWidget);
  });
  testWidgets('切号后迟到的首次请求不覆盖新额度，刷新显示失败及重置次数', (tester) async {
    await tester.binding.setSurfaceSize(const Size(340, 580));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final api = _Api();
    final slow = Completer<ProviderQuotaSummaryModel>();
    api.pending = slow;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: OfficialCodexAccountPanel(
              config: config,
              providerId: 'p',
              repository: AgentProviderRepository(api: api),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    api.pending = null;
    final button = find.byKey(const Key('codex-account-switch-a1'));
    await tester.ensureVisible(button);
    await tester.pumpAndSettle();
    await tester.tap(button);
    await tester.pumpAndSettle();
    slow.complete(const ProviderQuotaSummaryModel(items: [], fetchedAt: ''));
    await tester.pumpAndSettle();
    expect(button, findsNothing);
    expect(
      tester.getTopLeft(find.byKey(const ValueKey('codex-account-row-a1'))).dy,
      lessThan(
        tester
            .getTopLeft(find.byKey(const ValueKey('codex-account-row-a0')))
            .dy,
      ),
    );
    expect(find.text('可重置 0 次'), findsNothing);
    expect(find.text('5h · 剩余 79%'), findsOneWidget);
    expect(find.text('周额度 · 剩余 75%'), findsOneWidget);
    expect(find.text('可重置 5 次'), findsOneWidget);
    expect(find.textContaining('重置 '), findsWidgets);
    expect(find.text(stale), findsOneWidget);
    expect(find.text(failed), findsOneWidget);
    final refresh = find.byKey(const Key('codex-account-refresh-quota-btn'));
    await tester.ensureVisible(refresh);
    await tester.pumpAndSettle();
    await tester.tap(refresh);
    await tester.pumpAndSettle();
    expect(api.requests, [false, false, true]);
    expect(tester.takeException(), isNull);
  });

  test('旧网关无账号标识只匹配默认槽位', () {
    final model = ProviderQuotaSummaryModel.fromJson({
      'items': [
        {'providerId': 'p', 'kind': 'rate-limits'},
      ],
    });
    expect(model.matchCodexSlot(providerId: 'p', slotId: 'default'), isNotNull);
    expect(model.matchCodexSlot(providerId: 'p', slotId: 'a'), isNull);
    expect(model.matchCodexSlot(providerId: 'q', slotId: 'default'), isNull);
  });
}
