import 'package:remote_vibecoding_mobile/widgets/markdown_message_content.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/screens/botgroup_detail_screen.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_mention_matcher.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_mention_widgets.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_workflow_cards.dart';

void main() {
  final members = [
    BotGroupMemberModel.fromJson({
      'botId': 'pm-director',
      'role': 'lead',
      'handle': 'pm',
      'name': '产品经理 · PM',
    }),
    BotGroupMemberModel.fromJson({
      'botId': 'senior-backend-engineer',
      'role': 'dev',
      'handle': 'backend',
      'name': '资深后端开发工程师 · Backend',
    }),
    BotGroupMemberModel.fromJson({
      'botId': 'rd-ops',
      'role': 'ops',
      'handle': 'rd-ops',
      'name': '运维发布 · Ops',
    }),
    BotGroupMemberModel.fromJson({
      'botId': 'rd-lead',
      'role': 'specialist',
      'handle': 'rd-lead',
      'name': '架构师 Lead-nmb',
    }),
  ];

  group('BotGroupMentionMatcher & extractBotGroupMentions', () {
    test('支持带空格与中点的成员全称最长前缀匹配，并排除邮箱与 ASCII 右边界误伤', () {
      const text =
          '请 @资深后端开发工程师 · Backend 与 @架构师 Lead-nmb 核对，'
          '忽略 foo@bar.com、@pm2、@allow 以及 @未注册成员，最后抄送 @pm 和 @全体成员。';
      final extracted = extractBotGroupMentions(text, members);
      expect(extracted.handles, ['backend', 'rd-lead', 'pm', 'all']);
      expect(
        extracted.botIds,
        {'senior-backend-engineer', 'rd-lead', 'pm-director'},
      );
      expect(extracted.hasAll, isTrue);

      final matcher = BotGroupMentionMatcher.fromMembers(members);
      final matches = matcher.findAllMatches(text);
      expect(
        matches.map((m) => m.token).toList(),
        ['资深后端开发工程师 · Backend', '架构师 Lead-nmb', 'pm', '全体成员'],
      );
    });

    test('大量未命中 @ 与邮箱混合长文本保持线性解析耗时', () {
      final matcher = BotGroupMentionMatcher.fromMembers(members);
      final repeated = List.generate(
        200,
        (i) => '条目$i：foo$i@bar.com @全称最长前缀匹配$i @pm2 @资深后端开发工程师 · Backend ',
      ).join('\n');

      final watch = Stopwatch()..start();
      final matches = matcher.findAllMatches(repeated);
      watch.stop();

      expect(matches.length, 200);
      expect(watch.elapsedMilliseconds, lessThan(200));
    });
  });

  testWidgets('仅智能体投递的用户消息走 Markdown，提及与群文件上下文保留', (tester) async {
    for (final dispatched in [true, false]) {
      final msg = BotGroupMessageModel.fromJson({
        'seq': 42, 'groupId': 'g', 'senderType': 'user', 'kind': 'chat',
        'content': '**Test** @pm [file](file:///a.md)',
        if (dispatched) 'meta': {'dispatchedFrom': {'sourceBotId': 'b'}},
      });
      await tester.pumpWidget(MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(body: SingleChildScrollView(child: SizedBox(
          width: 320,
          child: BotGroupMessageCard(
            message: msg, members: members, allMessages: [msg],
            onConfirmAskReply: (_) async => true, onPrefillDraft: (_) {},
          ),
        ))),
      ));
      await tester.pumpAndSettle();
      final content = find.byType(MarkdownMessageContent);
      expect(content, dispatched ? findsOneWidget : findsNothing);
      if (dispatched) {
        final markdown = tester.widget<MarkdownMessageContent>(content);
        expect(markdown.allowHtmlPreview, isFalse);
        expect(markdown.botGroupId, 'g');
        expect(find.byType(BotGroupMentionPill), findsOneWidget);
      }
    }
  });

  group('群聊 Markdown @ 提及防死循环与 ask_user 回归', () {
    testWidgets(
      '正文含未命中 @xxx、行内反引号 `@handle`、多反引号与邮箱时绝不死循环且正确渲染成员胶囊',
      (tester) async {
        final msg = BotGroupMessageModel.fromJson({
          'seq': 1350,
          'id': 'gm-repro-1350',
          'groupId': 'product-design-studio',
          'senderType': 'bot',
          'senderBotId': 'rd-ops',
          'senderName': '运维发布 · Ops',
          'senderRole': 'ops',
          'kind': 'chat',
          'content':
              '已完成提交 `bba1b22c`（Console @全称最长前缀匹配与行内胶囊行高对齐）核对：\n'
              '1. 排除邮箱 foo@bar.com、未命中 `@handle`、`@rcodex-lab/gateway` 与 ``@pm``；\n'
              '2. 交棒 `@资深后端开发工程师 · Backend` 与 @架构师 Lead-nmb，抄送 @全体成员。',
          'meta': {
            'askUser': true,
            'askUserQuestion': '已完成只读核对，请确认上线方案：',
            'askUserOptions': [
              '推荐方案：合入 main 并更新线上 Console',
              '仅合入 main',
            ],
          },
        });

        await tester.pumpWidget(
          MaterialApp(
            theme: AppThemeFactory.warmPaper(),
            home: Scaffold(
              body: SingleChildScrollView(
                child: BotGroupMessageCard(
                  message: msg,
                  groupId: 'product-design-studio',
                  members: members,
                  allMessages: [msg],
                  onConfirmAskReply: (_) async => true,
                  onPrefillDraft: (_) {},
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.byType(BotGroupMentionPill), findsNWidgets(3));
        expect(find.text('@资深后端开发工程师 · Backend'), findsOneWidget);
        expect(find.text('@架构师 Lead-nmb'), findsOneWidget);
        expect(find.text('@全体成员'), findsOneWidget);
        expect(find.byKey(const ValueKey('botgroup-ask-user-card')), findsOneWidget);
      },
      timeout: const Timeout(Duration(seconds: 5)),
    );

    testWidgets(
      'BotGroupDetailScreen 加载含未命中 @ 与 ask_user 的群消息可正常弹出确认轻面板并关闭',
      (tester) async {
        const auth = AuthConfig(
          baseUrl: 'http://127.0.0.1:8787',
          username: 'tester',
          token: 'tok',
        );
        final groupJson = {
          'id': 'product-design-studio',
          'name': 'rcodex-产品设计与体验专家群',
          'members': [
            {
              'botId': 'pm-director',
              'role': 'lead',
              'handle': 'pm',
              'name': '产品经理 · PM',
            },
            {
              'botId': 'senior-backend-engineer',
              'role': 'dev',
              'handle': 'backend',
              'name': '资深后端开发工程师 · Backend',
            },
            {
              'botId': 'rd-ops',
              'role': 'ops',
              'handle': 'rd-ops',
              'name': '运维发布 · Ops',
            },
          ],
        };
        final group = BotGroupModel.fromJson(groupJson);
        final messages = [
          {
            'seq': 1349,
            'id': 'gm-1349',
            'groupId': 'product-design-studio',
            'senderType': 'user',
            'senderName': '管理员',
            'kind': 'chat',
            'content': '请 @资深后端开发工程师 · Backend 核对一下',
          },
          {
            'seq': 1350,
            'id': 'gm-1350',
            'groupId': 'product-design-studio',
            'senderType': 'bot',
            'senderBotId': 'rd-ops',
            'senderName': '运维发布 · Ops',
            'senderRole': 'ops',
            'kind': 'chat',
            'content':
                '已完成提交 `bba1b22c`（Console @全称最长前缀匹配与行内胶囊行高对齐）核对，'
                '忽略 `@handle` 和 foo@bar.com。',
            'meta': {
              'askUser': true,
              'askUserQuestion': '请确认上线方案：',
              'askUserOptions': [
                '推荐方案：合入 main 并更新线上 Console',
                '暂不合入',
              ],
            },
          },
        ];

        await tester.pumpWidget(
          MaterialApp(
            theme: AppThemeFactory.warmPaper(),
            home: BotGroupDetailScreen(
              config: auth,
              initialGroup: group,
              fetchTimeline: ({beforeSeq, afterSeq}) async =>
                  BotGroupTimelineResponse.fromJson({
                    'group': groupJson,
                    'messages': messages,
                    'latestSeq': 1350,
                    'hasMore': false,
                  }),
            ),
          ),
        );
        await tester.pumpAndSettle();

        final opt1 = find.byKey(const ValueKey('botgroup-ask-option-1'));
        expect(opt1, findsOneWidget);
        await tester.ensureVisible(opt1);
        await tester.pumpAndSettle();
        await tester.tap(opt1);
        await tester.pumpAndSettle();
        expect(
          find.byKey(const ValueKey('botgroup-ask-inline-actions')),
          findsOneWidget,
        );
        expect(find.text('确认选择方案 1'), findsOneWidget);

        await tester.tap(opt1);
        await tester.pumpAndSettle();
        expect(
          find.byKey(const ValueKey('botgroup-ask-inline-actions')),
          findsNothing,
        );

        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
      },
      timeout: const Timeout(Duration(seconds: 5)),
    );
  });
}
