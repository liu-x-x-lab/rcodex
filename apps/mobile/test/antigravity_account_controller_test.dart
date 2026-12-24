import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/providers/state/antigravity_account_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';

const config = AuthConfig(
  baseUrl: 'https://example.test',
  username: 'test',
  token: 'fake',
);

class _Repo extends AgentProviderRepository {
  final result = Completer<Map<String, dynamic>>();
  int reads = 0;
  String? cancelled, cleared;
  @override
  Future<Map<String, dynamic>> antigravityAccount(
    AuthConfig c,
    String id, {
    bool forceRefresh = false,
  }) {
    reads++;
    return result.future;
  }

  @override
  Future<Map<String, dynamic>> startAntigravityLogin(
    AuthConfig c,
    String id, {
    String mode = 'active',
    String? accountId,
    String? accountLabel,
  }) async => {
    'loginId': 'login',
    'verificationUrl': 'https://accounts.google.com/o/oauth2/auth',
    'expiresAt': '2030-01-01T00:00:00Z',
  };
  @override
  Future<void> cancelAntigravityLogin(
    AuthConfig c,
    String id, {
    String? loginId,
  }) async {
    cancelled = loginId;
  }

  @override
  Future<Map<String, dynamic>> switchAntigravityAccount(
    AuthConfig c,
    String id,
    String accountId,
  ) async => {'activeAccountId': accountId};
  @override
  Future<Map<String, dynamic>> setAntigravityAutoFailover(
    AuthConfig c,
    String id,
    bool enabled,
  ) async => {'autoFailoverEnabled': enabled};
  @override
  Future<Map<String, dynamic>> clearAntigravityCooldown(
    AuthConfig c,
    String id,
    String accountId, {
    String? scopeKey,
  }) async {
    cleared = scopeKey;
    return {'activeAccountId': accountId};
  }
}

void main() {
  late _Repo repo;
  late AntigravityAccountController c;
  setUp(() {
    repo = _Repo();
    c = AntigravityAccountController(
      config: config,
      providerId: 'p',
      repository: repo,
    );
  });
  test('刷新互斥，发起和取消登录清除本次授权码', () async {
    addTearDown(c.dispose);
    final first = c.refresh();
    await c.refresh();
    expect(repo.reads, 1);
    repo.result.complete({'installed': true});
    await first;
    expect(c.state?.installed, isTrue);
    await c.startLogin();
    expect(c.pendingLogin?.loginId, 'login');
    c.codeController.text = 'input';
    await c.cancelLogin();
    expect(repo.cancelled, 'login');
    expect(c.pendingLogin, isNull);
    expect(c.codeController.text, isEmpty);
  });
  test('切换账号、自动故障转移与清除冷却以回执更新', () async {
    addTearDown(c.dispose);
    await c.switchAccount('b');
    expect(c.state?.activeAccountId, 'b');
    await c.toggleAutoFailover(false);
    expect(c.state?.autoFailoverEnabled, isFalse);
    await c.clearCooldown('b', 'quota');
    expect(repo.cleared, 'quota');
    expect(c.anyBusy, isFalse);
  });
  test('销毁后晚到的刷新结果不写入旧账号', () async {
    final pending = c.refresh();
    c.dispose();
    repo.result.complete({'installed': true});
    await pending;
    expect(c.state, isNull);
  });
}
