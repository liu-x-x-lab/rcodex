import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_live_panel.dart';

void main() {
  testWidgets('瞬时空快照保留面板，连续空快照只关闭一次并解绑焦点', (tester) async {
    final live = BotGroupLiveSheetSnapshot(
      activities: [
        BotGroupLiveActivityModel.fromJson({
          'botId': 'dev',
          'botName': '研发',
          'status': 'running',
          'sessionId': 's1',
          'label': '编译中',
        }),
      ],
      members: const [],
      tracesBySession: const {},
    );
    BotGroupLiveSheetSnapshot empty() => BotGroupLiveSheetSnapshot(
      activities: [],
      members: [],
      tracesBySession: {},
    );
    final snapshots = ValueNotifier(live);
    addTearDown(snapshots.dispose);
    final focus = <String?>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => showBotGroupLiveSheet(
                context,
                snapshotListenable: snapshots,
                onFocusSessionChanged: focus.add,
                onInterrupt: ({botId}) async {},
                onResolveApproval: (_, _, _) async {},
              ),
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    expect(focus, ['s1']);
    snapshots.value = empty();
    snapshots.value = live;
    await tester.pumpAndSettle();
    final sheet = find.byKey(const ValueKey('botgroup-live-sheet'));
    expect(sheet, findsOneWidget);
    snapshots.value = empty();
    snapshots.value = empty();
    await tester.pumpAndSettle();
    expect(sheet, findsNothing);
    expect(focus, ['s1', null]);
    expect(find.text('打开'), findsOneWidget);
  });
}
