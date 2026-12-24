import 'package:flutter/material.dart';
import 'package:remote_vibecoding_mobile/models/provider_capabilities.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/screens/agent_provider_list_screen.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';

void main() {
  testWidgets('Antigravity 账号与模型超时合并，重试同时刷新', (tester) async {
    final api = _TimeoutApi();
    await _pumpList(tester, api);
    await tester.binding.setSurfaceSize(const Size(360, 800));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const ValueKey('agent-provider-card-provider-a')),
    );
    await tester.pumpAndSettle();
    final action = find.byKey(const ValueKey('test-agent-provider-button'));
    expect(find.textContaining('网关请求超时'), findsOneWidget);
    expect(tester.getBottomRight(action).dy, lessThanOrEqualTo(800));
    await tester.tap(action);
    await tester.pumpAndSettle();
    expect(api.testCalls, 1);
    expect(find.textContaining('超时'), findsOneWidget);
    expect(
      tester.getTopLeft(find.text('重试')).dy,
      lessThan(tester.getTopLeft(find.text('基本信息')).dy),
    );
    await tester.tap(find.text('重试'));
    await tester.pumpAndSettle();
    expect(api.accountReads, 3);
    expect(api.refreshCalls, 1);
    expect(find.textContaining('超时'), findsNothing);
  });
  for (final type in [
    AgentProviderType.codex,
    AgentProviderType.openAiCompatible,
    AgentProviderType.claudeCode,
  ]) {
    testWidgets('${type.wireValue} 按能力显示 Provider 记忆入口', (tester) async {
      await _pumpList(tester, _FakeAgentProviderGatewayApi(providerType: type));
      await tester.tap(
        find.byKey(const ValueKey('agent-provider-card-provider-a')),
      );
      await tester.pumpAndSettle();
      if (type != AgentProviderType.claudeCode) {
        await tester.scrollUntilVisible(
          find.byKey(const ValueKey('agent-provider-memory')),
          240,
          scrollable: find.byType(Scrollable).first,
        );
      }
      expect(
        find.byKey(const ValueKey('agent-provider-memory')),
        type == AgentProviderType.claudeCode ? findsNothing : findsOneWidget,
      );
    });
  }

  for (final type in AgentProviderType.values.where(
    (type) => !type.usesCliDefaults,
  )) {
    testWidgets('${type.wireValue} 编辑页设默认仅改草稿，保存和重开保持', (tester) async {
      final api = _FakeAgentProviderGatewayApi(
        providerType: type,
        initialModels: const ['model-a', 'chosen'],
      );
      await _pumpList(tester, api);
      await tester.tap(
        find.byKey(const ValueKey('agent-provider-card-provider-a')),
      );
      await tester.pumpAndSettle();
      final choose = find.byKey(
        const ValueKey('provider-model-default-chosen'),
      );
      await tester.ensureVisible(choose);
      await tester.pumpAndSettle();
      await tester.tap(choose);
      await tester.pumpAndSettle();
      expect(api.updateCalls, 0);
      expect(find.text('默认模型: chosen'), findsOneWidget);
      final save = find.byKey(const ValueKey('save-agent-provider-button'));
      await tester.ensureVisible(save);
      await tester.tap(save);
      await tester.pumpAndSettle();
      expect(api.savedDraft?.defaultModel, 'chosen');
      expect(api.savedDraft?.toJson()['defaultModel'], 'chosen');
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const ValueKey('agent-provider-card-provider-a')),
      );
      await tester.pumpAndSettle();
      expect(find.text('默认模型: chosen'), findsOneWidget);
      expect(api.updateCalls, 1);
    });
  }
  testWidgets('官方 Codex 不显示第三方端点、Provider 标识和 API Key', (tester) async {
    await _pumpList(
      tester,
      _FakeAgentProviderGatewayApi(providerType: AgentProviderType.codex),
    );
    await tester.tap(
      find.byKey(const ValueKey('agent-provider-card-provider-a')),
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('agent-provider-api-key-field')),
      findsNothing,
    );
    expect(
      find.byKey(const ValueKey('agent-provider-base-url-field')),
      findsNothing,
    );
    expect(
      find.byKey(const ValueKey('agent-provider-provider-name-field')),
      findsNothing,
    );
    expect(find.text('登录官方账号'), findsOneWidget);
  });
  testWidgets('Provider 列表展示配置且新增入口包含 Antigravity CLI', (tester) async {
    final api = _FakeAgentProviderGatewayApi();
    await _pumpList(tester, api);

    expect(find.text('Provider A'), findsOneWidget);
    expect(find.text('secret-key'), findsNothing);

    await tester.tap(find.byKey(const ValueKey('add-agent-provider-button')));
    await tester.pumpAndSettle();

    for (final type in AgentProviderType.values) {
      expect(
        find.byKey(ValueKey('agent-provider-type-${type.wireValue}')),
        findsOneWidget,
      );
    }

    await tester.tap(
      find.byKey(const ValueKey('agent-provider-type-pi-agent')),
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('agent-provider-model-provider-field')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('agent-provider-provider-name-field')),
      findsNothing,
    );
  });

  testWidgets('Antigravity 隐藏密钥地址并开放模型配置，测试连接同步发现模型且保存正确', (tester) async {
    final api = _FakeAgentProviderGatewayApi(
      providerType: AgentProviderType.antigravity,
      initialModels: const [],
    );
    await _pumpList(tester, api);
    await tester.tap(
      find.byKey(const ValueKey('agent-provider-card-provider-a')),
    );
    await tester.pumpAndSettle();
    for (final suffix in ['api-key-field', 'base-url-field', 'command-field']) {
      expect(find.byKey(ValueKey('agent-provider-$suffix')), findsNothing);
    }
    // Antigravity 开放模型列表配置（supportsModels == true），保留模型字段与刷新图标，隐藏密钥/地址。
    expect(
      find.byKey(const ValueKey('agent-provider-models-field')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('refresh-agent-provider-models-button')),
      findsOneWidget,
    );
    await tester.ensureVisible(
      find.byKey(const ValueKey('test-agent-provider-button')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('test-agent-provider-button')));
    await tester.pumpAndSettle();
    expect(api.testCalls, 1);
    expect(find.text('替换模型列表'), findsNothing);
    await tester.ensureVisible(
      find.byKey(const ValueKey('agent-provider-display-name-field')),
    );
    await tester.enterText(
      find.byKey(const ValueKey('agent-provider-display-name-field')),
      'Local agy',
    );
    await tester.ensureVisible(
      find.byKey(const ValueKey('save-agent-provider-button')),
    );
    await tester.tap(find.byKey(const ValueKey('save-agent-provider-button')));
    await tester.pumpAndSettle();
    expect(api.savedDraft?.toJson(), {
      'type': 'antigravity',
      'displayName': 'Local agy',
      'enabled': true,
      'models': ['model-tested'],
      'defaultModel': 'model-a',
      'modelsSource': 'remote',
    });
  });

  testWidgets('导入先预览当前服务，未确认不写入，取消返回列表', (tester) async {
    final api = _FakeAgentProviderGatewayApi();
    await _pumpList(tester, api);
    await tester.tap(find.byKey(const ValueKey('add-agent-provider-button')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('从 Codex 导入'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Current API'), findsOneWidget);
    expect(find.text('确认导入'), findsOneWidget);
    expect(api.importActions, ['preview']);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('Provider A'), findsOneWidget);
    expect(api.importActions, ['preview']);
  });

  testWidgets('已有 Provider 支持测试刷新保存且不回显密钥', (tester) async {
    final api = _FakeAgentProviderGatewayApi();
    await _pumpList(tester, api);

    await tester.tap(
      find.byKey(const ValueKey('agent-provider-card-provider-a')),
    );
    await tester.pumpAndSettle();

    expect(find.text('已保存密钥，留空会继续使用。'), findsOneWidget);
    expect(find.text('secret-key'), findsNothing);

    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('test-agent-provider-button')),
      240,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.ensureVisible(
      find.byKey(const ValueKey('test-agent-provider-button')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('test-agent-provider-button')));
    await tester.pumpAndSettle();
    expect(api.testCalls, 1);
    expect(find.text('连接可用。'), findsOneWidget);

    await tester.ensureVisible(
      find.byKey(const ValueKey('refresh-agent-provider-models-button')),
    );
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const ValueKey('refresh-agent-provider-models-button')),
    );
    await tester.pumpAndSettle();
    expect(find.text('替换模型列表'), findsOneWidget);
    expect(api.refreshCalls, 0);
    await tester.tap(find.widgetWithText(FilledButton, '替换模型'));
    await tester.pumpAndSettle();
    expect(api.refreshCalls, 1);
    expect(find.text('model-refreshed'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('save-agent-provider-button')));
    await tester.pumpAndSettle();
    expect(api.updateCalls, 1);
    expect(find.text('模型服务已保存。'), findsOneWidget);
  });

  testWidgets('DeepSeek Harness 编辑页不显示密钥配置', (tester) async {
    final api = _FakeAgentProviderGatewayApi(
      providerType: AgentProviderType.deepSeekHarness,
    );
    await _pumpList(tester, api);

    await tester.tap(
      find.byKey(const ValueKey('agent-provider-card-provider-a')),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('agent-provider-api-key-field')),
      findsNothing,
    );
    expect(find.text('已保存密钥，留空会继续使用。'), findsNothing);
    expect(find.text('清除已保存密钥'), findsNothing);
    expect(
      find.byKey(const ValueKey('agent-provider-models-field')),
      findsOneWidget,
    );
  });

  testWidgets('Provider 统一接口不存在时显示错误且允许重试', (tester) async {
    final api = _LegacyGatewayApi();
    await _pumpList(tester, api);

    expect(find.text('无法加载模型服务'), findsOneWidget);
    expect(find.text('not found'), findsOneWidget);
    expect(find.text('重试'), findsOneWidget);
    expect(find.byKey(const ValueKey('codex-panel-tab')), findsNothing);
  });

  testWidgets('被会话引用的 Provider 删除失败时保留页面和提示', (tester) async {
    final api = _FakeAgentProviderGatewayApi(deleteBlocked: true);
    await _pumpList(tester, api);
    await tester.tap(
      find.byKey(const ValueKey('agent-provider-card-provider-a')),
    );
    await tester.pumpAndSettle();

    final delete = find.byKey(const ValueKey('delete-agent-provider-button'));
    await tester.scrollUntilVisible(
      delete,
      240,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.tap(delete);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, '删除'));
    await tester.pumpAndSettle();

    expect(api.deleteCalls, 1);
    await tester.scrollUntilVisible(
      find.text('Provider 仍被会话使用。'),
      240,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Provider 仍被会话使用。'), findsOneWidget);
    expect(find.byType(AgentProviderListScreen), findsNothing);
  });

  testWidgets('官方 Codex 未启用和未保存启停提示明确，且透传后端失败原因', (tester) async {
    final api = _FakeAgentProviderGatewayApi(
      providerType: AgentProviderType.codex,
      initialEnabled: false,
      startLoginError: const GatewayApiException(
        message: '官方 Codex 运行端口被占用，请检查端口冲突后重试。',
        statusCode: 502,
        code: 'codex_provider_port_in_use',
      ),
    );
    await _pumpList(tester, api);
    await tester.tap(
      find.byKey(const ValueKey('agent-provider-card-provider-a')),
    );
    await tester.pumpAndSettle();

    expect(find.text('官方 Codex 未启用，请先开启“启用模型服务”并点击保存。'), findsOneWidget);
    expect(api.officialAccountCalls, 0);

    await tester.tap(find.byType(Switch).first);
    await tester.pumpAndSettle();
    expect(find.text('启用设置尚未保存，请先点击“保存”后再登录。'), findsOneWidget);

    final save = find.byKey(const ValueKey('save-agent-provider-button'));
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();

    expect(api.officialAccountCalls, 1);
    expect(find.text('官方 Codex 未启用，请先开启“启用模型服务”并点击保存。'), findsNothing);

    await tester.tap(find.text('登录官方账号'));
    await tester.pumpAndSettle();
    expect(find.text('官方 Codex 运行端口被占用，请检查端口冲突后重试。'), findsOneWidget);
    expect(find.text('无法发起官方登录，请确认没有正在执行的任务后重试。'), findsNothing);
  });
}

Future<void> _pumpList(WidgetTester tester, GatewayApi api) async {
  await tester.binding.setSurfaceSize(const Size(900, 1000));
  addTearDown(() => tester.binding.setSurfaceSize(null));
  await tester.pumpWidget(
    MaterialApp(
      home: AgentProviderListScreen(
        namespaceId: 'namespace-a',
        config: _config,
        gatewayApi: api,
        repository: AgentProviderRepository(api: api),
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

class _FakeAgentProviderGatewayApi extends GatewayApi {
  _FakeAgentProviderGatewayApi({
    this.deleteBlocked = false,
    this.providerType = AgentProviderType.openAiCompatible,
    this.initialEnabled = true,
    this.startLoginError,
    List<String> initialModels = const ['model-a'],
  }) : storedModels = initialModels,
       enabled = initialEnabled;

  final bool deleteBlocked;
  final AgentProviderType providerType;
  final bool initialEnabled;
  final Object? startLoginError;
  bool enabled;
  List<String> storedModels;
  String defaultModel = 'model-a';
  AgentProviderConfigDraft? savedDraft;
  final importActions = <String>[];
  int officialAccountCalls = 0;
  @override
  Future<Map<String, dynamic>> codexProviderImport(
    AuthConfig config, {
    String? toml,
    String? key,
    String? revision,
  }) async {
    importActions.add(key == null ? 'preview' : 'confirm');
    return {
      'candidates': [
        {
          'key': 'work',
          'target': 'work',
          'displayName': 'Current API',
          'active': true,
          'model': 'model-a',
          'baseUrl': 'https://work.invalid',
          'hasKey': true,
          'reason': '',
          'revision': 'test',
        },
      ],
    };
  }

  @override
  Future<Map<String, dynamic>> fetchOfficialCodexAccount(
    AuthConfig config,
    String providerId,
  ) async {
    officialAccountCalls += 1;
    return {'loggedIn': false};
  }

  @override
  Future<Map<String, dynamic>> startOfficialCodexLogin(
    AuthConfig config,
    String providerId,
  ) async {
    if (startLoginError != null) {
      throw startLoginError!;
    }
    return {
      'loginId': 'login-1',
      'verificationUrl': 'https://auth.openai.com/codex/device',
      'userCode': 'ABCD-1234',
    };
  }

  int testCalls = 0;
  int refreshCalls = 0;
  int updateCalls = 0;
  int deleteCalls = 0;

  @override
  Future<List<AgentProviderConfigModel>> fetchProviders(
    AuthConfig config,
  ) async {
    return [_provider(models: storedModels)];
  }

  @override
  Future<ProviderTestResultModel> testProvider(
    AuthConfig config,
    String providerId,
    AgentProviderConfigDraft draft,
  ) async {
    testCalls += 1;
    return const ProviderTestResultModel(ok: true, models: ['model-tested']);
  }

  @override
  Future<AgentProviderConfigModel> refreshProviderModels(
    AuthConfig config,
    String providerId,
  ) async {
    refreshCalls += 1;
    return _provider(models: const ['model-refreshed']);
  }

  @override
  Future<AgentProviderConfigModel> updateProvider(
    AuthConfig config,
    String providerId,
    AgentProviderConfigDraft draft,
  ) async {
    updateCalls += 1;
    savedDraft = draft;
    enabled = draft.enabled;
    defaultModel = draft.defaultModel;
    storedModels = draft.models;
    return _provider(models: draft.models);
  }

  @override
  Future<void> deleteProvider(AuthConfig config, String providerId) async {
    deleteCalls += 1;
    if (deleteBlocked) {
      throw const GatewayApiException(
        message: 'Provider 仍被会话使用。',
        statusCode: 409,
        code: 'provider_in_use',
      );
    }
  }

  AgentProviderConfigModel _provider({required List<String> models}) {
    return AgentProviderConfigModel(
      id: 'provider-a',
      capabilities: ProviderCapabilitiesModel.fallback(
        providerType: providerType.wireValue,
      ),
      type: providerType,
      sessionProvider: providerType.sessionProvider,
      displayName: 'Provider A',
      enabled: enabled,
      baseUrl: 'https://example.com/v1',
      requiresApiKey: providerType != AgentProviderType.deepSeekHarness,
      hasApiKey: true,
      models: models,
      defaultModel: defaultModel,
      modelsSource: 'manual',
      order: 0,
      providerName: providerType == AgentProviderType.openAiCompatible
          ? 'provider_a'
          : null,
      command: providerType == AgentProviderType.deepSeekHarness ? 'dsh' : null,
    );
  }
}

class _LegacyGatewayApi extends GatewayApi {
  @override
  Future<List<AgentProviderConfigModel>> fetchProviders(AuthConfig config) {
    throw const GatewayApiException(
      message: 'not found',
      statusCode: 404,
      code: 'not_found',
    );
  }
}

class _TimeoutApi extends _FakeAgentProviderGatewayApi {
  _TimeoutApi()
    : super(
        providerType: AgentProviderType.antigravity,
        initialModels: const [],
      );
  int accountReads = 0;
  @override
  Future<Map<String, dynamic>> fetchAntigravityAccount(
    AuthConfig config,
    String providerId, {
    bool forceRefresh = false,
  }) async {
    if (++accountReads <= 2) {
      throw const GatewayApiException(message: '网关请求超时。');
    }
    return {'loggedIn': false};
  }

  @override
  Future<ProviderTestResultModel> testProvider(
    AuthConfig config,
    String providerId,
    AgentProviderConfigDraft draft,
  ) async {
    testCalls++;
    throw const GatewayApiException(message: '连接超时');
  }
}
