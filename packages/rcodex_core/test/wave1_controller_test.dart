import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_core/rcodex_core.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/provider_account.dart';
import 'package:rcodex_protocol/models/token_usage_dashboard.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:test/test.dart';

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);

void main() {
  test('UsageController 按请求周期隔离并发缓存', () async {
    final client = MockClient((request) async {
      final period = request.url.queryParameters['period'];
      if (period == TokenUsagePeriod.today.apiValue) {
        await Future<void>.delayed(const Duration(milliseconds: 30));
      }
      return http.Response(
        jsonEncode(_usageJson(period ?? 'today')),
        200,
        headers: {'content-type': 'application/json'},
      );
    });
    addTearDown(client.close);
    final controller = UsageController(
      api: GatewayApi(environment: _TestEnvironment(client)),
      config: _config,
    );

    final today = controller.load(TokenUsagePeriod.today);
    final sevenDays = controller.load(TokenUsagePeriod.sevenDays);
    await Future.wait([today, sevenDays]);

    expect(
      controller.cached(TokenUsagePeriod.today)?.period,
      TokenUsagePeriod.today,
    );
    expect(
      controller.cached(TokenUsagePeriod.sevenDays)?.period,
      TokenUsagePeriod.sevenDays,
    );
    expect(controller.state.period, TokenUsagePeriod.sevenDays);
    expect(controller.state.dashboard?.period, TokenUsagePeriod.sevenDays);
    controller.dispose();
  });

  test('UsageController 命中缓存时阻止慢请求覆写当前状态', () async {
    var requestCount = 0;
    final secondRequestStarted = Completer<void>();
    final requestFinished = Completer<void>();
    final client = MockClient((request) async {
      requestCount += 1;
      if (requestCount == 2) {
        secondRequestStarted.complete();
        await requestFinished.future;
      }
      return http.Response(
        jsonEncode(_usageJson('today', totalTokens: requestCount)),
        200,
        headers: {'content-type': 'application/json'},
      );
    });
    addTearDown(client.close);
    final controller = UsageController(
      api: GatewayApi(environment: _TestEnvironment(client)),
      config: _config,
    );

    await controller.load(TokenUsagePeriod.today);
    final slowRefresh = controller.load(
      TokenUsagePeriod.today,
      forceRefresh: true,
    );
    await secondRequestStarted.future;
    final cached = await controller.load(TokenUsagePeriod.today);

    expect(cached.totalTokens, 1);
    expect(controller.state.dashboard?.totalTokens, 1);
    requestFinished.complete();
    await slowRefresh;

    expect(controller.state.dashboard?.totalTokens, 1);
    controller.dispose();
  });

  test('SessionTabsController 有界淘汰并保持活动标签', () {
    final controller = SessionTabsController(maxTabs: 2);
    controller.open(id: 'one', title: '一');
    controller.open(id: 'two', title: '二');
    controller.open(id: 'three', title: '三');

    expect(controller.state.tabs.map((tab) => tab.id), ['two', 'three']);
    expect(controller.state.activeId, 'three');
    expect(controller.close('three'), isTrue);
    expect(controller.state.activeId, 'two');
  });

  test('MentionIndex 规范化 @ 前缀并限制结果数量', () {
    final index = MentionIndex(
      members: [
        for (var i = 0; i < 30; i++)
          MentionMemberModel(
            id: 'bot-$i',
            handle: 'worker-$i',
            name: 'Worker $i',
          ),
      ],
    );

    expect(index.find('@WORKER-2')?.id, 'bot-2');
    expect(index.search('worker').length, kMaxMentionResults);
    expect(index.search('').length, kMaxMentionResults);
  });

  test('LocalTelemetryGuard 只允许回环 Gateway', () {
    const guard = LocalTelemetryGuard();
    expect(guard.canEnable(_config), isTrue);
    expect(
      guard.effectiveEnabled(
        config: _config.copyWith(baseUrl: 'https://gateway.example.com'),
        requested: true,
      ),
      isFalse,
    );
    expect(
      guard.effectiveEnabled(
        config: _config.copyWith(baseUrl: 'https://gateway.example.com'),
        requested: true,
        managed: true,
      ),
      isFalse,
    );
  });

  test('ProviderAccountStateModel 限制账号槽位并解析活动账号', () {
    final state = ProviderAccountStateModel.fromJson(
      {
        'activeAccountId': 'account-3',
        'accounts': [
          for (var i = 0; i < 40; i++) {'id': 'account-$i', 'label': '账号 $i'},
        ],
      },
      providerId: 'provider-1',
      kind: 'codex',
    );

    expect(state.accounts, hasLength(kMaxProviderAccountSlots));
    expect(state.activeAccount?.id, 'account-3');
  });
}

Map<String, dynamic> _usageJson(String period, {int totalTokens = 1}) => {
  'period': period,
  'totalTokens': totalTokens,
  'breakdown': {},
  'metrics': {},
  'trend': [],
  'topSessions': [],
  'rankings': {},
};

final class _TestEnvironment extends GatewayApiEnvironment {
  _TestEnvironment(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
