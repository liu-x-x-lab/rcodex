import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/token_usage_dashboard.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/sessions_drawer_catalog_controller.dart';

void main() {
  final bot = TaskBotModel.fromJson({'id': 'b', 'name': '助手'});
  final group = BotGroupModel.fromJson({'id': 'g', 'name': '群'});
  final usage = TokenUsageDashboardModel.fromJson({'totalTokens': 32});
  test('并发共用请求，删除、快照和置顶同步优先于旧响应', () async {
    int calls = 0, synced = 0;
    final c = SessionsDrawerCatalogController(
      namespaceId: 'a',
      fetchBots: () async {
        calls++;
        return [bot];
      },
      fetchGroups: () async => [group],
      fetchUsage: (_) async => usage,
      pinRevision: () => 5,
      syncPins: (_, n) => synced = n,
    );
    addTearDown(c.dispose);
    await c.loadBots();
    await c.loadGroups();
    expect(c.groups.single.id, 'g');
    final pending = Future.wait([
      c.loadBots(),
      c.loadBots(),
      c.loadGroups(),
      c.loadUsage(),
    ]);
    c.removeGroup('g');
    c.applySnapshot(
      'b',
      TaskBotInteractionSnapshot(
        interactedAt: DateTime.utc(2026),
        touchedPrivateChat: true,
        lastMessagePreview: '新消息',
      ),
    );
    c.applySnapshot('b', TaskBotInteractionSnapshot(interactedAt: DateTime.utc(2027), activeTasks: 1));
    await pending;
    expect(c.bots.single.lastMessageAt, DateTime.utc(2026).toIso8601String());
    expect(c.groups, isEmpty);
    expect(c.bots.single.lastMessagePreview, '新消息');
    expect(c.usage.value, same(usage));
    expect(calls, 2);
    expect(synced, 5);
  });
  test('空间切换销毁旧目录后不再派发迟到响应', () async {
    int updated = 0;
    SessionsDrawerCatalogController make(String id) =>
        SessionsDrawerCatalogController(
          namespaceId: id,
          fetchBots: () async => [bot],
          fetchGroups: () async => [group],
          fetchUsage: (_) async => usage,
          onBots: (_) => updated++,
          onGroups: (_) => updated++,
        );
    final old = make('a');
    final pending = Future.wait([
      old.loadBots(),
      old.loadGroups(),
      old.loadUsage(),
    ]);
    old.dispose();
    final next = make('b');
    addTearDown(next.dispose);
    await pending;
    expect(updated, 0);
    expect(next.bots, isEmpty);
    expect(old.groups, isEmpty);
    await next.loadGroups();
    expect(updated, 1);
  });
  test('用量失败保留缓存，后续刷新恢复', () async {
    final c = SessionsDrawerCatalogController(
      namespaceId: 'a',
      fetchBots: () async => [],
      fetchGroups: () async => [],
      peekUsage: () => usage,
      fetchUsage: (force) async {
        if (!force) throw Exception();
        return TokenUsageDashboardModel.fromJson({});
      },
    );
    addTearDown(c.dispose);
    await c.loadUsage();
    expect(c.usage.value, same(usage));
    expect(c.loadingUsage, isFalse);
    await c.loadUsage(forceRefresh: true);
    expect(c.usage.value, isNot(same(usage)));
  });
}
