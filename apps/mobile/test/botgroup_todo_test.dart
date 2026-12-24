import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/botgroup_todo.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_todos.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/ui/botgroup_todo_sheet.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

class _Environment extends GatewayApiEnvironment {
  _Environment(this.httpClient);
  @override
  final http.Client httpClient;
}

const auth = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'test',
  token: 'test',
);
Map<String, dynamic> snapshot(int revision) => {
  'groupId': 'g',
  'revision': revision,
  'autoSchedule': {'state': 'disabled'},
  'counts': {'ready': 1, 'interrupted': 0},
  'autoConfig': {
    'enabled': false,
    'dailyLimit': 3,
    'idleThresholdMinutes': 10,
    'mode': 'plan_only',
  },
  'dailyQuota': {'usedCount': 0},
  'hasValidLead': true,
  'items': [
    for (final id in ['b', 'a'])
      {
        'id': id,
        'title': 'x' * 120,
        'priority': 'P1',
        'createdAt': '2026',
        'status': 'ready',
        'category': 'idea',
      },
  ],
};
GroupTodos store(Future<http.Response> Function(http.Request) handler) =>
    GroupTodos(
      GatewayApi(environment: _Environment(MockClient(handler))),
      auth,
      'g',
    );
void main() {
  test('同优先级按编号排序，旧事件与其他群不覆盖待办和草稿', () {
    final s = store((_) async => http.Response('', 500));
    addTearDown(s.dispose);
    expect(TodoSnapshot(snapshot(3)).items.first.id, 'a');
    s.draft.title = 'draft';
    s.receive(TodoChange(snapshot(3)));
    s.receive(TodoChange(snapshot(2)));
    s.receive(TodoChange({...snapshot(4), 'groupId': 'other'}));
    expect(s.change?.revision, 3);
    expect(s.draft.title, 'draft');
  });
  test('群忙先确认，取消不发第二次，确认才排队', () async {
    final calls = <bool>[];
    final s = store((r) async {
      if (r.method == 'GET') return http.Response(jsonEncode(snapshot(1)), 200);
      final queue =
          (jsonDecode(r.body) as TodoJson)['confirmQueueWhenBusy'] as bool;
      calls.add(queue);
      return queue
          ? http.Response('{"ok":true}', 200)
          : http.Response('{"error":"botgroup_busy_confirm_required"}', 409);
    });
    addTearDown(s.dispose);
    await s.dispatch('a', () async => false);
    await s.dispatch('a', () async => true);
    expect(calls, [false, false, true]);
  });
  testWidgets('320dp 快记默认仅记录，保存失败保留输入', (tester) async {
    tester.view.physicalSize = const Size(320, 720);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final calls = <TodoJson>[];
    final s = store((r) async {
      if (r.method == 'GET') return http.Response(jsonEncode(snapshot(1)), 200);
      calls.add(jsonDecode(r.body) as TodoJson);
      return http.Response('{"error":"unavailable"}', 503);
    });
    addTearDown(s.dispose);
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: TodoSheet(s))));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField).first, 'draft');
    await tester.pump();
    await tester.tap(find.byIcon(Icons.add_circle));
    await tester.pumpAndSettle();
    expect(calls.single['status'], 'note');
    expect(s.error, isNotNull);
    expect(find.text('draft'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
