import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/auth/state/app_shell_controller.dart';
import 'package:remote_vibecoding_mobile/features/memory/state/codex_memory_settings_controller.dart';
import 'package:remote_vibecoding_mobile/features/providers/state/codex_provider_import_controller.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/approval_rules_controller.dart';
import 'package:remote_vibecoding_mobile/models/approval_rule.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/codex_memory_settings.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/models/session_open_request.dart';

const config = AuthConfig(
  baseUrl: 'https://example.test',
  username: 'u',
  token: 't',
);
const rule = ApprovalRuleModel(
  id: 'one',
  workspacePath: '/project',
  requestMethod: 'test',
  createdAt: '',
);
const settings = CodexMemorySettingsModel(
  supported: true,
  enabled: false,
  useMemories: true,
  generateMemories: true,
  disableOnExternalContext: false,
);

class _Api extends GatewayApi {
  final deletion = Completer<void>();
  int writes = 0;
  @override
  Future<List<ApprovalRuleModel>> fetchApprovalRules(AuthConfig config) async =>
      [rule];
  @override
  Future<void> deleteApprovalRule(AuthConfig config, String ruleId) {
    writes++;
    return deletion.future;
  }

  @override
  Future<CodexMemorySettingsModel> fetchCodexMemorySettings(
    AuthConfig config,
  ) async => settings;
  @override
  Future<CodexMemorySettingsModel> saveCodexMemorySettings(
    AuthConfig config,
    CodexMemorySettingsModel next,
  ) async {
    writes++;
    throw Exception('写入失败');
  }
}

class _Spaces extends GatewayNamespaceRepository {
  final pending = Completer<GatewayNamespace>();
  final initial = Completer<GatewayNamespaceState>();
  int loads = 0;
  @override
  Future<GatewayNamespaceState> load() {
    loads++;
    return initial.future;
  }

  @override
  Future<GatewayNamespace> activate(String namespaceId) => pending.future;
}

class _Requests extends SessionOpenRequestService {
  @override
  Future<void> initialize() async {}
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  void unexpected(Object? text) => fail('意外回调：$text');
  AppShellController shell(_Spaces spaces, _Requests requests) =>
      AppShellController(
        dependencies: AppDependencies(),
        injectedRepository: spaces,
        injectedRequests: requests,
        success: unexpected,
        failure: unexpected,
      );
  test('主壳与设置控制器未初始化时可重复释放', () {
    final spaces = _Spaces();
    final requests = _Requests();
    addTearDown(requests.dispose);
    final api = _Api();
    for (final c in [
      shell(spaces, requests),
      ApprovalRulesController(config: config, api: api),
      CodexMemorySettingsController(
        config: config,
        gatewayApi: api,
        providerId: null,
      ),
      CodexProviderImportController(
        config: config,
        api: api,
        imported: unexpected,
      ),
    ]) {
      c.dispose();
      c.dispose();
      c.initialize();
      expect(c.active, isFalse);
    }
    expect(spaces.loads, 0);
  });
  test('手动切换空间后迟到的系统跳转不能覆盖当前目标', () async {
    final spaces = _Spaces();
    final requests = _Requests();
    addTearDown(requests.dispose);
    final c = shell(spaces, requests)
      ..initialize()
      ..initialize();
    addTearDown(c.dispose);
    final initial = c.bootstrapFuture;
    requests.openSession(
      const SessionOpenRequest(namespaceId: 'old', sessionId: 'stale'),
    );
    await Future<void>.delayed(Duration.zero);
    expect(c.sessionOpenRequestSequence, 1);
    c.handleNamespaceChanged(null);
    spaces.pending.complete(
      const GatewayNamespace(id: 'old', name: '旧空间', config: config),
    );
    spaces.initial.complete(
      const GatewayNamespaceState(namespaces: [], activeId: null),
    );
    await initial;
    await Future<void>.delayed(Duration.zero);
    expect(spaces.loads, 1);
    expect(c.requestedSessionId, isNull);
    expect((await c.bootstrapFuture).namespace, isNull);
  });
  test('删除授权规则中禁止重复写，释放后不更新原列表', () async {
    final api = _Api();
    final c = ApprovalRulesController(config: config, api: api)..initialize();
    await Future<void>.delayed(Duration.zero);
    final first = c.remove(rule);
    expect(await c.remove(rule), isFalse);
    expect(api.writes, 1);
    c.dispose();
    api.deletion.complete();
    expect(await first, isFalse);
    expect(c.rules.single.id, rule.id);
  });
  test('记忆写入失败恢复已确认值，解除忙碌并保留错误', () async {
    final api = _Api();
    final c = CodexMemorySettingsController(
      config: config,
      gatewayApi: api,
      providerId: null,
    )..initialize();
    addTearDown(c.dispose);
    await Future<void>.delayed(Duration.zero);
    await c.save(
      const CodexMemorySettingsModel(
        supported: true,
        enabled: true,
        useMemories: true,
        generateMemories: true,
        disableOnExternalContext: false,
      ),
    );
    expect(c.settings, same(settings));
    expect(c.saving, isFalse);
    expect(c.messageIsError, isTrue);
    expect(c.message, '写入失败');
  });
}
