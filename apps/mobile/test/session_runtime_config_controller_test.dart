import 'dart:async';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_runtime_config_draft.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_runtime_config_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';

const config = AuthConfig(
  baseUrl: 'https://test.invalid',
  username: 'test',
  token: '',
);

class _Api extends GatewayApi {
  int calls = 0;
  final fork = Completer<RemoteSessionModel>();
  @override
  Future<RemoteSessionModel> forkSession(
    AuthConfig config, {
    required String sessionId,
    String? prompt,
    String? title,
    String? model,
    String? reasoningEffort,
    bool clearReasoningEffort = false,
    String? serviceTier,
    String? permissionMode,
  }) {
    calls++;
    return fork.future;
  }

  @override
  Future<RuntimeModelCatalogModel> fetchRuntimeModels(AuthConfig config) async {
    if (++calls == 1) throw StateError('failed');
    return RuntimeModelCatalogModel.fromJson({});
  }
}

void main() {
  test('目录失败释放缓存，同一窗口复用，强刷和换绑失效', () async {
    final api = _Api();
    final session = RemoteSessionModel.fromJson({'id': 's'});
    final c = SessionRuntimeConfigController(
      api,
      AgentProviderRepository(api: api),
      () => session,
      'n',
      config,
      useRepositoryCache: false,
    );
    addTearDown(c.dispose);
    c.resetProviderBindingState(session);
    expect(c.providerBindingAllowsExecution, isTrue);
    await expectLater(c.readModelCatalog(), throwsStateError);
    final request = c.readModelCatalog();
    expect(c.readModelCatalog(), same(request));
    await request;
    await c.readModelCatalog(forceRefresh: true);
    expect(api.calls, 3);
    c.resetProviderBindingState(
      RemoteSessionModel.fromJson({'providerConfigId': 'new'}),
    );
    expect(c.providerBindingAllowsExecution, isFalse);
    await c.readModelCatalog();
    expect(api.calls, 4);
  });

  test('重建防重复并丢弃页面销毁后的回包', () async {
    final api = _Api();
    final session = RemoteSessionModel.fromJson({
      'id': 's',
      'provider': 'codex',
    });
    final c = SessionRuntimeConfigController(
      api,
      AgentProviderRepository(api: api),
      () => session,
      'n',
      config,
    );
    const draft = SessionRuntimeConfigDraft();
    final first = c.save(draft, rebuild: true);
    expect(c.rebuilding, isTrue);
    expect(await c.save(draft, rebuild: true), isNull);
    expect(api.calls, 1);
    c.dispose();
    api.fork.complete(session);
    expect(await first, isNull);
  });
}
