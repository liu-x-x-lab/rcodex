import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/provider_capabilities.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/models/runtime_settings.dart';
import 'package:remote_vibecoding_mobile/screens/agent_provider_list_screen.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  testWidgets('Provider 列表卡片展示 AGY 当前账号/套餐摘要及 CLI 运行时升级提示', (tester) async {
    final api = _FakePresetGatewayApi();
    await _pumpList(tester, api);

    expect(
      find.byKey(const ValueKey('provider-card-agy-summary-agy-1')),
      findsOneWidget,
    );
    expect(find.text('当前账号: 个人主号 · Google AI Pro · 2/2 已登录'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('provider-card-runtime-summary-agy-1')),
      findsOneWidget,
    );
    expect(find.text('CLI v1.5.20 · 可升级至 v1.6.1'), findsOneWidget);
  });

  testWidgets('推荐厂商预设支持全页目录与填 Key 一键多运行时接入', (tester) async {
    final api = _FakePresetGatewayApi();
    await _pumpList(tester, api);

    expect(find.text('DeepSeek 官方'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('add-agent-provider-button')));
    await tester.pumpAndSettle();
    expect(find.text('添加模型服务'), findsOneWidget);
    expect(find.text('DeepSeek 官方'), findsOneWidget);
    final quickBtn = find.byKey(
      const ValueKey('preset-quick-enable-deepseek-official'),
    );
    await tester.scrollUntilVisible(
      quickBtn,
      240,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(quickBtn);
    await tester.pumpAndSettle();

    await tester.enterText(
      find.byKey(const Key('preset-quick-apikey-field')),
      'sk-ds-test-key',
    );
    await tester.pump();
    await tester.tap(find.byKey(const Key('preset-quick-runtime-claude-code')));
    await tester.pump();

    final submitBtn = find.byKey(const Key('preset-quick-submit-btn'));
    await tester.ensureVisible(submitBtn);
    await tester.tap(submitBtn);
    await tester.pumpAndSettle();

    expect(api.createdDrafts.length, 2);
    expect(api.createdDrafts[0].type, AgentProviderType.openAiCompatible);
    expect(api.createdDrafts[0].displayName, 'DeepSeek 官方 · Codex');
    expect(api.createdDrafts[0].baseUrl, 'https://api.deepseek.com/v1');
    expect(api.createdDrafts[1].type, AgentProviderType.claudeCode);
    expect(api.createdDrafts[1].displayName, 'DeepSeek 官方 · Claude Code');
    expect(api.createdDrafts[1].baseUrl, 'https://api.deepseek.com/anthropic');
    expect(api.refreshedProviderIds, [api.createdIds.first]);
    await tester.pump(const Duration(seconds: 3));
  });
}

Future<void> _pumpList(WidgetTester tester, GatewayApi api) async {
  await tester.binding.setSurfaceSize(const Size(900, 1000));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(
    MaterialApp(
      home: AgentProviderListScreen(
        namespaceId: 'ns-1',
        config: _config,
        gatewayApi: api,
        repository: AgentProviderRepository(api: api),
        loadRuntimes: (_) async => const [
          ManagedRuntimeStatusModel(
            id: 'antigravity',
            label: 'Antigravity CLI',
            installed: true,
            source: 'managed',
            version: '1.5.20',
            latestVersion: '1.6.1',
            displayCommand: 'antigravity',
          ),
        ],
      ),
    ),
  );
  await tester.pumpAndSettle();
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

class _FakePresetGatewayApi extends GatewayApi {
  final List<AgentProviderConfigDraft> createdDrafts = [];
  final List<String> createdIds = [];
  final List<String> refreshedProviderIds = [];
  final List<AgentProviderConfigModel> _providers = [
    AgentProviderConfigModel(
      id: 'agy-1',
      type: AgentProviderType.antigravity,
      sessionProvider: 'antigravity',
      displayName: 'Antigravity',
      enabled: true,
      requiresApiKey: false,
      hasApiKey: false,
      models: const [],
      modelsSource: 'manual',
      order: 0,
      capabilities: ProviderCapabilitiesModel.fallback(
        providerType: 'antigravity',
      ),
    ),
  ];

  @override
  Future<List<AgentProviderConfigModel>> fetchProviders(
    AuthConfig config,
  ) async {
    return List.unmodifiable(_providers);
  }

  @override
  Future<Map<String, dynamic>> fetchAntigravityAccount(
    AuthConfig config,
    String providerId, {
    bool forceRefresh = false,
  }) async {
    return {
      'installed': true,
      'loggedIn': true,
      'tierName': 'Google AI Pro',
      'activeAccountId': 'acc-1',
      'accounts': [
        {
          'id': 'acc-1',
          'label': '个人主号',
          'tierName': 'Google AI Pro',
          'isDefault': true,
          'loggedIn': true,
          'hasCredentials': true,
        },
        {
          'id': 'acc-2',
          'label': '工作号',
          'isDefault': false,
          'hasCredentials': true,
        },
      ],
    };
  }

  @override
  Future<AgentProviderConfigModel> createProvider(
    AuthConfig config,
    AgentProviderConfigDraft draft,
  ) async {
    createdDrafts.add(draft);
    final id = 'created-${createdDrafts.length}';
    createdIds.add(id);
    final model = AgentProviderConfigModel(
      id: id,
      type: draft.type,
      sessionProvider: draft.type.sessionProvider,
      displayName: draft.displayName,
      enabled: draft.enabled,
      baseUrl: draft.baseUrl,
      providerName: draft.providerName,
      requiresApiKey: true,
      hasApiKey: true,
      models: const [],
      modelsSource: 'manual',
      order: _providers.length,
    );
    _providers.add(model);
    return model;
  }

  @override
  Future<AgentProviderConfigModel> refreshProviderModels(
    AuthConfig config,
    String providerId,
  ) async {
    refreshedProviderIds.add(providerId);
    final idx = _providers.indexWhere((p) => p.id == providerId);
    final existing = _providers[idx];
    final updated = AgentProviderConfigModel(
      id: existing.id,
      type: existing.type,
      sessionProvider: existing.sessionProvider,
      displayName: existing.displayName,
      enabled: existing.enabled,
      baseUrl: existing.baseUrl,
      providerName: existing.providerName,
      requiresApiKey: existing.requiresApiKey,
      hasApiKey: existing.hasApiKey,
      models: const ['deepseek-chat', 'deepseek-reasoner'],
      modelsSource: 'remote',
      order: existing.order,
    );
    _providers[idx] = updated;
    return updated;
  }

  @override
  Future<RuntimeModelCatalogModel> fetchRuntimeModels(AuthConfig config) async {
    return const RuntimeModelCatalogModel(providers: []);
  }
}
