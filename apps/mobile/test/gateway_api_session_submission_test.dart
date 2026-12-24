import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/session_type.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_resolver.dart';

void main() {
  test('提交启动超时独立配置且普通读取仍保持原边界', () {
    const defaults = GatewayApi();
    expect(defaults.requestTimeout, const Duration(seconds: 12));
    expect(defaults.sessionStartupTimeout, const Duration(seconds: 75));
    const overridden = GatewayApi(
      requestTimeout: Duration(milliseconds: 20),
      sessionStartupTimeout: Duration(seconds: 2),
    );
    expect(overridden.requestTimeout, const Duration(milliseconds: 20));
    expect(overridden.sessionStartupTimeout, const Duration(seconds: 2));
    const inherited = GatewayApi(requestTimeout: Duration(milliseconds: 20));
    expect(inherited.sessionStartupTimeout, inherited.requestTimeout);
  });

  test('新建续问分叉使用启动窗口而普通详情读取仍及时超时', () async {
    final paths = <String>[];
    final server = await _startServer((request) async {
      paths.add(request.uri.path);
      await Future<void>.delayed(const Duration(milliseconds: 80));
      final isCreate = request.uri.path == '/sessions';
      final isFork = request.uri.path.endsWith('/fork');
      await _writeJson(
        request,
        isCreate || isFork ? HttpStatus.created : HttpStatus.ok,
        {'session': _sessionJson(status: 'running')},
      );
    });
    addTearDown(() => server.close(force: true));
    const api = GatewayApi(
      requestTimeout: Duration(milliseconds: 20),
      sessionStartupTimeout: Duration(seconds: 2),
    );
    final config = AuthConfig(
      baseUrl: _baseUrl(server),
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    expect(
      (await api.createSession(
        config,
        sessionType: SessionType.development,
        workspacePath: '/tmp',
        prompt: '新任务',
      )).status,
      'running',
    );
    expect(
      (await api.continueSession(
        config,
        sessionId: 'session-1',
        prompt: '继续',
      )).status,
      'running',
    );
    expect(
      (await api.forkSession(config, sessionId: 'session-1')).status,
      'running',
    );
    await expectLater(api.fetchSession(config, 'session-1'), throwsException);
    await Future<void>.delayed(const Duration(milliseconds: 100));
    expect(paths, [
      '/sessions',
      '/sessions/session-1/turns',
      '/sessions/session-1/fork',
      '/sessions/session-1',
    ]);
  });

  test('默认续问启动窗口不会在普通读取的 12 秒边界提前失败', () async {
    var requests = 0;
    final server = await _startServer((request) async {
      requests += 1;
      await Future<void>.delayed(const Duration(milliseconds: 12200));
      await _writeJson(request, HttpStatus.ok, {
        'session': _sessionJson(status: 'running'),
      });
    });
    addTearDown(() => server.close(force: true));
    final config = AuthConfig(
      baseUrl: _baseUrl(server),
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    final session = await const GatewayApi().continueSession(
      config,
      sessionId: 'session-1',
      prompt: '恢复较长线程后继续',
    );

    expect(session.status, 'running');
    expect(requests, 1);
  });

  test('会话创建继续分叉和运行配置请求携带速度与权限快照', () async {
    final requests = <Map<String, dynamic>>[];
    final server = await _startServer((request) async {
      final body = jsonDecode(await utf8.decoder.bind(request).join());
      requests.add({
        'method': request.method,
        'path': request.uri.path,
        'body': body,
      });
      final isCreate = request.uri.path == '/sessions';
      final isFork = request.uri.path.endsWith('/fork');
      await _writeJson(
        request,
        isCreate || isFork ? HttpStatus.created : HttpStatus.ok,
        {'session': _sessionJson(status: 'running')},
      );
    });
    addTearDown(() => server.close(force: true));
    final api = GatewayApi(requestTimeout: const Duration(seconds: 1));
    final config = AuthConfig(
      baseUrl: _baseUrl(server),
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    await api.createSession(
      config,
      sessionType: SessionType.development,
      workspacePath: '/tmp',
      prompt: '新建任务',
      provider: 'deepseek-harness',
      providerConfigId: 'provider-a',
      agentPreset: 'cordis',
      model: 'gpt-5.6-sol',
      reasoningEffort: 'high',
      serviceTier: 'fast',
      permissionMode: 'auto',
    );
    await api.continueSession(
      config,
      sessionId: 'session-1',
      prompt: '继续执行',
      model: 'gpt-5.6-sol',
      reasoningEffort: 'high',
      serviceTier: 'fast',
      permissionMode: 'auto',
    );
    await api.forkSession(
      config,
      sessionId: 'session-1',
      model: 'gpt-5.6-sol',
      reasoningEffort: 'high',
      serviceTier: null,
      permissionMode: 'full',
    );
    await api.updateSessionRuntimeConfig(
      config,
      sessionId: 'session-1',
      model: 'gpt-5.6-sol',
      reasoningEffort: 'high',
      serviceTier: null,
      permissionMode: 'ask',
    );
    await api.forkSession(
      config,
      sessionId: 'session-1',
      clearReasoningEffort: true,
    );
    await api.forkSession(config, sessionId: 'session-1');
    await api.updateSessionRuntimeConfig(
      config,
      sessionId: 'session-1',
      reasoningEffort: 'NativeDeep',
    );
    await api.updateSessionRuntimeConfig(config, sessionId: 'session-1');

    expect(requests, hasLength(8));
    expect((requests[0]['body'] as Map)['serviceTier'], 'fast');
    expect((requests[1]['body'] as Map)['serviceTier'], 'fast');
    expect(requests[2]['body'] as Map, containsPair('serviceTier', null));
    expect(requests[3]['body'] as Map, containsPair('serviceTier', null));
    expect((requests[0]['body'] as Map)['permissionMode'], 'auto');
    expect((requests[0]['body'] as Map)['provider'], 'deepseek-harness');
    expect((requests[0]['body'] as Map)['providerConfigId'], 'provider-a');
    expect((requests[0]['body'] as Map)['agentPreset'], 'cordis');
    expect((requests[0]['body'] as Map)['sessionType'], 'development');
    expect((requests[1]['body'] as Map)['permissionMode'], 'auto');
    expect(
      requests[1]['body'] as Map,
      isNot(contains('providerConfigId')),
      reason: '继续会话必须沿用 Gateway 已持久化的 Provider 绑定',
    );
    expect((requests[2]['body'] as Map)['permissionMode'], 'full');
    expect((requests[3]['body'] as Map)['permissionMode'], 'ask');
    expect(requests[4]['body'] as Map, containsPair('reasoningEffort', null));
    expect(requests[5]['body'] as Map, isNot(contains('reasoningEffort')));
    expect(
      requests[6]['body'] as Map,
      containsPair('reasoningEffort', 'NativeDeep'),
    );
    expect(requests[7]['body'] as Map, containsPair('reasoningEffort', null));
  });

  test('读取指定 Provider 的 Agent Preset 目录', () async {
    String? requestPath;
    final server = await _startServer((request) async {
      requestPath = request.uri.path;
      await _writeJson(request, HttpStatus.ok, {
        'presets': [
          {
            'id': 'cordis',
            'name': '创造模式',
            'description': '创建自定义 Agent',
            'isDefault': true,
          },
        ],
      });
    });
    addTearDown(() => server.close(force: true));
    final api = GatewayApi(requestTimeout: const Duration(seconds: 1));
    final config = AuthConfig(
      baseUrl: _baseUrl(server),
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    final catalog = await api.fetchAgentPresets(config, 'provider/dsh');

    expect(requestPath, '/providers/provider%2Fdsh/agent-presets');
    expect(catalog.presets.single.id, 'cordis');
    expect(catalog.presets.single.isDefault, isTrue);
  });

  test('新建会话未选择模型时不发送空模型字段', () async {
    Map<String, dynamic>? requestBody;
    final server = await _startServer((request) async {
      requestBody = (jsonDecode(await utf8.decoder.bind(request).join()) as Map)
          .cast<String, dynamic>();
      await _writeJson(request, HttpStatus.created, {
        'session': _sessionJson(status: 'running'),
      });
    });
    addTearDown(() => server.close(force: true));
    final api = GatewayApi(requestTimeout: const Duration(seconds: 1));
    final config = AuthConfig(
      baseUrl: _baseUrl(server),
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    await api.createSession(
      config,
      sessionType: SessionType.development,
      workspacePath: '/tmp',
      prompt: '使用 Provider 默认模型',
      provider: 'deepseek-harness',
      model: '   ',
    );

    expect(requestBody, isNot(contains('model')));
  });

  test('日常助手保留 Codex 配置 ID 且不发送工作区和权限', () async {
    Map<String, dynamic>? requestBody;
    final server = await _startServer((request) async {
      requestBody = (jsonDecode(await utf8.decoder.bind(request).join()) as Map)
          .cast<String, dynamic>();
      await _writeJson(request, HttpStatus.created, {
        'session': {
          ..._sessionJson(status: 'running'),
          'sessionType': 'assistant',
          'workspacePath': '',
        },
      });
    });
    addTearDown(() => server.close(force: true));
    final api = GatewayApi(requestTimeout: const Duration(seconds: 1));
    final config = AuthConfig(
      baseUrl: _baseUrl(server),
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    final session = await api.createSession(
      config,
      sessionType: SessionType.assistant,
      workspacePath: '/data/private-project',
      prompt: '查一下今天的新闻',
      provider: 'codex',
      providerConfigId: 'provider-compatible',
      permissionMode: 'full',
    );

    expect(session.isAssistant, isTrue);
    expect(requestBody, containsPair('sessionType', 'assistant'));
    expect(requestBody, containsPair('provider', 'codex'));
    expect(requestBody, isNot(contains('workspacePath')));
    expect(requestBody, isNot(contains('permissionMode')));
    expect(requestBody, isNot(contains('reasoningEffort')));
    expect(
      requestBody,
      containsPair('providerConfigId', 'provider-compatible'),
    );
  });

  test('日常助手会话透传用户选中的非 Codex provider（如 antigravity）', () async {
    late Map<String, dynamic> requestBody;
    final server = await _startServer((request) async {
      expect(request.method, 'POST');
      expect(request.uri.path, '/sessions');
      requestBody = jsonDecode(await utf8.decoder.bind(request).join())
          as Map<String, dynamic>;
      await _writeJson(request, HttpStatus.created, {
        'session': {
          'id': 'assistant-agy-session',
          'title': 'Gemini 4 日常对话',
          'provider': 'antigravity',
          'providerConfigId': 'provider-antigravity',
          'model': 'gemini-2.5-pro',
          'sessionType': 'assistant',
          'workspacePath': '',
          'permissionMode': 'auto',
          'status': 'running',
        },
      });
    });
    addTearDown(() => server.close(force: true));
    final api = GatewayApi(requestTimeout: const Duration(seconds: 1));
    final config = AuthConfig(
      baseUrl: _baseUrl(server),
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    final session = await api.createSession(
      config,
      sessionType: SessionType.assistant,
      workspacePath: '/data/private-project',
      prompt: '帮我整理今天的待办',
      provider: 'antigravity',
      providerConfigId: 'provider-antigravity',
      model: 'gemini-2.5-pro',
      permissionMode: 'full',
    );

    expect(session.isAssistant, isTrue);
    expect(session.provider, 'antigravity');
    expect(requestBody, containsPair('sessionType', 'assistant'));
    expect(requestBody, containsPair('provider', 'antigravity'));
    expect(
      requestBody,
      containsPair('providerConfigId', 'provider-antigravity'),
    );
    expect(requestBody, containsPair('model', 'gemini-2.5-pro'));
    expect(requestBody, isNot(contains('workspacePath')));
    expect(requestBody, isNot(contains('permissionMode')));
  });

  test('协议能力探测失败或字段缺失时按不支持处理', () async {
    var requestCount = 0;
    final server = await _startServer((request) async {
      requestCount += 1;
      if (requestCount == 1) {
        await _writeJson(request, HttpStatus.ok, {
          'capabilities': {
            'assistantSessions': {
              'supported': true,
              'reason': null,
              'codexVersion': '0.147.0',
            },
          },
        });
        return;
      }
      await _writeJson(request, HttpStatus.notFound, {'error': 'not_found'});
    });
    addTearDown(() => server.close(force: true));
    final api = GatewayApi(requestTimeout: const Duration(seconds: 1));
    final config = AuthConfig(
      baseUrl: _baseUrl(server),
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    expect(
      (await api.fetchProtocolCapabilities(config)).assistantSessions.supported,
      isTrue,
    );
    expect(
      (await api.fetchProtocolCapabilities(config)).assistantSessions.supported,
      isFalse,
    );
  });

  test('创建会话超时后不会把同一 mutation 自动重试到主地址', () async {
    var lanRequests = 0;
    var primaryRequests = 0;
    final lanServer = await _startServer((request) async {
      lanRequests += 1;
      await Future<void>.delayed(const Duration(milliseconds: 80));
      await _writeJson(request, HttpStatus.created, {
        'session': _sessionJson(status: 'starting'),
      });
    });
    final primaryServer = await _startServer((request) async {
      primaryRequests += 1;
      await _writeJson(request, HttpStatus.created, {
        'session': _sessionJson(status: 'starting'),
      });
    });
    addTearDown(() => lanServer.close(force: true));
    addTearDown(() => primaryServer.close(force: true));

    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async =>
          GatewayProbeResult(baseUrl: baseUrl, reachable: true),
    );
    final api = GatewayApi(
      resolver: resolver,
      requestTimeout: const Duration(milliseconds: 20),
    );
    final config = AuthConfig(
      baseUrl: _baseUrl(primaryServer),
      lanBaseUrl: _baseUrl(lanServer),
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.autoLan,
    );

    await expectLater(
      api.createSession(
        config,
        sessionType: SessionType.development,
        workspacePath: '/tmp',
        prompt: '新建任务',
      ),
      throwsException,
    );
    await Future<void>.delayed(const Duration(milliseconds: 100));

    expect(lanRequests, 1);
    expect(primaryRequests, 0);
  });

  test('继续会话超时后不会把同一 mutation 自动重试到主地址', () async {
    var lanRequests = 0;
    var primaryRequests = 0;
    final lanServer = await _startServer((request) async {
      lanRequests += 1;
      await Future<void>.delayed(const Duration(milliseconds: 80));
      await _writeJson(request, HttpStatus.ok, {
        'session': _sessionJson(status: 'running'),
      });
    });
    final primaryServer = await _startServer((request) async {
      primaryRequests += 1;
      await _writeJson(request, HttpStatus.ok, {
        'session': _sessionJson(status: 'running'),
      });
    });
    addTearDown(() => lanServer.close(force: true));
    addTearDown(() => primaryServer.close(force: true));

    final resolver = GatewayConnectionResolver(
      probe: (baseUrl, timeout) async =>
          GatewayProbeResult(baseUrl: baseUrl, reachable: true),
    );
    final api = GatewayApi(
      resolver: resolver,
      requestTimeout: const Duration(milliseconds: 20),
    );
    final config = AuthConfig(
      baseUrl: _baseUrl(primaryServer),
      lanBaseUrl: _baseUrl(lanServer),
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.autoLan,
    );

    await expectLater(
      api.continueSession(config, sessionId: 'session-1', prompt: '继续执行'),
      throwsException,
    );
    await Future<void>.delayed(const Duration(milliseconds: 100));

    expect(lanRequests, 1);
    expect(primaryRequests, 0);
  });

  test('继续会话保留 session_busy 的错误码和权威 session', () async {
    final server = await _startServer((request) async {
      await _writeJson(request, HttpStatus.conflict, {
        'error': 'session_busy',
        'message': '当前会话已有任务在执行，请等待本轮完成后再继续追问',
        'sessionId': 'session-1',
        'busyReason': 'active_session',
        'session': _sessionJson(status: 'starting'),
      });
    });
    addTearDown(() => server.close(force: true));
    final api = GatewayApi(requestTimeout: const Duration(seconds: 1));
    final config = AuthConfig(
      baseUrl: _baseUrl(server),
      username: 'tester',
      token: 'token',
      connectionMode: GatewayConnectionMode.primaryOnly,
    );

    Object? captured;
    try {
      await api.continueSession(config, sessionId: 'session-1', prompt: '继续执行');
    } catch (error) {
      captured = error;
    }

    expect(captured, isA<GatewayApiException>());
    final error = captured! as GatewayApiException;
    expect(error.statusCode, HttpStatus.conflict);
    expect(error.code, 'session_busy');
    expect(error.busyReason, 'active_session');
    expect(error.session?.status, 'starting');
  });
}

Future<HttpServer> _startServer(
  Future<void> Function(HttpRequest request) handler,
) async {
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  server.listen((request) async {
    await handler(request);
  });
  return server;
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

String _baseUrl(HttpServer server) =>
    'http://${server.address.address}:${server.port}';

Map<String, dynamic> _sessionJson({required String status}) {
  return {
    'id': 'session-1',
    'provider': 'codex',
    'title': '测试会话',
    'workspacePath': '/tmp',
    'status': status,
    'command': 'codex app-server',
    'args': ['thread/start', 'turn/start'],
    'prompt': '测试',
    'createdAt': '2026-07-30T01:00:00.000Z',
    'lastUpdatedAt': '2026-07-30T01:00:01.000Z',
    'canResume': true,
    'resumeStatus': 'resumable',
  };
}
