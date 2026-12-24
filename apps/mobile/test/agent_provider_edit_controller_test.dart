import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/providers/state/agent_provider_edit_controller.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';

const config = AuthConfig(
  baseUrl: 'https://example.test',
  username: 'test',
  token: 'fake',
);
final provider = AgentProviderConfigModel.fromJson({
  'id': 'p',
  'type': AgentProviderType.openAiCompatible.wireValue,
  'displayName': 'A',
  'models': ['m'],
});

class _Repo extends AgentProviderRepository {
  final response = Completer<AgentProviderConfigModel>();
  int saves = 0, refreshes = 0, deletes = 0;
  @override
  Future<AgentProviderConfigModel> create(
    String ns,
    AuthConfig c,
    AgentProviderConfigDraft d,
  ) {
    saves++;
    return response.future;
  }

  @override
  Future<ProviderTestResultModel> test(
    AuthConfig c,
    String id,
    AgentProviderConfigDraft d,
  ) async => const ProviderTestResultModel(ok: true, models: ['x', 'x', 'y']);
  @override
  Future<AgentProviderConfigModel> refreshModels(
    String ns,
    AuthConfig c,
    String id,
  ) async {
    refreshes++;
    return provider;
  }

  @override
  Future<void> delete(String ns, AuthConfig c, String id) async {
    deletes++;
  }
}

void main() {
  late _Repo repo;
  setUp(() => repo = _Repo());
  AgentProviderEditController edit([
    AgentProviderType type = AgentProviderType.openAiCompatible,
  ]) => AgentProviderEditController(
    namespaceId: 'n',
    config: config,
    repository: repo,
    type: type,
  );

  test('新服务按类型初始化，切换编辑对象不继承旧密钥和草稿', () {
    final c = edit();
    c.apiKeyController.text = 'draft';
    expect(c.hasUnsavedChanges, isTrue);
    c.dispose();
    final next = edit(AgentProviderType.piAgent);
    addTearDown(next.dispose);
    expect(next.apiKeyController.text, isEmpty);
    expect(next.modelProviderController?.text, 'anthropic');
    expect(next.hasUnsavedChanges, isFalse);
  });
  test('保存互斥且确认提交时的草稿，模型替换可取消，刷新只更新模型并支持删除', () async {
    final c = edit();
    addTearDown(c.dispose);
    c.displayNameController.text = 'A';
    final saving = c.save();
    await c.save();
    expect(repo.saves, 1);
    c.displayNameController.text = 'B';
    repo.response.complete(provider);
    await saving;
    expect(c.displayNameController.text, 'B');
    expect(c.hasUnsavedChanges, isTrue);
    c.displayNameController.text = 'A';
    expect(c.hasUnsavedChanges, isFalse);
    await c.test(() async => true);
    expect(c.models, ['x', 'y']);
    await c.refreshModels(() async => false);
    expect(repo.refreshes, 0);
    c.displayNameController.text = 'B';
    await c.refreshModels(() async => true);
    expect(c.models, ['m']);
    expect(c.hasUnsavedChanges, isTrue);
    expect(await c.delete(), isTrue);
    expect(repo.deletes, 1);
  });
  test('保存失败保留输入并解除锁', () async {
    final c = edit();
    addTearDown(c.dispose);
    c.apiKeyController.text = 'draft';
    final f = c.save();
    repo.response.completeError(Exception('保存失败'));
    await f;
    expect(c.messageIsError, isTrue);
    expect(c.busy, isFalse);
    expect(c.apiKeyController.text, 'draft');
  });
  test('销毁后忽略保存结果', () async {
    final c = edit();
    final f = c.save();
    c.dispose();
    repo.response.complete(provider);
    await f;
    expect(c.currentProvider, isNull);
  });
}
