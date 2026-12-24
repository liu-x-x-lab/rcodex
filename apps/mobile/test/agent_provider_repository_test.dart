import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  test('Codex 新增与指定账号操作通过已有请求通道准确传递目标', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final requests = <Object>[];
    server.listen((request) async {
      requests.add([
        request.method,
        request.uri.path,
        jsonDecode(await utf8.decoder.bind(request).join()),
      ]);
      await _writeJson(request, HttpStatus.ok, {'ok': true});
    });
    final config = AuthConfig(
      baseUrl: 'http://${server.address.address}:${server.port}',
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    final repo = AgentProviderRepository();
    await repo.codexAccountAction(config, 'p', 'login');
    for (final action in ['login', 'label', 'logout', 'remove']) {
      await repo.codexAccountAction(
        config,
        'p',
        action,
        accountId: 'work',
        label: '工作',
      );
    }
    await expectLater(
      repo.codexAccountAction(config, 'p', 'logout', accountId: ''),
      throwsArgumentError,
    );
    const base = '/providers/p/codex-account';
    expect(requests, [
      [
        'POST',
        '$base/login',
        {'mode': 'new'},
      ],
      [
        'POST',
        '$base/login',
        {'mode': 'active', 'accountId': 'work'},
      ],
      [
        'POST',
        '$base/label',
        {'accountId': 'work', 'accountLabel': '工作'},
      ],
      [
        'POST',
        '$base/logout',
        {'accountId': 'work'},
      ],
      [
        'POST',
        '$base/remove',
        {'accountId': 'work'},
      ],
    ]);
  });

  test('Provider 目录含未知类型时报告数据异常而不是配置缺失', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((request) async {
      await _writeJson(request, HttpStatus.ok, {
        'providers': [
          {..._providerJson(1), 'type': 'future-provider'},
        ],
      });
    });
    addTearDown(() => server.close(force: true));

    final repository = AgentProviderRepository(
      api: const GatewayApi(requestTimeout: Duration(seconds: 1)),
    );
    final config = AuthConfig(
      baseUrl: 'http://${server.address.address}:${server.port}',
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    expect(
      repository.load('namespace-a', config),
      throwsA(isA<GatewayProviderCatalogException>()),
    );
  });

  test('Pi 草稿资料查询只发模型与连接信息，不发送密钥或污染 Provider 缓存', () async {
    Map<String, dynamic>? body;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((request) async {
      expect(request.method, 'POST');
      expect(request.uri.path, '/providers/pi-agent/model-metadata');
      body =
          jsonDecode(await utf8.decoder.bind(request).join())
              as Map<String, dynamic>;
      await _writeJson(request, HttpStatus.ok, {
        'source': 'models.dev',
        'fetchedAt': '2026-10-28T08:00:00Z',
        'stale': false,
        'recommendation': {
          'preset': {'contextWindow': 128000},
          'price': {'status': 'unreliable'},
        },
      });
    });
    addTearDown(() => server.close(force: true));
    final config = AuthConfig(
      baseUrl: 'http://${server.address.address}:${server.port}',
      username: 'tester',
      token: 'test-token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    final repository = AgentProviderRepository(
      api: const GatewayApi(requestTimeout: Duration(seconds: 1)),
    );
    final result = await repository.lookupPiModelMetadata(
      config,
      modelId: 'new-model',
      modelProvider: 'openai',
      baseUrl: 'https://example.invalid/v1',
    );
    expect(body, {
      'modelId': 'new-model',
      'modelProvider': 'openai',
      'baseUrl': 'https://example.invalid/v1',
    });
    expect(result.preset['contextWindow'], 128000);
    expect(repository.peek('test', config), isNull);
  });

  test('Provider Repository 使用 30 秒 namespace 缓存和请求单飞', () async {
    var getCalls = 0;
    var putCalls = 0;
    var revision = 1;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((request) async {
      if (request.method == 'GET' && request.uri.path == '/providers') {
        getCalls += 1;
        await Future<void>.delayed(const Duration(milliseconds: 20));
        await _writeJson(request, HttpStatus.ok, {
          'providers': [_providerJson(revision)],
        });
        return;
      }
      if (request.method == 'PUT' && request.uri.path == '/providers/p1') {
        putCalls += 1;
        revision += 1;
        await _writeJson(request, HttpStatus.ok, {
          'config': _providerJson(revision),
        });
        return;
      }
      await _writeJson(request, HttpStatus.notFound, {'error': 'not_found'});
    });
    addTearDown(() => server.close(force: true));

    var now = DateTime.utc(2026, 9, 8);
    final repository = AgentProviderRepository(
      api: const GatewayApi(requestTimeout: Duration(seconds: 1)),
      now: () => now,
    );
    final config = AuthConfig(
      baseUrl: 'http://${server.address.address}:${server.port}',
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    expect(repository.peek('namespace-a', config, freshOnly: true), isNull);

    final first = repository.load('namespace-a', config);
    final second = repository.load('namespace-a', config);
    expect(await first, hasLength(1));
    expect(await second, hasLength(1));
    expect(getCalls, 1);
    expect(
      repository.peek('namespace-a', config, freshOnly: true),
      hasLength(1),
    );

    await repository.load('namespace-a', config);
    expect(getCalls, 1);

    await repository.load('namespace-b', config);
    expect(getCalls, 2);

    now = now.add(const Duration(seconds: 31));
    expect(repository.peek('namespace-a', config, freshOnly: true), isNull);
    expect(repository.peek('namespace-a', config), hasLength(1));
    await repository.load('namespace-a', config);
    expect(getCalls, 3);

    const draft = AgentProviderConfigDraft(
      type: AgentProviderType.openAiCompatible,
      displayName: 'Provider 2',
      providerName: 'provider_2',
      baseUrl: 'https://example.com/v1',
    );
    final updated = await repository.update('namespace-a', config, 'p1', draft);
    expect(putCalls, 1);
    expect(updated.updatedAt, DateTime.utc(2026, 9, 8, 0, 0, 2));
    expect(
      repository.peek('namespace-a', config)?.single.updatedAt,
      updated.updatedAt,
    );

    final available = await repository.loadBinding('namespace-a', config, 'p1');
    expect(available.state, AgentProviderBindingState.available);
    expect(available.provider?.id, 'p1');

    final missing = await repository.loadBinding(
      'namespace-a',
      config,
      'missing-provider',
    );
    expect(missing.state, AgentProviderBindingState.missing);
  });

  test('Provider Repository 保留满额配置后追加的官方项且最多缓存六十五项', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((request) async {
      await _writeJson(request, HttpStatus.ok, {
        'providers': List.generate(
          67,
          (index) => {
            ..._providerJson(1),
            'id': 'provider-$index',
            'type': index == 64 ? 'codex' : 'openai-compatible',
            'order': index,
            'baseUrl': index == 64 ? '' : 'https://example.com/v1',
          },
        ),
      });
    });
    addTearDown(() => server.close(force: true));
    final repository = AgentProviderRepository(
      api: const GatewayApi(requestTimeout: Duration(seconds: 1)),
    );
    final config = AuthConfig(
      baseUrl: 'http://${server.address.address}:${server.port}',
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    final providers = await repository.load('namespace-a', config);
    expect(providers, hasLength(65));
    expect(providers.last.id, 'provider-64');
    final official = await repository.loadBinding(
      'namespace-a',
      config,
      'provider-64',
    );
    expect(official.state, AgentProviderBindingState.available);
    expect(official.provider?.type, AgentProviderType.codex);
    final ignored = await repository.loadBinding(
      'namespace-a',
      config,
      'provider-65',
    );
    expect(ignored.state, AgentProviderBindingState.missing);
  });

  test('Provider Repository 区分已停用的会话绑定', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((request) async {
      await _writeJson(request, HttpStatus.ok, {
        'providers': [
          {..._providerJson(1), 'enabled': false},
        ],
      });
    });
    addTearDown(() => server.close(force: true));
    final repository = AgentProviderRepository(
      api: const GatewayApi(requestTimeout: Duration(seconds: 1)),
    );
    final config = AuthConfig(
      baseUrl: 'http://${server.address.address}:${server.port}',
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    final result = await repository.loadBinding('namespace-a', config, 'p1');

    expect(result.state, AgentProviderBindingState.disabled);
    expect(result.provider?.displayName, 'Provider 1');
  });

  test('模型目录使用内存与本地磁盘两级缓存，forceRefresh 才触发网络更新', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    SharedPreferences.setMockInitialValues({});
    var fetchCount = 0;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((request) async {
      if (request.method == 'GET' && request.uri.path == '/models') {
        fetchCount += 1;
        await _writeJson(request, HttpStatus.ok, {
          'providers': [
            {
              'id': 'codex-1',
              'provider': 'codex',
              'label': 'Codex',
              'capabilities': {
                'runtimeConfig': {
                  'model': true,
                  'reasoningEffort': true,
                  'serviceTier': true,
                  'permissionModes': ['ask'],
                },
              },
              'models': [
                {
                  'id': fetchCount == 1 ? 'gpt-5.6-sol' : 'gpt-5.7-nova',
                  'label': fetchCount == 1 ? 'GPT-5.6 Sol' : 'GPT-5.7 Nova',
                  'source': 'codex',
                  'supportedReasoningEfforts': ['high', 'max', 'ultra'],
                  'supportedServiceTiers': ['fast'],
                },
              ],
            },
          ],
        });
        return;
      }
    });
    addTearDown(() => server.close(force: true));

    final config = AuthConfig(
      baseUrl: 'http://${server.address.address}:${server.port}',
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    final storage = LocalStorageService();
    final repo1 = AgentProviderRepository(
      api: const GatewayApi(requestTimeout: Duration(seconds: 1)),
      storage: storage,
    );

    // 首次拉取并持久化。
    final first = await repo1.loadModelCatalog(config);
    expect(fetchCount, 1);
    expect(first.providers.single.models.single.id, 'gpt-5.6-sol');

    // 第二次同实例命中内存缓存。
    final second = await repo1.loadModelCatalog(config);
    expect(fetchCount, 1);
    expect(second.providers.single.models.single.id, 'gpt-5.6-sol');

    // 新仓库实例模拟重启：内存为空但仍命中磁盘缓存，不发网络请求。
    final repo2 = AgentProviderRepository(
      api: const GatewayApi(requestTimeout: Duration(seconds: 1)),
      storage: storage,
    );
    final fromDisk = await repo2.loadModelCatalog(config);
    expect(fetchCount, 1);
    expect(
      fromDisk.providers.single.models.single.supportedReasoningEfforts,
      contains('ultra'),
    );

    // forceRefresh 时重新请求网络并更新本地缓存。
    final refreshed = await repo2.loadModelCatalog(config, forceRefresh: true);
    expect(fetchCount, 2);
    expect(refreshed.providers.single.models.single.id, 'gpt-5.7-nova');
  });

  test('loadModelCatalog 支持 30 秒 TTL 过期自动刷新，且 invalidate 与写操作同步清理内存及磁盘缓存', () async {
    SharedPreferences.setMockInitialValues({});
    var fetchCount = 0;
    var putCalls = 0;
    var postCalls = 0;
    var deleteCalls = 0;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((request) async {
      if (request.method == 'GET' && request.uri.path == '/models') {
        fetchCount += 1;
        await _writeJson(request, HttpStatus.ok, {
          'providers': [
            {
              'id': 'codex-1',
              'provider': 'codex',
              'label': 'Codex',
              'capabilities': {
                'runtimeConfig': {
                  'model': true,
                  'reasoningEffort': true,
                  'serviceTier': true,
                  'permissionModes': ['ask'],
                },
              },
              'models': [
                {
                  'id': 'model-v$fetchCount',
                  'label': 'Model v$fetchCount',
                  'source': 'codex',
                },
              ],
            },
          ],
        });
        return;
      }
      if (request.method == 'POST' && request.uri.path == '/providers') {
        postCalls += 1;
        await _writeJson(request, HttpStatus.created, {
          'config': _providerJson(postCalls),
        });
        return;
      }
      if (request.method == 'PUT' && request.uri.path == '/providers/p1') {
        putCalls += 1;
        await _writeJson(request, HttpStatus.ok, {'config': _providerJson(putCalls + 1)});
        return;
      }
      if (request.method == 'POST' &&
          request.uri.path == '/providers/p1/refresh-models') {
        await _writeJson(request, HttpStatus.ok, {'config': _providerJson(9)});
        return;
      }
      if (request.method == 'DELETE' && request.uri.path == '/providers/p1') {
        deleteCalls += 1;
        await _writeJson(request, HttpStatus.ok, {'ok': true});
        return;
      }
      await _writeJson(request, HttpStatus.notFound, {'error': 'not_found'});
    });
    addTearDown(() => server.close(force: true));

    var now = DateTime.utc(2026, 9, 8, 12, 0, 0);
    final config = AuthConfig(
      baseUrl: 'http://${server.address.address}:${server.port}',
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
    final storage = LocalStorageService();
    final repo = AgentProviderRepository(
      api: const GatewayApi(requestTimeout: Duration(seconds: 1)),
      storage: storage,
      now: () => now,
    );

    // 首次拉取并记录 loadedAt。
    final first = await repo.loadModelCatalog(config);
    expect(fetchCount, 1);
    expect(first.providers.single.models.single.id, 'model-v1');
    expect(repo.peekModelCatalog(config, freshOnly: true), isNotNull);

    // 29 秒内命中 30s TTL 内存缓存。
    now = now.add(const Duration(seconds: 29));
    final withinTtl = await repo.loadModelCatalog(config);
    expect(fetchCount, 1);
    expect(withinTtl.providers.single.models.single.id, 'model-v1');

    // 达到 30 秒后内存与磁盘 TTL 均失效，自动刷新网络。
    now = now.add(const Duration(seconds: 2));
    expect(repo.peekModelCatalog(config, freshOnly: true), isNull);
    final afterTtl = await repo.loadModelCatalog(config);
    expect(fetchCount, 2);
    expect(afterTtl.providers.single.models.single.id, 'model-v2');

    // invalidate() 同步清理 _modelCatalogCache 与磁盘缓存，新实例也不命中旧磁盘缓存。
    repo.invalidate('ns-1', config);
    expect(repo.peekModelCatalog(config), isNull);
    final repoAfterInvalidate = AgentProviderRepository(
      api: const GatewayApi(requestTimeout: Duration(seconds: 1)),
      storage: storage,
      now: () => now,
    );
    final afterInvalidate = await repoAfterInvalidate.loadModelCatalog(config);
    expect(fetchCount, 3);
    expect(afterInvalidate.providers.single.models.single.id, 'model-v3');
    // 让 repo 也缓存 v3，后续逐项验证增删改/刷新模型都会清掉 modelCatalog 内存与磁盘缓存。
    final v3InRepo = await repo.loadModelCatalog(config);
    expect(v3InRepo.providers.single.models.single.id, 'model-v3');
    expect(fetchCount, 3);

    const draft = AgentProviderConfigDraft(
      type: AgentProviderType.openAiCompatible,
      displayName: 'Provider Next',
      providerName: 'provider_next',
      baseUrl: 'https://example.com/v1',
    );
    await repo.create('ns-1', config, draft);
    expect(postCalls, 1);
    expect(repo.peekModelCatalog(config), isNull);
    expect(await storage.loadCachedRuntimeModelCatalog(config), isNull);
    final afterCreate = await repo.loadModelCatalog(config);
    expect(fetchCount, 4);
    expect(afterCreate.providers.single.models.single.id, 'model-v4');

    await repo.update('ns-1', config, 'p1', draft);
    expect(putCalls, 1);
    expect(repo.peekModelCatalog(config), isNull);
    expect(await storage.loadCachedRuntimeModelCatalog(config), isNull);
    await repo.loadModelCatalog(config);
    expect(fetchCount, 5);

    await repo.refreshModels('ns-1', config, 'p1');
    expect(repo.peekModelCatalog(config), isNull);
    expect(await storage.loadCachedRuntimeModelCatalog(config), isNull);
    await repo.loadModelCatalog(config);
    expect(fetchCount, 6);

    await repo.delete('ns-1', config, 'p1');
    expect(deleteCalls, 1);
    expect(repo.peekModelCatalog(config), isNull);
    expect(await storage.loadCachedRuntimeModelCatalog(config), isNull);
    final finalCatalog = await repo.loadModelCatalog(config);
    expect(fetchCount, 7);
    expect(finalCatalog.providers.single.models.single.id, 'model-v7');
  });
}

Map<String, dynamic> _providerJson(int revision) {
  return {
    'id': 'p1',
    'type': 'openai-compatible',
    'sessionProvider': 'codex',
    'displayName': 'Provider $revision',
    'enabled': true,
    'baseUrl': 'https://example.com/v1',
    'hasApiKey': true,
    'models': ['model-a'],
    'modelsSource': 'manual',
    'providerName': 'provider_$revision',
    'updatedAt': '2026-09-08T00:00:0$revision.000Z',
    'order': 0,
  };
}

Future<void> _writeJson(
  HttpRequest request,
  int statusCode,
  Map<String, dynamic> body,
) async {
  request.response.statusCode = statusCode;
  request.response.headers.contentType = ContentType.json;
  request.response.write(jsonEncode(body));
  await request.response.close();
}
