import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';

class BotGroupCreateTestServer {
  BotGroupCreateTestServer._(this.server, this.port);

  final HttpServer server;
  final int port;
  String get baseUrl => 'http://127.0.0.1:$port';

  final List<Map<String, dynamic>> aiDraftPayloads = [];
  final List<Map<String, dynamic>> aiCommitPayloads = [];
  final List<Map<String, dynamic>> applyPayloads = [];
  final List<Map<String, dynamic>> manualCreatePayloads = [];

  Completer<void>? holdAiDraftCompleter;
  bool failAiCommit = false;
  bool aiCommitRolledBack = true;
  bool emptyBlueprints = false;

  static Future<BotGroupCreateTestServer> start() async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final fixture = BotGroupCreateTestServer._(server, server.port);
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

      if (path == '/botgroups/ai-draft' && method == 'POST') {
        aiDraftPayloads.add(bodyJson);
        final hold = holdAiDraftCompleter;
        if (hold != null) {
          await hold.future;
        }
        await _writeJson(request.response, 200, {
          'ok': true,
          'draft': {
            'name': 'AI 全栈攻坚群',
            'description': '覆盖需求分析与双端交付',
            'worktreeMode': 'isolated',
            'guidelines': '先出方案再编码',
            'members': [
              {
                'mode': 'reuse',
                'existingBotId': 'bot-pm',
                'role': 'lead',
                'handle': 'pm',
                'focus': '统筹拆解',
              },
              {
                'mode': 'create',
                'role': 'dev',
                'handle': 'flutter-dev',
                'focus': '移动端高保真还原',
                'newBotDraft': {
                  'name': '移动端研发',
                  'description': '负责 Flutter 客户端开发',
                  'executionMode': 'plan-then-execute',
                },
              },
              {
                'mode': 'create',
                'role': 'reviewer',
                'handle': 'qa',
                'focus': '回归验证',
                'newBotDraft': {'name': '质量测试', 'description': '负责单测与验收'},
              },
            ],
          },
          'warnings': const <String>[],
        });
        continue;
      }

      if (path == '/botgroups/ai-commit' && method == 'POST') {
        aiCommitPayloads.add(bodyJson);
        if (failAiCommit) {
          await _writeJson(request.response, 500, {
            'ok': false,
            'error': 'botgroup_ai_commit_failed',
            'message': '建群提交失败',
            'rolledBack': aiCommitRolledBack,
            'partialCreatedBotIds': aiCommitRolledBack ? const [] : ['bot-x'],
            'rollbackWarnings': const [],
          });
          continue;
        }
        await _writeJson(request.response, 201, {
          'ok': true,
          'group': {
            'id': 'grp-ai-1',
            'name': (bodyJson['group'] as Map?)?['name'] ?? 'AI 全栈攻坚群',
            'members': [
              {'botId': 'bot-pm', 'role': 'lead', 'handle': 'pm', 'name': 'PM'},
            ],
          },
          'createdBots': [
            {
              'id': 'bot-flutter-dev',
              'name': '移动端研发',
              'provider': 'codex',
              'model': 'gpt-5.4',
            },
          ],
          'reusedBotIds': ['bot-pm'],
        });
        continue;
      }

      if (path == '/templates/blueprints' && method == 'GET') {
        await _writeJson(request.response, 200, {
          'ok': true,
          'blueprints': emptyBlueprints
              ? const []
              : [
                  {
                    'id': 'bp-eng',
                    'source': 'builtin',
                    'readonly': true,
                    'name': '全栈产品研发团队',
                    'description': 'PM + 前后端 + QA 闭环协作',
                    'category': 'engineering',
                    'memberCount': 3,
                    'requiresWorkspace': true,
                    'defaultWorktreeMode': 'isolated',
                    'memberPreviews': [
                      {
                        'memberKey': 'pm',
                        'name': '产品经理',
                        'role': 'lead',
                        'handle': 'pm',
                        'focus': '需求拆解',
                      },
                      {
                        'memberKey': 'dev',
                        'name': '全栈开发',
                        'role': 'dev',
                        'handle': 'dev',
                        'focus': '实现交付',
                      },
                      {
                        'memberKey': 'qa',
                        'name': '测试把关',
                        'role': 'reviewer',
                        'handle': 'qa',
                        'focus': '质量回归',
                      },
                    ],
                  },
                  {
                    'id': 'bp-custom-growth',
                    'source': 'custom',
                    'readonly': false,
                    'name': '内容增长小分队',
                    'description': '选题策划与社媒分发',
                    'category': 'content-growth',
                    'memberCount': 2,
                    'requiresWorkspace': false,
                    'defaultWorktreeMode': 'direct',
                    'memberPreviews': [
                      {
                        'memberKey': 'writer',
                        'name': '主笔编辑',
                        'role': 'lead',
                        'handle': 'writer',
                        'focus': '长文编写',
                      },
                      {
                        'memberKey': 'ops',
                        'name': '社媒运营',
                        'role': 'specialist',
                        'handle': 'social',
                        'focus': '多平台分发',
                      },
                    ],
                  },
                ],
        });
        continue;
      }

      if (path == '/templates/blueprints/bp-eng' && method == 'GET') {
        await _writeJson(request.response, 200, {
          'ok': true,
          'blueprint': {
            'id': 'bp-eng',
            'source': 'builtin',
            'readonly': true,
            'name': '全栈产品研发团队',
            'description': 'PM + 前后端 + QA 闭环协作',
            'category': 'engineering',
            'memberCount': 3,
            'requiresWorkspace': true,
            'defaultWorktreeMode': 'isolated',
            'members': [
              {
                'memberKey': 'pm',
                'name': '产品经理',
                'role': 'lead',
                'handle': 'pm',
                'focus': '需求拆解',
              },
              {
                'memberKey': 'dev',
                'name': '全栈开发',
                'role': 'dev',
                'handle': 'dev',
                'focus': '实现交付',
              },
              {
                'memberKey': 'qa',
                'name': '测试把关',
                'role': 'reviewer',
                'handle': 'qa',
                'focus': '质量回归',
              },
            ],
          },
          'reusableBots': {
            'pm': {'botId': 'bot-pm', 'name': '产品经理 · PM'},
          },
        });
        continue;
      }

      if (path == '/templates/blueprints/bp-custom-growth' && method == 'GET') {
        await _writeJson(request.response, 200, {
          'ok': true,
          'blueprint': {
            'id': 'bp-custom-growth',
            'source': 'custom',
            'readonly': false,
            'name': '内容增长小分队',
            'description': '选题策划与社媒分发',
            'category': 'content-growth',
            'memberCount': 2,
            'requiresWorkspace': false,
            'defaultWorktreeMode': 'direct',
            'members': [
              {
                'memberKey': 'writer',
                'name': '主笔编辑',
                'role': 'lead',
                'handle': 'writer',
                'focus': '长文编写',
              },
              {
                'memberKey': 'ops',
                'name': '社媒运营',
                'role': 'specialist',
                'handle': 'social',
                'focus': '多平台分发',
              },
            ],
          },
          'reusableBots': const <String, dynamic>{},
        });
        continue;
      }

      if (path == '/templates/blueprints/bp-custom-growth/apply' &&
          method == 'POST') {
        applyPayloads.add(bodyJson);
        await _writeJson(request.response, 201, {
          'ok': true,
          'group': {
            'id': 'grp-bp-1',
            'name': bodyJson['groupName'] ?? '内容增长小分队',
            'members': [
              {
                'botId': 'bot-writer',
                'role': 'lead',
                'handle': 'writer',
                'name': '主笔编辑',
              },
            ],
          },
          'createdBots': [
            {'id': 'bot-writer', 'name': '主笔编辑', 'provider': 'codex'},
          ],
          'reusedBotIds': const [],
          'missingSkills': [
            {
              'skillName': 'wechat-writer',
              'memberHandles': ['writer'],
            },
          ],
          'warnings': const [],
        });
        continue;
      }

      if (path == '/botgroups' && method == 'POST') {
        manualCreatePayloads.add(bodyJson);
        await _writeJson(request.response, 201, {
          'ok': true,
          'group': {
            'id': 'grp-manual-1',
            'name': bodyJson['name'] ?? '手动群',
            'members': bodyJson['members'] ?? const [],
          },
        });
        continue;
      }

      if (path == '/workspace-roots' && method == 'GET') {
        await _writeJson(request.response, 200, {
          'ok': true,
          'roots': ['/repo/demo'],
          'defaultRoot': '/repo/demo',
        });
        continue;
      }

      await _writeJson(request.response, 404, {
        'ok': false,
        'error': 'not_found',
      });
    }
  }

  Future<void> _writeJson(
    HttpResponse response,
    int statusCode,
    Map<String, dynamic> body,
  ) async {
    response.statusCode = statusCode;
    response.headers.contentType = ContentType.json;
    response.write(jsonEncode(body));
    await response.close();
  }

  Future<void> close() => server.close(force: true);
}

RuntimeModelCatalogModel createTestCatalog({bool enabled = true}) {
  return RuntimeModelCatalogModel.fromJson({
    'providers': [
      {
        'provider': 'codex',
        'providerConfigId': 'prov-codex',
        'label': 'OpenClaw Codex',
        'enabled': enabled,
        'defaultModel': 'gpt-5.4',
        'models': [
          {
            'id': 'gpt-5.4',
            'label': 'GPT 5.4',
            'source': 'runtime',
            'supportedReasoningEfforts': ['medium', 'high'],
            'defaultReasoningEffort': 'high',
          },
        ],
      },
    ],
  });
}

List<TaskBotModel> createTestBots() => [
  const TaskBotModel(
    id: 'bot-pm',
    name: '产品经理 · PM',
    description: '需求拆解与排期',
    provider: 'codex',
    model: 'gpt-5.4',
  ),
  const TaskBotModel(
    id: 'bot-fe',
    name: '前端研发',
    description: 'Flutter 与 Console 开发',
    provider: 'codex',
    model: 'gpt-5.4',
  ),
];
