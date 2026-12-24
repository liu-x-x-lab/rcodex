import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/state/taskbots_list_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';

void main() {
  test('旧请求晚失败不覆盖新列表，搜索忽略大小写，销毁后不再同步置顶', () async {
    final calls = <Completer<List<TaskBotModel>>>[];
    final revisions = <int>[];
    final c = TaskBotsListController(
      config: const AuthConfig(baseUrl: '', username: '', token: ''),
      gatewayApi: const TaskListApi(),
      fetchBots: () {
        final call = Completer<List<TaskBotModel>>();
        calls.add(call);
        return call.future;
      },
      bots: [],
      pinRevision: () => calls.length,
      syncPins: (_, r) => revisions.add(r),
      applyPin: (b) => b,
    );
    final first = c.refresh();
    final second = c.refresh();
    calls[1].complete([
      TaskBotModel.fromJson({'id': 'bot1', 'name': 'Alpha'}),
    ]);
    await second;
    calls.first.completeError(Exception('旧请求'));
    await first;
    expect(c.error, isNull);
    c.search(' ALP ');
    expect(c.filteredBots().single.id, 'bot1');
    c.search('nothing');
    expect(c.filteredBots(), isEmpty);
    final pending = c.refresh();
    c.applyBotSnapshot(
      'bot1',
      TaskBotInteractionSnapshot(
        interactedAt: DateTime.utc(2026),
        clearedPrivateChat: true,
      ),
    );
    calls.last.complete([
      TaskBotModel.fromJson({'id': 'bot1', 'lastMessageAt': '2025-01-01'}),
      TaskBotModel.fromJson({'id': 'bot2'}),
    ]);
    await pending;
    expect(c.bots.length, 2);
    expect(c.bots.first.lastMessageAt, isNull);
    final last = c.refresh();
    c.dispose();
    calls.last.complete([]);
    await last;
    expect(revisions, [1, 2]);
  });
}
