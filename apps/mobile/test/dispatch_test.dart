import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_message_content.dart';
import "package:remote_vibecoding_mobile/widgets/dispatch/dispatch_preview.dart";
import "package:remote_vibecoding_mobile/widgets/dispatch/dispatch_body.dart";
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_dialog.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';
import 'package:remote_vibecoding_mobile/widgets/dispatch/dispatch_card.dart';
import 'package:remote_vibecoding_mobile/widgets/dispatch/dispatch_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/dispatch/dispatch_policy.dart';
import 'package:remote_vibecoding_mobile/widgets/dispatch/callback_views.dart';

class _Session extends DispatchSession {
  _Session()
    : super(
        const GatewayApi(),
        const AuthConfig(baseUrl: '', username: '', token: ''),
        'b',
        't',
      );
  final keys = <String>[];
  @override
  Future<TaskBotGroupDispatchProposal?> send(
    TaskBotChatMessage message,
    TaskBotGroupDispatchProposal? p,
    String group,
    String content,
    List<String> mentions,
    List<TaskBotGroupDispatchAttachmentSource> files,
    bool auto,
    bool wake,
    String key,
  ) async {
    keys.add(key);
    expect(group, 'secret');
    expect(content, '草稿');
    expect(mentions, ['secret-handle']);
    if (keys.length == 1) throw Exception();
    return null;
  }

  @override
  Future<List<BotGroupDispatchTargetSummary>> targets() async => [
    BotGroupDispatchTargetSummary.fromJson({
      'groupId': 'secret',
      'name': '协作一组',
      'members': [
        {'handle': 'secret-handle', 'name': '小明'},
      ],
    }),
  ];
}

void main() {
  Widget app(Widget child) => MaterialApp(
    theme: AppThemeFactory.warmPaper(),
    home: Scaffold(
      body: SizedBox(width: 320, child: SingleChildScrollView(child: child)),
    ),
  );
  test('投递摘要保留链接名并折叠围栏代码', () {
    expect(
      cleanMarkdownPreview(
        '# **标题**\n\n> [查看](file:///tmp/test)\n```dart\nx\n```',
      ),
      '标题\n查看\n[代码片段]',
    );
  });
  testWidgets('短文不折叠，长文可反复展开和收起', (tester) async {
    Future<void> show(double height) => tester.pumpWidget(
      app(
        DispatchBody(
          background: Colors.white,
          child: SizedBox(height: height),
        ),
      ),
    );
    await show(280);
    await tester.pumpAndSettle();
    expect(find.text('展开全文'), findsNothing);
    await show(400);
    await tester.pumpAndSettle();
    await tester.tap(find.text('展开全文'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('收起'));
    await tester.pumpAndSettle();
    expect(find.text('展开全文'), findsOneWidget);
  });
  testWidgets('回传卡窄屏双语亮暗主题保留来源群、折叠和附件定位', (tester) async {
    addTearDown(() => AppText.setResolvedLocale(const Locale('zh')));
    for (final width in [320.0, 375.0]) {
      for (final dark in [true, false]) {
        for (final lang in ['zh', 'en']) {
          AppText.setResolvedLocale(Locale(lang));
          var seq = 0;
          final message = TaskBotChatMessage.fromJson({
            'id': 'm',
            'content': '**Test**\n\n' * 32,
            'groupCallback': {
              'groupName': 'Group' * 40,
              'groupId': 'g',
              'finalMessageSeq': 42,
              'status': 'completed',
              'finalSenderName': 'Agent' * 40,
              'artifacts': [
                {'kind': 'attachment', 'label': 'file.txt'},
              ],
            },
          });
          await tester.pumpWidget(
            MaterialApp(
              theme: dark
                  ? AppThemeFactory.warmCharcoal()
                  : AppThemeFactory.warmPaper(),
              home: Scaffold(
                body: SingleChildScrollView(
                  child: SizedBox(
                    width: width,
                    child: CallbackReceiptCard(
                      session: _Session(),
                      message: message,
                      open: (_, n) => seq = n,
                    ),
                  ),
                ),
              ),
            ),
          );
          await tester.pumpAndSettle();
          final markdown = tester.widget<MarkdownMessageContent>(
            find.byType(MarkdownMessageContent),
          );
          expect(markdown.botGroupId, 'g');
          expect(markdown.selectable, isFalse);
          expect(
            find.text(lang == 'en' ? 'Show more' : '展开全文'),
            findsOneWidget,
          );
          await tester.tap(find.text('file.txt'));
          expect(seq, 42);
          expect(tester.takeException(), isNull);
        }
      }
    }
  });
  testWidgets('模糊群不能直投，精确群仅显示昵称，直投条定位消息', (tester) async {
    await tester.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    var seq = 0;
    Future<void> show(Map data) async {
      final m = TaskBotChatMessage.fromJson({
        'id': 'id',
        'groupDispatches': [
          {
            'id': 'p',
            'status': 'pending',
            'candidateGroupIds': ['secret'],
            'mentions': ['secret-handle'],
            ...data,
          },
        ],
      });
      await tester.pumpWidget(
        app(
          DispatchCard(
            session: _Session(),
            message: m,
            proposal: m.groupDispatches.single,
            open: (_, value) => seq = value,
            refresh: () {},
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    }

    await show({});
    expect(find.text('投放到群'), findsNothing);
    expect(find.text('协作一组'), findsOneWidget);
    await tester.tap(find.text('协作一组'));
    await tester.pumpAndSettle();
    expect(find.text('确认投放'), findsOneWidget);
    expect(find.text('小明'), findsOneWidget);
    expect(find.textContaining('secret'), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.tap(find.byIcon(Icons.close));
    await tester.pumpAndSettle();
    await show({
      'groupId': 'secret',
      'groupName': '协作一组',
      'autoDispatchFallbackReason': '请手动确认',
    });
    expect(find.text('@小明'), findsOneWidget);
    expect(find.textContaining('secret'), findsNothing);
    expect(find.text('投放到群'), findsOneWidget);
    expect(find.text('暂无投放内容'), findsOneWidget);
    final send = find.widgetWithText(FilledButton, '投放到群');
    expect(tester.widget<FilledButton>(send).onPressed, isNull);
    await show({
      'groupId': 'secret',
      'attachments': [
        {'source': 'workspace', 'path': 'report.md'},
      ],
    });
    expect(find.text('仅包含 1 个附件'), findsOneWidget);
    expect(tester.widget<FilledButton>(send).onPressed, isNotNull);
    await show({'groupId': 'secret', 'content': '**完整原文**'});
    await tester.tap(find.text('完整原文'));
    await tester.pumpAndSettle();
    expect(find.text('**完整原文**'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.close));
    await tester.pumpAndSettle();
    await show({
      'status': 'dispatched',
      'autoDispatched': true,
      'dispatchedGroupName': '长群名' * 30,
      'dispatchedMessageSeq': 4,
      'callbackStatus': 'delivered',
    });
    await tester.tap(find.textContaining('已自动投放至'));
    expect(seq, 4);
  });
  testWidgets('授权默认关闭，回传和唤醒联动', (tester) async {
    var value = const TaskBotGroupDispatchPolicy();
    await tester.pumpWidget(
      app(
        StatefulBuilder(
          builder: (ctx, set) => DispatchPolicyPanel(
            policy: value,
            load: () async => [],
            changed: (v) => set(() => value = v),
          ),
        ),
      ),
    );
    expect(find.text('回传后自动唤醒继续'), findsNothing);
    await tester.tap(find.text('协作群直投授权'));
    await tester.pumpAndSettle();
    expect(find.text('回传后自动唤醒继续'), findsOneWidget);
    await tester.tap(find.text('直投后自动回传结果'));
    await tester.pumpAndSettle();
    expect(value.wakeSourceBot, false);
    expect(find.text('回传后自动唤醒继续'), findsNothing);
  });
  for (final dark in [false, true]) {
    testWidgets('投放弹窗 dark=$dark 保留草稿、成员与失败重试键', (tester) async {
      await tester.binding.setSurfaceSize(const Size(320, 720));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final session = _Session();
      await tester.pumpWidget(
        MaterialApp(
          theme: dark
              ? AppThemeFactory.warmCharcoal()
              : AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Builder(
              builder: (ctx) => TextButton(
                onPressed: () => session.edit(
                  ctx,
                  TaskBotChatMessage.fromJson({'id': 'msg', 'content': '原文'}),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('协作一组'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('小明'));
      await tester.pumpAndSettle();
      final field = find.descendant(
        of: find.byKey(const ValueKey('dispatch-content')),
        matching: find.byType(TextFormField),
      );
      await tester.enterText(field, '草稿');
      await tester.tap(find.byTooltip('关闭'));
      await tester.pumpAndSettle();
      expect(find.byType(AppDialog), findsOneWidget);
      await tester.tap(find.text('继续编辑'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('确认投放'));
      await tester.pumpAndSettle();
      expect(find.byType(SettingsNotice), findsOneWidget);
      expect(find.text('草稿'), findsOneWidget);
      expect(
        tester.widget<FilterChip>(find.byType(FilterChip)).selected,
        isTrue,
      );
      await tester.tap(find.text('确认投放'));
      await tester.pumpAndSettle();
      expect(session.keys, hasLength(2));
      expect(session.keys.first, session.keys.last);
      expect(find.text('确认投放'), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('回传失败保留摘要并可再次确认', (tester) async {
    var calls = 0;
    await tester.pumpWidget(
      app(
        Builder(
          builder: (ctx) => TextButton(
            onPressed: () =>
                showCallbackSheet(ctx, '来源', '草稿', (text, wake) async {
                  calls++;
                  if (calls == 1) throw Exception();
                }),
            child: const Text('open'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), '修改');
    await tester.tap(find.text('确认回传'));
    await tester.pumpAndSettle();
    expect(find.text('修改'), findsOneWidget);
    await tester.tap(find.text('确认回传'));
    await tester.pumpAndSettle();
    expect(calls, 2);
  });
}
