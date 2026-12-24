import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup_creation.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_create_sheet.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'support/botgroup_create_fixture.dart';

Future<void> _waitFor(WidgetTester tester, bool Function() ready) async {
  for (var i = 0; i < 120; i += 1) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 15)),
    );
    await tester.pump(const Duration(milliseconds: 16));
    if (ready()) return;
  }
  expect(ready(), isTrue, reason: 'timed out waiting for async UI state');
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late BotGroupCreateTestServer server;
  late AuthConfig auth;
  HttpOverrides? previousOverrides;
  const api = GatewayApi();

  setUp(() async {
    SharedPreferences.setMockInitialValues(const {});
    previousOverrides = HttpOverrides.current;
    HttpOverrides.global = null;
    AppText.setLocalePreset(AppLocalePreset.zh);
    server = await BotGroupCreateTestServer.start();
    auth = AuthConfig(
      baseUrl: server.baseUrl,
      username: 'admin',
      token: 'tok-test',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
  });

  tearDown(() async {
    AppText.setLocalePreset(AppLocalePreset.system);
    AppText.setResolvedLocale(const Locale('zh'));
    await server.close();
    HttpOverrides.global = previousOverrides;
  });

  test('GatewayApi 完整解析协作群 AI 草稿、事务回滚异常、蓝图详情与创建结果', () async {
    final draftRes = await api.generateBotGroupAiDraft(
      auth,
      prompt: '组建全栈研发群',
      provider: 'codex',
      model: 'gpt-5.4',
      reasoningEffort: 'high',
    );
    expect(draftRes.draft.name, 'AI 全栈攻坚群');
    expect(draftRes.draft.members, hasLength(3));
    expect(draftRes.draft.members.first.isReuse, isTrue);

    server.failAiCommit = true;
    server.aiCommitRolledBack = false;
    await expectLater(
      () => api.commitBotGroupAi(
        auth,
        const BotGroupAiCommitPayload(
          clientRequestId: 'req-1',
          name: '测试群',
          members: [
            BotGroupAiCommitMemberPayload.reuse(
              botId: 'bot-pm',
              role: 'lead',
            ),
          ],
        ),
      ),
      throwsA(
        isA<BotGroupAiCommitException>()
            .having((e) => e.rolledBack, 'rolledBack', isFalse)
            .having((e) => e.partialCreatedBotIds, 'partial', ['bot-x']),
      ),
    );

    final blueprints = await api.listOrgBlueprints(auth);
    expect(blueprints, hasLength(2));
    expect(blueprints.first.requiresWorkspace, isTrue);

    final detail = await api.getOrgBlueprintDetail(auth, 'bp-eng');
    expect(detail.reusableBots['pm']?.botId, 'bot-pm');

    final applyRes = await api.applyOrgBlueprint(
      auth,
      'bp-custom-growth',
      const ApplyOrgBlueprintPayload(
        clientRequestId: 'bp-req-1',
        groupName: '内容增长群',
      ),
    );
    expect(applyRes.group.id, 'grp-bp-1');
    expect(applyRes.missingSkills.single.skillName, 'wechat-writer');
  });

  testWidgets('三段胶囊切换保留草稿、未保存退出二次确认与无启用模型提示', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: FilledButton(
                onPressed: () => unawaited(
                  showBotGroupCreateSheet(
                    context,
                    config: auth,
                    gatewayApi: api,
                    availableBots: createTestBots(),
                    loadModelCatalog: ({bool forceRefresh = false}) async =>
                        createTestCatalog(enabled: false),
                  ),
                ),
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();

    expect(find.text('新建协作群'), findsOneWidget);
    expect(find.byKey(const ValueKey('botgroup-ai-no-model-banner')), findsOneWidget);

    await tester.enterText(
      find.byKey(const ValueKey('botgroup-ai-prompt-input')),
      '组建产品设计群',
    );
    await tester.pump();

    // 切到从模板再切手动再切回 AI，输入草稿保持不变
    await tester.tap(find.byKey(const ValueKey('botgroup-create-mode-template')));
    await _waitFor(
      tester,
      () => find.text('全栈产品研发团队').evaluate().isNotEmpty,
    );
    expect(find.text('全栈产品研发团队'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('botgroup-create-mode-manual')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('botgroup-manual-name-input')), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('botgroup-create-mode-ai')));
    await tester.pumpAndSettle();
    expect(find.text('组建产品设计群'), findsOneWidget);

    // 点关闭触发未保存确认弹窗
    await tester.tap(find.byKey(const ValueKey('botgroup-create-close')));
    await tester.pumpAndSettle();
    expect(find.text('放弃当前新建内容？'), findsOneWidget);

    await tester.tap(find.text('放弃'));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 11));
    expect(find.text('新建协作群'), findsNothing);
  });

  testWidgets('AI 创建：取消生成保留输入、方案预览成员微调、失败保留草稿幂等重试（含 320px 窄屏）', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 760);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    BotGroupCreateResult? result;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: FilledButton(
                onPressed: () async {
                  result = await showBotGroupCreateSheet(
                    context,
                    config: auth,
                    gatewayApi: api,
                    availableBots: createTestBots(),
                    loadModelCatalog: ({bool forceRefresh = false}) async =>
                        createTestCatalog(enabled: true),
                  );
                },
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();

    await tester.enterText(
      find.byKey(const ValueKey('botgroup-ai-prompt-input')),
      '组建 Flutter 与后端产品研发群',
    );
    await tester.pump();

    // 1) 生成中支持取消并保留需求输入
    server.holdAiDraftCompleter = Completer<void>();
    await tester.tap(find.byKey(const ValueKey('botgroup-ai-submit-btn')));
    await tester.pump();
    await tester.pump();
    expect(find.byKey(const ValueKey('botgroup-ai-cancel-btn')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('botgroup-ai-cancel-btn')));
    await tester.pumpAndSettle();
    expect(find.text('组建 Flutter 与后端产品研发群'), findsOneWidget);
    server.holdAiDraftCompleter!.complete();
    server.holdAiDraftCompleter = null;

    // 2) 重新生成进入方案预览确认态
    await tester.tap(find.byKey(const ValueKey('botgroup-ai-submit-btn')));
    await _waitFor(
      tester,
      () => find.text('方案预览').evaluate().isNotEmpty,
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.text('方案预览'), findsOneWidget);
    expect(find.text('AI 全栈攻坚群'), findsOneWidget);
    expect(find.text('复用'), findsOneWidget);
    expect(find.text('将新建'), findsNWidgets(2));

    // 展开第 2 个成员并设为负责人，原负责人自动降级
    await tester.tap(find.byKey(const ValueKey('botgroup-ai-member-row-1')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('botgroup-ai-member-lead-1')));
    await tester.pumpAndSettle();

    // 取消勾选第 3 个成员
    await tester.tap(find.byKey(const ValueKey('botgroup-ai-member-check-2')));
    await tester.pumpAndSettle();

    // 3) 提交失败保留草稿（含 rolledBack=false 提示）并复用相同 clientRequestId 重试成功
    server.failAiCommit = true;
    server.aiCommitRolledBack = false;
    await tester.ensureVisible(
      find.byKey(const ValueKey('botgroup-ai-commit-btn')),
    );
    await tester.tap(find.byKey(const ValueKey('botgroup-ai-commit-btn')));
    await _waitFor(
      tester,
      () => find
          .byKey(const ValueKey('botgroup-create-error-banner'))
          .evaluate()
          .isNotEmpty,
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('botgroup-create-error-banner')),
      findsOneWidget,
    );
    expect(find.textContaining('部分智能体已创建'), findsOneWidget);
    expect(find.text('重试创建'), findsOneWidget);

    server.failAiCommit = false;
    await tester.tap(find.byKey(const ValueKey('botgroup-ai-commit-btn')));
    await _waitFor(tester, () => result != null);
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 11));

    expect(server.aiCommitPayloads, hasLength(2));
    expect(
      server.aiCommitPayloads[0]['clientRequestId'],
      server.aiCommitPayloads[1]['clientRequestId'],
    );
    expect(result?.group.id, 'grp-ai-1');
    expect(result?.createdBots.single.id, 'bot-flutter-dev');
  });

  testWidgets('从模板创建：来源筛选、需选目录拦截、策略显隐与直接应用创建', (tester) async {
    BotGroupCreateResult? result;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: FilledButton(
                onPressed: () async {
                  result = await showBotGroupCreateSheet(
                    context,
                    config: auth,
                    gatewayApi: api,
                    availableBots: createTestBots(),
                    loadModelCatalog: ({bool forceRefresh = false}) async =>
                        createTestCatalog(enabled: true),
                  );
                },
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('botgroup-create-mode-template')));
    await _waitFor(
      tester,
      () => find
          .byKey(const ValueKey('botgroup-template-card-bp-eng'))
          .evaluate()
          .isNotEmpty,
    );
    await tester.pumpAndSettle();

    // 选中 requiresWorkspace=true 的蓝图：展示复用切换器，未选目录时禁用提交
    await tester.tap(find.byKey(const ValueKey('botgroup-template-card-bp-eng')));
    await _waitFor(
      tester,
      () => find
          .byKey(const ValueKey('botgroup-template-selected-card'))
          .evaluate()
          .isNotEmpty,
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('botgroup-template-selected-card')),
      findsOneWidget,
    );
    expect(find.text('该模板需要绑定项目目录'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('botgroup-template-strategy-reuse')),
      findsOneWidget,
    );
    final applyDisabledBtn = tester.widget<FilledButton>(
      find.byKey(const ValueKey('botgroup-template-apply-btn')),
    );
    expect(applyDisabledBtn.onPressed, isNull);

    // 筛选「自定义」后选中无 reusableBots 的蓝图：隐藏策略切换器并提交创建
    await tester.tap(find.byKey(const ValueKey('botgroup-template-source-custom')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('botgroup-template-card-bp-eng')), findsNothing);

    await tester.ensureVisible(
      find.byKey(const ValueKey('botgroup-template-card-bp-custom-growth')),
    );
    await tester.tap(
      find.byKey(const ValueKey('botgroup-template-card-bp-custom-growth')),
    );
    await _waitFor(
      tester,
      () => find
          .byKey(const ValueKey('botgroup-template-strategy-reuse'))
          .evaluate()
          .isEmpty,
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('botgroup-template-strategy-reuse')),
      findsNothing,
    );

    await tester.ensureVisible(
      find.byKey(const ValueKey('botgroup-template-apply-btn')),
    );
    await tester.tap(find.byKey(const ValueKey('botgroup-template-apply-btn')));
    await _waitFor(tester, () => result != null);
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 11));

    expect(server.applyPayloads, hasLength(1));
    expect(server.applyPayloads.single['groupName'], '内容增长小分队');
    expect(result?.group.id, 'grp-bp-1');
    expect(result?.missingSkills.single.skillName, 'wechat-writer');
  });

  testWidgets('手动创建：空智能体引导跳转、轻量成员勾选与唯一负责人约束、折叠高级设定与校验', (
    tester,
  ) async {
    // 1) 无可用智能体时展示空态引导按钮
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: FilledButton(
                onPressed: () => unawaited(
                  showBotGroupCreateSheet(
                    context,
                    config: auth,
                    gatewayApi: api,
                    availableBots: const [],
                    loadModelCatalog: ({bool forceRefresh = false}) async =>
                        createTestCatalog(enabled: true),
                  ),
                ),
                child: const Text('打开空态'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开空态'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('botgroup-create-mode-manual')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('botgroup-manual-empty-bots')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('botgroup-manual-goto-ai-btn')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('botgroup-ai-prompt-input')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('botgroup-create-close')));
    await tester.pumpAndSettle();

    // 2) 有可用智能体：空名称/空成员校验 + 二级成员选择 + 折叠高级设定提交
    BotGroupCreateResult? result;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: FilledButton(
                onPressed: () async {
                  result = await showBotGroupCreateSheet(
                    context,
                    config: auth,
                    gatewayApi: api,
                    availableBots: createTestBots(),
                    loadModelCatalog: ({bool forceRefresh = false}) async =>
                        createTestCatalog(enabled: true),
                  );
                },
                child: const Text('打开正常态'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开正常态'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('botgroup-create-mode-manual')));
    await tester.pumpAndSettle();

    // 高级设定默认折叠
    expect(find.byKey(const ValueKey('botgroup-manual-desc-input')), findsNothing);

    // 漏填群名称时顶部内联报错
    await tester.tap(find.byKey(const ValueKey('botgroup-manual-submit-btn')));
    await tester.pumpAndSettle();
    expect(find.text('请填写协作群名称'), findsOneWidget);

    await tester.enterText(
      find.byKey(const ValueKey('botgroup-manual-name-input')),
      '移动端体验组',
    );
    await tester.pump();

    // 未选成员时顶部内联报错
    await tester.tap(find.byKey(const ValueKey('botgroup-manual-submit-btn')));
    await tester.pumpAndSettle();
    expect(find.text('请至少选择 1 位群成员'), findsOneWidget);

    // 打开二级成员勾选弹窗选 2 人
    await tester.tap(find.byKey(const ValueKey('botgroup-manual-members-picker')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const ValueKey('botgroup-member-picker-item-bot-pm')),
    );
    await tester.tap(
      find.byKey(const ValueKey('botgroup-member-picker-item-bot-fe')),
    );
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('botgroup-member-picker-confirm')));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('botgroup-manual-selected-list')), findsOneWidget);

    // 展开第 2 人并移交负责人
    await tester.tap(
      find.byKey(const ValueKey('botgroup-manual-member-row-bot-fe')),
    );
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const ValueKey('botgroup-manual-member-lead-bot-fe')),
    );
    await tester.pumpAndSettle();

    // 展开高级设定并提交
    await tester.ensureVisible(
      find.byKey(const ValueKey('botgroup-manual-advanced-toggle')),
    );
    await tester.tap(
      find.byKey(const ValueKey('botgroup-manual-advanced-toggle')),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('botgroup-manual-desc-input')), findsOneWidget);

    await tester.ensureVisible(
      find.byKey(const ValueKey('botgroup-manual-submit-btn')),
    );
    await tester.tap(find.byKey(const ValueKey('botgroup-manual-submit-btn')));
    await _waitFor(tester, () => result != null);
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 11));

    expect(server.manualCreatePayloads, hasLength(1));
    final members = server.manualCreatePayloads.single['members'] as List;
    final fe = members.cast<Map>().firstWhere((m) => m['botId'] == 'bot-fe');
    expect(fe['role'], 'lead');
    expect(result?.group.id, 'grp-manual-1');
  });
}
