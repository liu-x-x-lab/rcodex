import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_connection_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'support/namespace_management_fixture.dart';

void main() {
  const channel = MethodChannel('rcodex/widget');
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (_) async => true);
  });
  tearDown(() {
    AppToast.dismiss();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  testWidgets('非当前空间就地保存名称地址和模式，空间内不再展示更新入口', (tester) async {
    final fixture = await NamespaceManagementFixture.create();
    await fixture.mount(tester);
    expect(find.byType(TextField), findsNothing);
    await toggleNamespace(tester, fixture.second);
    await editNamespaceField(tester, fixture.second, '空间名称', '  工作电脑  ');
    await editNamespaceField(
      tester,
      fixture.second,
      '主地址',
      '  https://new.example.com/  ',
    );
    await editNamespaceField(
      tester,
      fixture.second,
      '局域网地址',
      'http://192.168.1.2:8787',
    );
    await tapNamespaceControl(tester, namespaceAction(fixture.second, '局域网'));
    await tapNamespaceControl(tester, namespaceAction(fixture.second, '保存'));

    final state = await fixture.repository.load();
    expect(state.activeId, fixture.first.id);
    expect(fixture.changes, isEmpty);
    expect(state.namespaces.last.name, '工作电脑');
    expect(state.namespaces.last.config.baseUrl, 'https://new.example.com');
    expect(state.namespaces.last.config.lanBaseUrl, 'http://192.168.1.2:8787');
    expect(
      state.namespaces.last.config.connectionMode,
      GatewayConnectionMode.lanOnly,
    );
    expect(state.namespaces.last.config.token, 'token-b');
    expect(find.byType(GatewayConnectionScreen), findsOneWidget);
    expect(find.text('工作电脑'), findsOneWidget);
    expect(find.text('更新 Gateway'), findsNothing);
    await toggleNamespace(tester, fixture.first);
    expect(find.text('更新 Gateway'), findsNothing);
    expect(fixture.changes, isEmpty);
  });

  testWidgets('当前空间保存回调一次且关闭编辑页', (tester) async {
    final fixture = await NamespaceManagementFixture.create();
    await fixture.mount(tester);
    await toggleNamespace(tester, fixture.first);
    await editNamespaceField(tester, fixture.first, '空间名称', '家庭电脑');
    await editNamespaceField(
      tester,
      fixture.first,
      '主地址',
      'https://home.example.com',
    );
    await tapNamespaceControl(tester, namespaceAction(fixture.first, '保存'));

    expect(fixture.changes, hasLength(1));
    expect(fixture.changes.single!.id, fixture.first.id);
    expect(fixture.changes.single!.config.baseUrl, 'https://home.example.com');
    expect((await fixture.repository.load()).active!.name, '家庭电脑');
    expect(namespaceField(fixture.first, '空间名称'), findsNothing);
    expect(find.byType(GatewayConnectionScreen), findsOneWidget);
  });

  testWidgets('返回继续编辑保留空间名称和地址草稿', (tester) async {
    final fixture = await NamespaceManagementFixture.create();
    await fixture.mount(tester);
    await toggleNamespace(tester, fixture.first);
    await editNamespaceField(tester, fixture.first, '空间名称', 'A 草稿');
    await editNamespaceField(
      tester,
      fixture.first,
      '主地址',
      'https://draft-a.example.com',
    );
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tapNamespaceControl(tester, find.text('继续编辑'));
    expect(
      tester
          .widget<TextField>(namespaceField(fixture.first, '空间名称'))
          .controller!
          .text,
      'A 草稿',
    );
    expect(
      tester
          .widget<TextField>(namespaceField(fixture.first, '主地址'))
          .controller!
          .text,
      'https://draft-a.example.com',
    );
    expect((await fixture.repository.load()).active!.name, '设备 A');

    expect(namespaceField(fixture.first, '空间名称'), findsOneWidget);
    await tapNamespaceControl(tester, namespaceAction(fixture.first, '保存'));
    final state = await fixture.repository.load();
    expect(state.active!.name, 'A 草稿');
    expect(state.namespaces.last.name, '设备 B');
  });

  testWidgets('重名保存失败保留输入，修正后可在原处重试', (tester) async {
    final fixture = await NamespaceManagementFixture.create();
    await fixture.mount(tester);
    await toggleNamespace(tester, fixture.second);
    await editNamespaceField(tester, fixture.second, '空间名称', '设备 A');
    await editNamespaceField(
      tester,
      fixture.second,
      '主地址',
      'https://draft-b.example.com',
    );
    await tapNamespaceControl(tester, namespaceAction(fixture.second, '保存'));
    expect(find.text('空间名称已存在。'), findsOneWidget);
    expect((await fixture.repository.load()).namespaces.last.name, '设备 B');
    expect(
      tester
          .widget<TextField>(namespaceField(fixture.second, '主地址'))
          .controller!
          .text,
      'https://draft-b.example.com',
    );
    await editNamespaceField(tester, fixture.second, '空间名称', '设备 B 新名');
    await tapNamespaceControl(tester, namespaceAction(fixture.second, '保存'));
    final state = await fixture.repository.load();
    expect(state.namespaces.last.name, '设备 B 新名');
    expect(state.namespaces.last.config.baseUrl, 'https://draft-b.example.com');
    expect(state.activeId, fixture.first.id);
    expect(fixture.changes, isEmpty);
  });

  testWidgets('放弃修改并删除前一空间后不串用草稿', (tester) async {
    final fixture = await NamespaceManagementFixture.create();
    await fixture.mount(tester);
    await toggleNamespace(tester, fixture.second);
    await editNamespaceField(tester, fixture.second, '空间名称', 'B 草稿');
    await editNamespaceField(
      tester,
      fixture.second,
      '主地址',
      'https://draft-b.example.com',
    );
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tapNamespaceControl(tester, find.text('放弃修改'));
    await tester.pumpAndSettle();
    await toggleNamespace(tester, fixture.first);
    await tapNamespaceControl(tester, namespaceAction(fixture.first, '删除空间'));
    await tapNamespaceControl(tester, find.widgetWithText(FilledButton, '删除'));
    expect(namespaceCard(fixture.first), findsNothing);
    await toggleNamespace(tester, fixture.second);
    expect(namespaceField(fixture.second, '空间名称'), findsOneWidget);
    final state = await fixture.repository.load();
    expect(state.activeId, fixture.second.id);
    expect(state.namespaces.single.name, '设备 B');
    expect(state.namespaces.single.config.token, 'token-b');
  });

  testWidgets('保存期间禁用其他空间的保存切换删除和新增，完成后恢复', (tester) async {
    final gate = Completer<void>();
    var id = 0;
    final repository = _BlockingUpdateRepository(gate, () => 'space-${id++}');
    final fixture = await NamespaceManagementFixture.create(
      repository: repository,
    );
    await fixture.mount(tester);

    await toggleNamespace(tester, fixture.second);
    await tapNamespaceControl(tester, namespaceAction(fixture.second, '保存'));
    expect(find.text('保存中...'), findsOneWidget);
    expect(
      tester.widget<TextField>(namespaceField(fixture.second, '空间名称')).enabled,
      isFalse,
    );
    await tester.binding.handlePopRoute();
    await tester.pump();
    expect(find.text('保存中...'), findsOneWidget);
    expect(repository.updates, 1);
    gate.complete();
    await tester.pumpAndSettle();
    AppToast.dismiss();
    await tester.pump();
    expect(find.text('保存中...'), findsNothing);
    expect(find.byType(TextField), findsNothing);
    expect((await repository.load()).activeId, fixture.first.id);
    expect(fixture.changes, isEmpty);
  });

  testWidgets('20 个空间只为展开项创建表单且展开不产生网络请求', (tester) async {
    final fixture = await NamespaceManagementFixture.create();
    for (
      var index = 2;
      index < GatewayNamespaceRepository.maxNamespaces;
      index++
    ) {
      await fixture.repository.addAndActivate(
        name: '设备 $index',
        config: AuthConfig(
          baseUrl: 'https://space-$index.example.com',
          username: 'user-$index',
          token: 'token-$index',
        ),
      );
    }
    await fixture.repository.activate(fixture.first.id);
    final last = (await fixture.repository.load()).namespaces.last;
    await fixture.mount(tester);
    expect(find.byType(TextField, skipOffstage: false), findsNothing);
    await toggleNamespace(tester, last);
    expect(find.byType(TextField), findsNWidgets(3));
    expect(find.byType(TextField, skipOffstage: false), findsNWidgets(3));
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.byType(TextField, skipOffstage: false), findsNothing);
    expect(find.text('更新 Gateway'), findsNothing);
    expect(fixture.changes, isEmpty);
  });
}

class _BlockingUpdateRepository extends GatewayNamespaceRepository {
  _BlockingUpdateRepository(this.gate, String Function() idFactory)
    : super(idFactory: idFactory, clearNamespaceImageCache: (_) async {});

  final Completer<void> gate;
  int updates = 0;

  @override
  Future<GatewayNamespace> update(
    String namespaceId, {
    required String name,
    required AuthConfig config,
  }) async {
    updates++;
    await gate.future;
    return super.update(namespaceId, name: name, config: config);
  }
}
