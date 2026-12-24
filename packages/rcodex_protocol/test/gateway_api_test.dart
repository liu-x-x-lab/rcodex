import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/group_generated_image.dart';
import 'package:rcodex_protocol/models/session_page.dart';
import 'package:rcodex_protocol/models/token_usage_dashboard.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:test/test.dart';

const config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: '',
  token: 'test-token',
);

void main() {
  test('指定日期参数与降级严格按错误码区分', () async {
    final client = MockClient((request) async {
      final q = request.url.queryParameters;
      if (q['period'] == 'date') {
        if (q['date'] == '2026-02-31')
          return http.Response(
            '{"error":"invalid_usage_date","message":"bad date"}',
            400,
          );
        expect(q['date'], '2026-02-01');
        return http.Response(
          '{"period":"date","selectedDate":"2026-02-01"}',
          200,
        );
      }
      expect(q.containsKey('date'), isFalse);
      if (q['period'] == 'today')
        return http.Response('{"period":"today"}', 200);
      return http.Response('{"error":"invalid_usage_period"}', 400);
    });
    addTearDown(client.close);
    final api = GatewayApi(environment: _TestEnvironment(client));
    final date = await api.fetchTokenUsageDashboard(
      config,
      TokenUsagePeriod.date,
      selectedDate: '2026-02-01',
    );
    expect(date.copyWith().selectedDate, '2026-02-01');
    expect(date.hasCacheRate, isFalse);
    await expectLater(
      api.fetchTokenUsageDashboard(
        config,
        TokenUsagePeriod.date,
        selectedDate: '2026-02-31',
      ),
      throwsException,
    );
    for (final period in [
      TokenUsagePeriod.yesterday,
      TokenUsagePeriod.thisWeek,
      TokenUsagePeriod.thisMonth,
    ]) {
      final fallback = await api.fetchTokenUsageDashboard(
        config,
        period,
        selectedDate: 'ignored',
      );
      expect(fallback.period, TokenUsagePeriod.today);
      expect(fallback.isPeriodFallback, isTrue);
    }
  });

  test('群生成图只接受消息绑定会话，按群专属路径加载', () {
    final path = '.rcodex/generated-images/s/${'a' * 64}.png';
    final image = groupGeneratedImage(config, 'g', 's', './$path')!;
    expect(image.uri.path, '/botgroups/g/sessions/s/images');
    expect(image.uri.queryParameters, {'path': path, 'preview': '1'});
    expect(groupGeneratedImage(config, 'g', 'other', path), isNull);
    expect(groupGeneratedImage(config, 'g', null, path), isNull);
    expect(
      groupGeneratedImage(config, 'g', 's', 'https://example.org/$path'),
      isNull,
    );
  });

  test('未启用分批追踪的桌面端继续请求完整额度快照', () async {
    final transport = MockClient((request) async {
      expect(request.url.path, '/providers/usage-summary');
      expect(request.url.queryParameters, {'refresh': '1'});
      return http.Response('{"items":[]}', 200);
    });
    addTearDown(transport.close);
    final api = GatewayApi(environment: _TestEnvironment(transport));
    await api.fetchProviderQuotaSummary(config, refresh: true);
  });

  test(
    'GatewayApi preserves auth, provider isolation and ETag round trip',
    () async {
      final requests = <http.Request>[];
      final transport = MockClient((request) async {
        requests.add(request);
        return requests.length == 2
            ? http.Response('', 304)
            : http.Response(
                '{"items":[],"hasMore":true,"nextCursor":"cursor-1"}',
                200,
                headers: {'etag': 'W/"sessions"'},
              );
      });
      addTearDown(transport.close);
      final api = GatewayApi(
        environment: _TestEnvironment(transport),
      ).forProvider('primary');
      for (var attempt = 0; attempt < 2; attempt++) {
        final page = await api.fetchSessionPage(
          config,
          visibility: SessionVisibility.active,
          limit: 7,
        );
        expect(page.nextCursor, 'cursor-1');
      }
      expect(requests.first.url.path, '/sessions');
      expect(requests.first.url.queryParameters['limit'], '7');
      expect(requests.first.headers['authorization'], 'Bearer test-token');
      expect(requests.first.headers['x-rcodex-provider-id'], 'primary');
      expect(requests.first.headers['if-none-match'], isNull);
      expect(requests.last.headers['if-none-match'], 'W/"sessions"');
    },
  );

  test(
    'default direct transport refuses a Relay address without E2EE',
    () async {
      await expectLater(
        const GatewayApi().fetchRuntimeModels(
          config.copyWith(
            baseUrl: 'https://relay.rcodex.org/gw-1234567890abcdef',
          ),
        ),
        throwsA(isA<http.ClientException>()),
      );
    },
  );

  test(
    '30d 遇老 Gateway 400 invalid_usage_period 自动回退 7d 且标记 isPeriodFallback',
    () async {
      final periods = <String?>[];
      final transport = MockClient((request) async {
        expect(request.url.path, '/api/usage/summary');
        final period = request.url.queryParameters['period'];
        periods.add(period);
        if (period == '30d') {
          return http.Response(
            '{"error":"invalid_usage_period","message":"period invalid"}',
            400,
          );
        }
        return http.Response(
          '{"period":"7d","totalTokens":9000,"breakdownAvailable":true,'
          '"breakdown":{"totalTokens":9000,"inputTokens":5000,"cachedInputTokens":2000,"outputTokens":2000,"reasoningOutputTokens":0},'
          '"metrics":{"activeSessions":4,"averageTokensPerSession":2250,"medianTokensPerSession":2000,"peakLabel":"22:00","peakTokens":3000,"effectiveTokens":7000,"cacheHitRate":28.6,"outputRate":22.2,"topThreeRate":90},'
          '"trend":[],"topSessions":[],"rankings":{"sessions":[],"workspaces":[],"models":[]}}',
          200,
        );
      });
      addTearDown(transport.close);
      final api = GatewayApi(environment: _TestEnvironment(transport));
      final model = await api.fetchTokenUsageDashboard(
        config,
        TokenUsagePeriod.thirtyDays,
      );
      expect(periods, ['30d', '7d']);
      expect(model.period, TokenUsagePeriod.sevenDays);
      expect(model.isPeriodFallback, isTrue);
      expect(model.totalTokens, 9000);
      expect(model.dailyActivity, isNull);
      expect(model.hourlyRhythm, isNull);
      expect(model.providerBreakdown, isEmpty);
    },
  );
}

final class _TestEnvironment extends GatewayApiEnvironment {
  _TestEnvironment(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
