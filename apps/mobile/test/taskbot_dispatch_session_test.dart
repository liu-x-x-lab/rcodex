import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/screens/taskbot_detail_screen.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/dispatch/dispatch_card.dart';
import 'package:remote_vibecoding_mobile/widgets/dispatch/dispatch_sheet.dart';

void main() {
  for (final changeBot in [true, false]) {
    testWidgets('线程 ID 相同，切换${changeBot ? "助手" : "账号"}后派发卡使用新会话', (
      tester,
    ) async {
      Future<DispatchSession> show(String id, AuthConfig config) async {
        await tester.pumpWidget(
          MaterialApp(
            theme: AppThemeFactory.warmPaper(),
            home: TaskBotDetailScreen(
              bot: TaskBotModel(id: id, name: id, provider: 'codex'),
              config: config,
              loadModelCatalog: ({bool forceRefresh = false}) async =>
                  RuntimeModelCatalogModel.fromJson({'providers': []}),
              fetchChat: (_) async => TaskBotPrimaryChatView(
                thread: TaskBotChatThread(
                  id: 'shared',
                  botId: id,
                  title: '会话',
                  messages: [
                    TaskBotChatMessage.fromJson({
                      'id': 'm',
                      'role': 'assistant',
                      'content': '消息',
                      'groupDispatches': [
                        {'id': 'p', 'status': 'cancelled'},
                      ],
                    }),
                  ],
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        return tester.widget<DispatchCard>(find.byType(DispatchCard)).session;
      }

      const first = AuthConfig(
        baseUrl: 'https://example.com',
        username: 'a',
        token: 'a',
      );
      const second = AuthConfig(
        baseUrl: 'https://example.com',
        username: 'b',
        token: 'b',
      );
      final original = await show('one', first);
      expect(await show('one', first), same(original));
      final id = changeBot ? 'two' : 'one';
      final config = changeBot ? first : second;
      final next = await show(id, config);
      expect(next.threadId, 'shared');
      expect(next, isNot(same(original)));
      expect(next.botId, id);
      expect(next.config, same(config));
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
}
