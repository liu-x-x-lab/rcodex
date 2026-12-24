import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/state/taskbot_create_controller.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/models/taskbot_creation.dart';

const config = AuthConfig(
  baseUrl: 'https://example.invalid',
  username: 'test',
  token: 'test',
);

void main() {
  late TaskBotCreateController c;
  late Completer<RuntimeModelCatalogModel> models;
  int loads = 0;
  setUp(() {
    loads = 0;
    models = Completer();
    c = TaskBotCreateController(
      auth: config,
      gatewayApi: const TaskBotCreateApi(),
      onCreated: (_) => fail('不应提交'),
      loadModelCatalog: ({bool forceRefresh = false}) {
        loads++;
        return models.future;
      },
    );
  });
  test('加载模型去重，选择首个已启用的模型', () async {
    addTearDown(c.dispose);
    await c.loadModels();
    expect(loads, 1);
    models.complete(
      RuntimeModelCatalogModel.fromJson({
        'providers': [
          {
            'provider': 'codex',
            'providerConfigId': 'main',
            'enabled': true,
            'models': [
              {'id': 'model', 'label': 'Model'},
            ],
          },
        ],
      }),
    );
    await Future<void>.delayed(Duration.zero);
    expect(c.selectedProviderConfigId, 'main');
    expect(c.selectedModel, 'model');
    expect(c.loadingModelCatalog, isFalse);
  });
  test('手动空名称禁止提交，失败的 AI 草稿可以转手动', () async {
    addTearDown(c.dispose);
    c.switchMode(TaskBotCreateMode.manual);
    await c.submitTemplateOrManual();
    expect(c.errorMessage, isNotNull);
    c.pendingAiDraft = const TaskBotAiDraftModel(name: '助手', identity: '开发');
    c.aiPhase = TaskBotAiDraftPhase.commitFailed;
    c.useGeneratedDraft();
    expect(c.manualNameController.text, '助手');
    expect(c.manualIdentityController.text, '开发');
    expect(c.errorMessage, isNull);
  });
  test('生成中禁止切换与重复提交，取消后允许切换', () async {
    addTearDown(c.dispose);
    c.aiPhase = TaskBotAiDraftPhase.generating;
    c.switchMode(TaskBotCreateMode.manual);
    expect(c.mode, TaskBotCreateMode.ai);
    await c.submitTemplateOrManual();
    expect(c.errorMessage, isNull);
    c.cancelAiGeneration();
    c.switchMode(TaskBotCreateMode.manual);
    expect(c.mode, TaskBotCreateMode.manual);
  });
  test('销毁后忽略模型回包', () async {
    c.dispose();
    models.complete(const RuntimeModelCatalogModel(providers: []));
    await Future<void>.delayed(Duration.zero);
    expect(c.loadingModelCatalog, isTrue);
  });
}
