import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/token_usage_dashboard_service.dart';

void main() {
  test('指定日缓存按日期隔离并淘汰最久未读项', () async {
    const config = AuthConfig(
      baseUrl: 'https://example.com',
      username: 'alice',
      token: 'abc',
    );
    final service = TokenUsageDashboardService(api: _FakeGatewayApi());
    for (var i = 1; i <= 25; i++) {
      await service.load(
        'a',
        config,
        TokenUsagePeriod.date,
        selectedDate: '2025-12-${i.toString().padLeft(2, '0')}',
      );
    }
    expect(
      service.peek(
        'a',
        config,
        TokenUsagePeriod.date,
        selectedDate: '2025-12-01',
      ),
      isNull,
    );
    expect(
      service
          .peek('a', config, TokenUsagePeriod.date, selectedDate: '2025-12-02')
          ?.totalTokens,
      2,
    );
    expect(service.peek('a', config, TokenUsagePeriod.today), isNull);
  });

  test('Token 用量缓存按 Gateway 空间 ID 隔离', () async {
    final api = _FakeGatewayApi();
    final service = TokenUsageDashboardService(api: api);
    const config = AuthConfig(
      baseUrl: 'https://same.example.com',
      username: 'alice',
      token: 'same-token',
    );

    final first = await service.load('space-a', config, TokenUsagePeriod.today);
    final second = await service.load(
      'space-b',
      config,
      TokenUsagePeriod.today,
    );
    final cached = await service.load(
      'space-a',
      config,
      TokenUsagePeriod.today,
    );

    expect(first.totalTokens, 1);
    expect(second.totalTokens, 2);
    expect(cached.totalTokens, 1);
    expect(api.calls, 2);
  });
}

class _FakeGatewayApi extends GatewayApi {
  int calls = 0;

  @override
  Future<TokenUsageDashboardModel> fetchTokenUsageDashboard(
    AuthConfig config,
    TokenUsagePeriod period, {
    String? selectedDate,
  }) async {
    calls += 1;
    return TokenUsageDashboardModel(
      period: period,
      generatedAt: null,
      totalTokens: calls,
      comparisonPercent: null,
      breakdownAvailable: true,
      breakdown: const TokenUsageBreakdownModel(
        totalTokens: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningOutputTokens: 0,
      ),
      metrics: const TokenUsageMetricsModel(
        activeSessions: 0,
        averageTokensPerSession: 0,
        medianTokensPerSession: 0,
        peakLabel: '',
        peakTokens: 0,
        effectiveTokens: 0,
        cacheHitRate: 0,
        outputRate: 0,
        topThreeRate: 0,
      ),
      trend: const [],
      topSessions: const [],
      sessionRankings: const [],
      workspaceRankings: const [],
      modelRankings: const [],
    );
  }
}
