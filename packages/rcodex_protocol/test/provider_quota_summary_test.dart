import 'package:rcodex_protocol/models/provider_quota_summary.dart';
import 'package:rcodex_protocol/models/provider_usage.dart';
import 'package:test/test.dart';

void main() {
  test('ProviderQuotaSummaryItem.fromJson 兼容顶层与嵌套缓存新鲜度及多账号字段', () {
    final summary = ProviderQuotaSummaryModel.fromJson({
      'fetchedAt': '2026-12-14T01:00:00Z',
      'items': [
        {
          'providerId': 'codex-1',
          'providerName': 'Codex 官方',
          'providerType': 'codex',
          'kind': 'rate-limits',
          'snapshot': {
            'accountId': 'acct-1',
            'accountLabel': '工作区主号',
            'isActive': true,
            'email': 'dev@example.com',
            'planType': 'Pro',
            'fetchedAt': '2026-12-14T00:55:00Z',
            'stale': true,
            'refreshing': true,
            'windows': [
              {
                'id': 'w-5h',
                'period': 'primary',
                'usedPercent': 34,
                'windowDurationMins': 300,
                'resetsAt': 1893456000,
              },
            ],
          },
        },
        {
          'providerId': 'agy-1',
          'providerName': 'Antigravity',
          'providerType': 'antigravity',
          'kind': 'antigravity',
          'antigravity': {
            'installed': true,
            'loggedIn': true,
            'tierName': 'Ultra',
            'accountId': 'agy-slot-2',
            'accountLabel': '备用账号',
            'isActive': false,
            'checkedAt': '2026-12-14T00:59:00Z',
            'groups': [
              {
                'name': 'Gemini',
                'buckets': [
                  {
                    'id': 'b1',
                    'name': 'Pro',
                    'window': 'weekly',
                    'remainingPercent': 78,
                  },
                ],
              },
            ],
          },
        },
        {
          'providerId': 'ds-1',
          'providerName': 'DeepSeek',
          'providerType': 'openai-compatible',
          'kind': 'balance',
          'checkedAt': '2026-12-14T00:58:00Z',
          'snapshot': {
            'unit': 'CNY',
            'unlimited': false,
            'limit': 100.0,
            'remaining': 42.5,
          },
        },
      ],
    });

    expect(summary.fetchedAt, '2026-12-14T01:00:00Z');
    expect(summary.items, hasLength(3));

    final codex = summary.items[0];
    expect(codex.itemKey, 'codex-1:acct-1');
    expect(codex.accountLabel, '工作区主号');
    expect(codex.isActive, isTrue);
    expect(codex.checkedAt, '2026-12-14T00:55:00Z');
    expect(codex.stale, isTrue);
    expect(codex.refreshing, isTrue);
    expect(codex.effectiveHasSnapshot, isTrue);
    expect(codex.windows.single.usedPercent, 34);
    expect(codex.windows.single.resetsAt, isNotNull);

    final agy = summary.items[1];
    expect(agy.itemKey, 'agy-1:agy-slot-2');
    expect(agy.accountLabel, '备用账号');
    expect(agy.isActive, isFalse);
    expect(agy.loggedIn, isTrue);
    expect(agy.checkedAt, '2026-12-14T00:59:00Z');
    expect(agy.antigravity?.groups.single.buckets.single.remainingPercent, 78);

    final ds = summary.items[2];
    expect(ds.checkedAt, '2026-12-14T00:58:00Z');
    expect(ds.balance?.unit, ProviderUsageUnit.cny);
    expect(ds.balance?.remaining, 42.5);
  });
}
