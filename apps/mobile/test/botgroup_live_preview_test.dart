import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_conversation.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_live_preview_selector.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_live_trace_parser.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_feed.dart';

void main() {
  BotGroupLiveActivityModel live(String id) =>
      BotGroupLiveActivityModel.fromJson({
        'botId': id,
        'botName': '设计',
        'turnId': id,
        'sessionId': 'same',
        'status': 'running',
        'preview': '正在检查最新的方案',
        'startedAt': '2026-01-01T00:00:02Z',
      });
  final a = live('a'), b = live('b');
  test('截尾保留段落，半截动作、标点和长控制块不外露', () {
    expect(cleanLivePreview('甲\r\n\n\n乙\n```bot'), '甲\n\n乙');
    expect(cleanLivePreview('```ts\nlet x'), '```ts\nlet x\n```');
    expect(cleanLivePreview('甲' * 960).length, 720);
    for (final text in [
      '[PASS]',
      '。！？',
      '```botgroup-action\n{}',
      '```botgroup-action\n{}\n```',
    ]) {
      expect(cleanLivePreview(text), '');
    }
    final trace = extractBotGroupLiveTrace(
      ['正文\n', '```bot', 'group-action\n', 'x' * 5000, '隐藏``', '`\n结尾']
          .map(
            (d) => GatewayEvent(
              type: 'session-output',
              timestamp: '',
              payload: {
                'eventType': 'item/agentMessage/delta',
                'jsonPayload': {'delta': d},
              },
            ),
          )
          .toList(),
    );
    expect(trace.preview, '正文\n\n结尾');
  });
  test('多位成员执行时预览不入消息流，正式回复只出现一次', () {
    final chat = BotGroupConversation(
      BotGroupModel.fromJson({'id': 'g'}),
      () => true,
    );
    expect(buildTimelineEntries(chat, [a, b], []), isEmpty);
    final reply = BotGroupMessageModel.fromJson({
      'seq': 2,
      'kind': 'chat',
      'senderType': 'bot',
      'senderBotId': 'a',
      'content': '定稿',
      'meta': {'liveTurnId': 'a'},
    });
    chat.messages = [reply];
    for (final activities in [
      [a, b],
      [b],
      <BotGroupLiveActivityModel>[],
    ]) {
      final rows = buildTimelineEntries(chat, activities, []);
      expect((rows.single as ChatMessageEntry).message, same(reply));
    }
  });
  test('运行期间保留认领状态与备注，不插入额外预览行', () {
    final chat = BotGroupConversation(
      BotGroupModel.fromJson({'id': 'g'}),
      () => true,
    );
    chat.messages = [
      BotGroupMessageModel.fromJson({
        'seq': 1,
        'kind': 'chat',
        'senderType': 'user',
        'meta': {
          'claims': [
            {'botId': 'a'},
            {'botId': 'b', 'note': '已认领'},
          ],
        },
      }),
    ];
    final rows = buildTimelineEntries(chat, [a, b], []);
    expect(rows, hasLength(3));
    expect(rows.first, isA<ChatMessageEntry>());
    expect(rows.whereType<ClaimMessageEntry>().map((r) => r.claim.botId), [
      'a',
      'b',
    ]);
  });
}
