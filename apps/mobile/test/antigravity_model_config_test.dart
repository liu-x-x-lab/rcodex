import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/screens/agent_provider_edit_screen.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/agent_provider_card.dart';

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

AgentProviderConfigModel _makeAgy({
  List<String> models = const ['gemini-3-pro', 'claude-4-sonnet'],
  String? defaultModel,
  String modelsSource = 'remote',
}) => AgentProviderConfigModel(
  id: 'agy-1',
  type: AgentProviderType.antigravity,
  sessionProvider: 'antigravity',
  displayName: 'Antigravity CLI',
  enabled: true,
  requiresApiKey: false,
  hasApiKey: false,
  models: models,
  defaultModel: defaultModel,
  modelsSource: modelsSource,
  order: 1,
);

AgentProviderConfigModel _makeDeveco() => const AgentProviderConfigModel(
  id: 'dc-1',
  type: AgentProviderType.devecoCode,
  sessionProvider: 'deveco-code',
  displayName: 'DevEco Code',
  enabled: true,
  requiresApiKey: false,
  hasApiKey: false,
  models: [],
  modelsSource: 'manual',
  order: 2,
);

void main() {
  test('AgentProviderType 与 Draft 精确区分 Antigravity 与 DevEco Code', () {
    expect(AgentProviderType.antigravity.usesCliDefaults, isTrue);
    expect(AgentProviderType.antigravity.supportsModels, isTrue);
    expect(AgentProviderType.antigravity.allowEmptyDefault, isTrue);

    expect(AgentProviderType.devecoCode.usesCliDefaults, isTrue);
    expect(AgentProviderType.devecoCode.supportsModels, isFalse);
    expect(AgentProviderType.devecoCode.allowEmptyDefault, isFalse);

    const agyDraft = AgentProviderConfigDraft(
      type: AgentProviderType.antigravity,
      displayName: 'Antigravity CLI',
      enabled: true,
      models: ['gemini-3-pro', 'claude-4-sonnet'],
      defaultModel: '',
      modelsSource: 'remote',
      baseUrl: 'https://ignored.example.com',
      apiKey: 'secret',
    );
    final agyJson = agyDraft.toJson();
    expect(agyJson['models'], ['gemini-3-pro', 'claude-4-sonnet']);
    expect(agyJson['defaultModel'], '');
    expect(agyJson['modelsSource'], 'remote');
    expect(agyJson.containsKey('baseUrl'), isFalse);
    expect(agyJson.containsKey('apiKey'), isFalse);

    const dcDraft = AgentProviderConfigDraft(
      type: AgentProviderType.devecoCode,
      displayName: 'DevEco Code',
      enabled: true,
      models: ['should-ignore'],
    );
    final dcJson = dcDraft.toJson();
    expect(dcJson, {
      'type': 'deveco-code',
      'displayName': 'DevEco Code',
      'enabled': true,
    });
  });

  testWidgets('AgentProviderCard 仅展示模型数量，默认值留在编辑页', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Column(
            children: [
              AgentProviderCard(
                provider: _makeAgy(defaultModel: null),
                onTap: () {},
              ),
              AgentProviderCard(
                provider: _makeAgy(defaultModel: 'claude-4-sonnet'),
                onTap: () {},
              ),
              AgentProviderCard(
                provider: _makeDeveco(),
                onTap: () {},
              ),
            ],
          ),
        ),
      ),
    );

    expect(find.text('Antigravity CLI · 模型 2'), findsNWidgets(2));
    expect(find.text('默认模型: 跟随 CLI 默认'), findsNothing);
    expect(find.text('默认模型: claude-4-sonnet'), findsNothing);
    expect(find.text('DevEco Code'), findsNWidgets(2));
    expect(find.textContaining('DevEco Code · 模型'), findsNothing);
  });

  testWidgets('Antigravity 编辑页开放模型配置、刷新、清空默认且隐藏地址密钥', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(480, 2200);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    final api = _FakeAgyModelApi();
    final repo = AgentProviderRepository(api: api);

    await tester.pumpWidget(
      MaterialApp(
        home: AgentProviderEditScreen(
          config: _config,
          namespaceId: 'ns-1',
          type: AgentProviderType.antigravity,
          provider: _makeAgy(models: ['gemini-3-pro'], defaultModel: null),
          repository: repo,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('agent-provider-base-url-field')), findsNothing);
    expect(find.byKey(const ValueKey('agent-provider-api-key-field')), findsNothing);
    expect(find.byKey(const ValueKey('agent-provider-models-field')), findsOneWidget);
    expect(
      find.byKey(const ValueKey('refresh-agent-provider-models-button')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('agent-provider-model-capabilities')),
      findsOneWidget,
    );
    expect(find.text('默认模型：跟随 CLI 默认'), findsOneWidget);

    // 刷新模型：绝不擅自回填 models.first 覆盖留空 defaultModel
    final refreshBtn = find.byKey(
      const ValueKey('refresh-agent-provider-models-button'),
    );
    await tester.ensureVisible(refreshBtn);
    await tester.tap(refreshBtn);
    await tester.pumpAndSettle();
    expect(api.refreshCalls, 1);
    expect(find.text('claude-4-sonnet'), findsOneWidget);
    expect(find.text('默认模型：跟随 CLI 默认'), findsOneWidget);

    // 设为默认后可清除恢复跟随 CLI 默认
    final setDefaultBtn = find.byKey(
      const ValueKey('provider-model-default-claude-4-sonnet'),
    );
    await tester.ensureVisible(setDefaultBtn);
    await tester.tap(setDefaultBtn);
    await tester.pumpAndSettle();
    expect(find.text('默认模型: claude-4-sonnet'), findsOneWidget);

    final clearDefaultBtn = find.byKey(
      const ValueKey('provider-model-clear-default-claude-4-sonnet'),
    );
    await tester.ensureVisible(clearDefaultBtn);
    await tester.tap(clearDefaultBtn);
    await tester.pumpAndSettle();
    expect(find.text('默认模型：跟随 CLI 默认'), findsOneWidget);

    // 保存 payload 仅提交模型配置与开关，不带地址或密钥
    final saveBtn = find.byKey(const ValueKey('save-agent-provider-button'));
    await tester.ensureVisible(saveBtn);
    await tester.tap(saveBtn);
    await tester.pumpAndSettle();
    expect(api.lastSavedDraft?.defaultModel, '');
    expect(api.lastSavedDraft?.models, ['gemini-3-pro', 'claude-4-sonnet']);
  });

  testWidgets('DevEco Code 编辑页保持原有 CLI 默认只读体验', (tester) async {
    tester.view.physicalSize = const Size(480, 2200);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    final api = _FakeAgyModelApi();
    final repo = AgentProviderRepository(api: api);

    await tester.pumpWidget(
      MaterialApp(
        home: AgentProviderEditScreen(
          config: _config,
          namespaceId: 'ns-1',
          type: AgentProviderType.devecoCode,
          provider: _makeDeveco(),
          repository: repo,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('agent-provider-models-field')), findsNothing);
    expect(
      find.byKey(const ValueKey('refresh-agent-provider-models-button')),
      findsNothing,
    );
    expect(
      find.byKey(const ValueKey('agent-provider-model-capabilities')),
      findsNothing,
    );
  });
}

class _FakeAgyModelApi extends GatewayApi {
  _FakeAgyModelApi();

  int refreshCalls = 0;
  AgentProviderConfigDraft? lastSavedDraft;

  @override
  Future<AgentProviderConfigModel> refreshProviderModels(
    AuthConfig config,
    String providerId,
  ) async {
    refreshCalls += 1;
    return _makeAgy(
      models: const ['gemini-3-pro', 'claude-4-sonnet'],
      defaultModel: null,
      modelsSource: 'remote',
    );
  }

  @override
  Future<AgentProviderConfigModel> updateProvider(
    AuthConfig config,
    String providerId,
    AgentProviderConfigDraft draft,
  ) async {
    lastSavedDraft = draft;
    return _makeAgy(
      models: draft.models,
      defaultModel: draft.defaultModel.trim().isEmpty
          ? null
          : draft.defaultModel.trim(),
      modelsSource: draft.modelsSource,
    );
  }

  @override
  Future<Map<String, dynamic>> fetchAntigravityAccount(
    AuthConfig config,
    String providerId, {
    bool forceRefresh = false,
  }) async => {
    'installed': true,
    'loggedIn': true,
    'accounts': const [],
  };
}
