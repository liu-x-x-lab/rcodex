import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:test/test.dart';

void main() {
  final bot = TaskBotModel.fromJson({
    'id': 'a',
    'createdAt': '2026-01-01',
    'updatedAt': '2030-01-01',
    'activitySummary': {'lastActiveAt': '2030-01-02'},
  });
  test('私聊优先，群活动与配置不影响排序，清空恢复创建时间顺序', () {
    final newer = TaskBotModel.fromJson({
      'id': 'b',
      'createdAt': '2026-01-02',
      'lastMessageAt': 'invalid',
    });
    final chat = TaskBotInteractionSnapshot(
      interactedAt: DateTime.utc(2025),
      touchedPrivateChat: true,
      lastMessageRole: 'user',
      lastMessagePreview: '消息',
    ).applyTo(bot);
    expect(sortTaskBotsLikeConsole([newer, chat]).first, chat);
    final state = TaskBotInteractionSnapshot(
      interactedAt: DateTime.utc(2031),
      activeTasks: 1,
      lastMessagePreview: '巡检',
    ).applyTo(chat);
    expect(state.lastMessagePreview, '消息');
    expect(state.lastMessageAt, chat.lastMessageAt);
    expect(state.lastActiveAt, '2030-01-02');
    final cleared = TaskBotInteractionSnapshot(
      interactedAt: DateTime.utc(2032),
      clearedPrivateChat: true,
    ).applyTo(state);
    expect(cleared.lastMessageAt, isNull);
    expect(cleared.lastMessageRole, isNull);
    expect(cleared.lastMessagePreview, isNull);
    expect(TaskBotModel.fromJson(cleared.toJson()).createdAt, bot.createdAt);
    expect(sortTaskBotsLikeConsole([cleared, newer]).first, newer);
  });
}
