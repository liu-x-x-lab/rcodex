import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/features/providers/state/official_codex_account_controller.dart';
import 'package:remote_vibecoding_mobile/models/provider_quota_summary.dart';

const config = AuthConfig(
  baseUrl: 'https://example.invalid',
  username: 'test',
  token: 'test',
);

class _Repo extends OfficialAccountRepository {
  int reads = 0, logins = 0, cancels = 0;
  late final pending = Completer<Map<String, dynamic>>();
  @override
  Future<Map<String, dynamic>> officialAccount(
    AuthConfig config,
    String providerId,
  ) async {
    reads++;
    return {'loggedIn': false};
  }

  @override
  Future<ProviderQuotaSummaryModel> fetchProviderQuotaSummary(
    AuthConfig config, {
    bool refresh = false,
    QuotaQuery? query,
  }) async => ProviderQuotaSummaryModel.fromJson({'items': []});
  @override
  Future<Map<String, dynamic>> startOfficialLogin(
    AuthConfig config,
    String providerId,
  ) {
    logins++;
    return pending.future;
  }

  @override
  Future<void> cancelOfficialLogin(
    AuthConfig config,
    String providerId,
    String loginId,
  ) async {
    cancels++;
  }
}

void main() {
  late _Repo repo;
  OfficialCodexAccountController create({bool enabled = true}) =>
      OfficialCodexAccountController(
        config: config,
        repository: repo,
        providerId: 'p',
        providerEnabled: enabled,
        confirmRemoval: (_, _) async => false,
      );
  setUp(() {
    repo = _Repo();
  });
  test('未启用时不读取、不发起登录', () async {
    final c = create(enabled: false);
    addTearDown(c.dispose);
    await c.refresh();
    await c.startLogin();
    expect(repo.reads, 0);
    expect(repo.logins, 0);
  });
  testWidgets('登录与取消均互斥，取消后不再轮询', (tester) async {
    final c = create();
    addTearDown(c.dispose);
    await tester.pump();
    final login = c.startLogin();
    await c.startLogin();
    expect(repo.logins, 1);
    repo.pending.complete({
      'loginId': 'id',
      'verificationUrl': 'https://example.invalid',
    });
    await login;
    await c.openAuthorization((_) async => fail('禁止打开非官方地址'));
    await tester.pump(const Duration(seconds: 3));
    expect(repo.reads, 2);
    await Future.wait([c.cancelLogin(), c.cancelLogin()]);
    expect(repo.cancels, 1);
    expect(c.login, isNull);
    await tester.pump(const Duration(seconds: 6));
    expect(repo.reads, 2);
  });
  testWidgets('销毁后登录回包不会重启轮询', (tester) async {
    final c = create();
    await tester.pump();
    final login = c.startLogin();
    c.dispose();
    repo.pending.complete({'loginId': 'id'});
    await login;
    await tester.pump(const Duration(seconds: 6));
    expect(repo.reads, 1);
    expect(c.login, isNull);
  });
}
