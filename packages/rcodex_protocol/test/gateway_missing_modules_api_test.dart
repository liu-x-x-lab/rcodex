import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/template_library.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:test/test.dart';

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'abner',
  token: 'test-token',
);

final class _MockEnv extends GatewayApiEnvironment {
  _MockEnv(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}

http.Response _jsonResponse(Object body, [int statusCode = 200]) {
  return http.Response.bytes(
    utf8.encode(jsonEncode(body)),
    statusCode,
    headers: const {'content-type': 'application/json; charset=utf-8'},
  );
}

void main() {
  group('Templates API', () {
    test('角色与蓝图查询、保存及应用请求契约正确', () async {
      final requests = <http.Request>[];
      final client = MockClient((req) async {
        requests.add(req);
        if (req.url.path == '/templates/roles' && req.method == 'GET') {
          return _jsonResponse({
            'ok': true,
            'roles': [
              {
                'id': 'role-dev',
                'source': 'builtin',
                'name': '全栈研发',
                'description': '负责核心研发',
                'category': 'engineering',
                'recommendedRole': 'dev',
                'recommendedSkills': ['dart'],
                'knowledgeFileCount': 1,
                'executionMode': 'plan-then-execute',
                'tags': ['flutter'],
                'updatedAt': '2026-12-11T10:00:00Z',
              },
            ],
            'counts': {'all': 1, 'builtin': 1, 'custom': 0},
          });
        }
        if (req.url.path == '/templates/blueprints/bp-1/apply' &&
            req.method == 'POST') {
          return _jsonResponse({
            'ok': true,
            'group': {
              'id': 'grp-1',
              'name': '新研发群',
              'description': '自动创建',
              'members': [],
            },
            'createdBots': [],
            'reusedBotIds': ['bot-1'],
            'missingSkills': [
              {
                'skillName': 'code-review',
                'memberHandles': ['dev'],
              },
            ],
            'warnings': ['已跳过重复成员'],
          });
        }
        return http.Response('{"ok":false}', 404);
      });
      addTearDown(client.close);

      final api = GatewayApi(environment: _MockEnv(client));
      final roles = await api.fetchTemplateRoles(
        _config,
        query: const TemplateListQuery(
          source: 'builtin',
          category: 'engineering',
          q: '研发',
        ),
      );
      expect(roles.roles, hasLength(1));
      expect(roles.roles.first.id, 'role-dev');
      expect(roles.counts.builtin, 1);
      expect(requests.first.url.queryParameters['source'], 'builtin');
      expect(requests.first.url.queryParameters['category'], 'engineering');
      expect(requests.first.url.queryParameters['q'], '研发');

      final applied = await api.applyTemplateBlueprint(
        _config,
        'bp-1',
        const ApplyOrgBlueprintRequest(
          groupName: '新研发群',
          workspacePath: '/repo/demo',
          worktreeMode: 'isolated',
          reuseExistingStrategy: 'reuse',
        ),
      );
      expect(applied.group.id, 'grp-1');
      expect(applied.reusedBotIds, ['bot-1']);
      expect(applied.missingSkills.single.skillName, 'code-review');
      expect(applied.warnings, ['已跳过重复成员']);
    });
  });

  group('SkillCenter API', () {
    test('技能列表、本机候选发现与 MCP 连通性探测契约正确', () async {
      final client = MockClient((req) async {
        if (req.url.path == '/skill-center/skills') {
          return _jsonResponse({
            'ok': true,
            'skillsDir': '/tmp/skills',
            'maxSkills': 64,
            'items': [
              {
                'id': 'archify',
                'name': 'Archify',
                'origin': 'center',
                'source': 'local',
                'enabled': true,
                'bindings': {'scope': 'global', 'runtimes': ['codex']},
                'projections': [
                  {
                    'runtime': 'codex',
                    'mode': 'symlink',
                    'state': 'synced',
                    'targetCount': 1,
                  },
                ],
              },
            ],
          });
        }
        if (req.url.path == '/skill-center/local-candidates') {
          expect(req.url.queryParameters['refresh'], '1');
          return _jsonResponse({
            'ok': true,
            'items': [
              {
                'id': 'taste-skill',
                'suggestedId': 'taste-skill',
                'name': 'Taste Skill',
                'description': 'UI 设计审计',
                'source': 'agents',
                'sourceDir': '/Users/demo/.agents/skills',
                'sourcePath': '/Users/demo/.agents/skills/taste-skill',
                'skillFilePath':
                    '/Users/demo/.agents/skills/taste-skill/SKILL.md',
                'isSymlink': false,
                'conflictsWithGatewayId': false,
              },
            ],
          });
        }
        if (req.url.path == '/skill-center/mcp-servers/context7/test') {
          return _jsonResponse({
            'ok': true,
            'latencyMs': 42,
            'toolCount': 2,
            'toolsPreview': ['resolve-library-id', 'get-library-docs'],
          });
        }
        return http.Response('{"ok":false}', 404);
      });
      addTearDown(client.close);

      final api = GatewayApi(environment: _MockEnv(client));
      final skills = await api.fetchSkillCenterSkills(_config);
      expect(skills.items.single.id, 'archify');
      expect(skills.items.single.projections.single.state, 'synced');

      final candidates = await api.fetchSkillCenterLocalCandidates(
        _config,
        forceRefresh: true,
      );
      expect(candidates.single.suggestedId, 'taste-skill');

      final probe = await api.testSkillCenterMcpServer(_config, 'context7');
      expect(probe.ok, isTrue);
      expect(probe.toolCount, 2);
      expect(probe.toolsPreview, contains('resolve-library-id'));
    });
  });

  group('UserPlugins API', () {
    test('插件列表、市场目录分页与 RPC 错误映射正确', () async {
      final client = MockClient((req) async {
        if (req.url.path == '/user-plugins') {
          return _jsonResponse({
            'ok': true,
            'pluginsDir': '/tmp/plugins',
            'maxPlugins': 50,
            'plugins': [
              {
                'id': 'drawio',
                'name': 'DrawIO',
                'version': '1.2.0',
                'source': 'git',
                'enabled': true,
                'needsPermissionConfirm': false,
                'missingRequiredSettings': [],
                'settings': {'theme': 'auto'},
                'configuredSecrets': [],
                'circuitOpen': false,
                'capabilities': {
                  'panels': [
                    {
                      'id': 'board',
                      'title': '架构白板',
                      'location': 'page',
                    },
                  ],
                },
              },
            ],
          });
        }
        if (req.url.path == '/user-plugins/marketplaces/catalog') {
          expect(req.url.queryParameters['page'], '2');
          expect(req.url.queryParameters['pageSize'], '12');
          return _jsonResponse({
            'ok': true,
            'total': 1,
            'items': [
              {
                'id': 'p1',
                'name': 'Diagram Helper',
                'version': '0.9.0',
                'repoUrl': 'https://example.com/p1.git',
                'compatible': true,
              },
            ],
          });
        }
        if (req.url.path == '/user-plugins/drawio/rpc') {
          return _jsonResponse(
            {
              'ok': false,
              'error': {'code': 'PERMISSION_DENIED', 'message': '缺少网络白名单'},
            },
            403,
          );
        }
        return http.Response('{"ok":false}', 404);
      });
      addTearDown(client.close);

      final api = GatewayApi(environment: _MockEnv(client));
      final list = await api.fetchUserPlugins(_config);
      expect(list.plugins.single.id, 'drawio');
      expect(list.plugins.single.capabilities?.panels.single.id, 'board');

      final catalog = await api.fetchPluginMarketplaceCatalog(
        _config,
        page: 2,
        pageSize: 12,
      );
      expect(catalog.items.single.id, 'p1');

      await expectLater(
        api.invokePluginRpc(_config, 'drawio', method: 'ping'),
        throwsA(
          isA<GatewayApiException>()
              .having((e) => e.code, 'code', 'PERMISSION_DENIED')
              .having((e) => e.statusCode, 'statusCode', 403),
        ),
      );
    });
  });

  group('ProviderVoucher API', () {
    test('体验码状态读取、兑换升级与错误码透传正确', () async {
      final client = MockClient((req) async {
        if (req.url.path == '/providers/voucher/status') {
          return _jsonResponse({
            'configured': true,
            'mode': 'trial_encrypted',
            'providerId': 'rcodex-voucher',
            'baseUrl': 'https://tokenz.vip/v1',
            'modelCount': 6,
            'defaultModel': 'claude-sonnet-4-6',
            'trial': {
              'label': '7天体验卡',
              'expiresAt': '2026-12-18T00:00:00Z',
              'expired': false,
            },
            'portal': {
              'topupUrl': 'https://tokenz.vip/topup',
              'tokenUrl': 'https://tokenz.vip/token',
            },
          });
        }
        if (req.url.path == '/providers/voucher/upgrade-key') {
          final body = jsonDecode(req.body) as Map<String, dynamic>;
          if (body['apiKey'] == 'RCX1.expired') {
            return _jsonResponse(
              {
                'error': 'VOUCHER_EXPIRED',
                'message': '体验码已到期，请使用新的体验码或 Key',
              },
              409,
            );
          }
          return _jsonResponse({
            'ok': true,
            'configured': true,
            'mode': 'personal_key',
            'providerId': 'rcodex-voucher',
            'baseUrl': 'https://tokenz.vip/v1',
            'modelCount': 8,
          });
        }
        return http.Response('{"ok":false}', 404);
      });
      addTearDown(client.close);

      final api = GatewayApi(environment: _MockEnv(client));
      final status = await api.fetchVoucherStatus(_config);
      expect(status.configured, isTrue);
      expect(status.isTrial, isTrue);
      expect(status.modelCount, 6);
      expect(status.portal?.topupUrl, 'https://tokenz.vip/topup');

      final upgraded = await api.upgradeVoucherKey(
        _config,
        apiKey: 'sk-personal-123',
        refreshModels: true,
      );
      expect(upgraded.ok, isTrue);
      expect(upgraded.status.isPersonalKey, isTrue);
      expect(upgraded.status.modelCount, 8);

      await expectLater(
        api.upgradeVoucherKey(_config, apiKey: 'RCX1.expired'),
        throwsA(
          isA<GatewayApiException>()
              .having((e) => e.code, 'code', 'VOUCHER_EXPIRED')
              .having((e) => e.statusCode, 'statusCode', 409),
        ),
      );
    });
  });
}
