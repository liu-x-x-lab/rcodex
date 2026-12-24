import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';

void main() {
  test('TokenUsageDashboardModel 解析汇总、趋势和排行', () {
    final model = TokenUsageDashboardModel.fromJson({
      'period': 'today',
      'generatedAt': '2026-07-12T08:00:00.000Z',
      'totalTokens': 128600,
      'comparisonPercent': 12.5,
      'breakdownAvailable': true,
      'metrics': {
        'activeSessions': 4,
        'averageTokensPerSession': 32150,
        'medianTokensPerSession': 28000,
        'peakLabel': '16:00',
        'peakTokens': 42000,
        'effectiveTokens': 68600,
        'cacheHitRate': 60,
        'outputRate': 20.2,
        'topThreeRate': 75,
      },
      'breakdown': {
        'totalTokens': 128600,
        'inputTokens': 100000,
        'cachedInputTokens': 60000,
        'outputTokens': 26000,
        'reasoningOutputTokens': 2600,
      },
      'trend': [
        {
          'key': '08:00',
          'label': '8:00',
          'tokens': 1200,
          'inputTokens': 900,
          'cachedInputTokens': 500,
          'outputTokens': 300,
        },
      ],
      'rankings': {
        'sessions': [
          {
            'id': 'session-a',
            'sessionId': 'session-a',
            'label': '修复登录异常',
            'sublabel': '/repo',
            'count': 1,
            'tokens': 24000,
          },
        ],
        'workspaces': [
          {
            'id': '/repo',
            'label': '/repo',
            'sublabel': 'codex',
            'count': 2,
            'tokens': 48000,
          },
        ],
        'models': [],
      },
      'topSessions': [
        {
          'sessionId': 'session-a',
          'title': '修复登录异常',
          'workspacePath': '/repo',
          'tokens': 24000,
        },
      ],
    });

    expect(model.period, TokenUsagePeriod.today);
    expect(model.totalTokens, 128600);
    expect(model.breakdown.cachedInputTokens, 60000);
    expect(model.trend.single.tokens, 1200);
    expect(model.trend.single.cachedInputTokens, 500);
    expect(model.topSessions.single.sessionId, 'session-a');
    expect(model.metrics.activeSessions, 4);
    expect(model.metrics.medianTokensPerSession, 28000);
    expect(model.workspaceRankings.single.count, 2);
  });

  test('TokenUsageDashboardModel 解析 30d、dailyActivity、hourlyRhythm 与 providerBreakdown', () {
    final model = TokenUsageDashboardModel.fromJson({
      'period': '30d',
      'totalTokens': 300000,
      'isPeriodFallback': false,
      'dailyActivity': {
        'windowDays': 84,
        'currentStreak': 12,
        'longestStreak': 19,
        'activeDays': 58,
        'peakDay': {'date': '2026-12-14', 'tokens': 48000},
        'days': [
          {'date': '2026-12-14', 'tokens': 48000, 'sessionCount': 6},
        ],
      },
      'hourlyRhythm': {
        'buckets': [
          {'hour': 22, 'tokens': 85000, 'sharePercent': 28.3},
        ],
        'peakHour': {'hour': 22, 'tokens': 85000, 'sharePercent': 28.3},
      },
      'providerBreakdown': [
        {
          'id': 'claude',
          'label': 'Claude',
          'sessionCount': 14,
          'tokens': 180000,
          'sharePercent': 60.0,
          'estimatedCostUsd': 4.8,
        },
      ],
    });
    expect(model.period, TokenUsagePeriod.thirtyDays);
    expect(model.dailyActivity?.windowDays, 84);
    expect(model.dailyActivity?.currentStreak, 12);
    expect(model.dailyActivity?.peakDay?.tokens, 48000);
    expect(model.dailyActivity?.days.single.sessionCount, 6);
    expect(model.hourlyRhythm?.peakHour?.hour, 22);
    expect(model.providerBreakdown.single.label, 'Claude');
    expect(model.providerBreakdown.single.estimatedCostUsd, 4.8);
  });

  test('TokenUsageDashboardModel 对缺失字段使用安全默认值', () {
    final model = TokenUsageDashboardModel.fromJson(const {});
    expect(model.totalTokens, 0);
    expect(model.trend, isEmpty);
    expect(model.topSessions, isEmpty);
    expect(model.metrics.activeSessions, 0);
    expect(model.sessionRankings, isEmpty);
    expect(model.dailyActivity, isNull);
    expect(model.hourlyRhythm, isNull);
    expect(model.providerBreakdown, isEmpty);
    expect(model.isPeriodFallback, isFalse);
  });
}
