import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_editor_controller.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';

void main() {
  final bots = [
    for (final id in ['a', 'b', 'c'])
      TaskBotModel.fromJson({'id': id, 'name': id, 'provider': 'codex'}),
  ];
  final group = BotGroupModel.fromJson({
    'id': 'g',
    'name': '原名',
    'workspacePath': '/project',
    'members': [
      {'botId': 'a', 'role': 'lead'},
      {'botId': 'b', 'role': 'ops'},
    ],
  });
  BotGroupEditorController editor() =>
      BotGroupEditorController(availableBots: bots, initialGroup: group);

  test('改名和专长回改后恢复干净，移除负责人后可撤销', () {
    final c = editor();
    addTearDown(c.dispose);
    expect(c.hasChanges, isFalse);
    c.nameController.text = '新名';
    expect(c.hasChanges, isTrue);
    c.nameController.text = group.name;
    final a = c.members.first;
    final original = a.focusController.text;
    a.focusController.text = '检查布局';
    expect(c.hasChanges, isTrue);
    a.focusController.text = original;
    expect(c.hasChanges, isFalse);
    c.applySelection({'b'}, removed: a);
    expect(c.members[1].isLead, isTrue);
    expect(c.hasChanges, isTrue);
    c.undo!();
    expect(c.hasChanges, isFalse);
    expect(a.isLead, isTrue);
  });

  test('新增成员默认可写，恢复运维权限，提升主责后保存仅一个 lead', () async {
    final c = editor();
    addTearDown(c.dispose);
    c.applySelection({'a', 'b', 'c'});
    expect(c.members.last.role, 'dev');
    final b = c.members[1];
    c.toggleMemberWritable(b, false);
    expect(b.role, 'specialist');
    c.toggleMemberWritable(b, true);
    expect(b.role, 'ops');
    c.promoteMemberToLead(b);
    c.workspaceController.clear();
    final payload = await c.submit() as Map<String, dynamic>;
    expect(payload.containsKey('workspacePath'), isTrue);
    expect(payload['workspacePath'], isNull);
    expect(payload.containsKey('worktreeMode'), isFalse);
    expect(
      (payload['members'] as List).cast<Map<String, dynamic>>().map(
        (m) => m['role'],
      ),
      ['specialist', 'lead', 'dev'],
    );
  });

  test('空名称和空成员不提交，保存失败保留草稿并允许重试', () async {
    final c = BotGroupEditorController(availableBots: bots);
    addTearDown(c.dispose);
    expect(await c.submit(), isNull);
    expect(c.validationError, isNotEmpty);
    c.nameController.text = '测试群';
    expect(await c.submit(), isNull);
    expect(c.validationError, isNotEmpty);
    c.applySelection({'c'});
    expect(await c.submit((_) async => throw Exception('离线')), isNull);
    expect(c.validationError, '离线');
    expect(c.nameController.text, '测试群');
    expect(c.submitting, isFalse);
    expect(await c.submit((_) async => group), same(group));
  });

  test('保存互斥，销毁后的回包不通知、不返回关闭结果', () async {
    final c = editor();
    final pending = Completer<BotGroupModel>();
    final saving = c.submit((_) => pending.future);
    expect(await c.submit((_) => fail('重复提交')), isNull);
    c.addListener(() => fail('销毁后不通知'));
    c.dispose();
    pending.complete(group);
    expect(await saving, isNull);
    expect(await c.submit(), isNull);
  });
}
