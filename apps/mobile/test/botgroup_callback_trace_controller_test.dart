import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_conversation.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_callback_trace_controller.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';

void main() {
  testWidgets('回传防抖、失败重发、轮询限两个目标，关闭停表，销毁后不写入', (tester) async {
    final chat = BotGroupConversation(
      BotGroupModel.fromJson({'id': 'g'}),
      () => true,
    );
    final task = BotGroupCallbackTaskSummary.fromJson({
      'id': 't',
      'groupId': 'g',
      'callbackState': {'status': 'failed', 'lastFinalSeq': 8},
    });
    var visible = true;
    var loads = 0;
    var events = 0;
    var published = 0;
    final lateTasks = Completer<Map<int, BotGroupCallbackTaskSummary>>();
    final c = BotGroupCallbackTraceController(
      chat: chat,
      fetchTasks: () async {
        loads++;
        if (loads > 1) return lateTasks.future;
        return {8: task};
      },
      submit: (id, seq, summary, wake, force) async {
        expect(force, isTrue);
        return BotGroupTaskCallbackState.fromJson({'status': 'delivered'});
      },
      fetchEvents: (sid) async {
        events++;
        return [];
      },
      activities: () => [
        for (final id in ['a', 'b', 'c'])
          BotGroupLiveActivityModel(
            botId: id,
            botName: id,
            status: 'running',
            label: '',
            sessionId: id,
          ),
      ],
      visible: () => visible,
      focus: () => 'c',
      publish: () => published++,
    );
    c.refreshCallbacks();
    c.refreshCallbacks();
    await tester.pump(const Duration(milliseconds: 250));
    expect(loads, 1);
    expect(c.callbacks[8], same(task));
    await c.returnReply(task, 8, 'ok', true);
    expect(c.receipts['t']?.status, 'delivered');
    c.syncLiveTraceTimer();
    c.syncLiveTraceTimer();
    await tester.pump();
    expect(c.liveTracesBySession.keys, ['c', 'a']);
    expect(events, 2);
    await tester.pump(const Duration(milliseconds: 2500));
    expect(events, 4);
    expect(published, 2);
    visible = false;
    c.syncLiveTraceTimer();
    expect(c.polling, isFalse);
    await tester.pump(const Duration(seconds: 3));
    expect(events, 4);
    visible = true;
    c.syncLiveTraceTimer();
    c.dispose();
    lateTasks.complete({});
    await tester.pump(const Duration(seconds: 3));
    expect(c.polling, isFalse);
    expect(c.callbacks[8], same(task));
    expect(published, 2);
  });

  testWidgets('重开弹层时迟到的旧流水不能再次发布', (tester) async {
    final chat = BotGroupConversation(
      BotGroupModel.fromJson({'id': 'g'}),
      () => true,
    );
    final gate = Completer<void>();
    var calls = 0;
    var publishes = 0;
    final c = BotGroupCallbackTraceController(
      chat: chat,
      fetchTasks: () async => {},
      submit: (_, _, _, _, _) => throw UnimplementedError(),
      fetchEvents: (_) async {
        if (++calls == 1) await gate.future;
        return [];
      },
      activities: () => [
        const BotGroupLiveActivityModel(
          botId: 'b',
          botName: 'bot',
          status: 'running',
          label: '',
          sessionId: 's',
        ),
      ],
      visible: () => true,
      focus: () => null,
      publish: () => publishes++,
    );
    c.syncLiveTraceTimer();
    c.stopPolling();
    c.syncLiveTraceTimer();
    await tester.pump();
    expect(publishes, 1);
    gate.complete();
    await tester.pump();
    expect(publishes, 1);
    c.dispose();
  });
}
