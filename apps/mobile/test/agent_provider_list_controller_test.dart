import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/providers/state/agent_provider_list_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';

class _Repository extends AgentProviderRepository {
  final request = Completer<List<AgentProviderConfigModel>>();
  @override
  Future<List<AgentProviderConfigModel>> load(
    String namespaceId,
    AuthConfig config, {
    bool forceRefresh = false,
  }) => request.future;
}

void main() {
  test('详情返回的缓存优先于进入前未结束的模型源请求', () async {
    final repo = _Repository();
    final c = AgentProviderListController(
      config: const AuthConfig(baseUrl: '', username: '', token: ''),
      gatewayApi: const GatewayApi(),
      namespaceId: 'test',
      repository: repo,
      loadRuntimes: (_) => Future.value([]),
    );
    addTearDown(c.dispose);
    final loading = c.load();
    c.applyCached([
      AgentProviderConfigModel.fromJson({'id': 'updated', 'type': 'codex'}),
    ]);
    repo.request.completeError(Exception('late'));
    await loading;
    expect(c.loading, isFalse);
    expect(c.error, isNull);
    expect(c.providers.single.id, 'updated');
  });
}
