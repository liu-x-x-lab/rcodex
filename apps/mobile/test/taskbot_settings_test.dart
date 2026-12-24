import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_settings_sheet.dart';

void main() {
  const bot = TaskBotModel(
    id: 'bot',
    name: 'Original',
    description: 'Duty',
    workspacePath: '/approved/project',
    permissionMode: 'future-policy',
    model: 'original-model',
  );
  const saveKey = ValueKey('taskbot-settings-save');

  test('unknown permission round-trips through list snapshots', () {
    final parsed = TaskBotModel.fromJson(bot.toJson()).copyWith();
    expect(parsed.permissionMode, 'future-policy');
    expect(parsed.toJson()['permissionMode'], 'future-policy');
  });

  Future<void> openForm(
    WidgetTester tester,
    Future<TaskBotModel> Function(Map<String, dynamic>) onSave,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) {
              return TextButton(
                onPressed: () => Navigator.of(context).push<TaskBotModel>(
                  MaterialPageRoute(
                    builder: (_) => Scaffold(
                      body: TaskBotSettingsForm(
                        bot: bot,
                        onSave: onSave,
                        onPickWorkspace: (_, _) async => null,
                      ),
                    ),
                  ),
                ),
                child: const Text('Open'),
              );
            },
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
  }

  testWidgets('rename is partial, locked in flight and kept after failure', (
    tester,
  ) async {
    final pending = Completer<TaskBotModel>();
    final requests = <Map<String, dynamic>>[];
    await openForm(tester, (changes) {
      requests.add(changes);
      return requests.length == 1 ? pending.future : Future.value(bot);
    });
    await tester.enterText(find.byType(TextField).first, ' Renamed ');
    await tester.pump();
    final save = find.byKey(saveKey);
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.tap(save);
    expect(requests, [
      {'name': 'Renamed'},
    ]);
    pending.completeError(StateError('test failure'));
    await tester.pumpAndSettle();
    expect(find.text(' Renamed '), findsOneWidget);
    expect(find.byKey(saveKey), findsOneWidget);
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(requests, [
      {'name': 'Renamed'},
      {'name': 'Renamed'},
    ]);
    expect(find.text('Open'), findsOneWidget);
  });

  testWidgets('only explicit unlink sends a null workspace', (tester) async {
    final requests = <Map<String, dynamic>>[];
    await openForm(tester, (changes) async {
      requests.add(changes);
      return bot;
    });
    await tester.tap(find.byIcon(Icons.link_off));
    await tester.pump();
    await tester.ensureVisible(find.byKey(saveKey));
    await tester.tap(find.byKey(saveKey));
    await tester.pumpAndSettle();
    expect(requests, [
      {'workspacePath': null},
    ]);
  });
}
