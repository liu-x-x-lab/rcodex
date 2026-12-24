import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/models/taskbot_creation.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_create_sheet.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _TaskBotCreateTestServer {
  _TaskBotCreateTestServer._(this.server, this.port);

  final HttpServer server;
  final int port;
  String get baseUrl => 'http://127.0.0.1:$port';

  final List<Map<String, dynamic>> createPayloads = [];
  final List<Map<String, dynamic>> aiDraftPayloads = [];

  Completer<void>? holdAiDraftCompleter;
  bool failAiDraft = false;
  int failCreateCount = 0;
  List<String> createMissingSkills = const [];

  static Future<_TaskBotCreateTestServer> start() async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final fixture = _TaskBotCreateTestServer._(server, server.port);
    unawaited(fixture._serve());
    return fixture;
  }

  Future<void> _serve() async {
    await for (final request in server) {
      final path = request.uri.path;
      final method = request.method;
      final bodyText = await utf8.decodeStream(request);
      final bodyJson = bodyText.trim().isNotEmpty
          ? (jsonDecode(bodyText) as Map).cast<String, dynamic>()
          : <String, dynamic>{};

      if (path == '/taskbots/ai-draft' && method == 'POST') {
        aiDraftPayloads.add(bodyJson);
        final hold = holdAiDraftCompleter;
        if (hold != null) {
          await hold.future;
        }
        if (failAiDraft) {
          await _writeJson(request.response, 502, {
            'ok': false,
            'error': 'ai_draft_failed',
            'message': '模型生成超时，请重试',
          });
          continue;
        }
        await _writeJson(request.response, 200, {
          'ok': true,
          'draft': {
            'name': 'PR 守护官',
            'description': '自动巡检 PR 与测试',
            'identity': '专注于代码审查与单测保障',
            'soul': '严谨、简明、直击风险',
            'template': 'dev-assistant',
            'executionMode': 'plan-then-execute',
          },
          'warnings': const <String>[],
        });
        continue;
      }

      if (path == '/taskbots' && method == 'POST') {
        createPayloads.add(bodyJson);
        if (failCreateCount > 0) {
          failCreateCount -= 1;
          await _writeJson(request.response, 500, {
            'ok': false,
            'error': 'create_failed',
            'message': '创建接口暂时不可用',
          });
          continue;
        }
        await _writeJson(request.response, 201, {
          'ok': true,
          'bot': {
            'id': 'bot-created-1',
            'name': bodyJson['name'] ?? '新智能体',
            'description': bodyJson['description'] ?? '',
            'provider': bodyJson['provider'] ?? 'codex',
            'providerConfigId': bodyJson['providerConfigId'],
            'model': bodyJson['model'],
            'executionMode': bodyJson['executionMode'] ?? 'plan-then-execute',
            'enabled': true,
          },
          'hookToken': 'hook-123',
          if (createMissingSkills.isNotEmpty)
            'missingSkills': createMissingSkills,
        });
        continue;
      }

      if (path == '/templates/roles' && method == 'GET') {
        await _writeJson(request.response, 200, {
          'ok': true,
          'roles': [
            {
              'id': 'role-qa',
              'schemaVersion': 1,
              'source': 'builtin',
              'readonly': true,
              'name': 'QA 测试专家',
              'description': '专职回归验证与边界测试',
              'category': 'engineering',
              'tags': ['qa', 'test'],
              'avatar': {
                'mascot': 'owl',
                'accessory': 'visor',
                'palette': 'ocean',
              },
              'recommendedRole': 'qa',
              'defaultHandle': 'qa',
              'defaultFocus': '质量门禁',
              'executionMode': 'plan-then-execute',
              'permissionMode': 'default',
              'worktreeMode': 'isolated',
              'recommendedSkills': ['systematic-debugging'],
              'knowledgeFileCount': 0,
              'createdAt': '2026-12-01T00:00:00Z',
              'updatedAt': '2026-12-01T00:00:00Z',
            },
            {
              'id': 'role-custom-pm',
              'schemaVersion': 1,
              'source': 'custom',
              'readonly': false,
              'name': '产品规划助手',
              'description': '需求拆解与验收标准编写',
              'category': 'product-design',
              'tags': ['pm'],
              'avatar': {
                'mascot': 'coral',
                'accessory': 'spark',
                'palette': 'coral',
              },
              'recommendedRole': 'lead',
              'defaultHandle': 'pm',
              'defaultFocus': '需求规划',
              'executionMode': 'direct',
              'permissionMode': 'auto',
              'worktreeMode': 'isolated',
              'recommendedSkills': <String>[],
              'knowledgeFileCount': 1,
              'createdAt': '2026-12-01T00:00:00Z',
              'updatedAt': '2026-12-01T00:00:00Z',
            },
          ],
          'counts': {'builtin': 1, 'custom': 1},
        });
        continue;
      }

      if (path.startsWith('/templates/roles/') && method == 'GET') {
        final id = Uri.decodeComponent(path.substring('/templates/roles/'.length));
        await _writeJson(request.response, 200, {
          'ok': true,
          'role': {
            'id': id,
            'schemaVersion': 1,
            'source': id == 'role-custom-pm' ? 'custom' : 'builtin',
            'readonly': id != 'role-custom-pm',
            'name': id == 'role-custom-pm' ? '产品规划助手' : 'QA 测试专家',
            'description': id == 'role-custom-pm'
                ? '需求拆解与验收标准编写'
                : '专职回归验证与边界测试',
            'category': 'engineering',
            'tags': ['qa'],
            'avatar': {
              'mascot': 'owl',
              'accessory': 'visor',
              'palette': 'ocean',
            },
            'executionMode': 'plan-then-execute',
            'permissionMode': 'auto',
            'worktreeMode': 'isolated',
            'recommendedSkills': ['systematic-debugging'],
            'identity': '严格核对每条验收标准',
            'soul': '发现问题先给复现步骤',
            'knowledgeFiles': <dynamic>[],
          },
        });
        continue;
      }

      if (path == '/taskbots/preset-avatars' && method == 'GET') {
        await _writeJson(request.response, 200, {'ok': true, 'avatars': []});
        continue;
      }

      await _writeJson(request.response, 404, {'ok': false, 'error': 'not_found'});
    }
  }

  Future<void> _writeJson(
    HttpResponse response,
    int status,
    Map<String, dynamic> body,
  ) async {
    response.statusCode = status;
    response.persistentConnection = false;
    response.headers.contentType = ContentType.json;
    response.write(jsonEncode(body));
    await response.close();
  }

  Future<void> close() async {
    await server.close(force: true);
  }
}

RuntimeModelCatalogModel _catalogWithModel() => RuntimeModelCatalogModel.fromJson({
  'providers': [
    {
      'provider': 'codex',
      'providerConfigId': 'codex-main',
      'label': 'Codex',
      'enabled': true,
      'defaultModel': 'gpt-5.3-codex',
      'models': [
        {
          'id': 'gpt-5.3-codex',
          'label': 'GPT-5.3 Codex',
          'source': 'catalog',
          'reasoning': {
            'efforts': [
              {'id': 'medium', 'label': 'Medium'},
              {'id': 'high', 'label': 'High'},
            ],
          },
        },
      ],
      'capabilities': <String, dynamic>{},
    },
  ],
});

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

  group('GatewayApi 智能体新建与角色模板契约', () {
    late _TaskBotCreateTestServer fixture;
    late AuthConfig config;
    late HttpOverrides? previousOverrides;

    setUp(() async {
      SharedPreferences.setMockInitialValues({});
      previousOverrides = HttpOverrides.current;
      HttpOverrides.global = null;
      fixture = await _TaskBotCreateTestServer.start();
      config = AuthConfig(
        baseUrl: fixture.baseUrl,
        username: 'tester',
        token: 'tok',
        connectionMode: GatewayConnectionMode.primaryOnly,
      );
    });

    tearDown(() async {
      await fixture.close();
      HttpOverrides.global = previousOverrides;
    });

    test('createTaskBot 序列化 payload 并解析 bot 与 missingSkills', () async {
      fixture.createMissingSkills = const ['custom-skill'];
      const api = GatewayApi();
      final result = await api.createTaskBot(
        config,
        const TaskBotCreatePayload(
          name: '测试专员',
          description: '执行集成测试',
          roleTemplateId: 'role-qa',
          provider: 'codex',
          providerConfigId: 'codex-main',
          model: 'gpt-5.3-codex',
          executionMode: 'plan-then-execute',
          permissionMode: 'auto',
          identity: '测试严谨',
        ),
      );

      expect(result.bot.id, 'bot-created-1');
      expect(result.bot.name, '测试专员');
      expect(result.hookToken, 'hook-123');
      expect(result.missingSkills, ['custom-skill']);
      expect(fixture.createPayloads.single['roleTemplateId'], 'role-qa');
      expect(fixture.createPayloads.single['permissionMode'], 'auto');
    });

    test('generateTaskBotAiDraft 支持取消与解析草稿', () async {
      const api = GatewayApi();
      fixture.holdAiDraftCompleter = Completer<void>();
      final cancellation = TaskBotAiDraftCancellation();

      final pending = api.generateTaskBotAiDraft(
        config,
        prompt: '帮我写一个重构专家',
        cancellation: cancellation,
      );
      cancellation.cancel();
      await expectLater(
        pending,
        throwsA(isA<TaskBotAiDraftCancelledException>()),
      );
      fixture.holdAiDraftCompleter?.complete();
      fixture.holdAiDraftCompleter = null;

      final draftResult = await api.generateTaskBotAiDraft(
        config,
        prompt: '帮我做 PR 审查',
        provider: 'codex',
        model: 'gpt-5.3-codex',
      );
      expect(draftResult.draft.name, 'PR 守护官');
      expect(draftResult.draft.template, 'dev-assistant');
    });

    test('fetchRoleTemplates 与 fetchRoleTemplate 正确解析官方/自定义模板', () async {
      const api = GatewayApi();
      final list = await api.fetchRoleTemplates(config);
      expect(list.length, 2);
      expect(list.first.isBuiltin, isTrue);
      expect(list.last.isBuiltin, isFalse);

      final detail = await api.fetchRoleTemplate(config, 'role-qa');
      expect(detail.identity, '严格核对每条验收标准');
      expect(detail.soul, '发现问题先给复现步骤');
    });
  });

  group('TaskBotCreateSheet 交互流程', () {
    late _TaskBotCreateTestServer fixture;
    late AuthConfig config;
    late HttpOverrides? previousOverrides;

    setUp(() async {
      SharedPreferences.setMockInitialValues({});
      previousOverrides = HttpOverrides.current;
      HttpOverrides.global = null;
      fixture = await _TaskBotCreateTestServer.start();
      config = AuthConfig(
        baseUrl: fixture.baseUrl,
        username: 'tester',
        token: 'tok',
        connectionMode: GatewayConnectionMode.primaryOnly,
      );
    });

    tearDown(() async {
      await fixture.close();
      HttpOverrides.global = previousOverrides;
    });

    testWidgets('无可用模型时展示提示并禁用 AI 生成按钮', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Builder(
              builder: (context) => ElevatedButton(
                onPressed: () => unawaited(
                  showTaskBotCreateSheet(
                    context,
                    config: config,
                    loadModelCatalog: ({bool forceRefresh = false}) async =>
                        const RuntimeModelCatalogModel(providers: []),
                  ),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();

      expect(
        find.byKey(const ValueKey('taskbot-ai-no-model-banner')),
        findsOneWidget,
      );
      final submitButton = tester.widget<ButtonStyleButton>(
        find.byKey(const ValueKey('taskbot-ai-submit-btn')),
      );
      expect(submitButton.onPressed, isNull);
    });

    testWidgets('AI 模式支持取消、提交失败保留草稿重试及转手动创建', (tester) async {
      TaskBotCreateResult? capturedResult;
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Builder(
              builder: (context) => ElevatedButton(
                onPressed: () async {
                  capturedResult = await showTaskBotCreateSheet(
                    context,
                    config: config,
                    loadModelCatalog: ({bool forceRefresh = false}) async =>
                        _catalogWithModel(),
                  );
                },
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();

      await tester.enterText(
        find.byKey(const ValueKey('taskbot-ai-prompt-input')),
        '巡检 PR 的研发专家',
      );
      await tester.pump();

      // 1) 生成中可主动取消，保留输入并回到可编辑态
      fixture.holdAiDraftCompleter = Completer<void>();
      await tester.tap(find.byKey(const ValueKey('taskbot-ai-submit-btn')));
      await tester.pump();
      expect(find.text('正在生成配置…'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('taskbot-ai-cancel-btn')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('taskbot-ai-submit-btn')), findsOneWidget);
      expect(find.text('巡检 PR 的研发专家'), findsOneWidget);
      fixture.holdAiDraftCompleter?.complete();
      fixture.holdAiDraftCompleter = null;

      // 2) AI 生成成功但 POST /taskbots 失败时保留草稿并展示「重试创建 / 转手动调整」
      fixture.failCreateCount = 1;
      await tester.tap(find.byKey(const ValueKey('taskbot-ai-submit-btn')));
      await _waitFor(
        tester,
        () => find
            .byKey(const ValueKey('taskbot-ai-draft-recovery-card'))
            .evaluate()
            .isNotEmpty,
      );
      expect(
        find.byKey(const ValueKey('taskbot-create-error-banner')),
        findsOneWidget,
      );

      // 点击重试创建成功关闭弹窗并返回结果
      await tester.tap(find.byKey(const ValueKey('taskbot-ai-retry-btn')));
      await _waitFor(tester, () => capturedResult != null);
      await tester.pumpAndSettle();
      await tester.pump(const Duration(seconds: 11));
      expect(capturedResult, isNotNull);
      expect(capturedResult!.bot.name, 'PR 守护官');
    });

    testWidgets('从模板创建支持筛选与一键带 roleTemplateId 创建', (tester) async {
      TaskBotCreateResult? capturedResult;
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Builder(
              builder: (context) => ElevatedButton(
                onPressed: () async {
                  capturedResult = await showTaskBotCreateSheet(
                    context,
                    config: config,
                    loadModelCatalog: ({bool forceRefresh = false}) async =>
                        _catalogWithModel(),
                  );
                },
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const ValueKey('taskbot-create-mode-template')));
      await _waitFor(
        tester,
        () => find
            .byKey(const ValueKey('taskbot-template-card-role-qa'))
            .evaluate()
            .isNotEmpty,
      );
      expect(
        find.byKey(const ValueKey('taskbot-template-card-role-custom-pm')),
        findsOneWidget,
      );

      // 筛选「官方」仅保留 role-qa
      await tester.tap(find.byKey(const ValueKey('taskbot-template-source-builtin')));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('taskbot-template-card-role-custom-pm')),
        findsNothing,
      );

      await tester.ensureVisible(
        find.byKey(const ValueKey('taskbot-template-card-role-qa')),
      );
      await tester.tap(find.byKey(const ValueKey('taskbot-template-card-role-qa')));
      await _waitFor(
        tester,
        () => find
            .byKey(const ValueKey('taskbot-template-selected-card'))
            .evaluate()
            .isNotEmpty,
      );

      await tester.ensureVisible(
        find.byKey(const ValueKey('taskbot-template-create-btn')),
      );
      await tester.tap(find.byKey(const ValueKey('taskbot-template-create-btn')));
      await _waitFor(tester, () => capturedResult != null);
      await tester.pumpAndSettle();
      await tester.pump(const Duration(seconds: 11));

      expect(capturedResult, isNotNull);
      expect(fixture.createPayloads.last['roleTemplateId'], 'role-qa');
    });

    testWidgets('手动创建支持必填校验、高级设定折叠区及脏关闭确认', (tester) async {
      TaskBotCreateResult? capturedResult;
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Builder(
              builder: (context) => ElevatedButton(
                onPressed: () async {
                  capturedResult = await showTaskBotCreateSheet(
                    context,
                    config: config,
                    loadModelCatalog: ({bool forceRefresh = false}) async =>
                        _catalogWithModel(),
                  );
                },
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const ValueKey('taskbot-create-mode-manual')));
      await tester.pumpAndSettle();

      // 空名称拦截
      await tester.ensureVisible(
        find.byKey(const ValueKey('taskbot-manual-submit-btn')),
      );
      await tester.tap(find.byKey(const ValueKey('taskbot-manual-submit-btn')));
      await tester.pumpAndSettle();
      expect(find.text('请填写智能体名称'), findsOneWidget);

      await tester.ensureVisible(
        find.byKey(const ValueKey('taskbot-manual-name-input')),
      );
      await tester.enterText(
        find.byKey(const ValueKey('taskbot-manual-name-input')),
        '架构守门员',
      );
      await tester.pump();

      // 脏表单关闭弹窗确认
      await tester.tap(find.byKey(const ValueKey('taskbot-create-close')));
      await tester.pumpAndSettle();
      expect(find.text('放弃当前新建内容？'), findsOneWidget);
      await tester.tap(find.text('继续编辑'));
      await tester.pumpAndSettle();

      // 展开高级设定填写 IDENTITY 后提交
      await tester.ensureVisible(
        find.byKey(const ValueKey('taskbot-manual-advanced-toggle')),
      );
      await tester.tap(
        find.byKey(const ValueKey('taskbot-manual-advanced-toggle')),
      );
      await tester.pumpAndSettle();
      await tester.ensureVisible(
        find.byKey(const ValueKey('taskbot-manual-identity-input')),
      );
      await tester.enterText(
        find.byKey(const ValueKey('taskbot-manual-identity-input')),
        '严控技术债务',
      );
      await tester.ensureVisible(
        find.byKey(const ValueKey('taskbot-manual-submit-btn')),
      );
      await tester.tap(find.byKey(const ValueKey('taskbot-manual-submit-btn')));
      await _waitFor(tester, () => capturedResult != null);
      await tester.pumpAndSettle();
      await tester.pump(const Duration(seconds: 11));

      expect(capturedResult, isNotNull);
      expect(fixture.createPayloads.last['name'], '架构守门员');
      expect(fixture.createPayloads.last['identity'], '严控技术债务');
    });
  });
}
