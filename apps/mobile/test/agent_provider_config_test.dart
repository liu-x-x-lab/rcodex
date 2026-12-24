import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';

void main() {
  test('Pi 模型协议和嵌套能力往返保存，草稿快照与原始配置隔离', () {
    final source = <String, dynamic>{
      'id': 'pi',
      'type': 'pi-agent',
      'models': ['custom'],
      'modelApi': 'openai-responses',
      'modelCompat': {'supportsStrictMode': false},
      'modelDefinitions': [
        {
          'id': 'custom',
          'reasoning': true,
          'thinkingLevelMap': {'max': 'max'},
        },
      ],
    };
    final config = AgentProviderConfigModel.fromJson(source);
    ((source['modelDefinitions'] as List).first as Map)['reasoning'] = false;
    expect(config.modelDefinitions.first['reasoning'], true);
    final draft = AgentProviderConfigDraft(
      type: AgentProviderType.piAgent,
      displayName: 'Pi',
      models: config.models,
      modelApi: config.modelApi,
      modelCompat: config.modelCompat,
      modelDefinitions: [
        ...config.modelDefinitions,
        {'id': 'removed', 'reasoning': false},
      ],
    );
    final saved = draft.toJson();
    expect(saved['modelApi'], 'openai-responses');
    expect(saved['modelCompat'], {'supportsStrictMode': false});
    expect(saved['modelDefinitions'], hasLength(1));
    (((saved['modelDefinitions'] as List).first as Map)['thinkingLevelMap']
            as Map)['max'] =
        'changed';
    expect(
      (config.modelDefinitions.first['thinkingLevelMap'] as Map)['max'],
      'max',
    );
  });
  test('可配置模型的 Provider 保存默认值，Antigravity 支持指定模型，仅 DevEco Code 沿用 CLI 默认模型', () {
    for (final type in AgentProviderType.values) {
      final json = AgentProviderConfigDraft(
        type: type,
        displayName: 'test',
        models: const ['first', 'chosen'],
        defaultModel: 'chosen',
      ).toJson();
      if (type == AgentProviderType.devecoCode) {
        expect(json.containsKey('defaultModel'), isFalse);
        expect(json.containsKey('models'), isFalse);
      } else {
        expect(json['defaultModel'], 'chosen');
        expect(json['models'], ['first', 'chosen']);
      }
    }
  });
  test('解析五类 Provider 并限制模型数量', () {
    final types = <String, String>{
      'codex': 'codex',
      'openai-compatible': 'codex',
      'claude-code': 'claude-code',
      'pi-agent': 'pi-agent',
      'deepseek-harness': 'deepseek-harness',
    };

    for (final entry in types.entries) {
      final model = AgentProviderConfigModel.fromJson({
        'id': 'provider-${entry.key}',
        'type': entry.key,
        'displayName': entry.key,
        'enabled': entry.key != 'pi-agent',
        'requiresApiKey': entry.key != 'deepseek-harness',
        'hasApiKey': entry.key != 'deepseek-harness',
        'models': [
          'same-model',
          'same-model',
          ...List.generate(300, (index) => 'model-$index'),
        ],
        'modelsSource': 'remote',
        'updatedAt': '2026-09-08T01:02:03.000Z',
        'order': 3,
        if (entry.key == 'pi-agent')
          'capabilities': {
            'sessionTypes': ['development'],
            'actions': {'continue': false, 'interrupt': true, 'rebuild': true},
            'runtimeConfig': {
              'model': true,
              'permissionModes': const <String>[],
            },
            'features': {'extensions': true, 'diagnostics': true},
          },
      });

      expect(model.type.wireValue, entry.key);
      expect(model.sessionProvider, entry.value);
      expect(
        model.requiresApiKey,
        entry.key != 'deepseek-harness' && entry.key != 'codex',
      );
      expect(
        model.hasApiKey,
        entry.key != 'deepseek-harness' && entry.key != 'codex',
      );
      expect(model.models, hasLength(256));
      expect(model.models.first, 'same-model');
      expect(model.updatedAt, DateTime.utc(2026, 9, 8, 1, 2, 3));
      if (entry.key == 'pi-agent') {
        expect(model.capabilities.actions.canContinue, isFalse);
        expect(model.capabilities.actions.canInterrupt, isTrue);
      }
    }
  });

  test('密钥能力字段缺失时按 Provider 类型安全回退', () {
    final deepSeek = AgentProviderConfigModel.fromJson({
      'id': 'deepseek',
      'type': 'deepseek-harness',
      'displayName': 'DeepSeek Harness',
      'hasApiKey': true,
      'models': const [],
      'modelsSource': 'manual',
      'order': 0,
    });
    final openAi = AgentProviderConfigModel.fromJson({
      'id': 'openai',
      'type': 'openai-compatible',
      'displayName': 'OpenAI',
      'hasApiKey': false,
      'models': const [],
      'modelsSource': 'manual',
      'order': 1,
    });

    expect(deepSeek.requiresApiKey, isFalse);
    expect(deepSeek.capabilities.runtimeConfig.permissionModes, [
      'ask',
      'full',
    ]);
    expect(openAi.requiresApiKey, isTrue);
    expect(openAi.capabilities.actions.canFork, isTrue);
  });

  test('Provider 草稿只序列化对应类型字段并支持清除密钥', () {
    const draft = AgentProviderConfigDraft(
      type: AgentProviderType.piAgent,
      displayName: ' PI ',
      baseUrl: ' https://pi.example.com/v1 ',
      apiKey: ' secret ',
      clearApiKey: true,
      models: ['model-a', 'model-a', 'model-b'],
      modelProvider: ' openai ',
      defaultModel: ' model-a ',
      approvedTools: ['Read', 'Read', 'Write'],
    );

    expect(draft.toJson(), {
      'type': 'pi-agent',
      'displayName': 'PI',
      'apiKey': 'secret',
      'clearApiKey': true,
      'models': ['model-a', 'model-b'],
      'modelsSource': 'manual',
      'enabled': true,
      'baseUrl': 'https://pi.example.com/v1',
      'modelProvider': 'openai',
      'modelApi': 'auto',
      'modelCompat': {},
      'modelDefinitions': [],
      'defaultModel': 'model-a',
      'thinkingLevel': 'medium',
      'sessionDir': '',
      'trustMode': 'ask',
      'approvedTools': ['Read', 'Write'],
    });
    expect(draft.toJson(includeType: false), isNot(contains('type')));
  });

  test('DeepSeek Harness 草稿不序列化 API Key 字段', () {
    const draft = AgentProviderConfigDraft(
      type: AgentProviderType.deepSeekHarness,
      displayName: 'DeepSeek Harness',
      apiKey: 'must-not-send',
      clearApiKey: true,
      command: 'dsh',
    );

    expect(draft.toJson(), isNot(contains('apiKey')));
    expect(draft.toJson(), isNot(contains('clearApiKey')));
  });
}
