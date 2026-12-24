import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/provider_capabilities.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/widgets/session_provider_selector.dart';

void main() {
  testWidgets('过期缓存不作为首帧就绪结果，确认后才可提交', (tester) async {
    var now = DateTime.utc(2026, 10, 7);
    final api = _RefreshingProviderGatewayApi();
    final repository = AgentProviderRepository(api: api, now: () => now);
    await repository.load('space-a', _config);
    now = now.add(const Duration(seconds: 31));
    var ready = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderSelector(
            namespaceId: 'space-a',
            config: _config,
            repository: repository,
            selectedProvider: 'codex',
            textOnly: true,
            selectedProviderConfigId: 'provider-a',
            onChanged: (_) {},
            onReadyChanged: (value) => ready = value,
          ),
        ),
      ),
    );
    expect(find.text('正在加载 Provider...'), findsOneWidget);
    expect(ready, isFalse);
    api.pending.complete(
      await _ProviderSelectorGatewayApi().fetchProviders(_config),
    );
    await tester.pumpAndSettle();
    expect(find.text('Provider A'), findsOneWidget);
    expect(ready, isTrue);
  });

  testWidgets('有效缓存中的失效ID仍不能自动切换Provider', (tester) async {
    final repository = AgentProviderRepository(
      api: _ProviderSelectorGatewayApi(),
    );
    await repository.load('space-a', _config);
    final selections = <SessionProviderSelection>[];
    var ready = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderSelector(
            namespaceId: 'space-a',
            config: _config,
            repository: repository,
            selectedProvider: 'codex',
            textOnly: true,
            selectedProviderConfigId: 'missing',
            onChanged: selections.add,
            onReadyChanged: (value) => ready = value,
          ),
        ),
      ),
    );
    expect(find.text('原 Provider 不可用，请重新选择'), findsOneWidget);
    await tester.pumpAndSettle();
    expect(selections, isEmpty);
    expect(ready, isFalse);
  });

  testWidgets('新鲜缓存首帧显示已选Provider，不闪加载占位', (tester) async {
    final repository = AgentProviderRepository(
      api: _ProviderSelectorGatewayApi(),
    );
    await repository.load('space-a', _config);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderSelector(
            namespaceId: 'space-a',
            config: _config,
            repository: repository,
            selectedProvider: 'codex',
            textOnly: true,
            selectedProviderConfigId: 'provider-a',
            onChanged: (_) {},
            onReadyChanged: (_) {},
          ),
        ),
      ),
    );
    expect(find.text('Provider A'), findsOneWidget);
    expect(find.text('正在加载 Provider...'), findsNothing);
    await tester.pumpAndSettle();
  });

  testWidgets('首次选择的父级回填只装载一次且不重复回调', (tester) async {
    final repository = _CountingProviderRepository();
    String? selectedId;
    var selections = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: StatefulBuilder(
          builder: (context, setState) => Scaffold(
            body: SessionProviderSelector(
              namespaceId: 'space-a',
              config: _config,
              repository: repository,
              selectedProvider: 'codex',
              selectedProviderConfigId: selectedId,
              onChanged: (value) {
                selections++;
                setState(() => selectedId = value.providerConfigId);
              },
              onReadyChanged: (_) {},
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(repository.loads, 1);
    expect(selections, 1);
    expect(selectedId, 'provider-a');
  });

  testWidgets('Provider加载占位预留副标题高度，返回结果不改变行高', (tester) async {
    final repository = _DelayedProviderRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderSelector(
            namespaceId: 'space-a',
            config: _config,
            repository: repository,
            selectedProvider: 'codex',
            selectedProviderConfigId: 'provider-a',
            onChanged: (_) {},
            onReadyChanged: (_) {},
          ),
        ),
      ),
    );
    final loadingContainer = find
        .ancestor(
          of: find.text('正在加载 Provider...'),
          matching: find.byType(Container),
        )
        .first;
    final loadingHeight = tester.getSize(loadingContainer).height;
    repository.requests['space-a']!.complete([_fixedProvider('provider-a')]);
    await tester.pumpAndSettle();
    final selectedContainer = find
        .ancestor(of: find.text('provider-a'), matching: find.byType(Container))
        .first;
    expect(tester.getSize(selectedContainer).height, loadingHeight);
  });

  for (final staleFails in [false, true]) {
    testWidgets('切换空间后丢弃迟到的 Provider ${staleFails ? '错误' : '默认型号'}', (
      tester,
    ) async {
      final repository = _DelayedProviderRepository();
      final selections = <SessionProviderSelection>[];
      final ready = <bool>[];
      Widget buildSelector(String namespace) => MaterialApp(
        home: Scaffold(
          body: SessionProviderSelector(
            key: const ValueKey('isolated-selector'),
            namespaceId: namespace,
            config: _config,
            repository: repository,
            selectedProvider: 'codex',
            onChanged: selections.add,
            onReadyChanged: ready.add,
          ),
        ),
      );
      await tester.pumpWidget(buildSelector('old-space'));
      await tester.pump();
      await tester.pumpWidget(buildSelector('new-space'));
      repository.requests['new-space']!.complete([_fixedProvider('new')]);
      await tester.pumpAndSettle();
      expect(selections.single.defaultModel, 'new-default');
      if (staleFails) {
        repository.requests['old-space']!.completeError(
          Exception('old failure'),
        );
      } else {
        repository.requests['old-space']!.complete([_fixedProvider('old')]);
      }
      await tester.pumpAndSettle();
      expect(selections, hasLength(1));
      expect(selections.single.providerConfigId, 'new');
      expect(ready.last, isTrue);
      expect(find.text('Provider 加载失败'), findsNothing);
      expect(find.text('new'), findsOneWidget);
    });
  }
  testWidgets('日常助手保留明确兼容配置并过滤不支持的 Provider', (tester) async {
    SessionProviderSelection? selection;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderSelector(
            namespaceId: 'space-a',
            config: _config,
            repository: AgentProviderRepository(
              api: _ProviderSelectorGatewayApi(devOnlyProviderIds: {'provider-b'}),
            ),
            selectedProvider: 'codex',
            selectedProviderConfigId: 'provider-a',
            sessionType: 'assistant',
            onChanged: (value) => selection = value,
            onReadyChanged: (_) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(selection?.providerConfigId, 'provider-a');
    await tester.tap(find.byKey(const ValueKey('session-provider-selector')));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('session-provider-option-provider-a')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('session-provider-option-provider-b')),
      findsNothing,
    );
  });
  testWidgets('切换至日常助手时，当前选择不支持则自动回落至首个支持日常助手的 Provider', (tester) async {
    final selections = <SessionProviderSelection>[];
    final readyStates = <bool>[];
    final repository = AgentProviderRepository(
      api: _ProviderSelectorGatewayApi(
        devOnlyProviderIds: {'provider-b'},
        includeAntigravity: true,
      ),
    );
    var sessionType = 'development';
    late StateSetter setHostState;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) {
              setHostState = setState;
              return SessionProviderSelector(
                namespaceId: 'space-a',
                config: _config,
                repository: repository,
                selectedProvider: 'pi-agent',
                selectedProviderConfigId: 'provider-b',
                sessionType: sessionType,
                onChanged: selections.add,
                onReadyChanged: readyStates.add,
              );
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(selections.last.providerConfigId, 'provider-b');
    expect(readyStates.last, isTrue);

    setHostState(() => sessionType = 'assistant');
    await tester.pumpAndSettle();

    expect(selections.last.providerConfigId, 'provider-a');
    expect(readyStates.last, isTrue);
  });
  testWidgets('显式失效配置不自动切换，重新选择后才能提交', (tester) async {
    SessionProviderSelection? selection;
    var ready = true;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderSelector(
            namespaceId: 'space-a',
            config: _config,
            repository: AgentProviderRepository(
              api: _ProviderSelectorGatewayApi(),
            ),
            selectedProvider: 'codex',
            selectedProviderConfigId: 'deleted-provider',
            onChanged: (value) => selection = value,
            onReadyChanged: (value) => ready = value,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(ready, isFalse);
    expect(selection, isNull);
    expect(find.text('原 Provider 不可用，请重新选择'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('session-provider-selector')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const ValueKey('session-provider-option-provider-a')),
    );
    await tester.pumpAndSettle();
    expect(ready, isTrue);
    expect(selection?.providerConfigId, 'provider-a');
  });
  testWidgets('新建会话按具体 Provider 配置选择且隐藏禁用项', (tester) async {
    final api = _ProviderSelectorGatewayApi();
    SessionProviderSelection? selection;
    var ready = false;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderSelector(
            namespaceId: 'space-a',
            config: _config,
            repository: AgentProviderRepository(api: api),
            selectedProvider: 'codex',
            selectedProviderConfigId: 'provider-a',
            onChanged: (value) => selection = value,
            onReadyChanged: (value) => ready = value,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(ready, isTrue);
    expect(selection?.providerConfigId, 'provider-a');
    expect(find.text('Provider A'), findsOneWidget);
    expect(selection?.defaultModel, 'provider-a-default');

    await tester.tap(find.byKey(const ValueKey('session-provider-selector')));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('session-provider-option-provider-disabled')),
      findsNothing,
    );
    expect(
      find.byKey(const ValueKey('session-provider-option-provider-b')),
      findsOneWidget,
    );

    await tester.tap(
      find.byKey(const ValueKey('session-provider-option-provider-b')),
    );
    await tester.pumpAndSettle();
    expect(selection?.providerConfigId, 'provider-b');
    expect(selection?.provider, 'pi-agent');
    expect(selection?.defaultModel, 'provider-b-default');
    expect(selection?.capabilities.actions.canContinue, isTrue);
    expect(selection?.capabilities.actions.canInterrupt, isTrue);
    expect(find.text('Provider B'), findsOneWidget);
  });

  testWidgets('重新发起会话时选择器同步外部回填的 Provider 配置', (tester) async {
    final repository = AgentProviderRepository(
      api: _ProviderSelectorGatewayApi(),
    );
    SessionProviderSelection? selection;

    Widget buildSelector(String provider, String providerConfigId) {
      return MaterialApp(
        home: Scaffold(
          body: SessionProviderSelector(
            key: const ValueKey('provider-selector'),
            namespaceId: 'space-a',
            config: _config,
            repository: repository,
            selectedProvider: provider,
            selectedProviderConfigId: providerConfigId,
            onChanged: (value) => selection = value,
            onReadyChanged: (_) {},
          ),
        ),
      );
    }

    await tester.pumpWidget(buildSelector('codex', 'provider-a'));
    await tester.pumpAndSettle();
    expect(find.text('Provider A'), findsOneWidget);

    await tester.pumpWidget(buildSelector('pi-agent', 'provider-b'));
    await tester.pumpAndSettle();

    expect(selection?.providerConfigId, 'provider-b');
    expect(selection?.provider, 'pi-agent');
    expect(find.text('Provider B'), findsOneWidget);
  });

  testWidgets('Provider 统一接口不存在时选择器保持未就绪', (tester) async {
    var ready = true;
    SessionProviderSelection? selection;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderSelector(
            namespaceId: 'space-a',
            config: _config,
            repository: AgentProviderRepository(
              api: _ProviderSelectorGatewayApi(notFound: true),
            ),
            selectedProvider: 'codex',
            onChanged: (value) => selection = value,
            onReadyChanged: (value) => ready = value,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(ready, isFalse);
    expect(selection, isNull);
    expect(find.text('Provider 加载失败'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('legacy-session-provider-selector')),
      findsNothing,
    );
  });
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

class _CountingProviderRepository extends AgentProviderRepository {
  _CountingProviderRepository() : super(api: _ProviderSelectorGatewayApi());
  int loads = 0;
  @override
  Future<List<AgentProviderConfigModel>> load(
    String namespaceId,
    AuthConfig config, {
    bool forceRefresh = false,
  }) {
    loads++;
    return super.load(namespaceId, config, forceRefresh: forceRefresh);
  }
}

class _RefreshingProviderGatewayApi extends _ProviderSelectorGatewayApi {
  final pending = Completer<List<AgentProviderConfigModel>>();
  bool _loadedOnce = false;
  @override
  Future<List<AgentProviderConfigModel>> fetchProviders(AuthConfig config) {
    if (_loadedOnce) return pending.future;
    _loadedOnce = true;
    return super.fetchProviders(config);
  }
}

class _ProviderSelectorGatewayApi extends GatewayApi {
  _ProviderSelectorGatewayApi({
    this.notFound = false,
    this.devOnlyProviderIds = const {},
    this.includeAntigravity = false,
  });

  final bool notFound;
  final Set<String> devOnlyProviderIds;
  final bool includeAntigravity;

  @override
  Future<List<AgentProviderConfigModel>> fetchProviders(
    AuthConfig config,
  ) async {
    if (notFound) {
      throw const GatewayApiException(
        message: 'not found',
        statusCode: 404,
        code: 'not_found',
      );
    }
    return [
      _provider(
        id: 'provider-a',
        type: AgentProviderType.openAiCompatible,
        name: 'Provider A',
      ),
      _provider(
        id: 'provider-b',
        type: AgentProviderType.piAgent,
        name: 'Provider B',
      ),
      if (includeAntigravity)
        _provider(
          id: 'provider-agy',
          type: AgentProviderType.antigravity,
          name: 'Antigravity',
        ),
      _provider(
        id: 'provider-disabled',
        type: AgentProviderType.claudeCode,
        name: 'Disabled',
        enabled: false,
      ),
    ];
  }

  AgentProviderConfigModel _provider({
    required String id,
    required AgentProviderType type,
    required String name,
    bool enabled = true,
  }) {
    final fallbackCapabilities = ProviderCapabilitiesModel.fallback(
      providerType: type.wireValue,
      sessionProvider: type.sessionProvider,
    );
    final capabilities = devOnlyProviderIds.contains(id)
        ? ProviderCapabilitiesModel(
            sessionTypes: const ['development'],
            actions: fallbackCapabilities.actions,
            runtimeConfig: fallbackCapabilities.runtimeConfig,
            features: fallbackCapabilities.features,
          )
        : fallbackCapabilities;
    return AgentProviderConfigModel(
      id: id,
      type: type,
      sessionProvider: type.sessionProvider,
      displayName: name,
      enabled: enabled,
      requiresApiKey: type != AgentProviderType.deepSeekHarness,
      hasApiKey: true,
      models: ['model-a', '$id-default'],
      defaultModel: '$id-default',
      modelsSource: 'manual',
      order: 0,
      capabilities: capabilities,
    );
  }
}

class _DelayedProviderRepository extends AgentProviderRepository {
  final requests = <String, Completer<List<AgentProviderConfigModel>>>{};
  @override
  Future<List<AgentProviderConfigModel>> load(
    String namespaceId,
    AuthConfig config, {
    bool forceRefresh = false,
  }) => requests
      .putIfAbsent(namespaceId, Completer<List<AgentProviderConfigModel>>.new)
      .future;
}

AgentProviderConfigModel _fixedProvider(String id) => AgentProviderConfigModel(
  id: id,
  type: AgentProviderType.openAiCompatible,
  sessionProvider: 'codex',
  displayName: id,
  enabled: true,
  requiresApiKey: true,
  hasApiKey: true,
  models: ['$id-default'],
  defaultModel: '$id-default',
  modelsSource: 'manual',
  order: 0,
  capabilities: ProviderCapabilitiesModel.fallback(
    providerType: 'openai-compatible',
    sessionProvider: 'codex',
  ),
);
