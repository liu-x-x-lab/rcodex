import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/message_reedit.dart';
import 'package:remote_vibecoding_mobile/widgets/field_clear_action.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';

import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_mention_draft.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_workflow_cards.dart';

void main() {
  test('光标处顺次提及成员，重复时只移到末尾', () {
    final members = [
      for (final name in ['产品经理', '设计师'])
        BotGroupMemberModel.fromJson({
          'botId': name,
          'handle': name,
          'name': name,
        }),
    ];
    final draft = BotGroupMentionDraft(() => members)..restore('前后');
    draft.selection = const TextSelection.collapsed(offset: 1);
    draft.mentionFromAvatar(members.first);
    draft.mentionFromAvatar(members.last);
    draft.mentionFromAvatar(members.first);
    expect(draft.text, '前 @产品经理 @设计师 后');
    expect(draft.selection.extentOffset, draft.text.length);
    draft.dispose();
  });

  testWidgets('头像长按命中44dp热区且不打开消息菜单', (tester) async {
    int hit = 0, menu = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: BotGroupMessageCard(
            message: BotGroupMessageModel.fromJson({
              'id': 'b',
              'senderType': 'bot',
              'senderName': '成员',
              'senderBotId': 'pm',
              'kind': 'chat',
              'content': '消息',
            }),
            onMentionAvatar: () => hit++,
            onLongPressMessage: () => menu++,
          ),
        ),
      ),
    );
    final avatar = find.byWidgetPredicate(
      (w) =>
          w is GestureDetector &&
          w.onLongPress != null &&
          w.child is SizedBox &&
          (w.child as SizedBox).width == 44,
    );
    expect(tester.getSize(avatar), const Size(44, 44));
    await tester.longPress(avatar);
    await tester.pumpAndSettle();
    expect(hit, 1);
    expect(menu, 0);
  });

  testWidgets('草稿替换取消、失败、慢响应和正常回填', (tester) async {
    final controller = TextEditingController(text: 'draft');
    final focus = FocusNode();
    var pending = Completer<bool>();
    var calls = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MessageReeditScope(
            controller: controller,
            target: 'a',
            blocked: false,
            running: true,
            stop: () {
              calls++;
              return pending.future;
            },
            child: Column(
              children: [
                ReeditBar(controller, focus),
                TextField(controller: controller, focusNode: focus),
              ],
            ),
          ),
        ),
      ),
    );
    Future<void> start(String choice) async {
      MessageReeditScope.editFor(controller, 'original');
      await tester.pumpAndSettle();
      await tester.tap(find.text(choice));
      await tester.pumpAndSettle();
    }

    await start('取消');
    expect(calls, 0);
    await start('中止并替换');
    pending.complete(false);
    await tester.pumpAndSettle();
    expect(controller.text, 'draft');
    expect(find.text('中止失败，请重试'), findsOneWidget);
    pending = Completer<bool>();
    await start('中止并替换');
    controller.text = 'new';
    pending.complete(true);
    await tester.pumpAndSettle();
    expect(controller.text, 'new');
    controller.clear();
    MessageReeditScope.editFor(controller, 'original');
    await tester.pumpAndSettle();
    expect(controller.text, 'original');
    expect(controller.selection.extentOffset, 8);
    expect(focus.hasFocus, isTrue);
    await tester.tap(find.byIcon(Icons.close));
    await tester.pump();
    expect(controller.text, isEmpty);
    await tester.pumpWidget(const SizedBox());
    focus.dispose();
    controller.dispose();
  });

  testWidgets('令牌清空仅在聚焦时可见，支持撤销', (tester) async {
    final controller = TextEditingController(text: '1234567890123456');
    final focus = FocusNode();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: TextField(
            controller: controller,
            focusNode: focus,
            decoration: InputDecoration(
              suffixIcon: FieldClearAction(controller, focus, token: true),
            ),
          ),
        ),
      ),
    );
    final clear = find.byIcon(Icons.cancel_rounded);
    expect(clear, findsNothing);
    await tester.tap(find.byType(TextField));
    await tester.pumpAndSettle();
    expect(tester.getSize(find.byType(IconButton)).width, 44);
    await tester.tap(clear);
    await tester.pumpAndSettle();
    expect(controller.text, isEmpty);
    await tester.tap(find.byKey(const ValueKey('app-toast-action')));
    await tester.pumpAndSettle();
    expect(controller.text, '1234567890123456');
    AppToast.dismiss();
    await tester.pumpWidget(const SizedBox());
    controller.dispose();
    focus.dispose();
  });
}
