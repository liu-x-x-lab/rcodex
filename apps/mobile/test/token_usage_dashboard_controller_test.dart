import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/usage/state/token_usage_dashboard_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';

const config = AuthConfig(
  baseUrl: 'https://example.com',
  username: 'test',
  token: 'test',
);

class _Service extends UsageService {
  final pending = <Completer<TokenUsageDashboardModel>>[];
  @override
  Future<TokenUsageDashboardModel> load(
    String namespaceId,
    AuthConfig config,
    TokenUsagePeriod period, {
    bool forceRefresh = false,
    String? selectedDate,
  }) {
    final request = Completer<TokenUsageDashboardModel>();
    pending.add(request);
    return request.future;
  }

  @override
  Future<int> refreshPricing(AuthConfig config) async => 1;
}

void main() {
  late _Service service;
  late TokenUsageDashboardController c;
  final events = <String>[];
  setUp(() {
    events.clear();
    service = _Service();
    c = TokenUsageDashboardController(
      config: config,
      namespaceId: 'n',
      service: service,
      onSuccess: () => events.add('ok'),
      onError: events.add,
    );
  });
  test('切换周期后忽略旧数据，零用量禁用分享', () async {
    addTearDown(c.dispose);
    final first = c.load();
    c.chooseDay(c.today.subtract(const Duration(days: 1)));
    service.pending.last.complete(
      TokenUsageDashboardModel.fromJson({
        'period': 'yesterday',
        'totalTokens': 0,
      }),
    );
    await Future<void>.delayed(Duration.zero);
    service.pending.first.complete(
      TokenUsageDashboardModel.fromJson({'period': 'today', 'totalTokens': 50}),
    );
    await first;
    expect(c.period, TokenUsagePeriod.yesterday);
    expect(c.shareData, isNull);
    expect(c.loading, isFalse);
  });
  test('定价刷新后加载失败不提示成功', () async {
    addTearDown(c.dispose);
    final action = c.refreshPricing();
    await c.refreshPricing();
    service.pending.single.completeError(Exception('offline'));
    await action;
    expect(events, ['offline']);
    expect(c.refreshingPricing, isFalse);
  });
  test('销毁后不再处理未结束的查询', () async {
    final action = c.load();
    c.dispose();
    service.pending.single.completeError(Exception('offline'));
    await action;
    expect(c.errorMessage, isNull);
  });
}
