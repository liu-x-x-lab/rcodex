import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_create_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/botgroup_create_fixture.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late BotGroupCreateTestServer server;
  late BotGroupCreateController c;
  late List<String> created;
  late HttpOverrides? previous;
  late Completer<RuntimeModelCatalogModel> catalog;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    previous = HttpOverrides.current;
    HttpOverrides.global = null;
    server = await BotGroupCreateTestServer.start();
    created = [];
    catalog = Completer();
    c = BotGroupCreateController(
      config: AuthConfig(
        baseUrl: server.baseUrl,
        username: 'admin',
        token: 'test',
        connectionMode: GatewayConnectionMode.primaryOnly,
      ),
      availableBots: createTestBots(),
      loadModelCatalog: ({bool forceRefresh = false}) => catalog.future,
      onCreated: (result) => created.add(result.group.id),
      onNotice: fail,
      onScrollToTop: () {},
    );
  });
  tearDown(() async {
    await server.close();
    HttpOverrides.global = previous;
  });

  test('取消后立即重试，过期回包不覆盖新方案，切换成员与提升负责人始终只有一名主责', () async {
    addTearDown(c.dispose);
    catalog.complete(createTestCatalog());
    await catalog.future;
    c.aiPromptController.text = '组建研发群';
    final first = c.runAiGenerate();
    c.cancelAiGenerating();
    expect(c.aiPhase, BotGroupAiPhase.idle);
    final retry = c.runAiGenerate();
    await first;
    expect(c.aiPhase, isNot(BotGroupAiPhase.idle));
    await retry;
    expect(c.aiPhase, BotGroupAiPhase.preview);
    expect(c.aiMembers, hasLength(3));
    c.toggleAiMemberSelected(c.aiMembers.first, false);
    expect(c.aiMembers.where((m) => m.selected && m.isLead), hasLength(1));
    c.toggleAiMemberSelected(c.aiMembers.first, true);
    c.promoteAiLead(c.aiMembers.last);
    expect(c.aiMembers.where((m) => m.isLead).single, same(c.aiMembers.last));
    await c.commitAiGroup();
    expect(created, ['grp-ai-1']);
  });

  test('蓝图要求目录时拒绝提交，切换到无需目录的蓝图只应用一次', () async {
    addTearDown(c.dispose);
    await c.loadBlueprintsIfNeeded();
    await c.selectBlueprint(c.blueprints.firstWhere((b) => b.id == 'bp-eng'));
    await c.applySelectedBlueprint();
    expect(c.errorMessage, isNotEmpty);
    expect(server.applyPayloads, isEmpty);
    await c.selectBlueprint(
      c.blueprints.firstWhere((b) => b.id == 'bp-custom-growth'),
    );
    await Future.wait([c.applySelectedBlueprint(), c.applySelectedBlueprint()]);
    expect(created, ['grp-bp-1']);
    expect(server.applyPayloads, hasLength(1));
  });

  test('手动提交校验名称与成员，重入不重复建群', () async {
    addTearDown(c.dispose);
    await c.submitManualGroup();
    expect(c.errorMessage, isNotEmpty);
    c.manualNameController.text = '测试群';
    await c.submitManualGroup();
    expect(c.errorMessage, isNotEmpty);
    expect(server.manualCreatePayloads, isEmpty);
    c.selectManualMembers({'bot-pm', 'bot-fe'});
    c.promoteManualLead(c.manualMembers.last);
    await Future.wait([c.submitManualGroup(), c.submitManualGroup()]);
    expect(created, ['grp-manual-1']);
    expect(server.manualCreatePayloads, hasLength(1));
    expect(
      (server.manualCreatePayloads.single['members'] as List)
          .cast<Map<String, dynamic>>()
          .last['role'],
      'lead',
    );
  });

  test('销毁后切换模板不改变模式或加载蓝图', () {
    final previousMode = c.mode;
    c.dispose();
    c.switchMode(BotGroupCreateMode.template);
    expect(c.mode, previousMode);
    expect(c.loadingBlueprints, isFalse);
  });

  test('销毁后忽略模型和建群回包，不通知视图也不执行导航', () async {
    c.manualNameController.text = '测试群';
    c.selectManualMembers({'bot-pm'});
    final submit = c.submitManualGroup();
    c.addListener(() => fail('销毁后不应通知'));
    c.dispose();
    catalog.complete(createTestCatalog());
    await submit;
    expect(c.catalogProviders, isEmpty);
    expect(created, isEmpty);
    expect(server.manualCreatePayloads, hasLength(1));
  });
}
