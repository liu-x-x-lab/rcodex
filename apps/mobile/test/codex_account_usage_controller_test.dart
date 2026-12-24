import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/providers/state/codex_account_usage_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/codex_account_usage.dart';
import 'package:remote_vibecoding_mobile/models/provider_usage.dart';

class _Api extends GatewayApi {
  @override
  Future<CodexAccountUsageModel> fetchCodexAccountUsage(
    AuthConfig config, {
    bool refresh = false,
  }) async {
    if (refresh) throw Exception('offline');
    return CodexAccountUsageModel.fromJson({'supported': true});
  }

  @override
  Future<ProviderUsageModel> fetchProviderUsage(
    AuthConfig config, {
    bool refresh = false,
  }) async => ProviderUsageModel.fromJson({'supported': refresh});
}

void main() {
  test('账号刷新失败保留上次数据，供应商用量独立更新', () async {
    final c = CodexAccountUsageController(
      config: const AuthConfig(baseUrl: '', username: '', token: ''),
      gatewayApi: _Api(),
    );
    addTearDown(c.dispose);
    await c.load();
    expect(c.usage?.supported, isTrue);
    expect(c.providerUsage?.supported, isFalse);
    await c.load(refresh: true);
    expect(c.accountError, 'offline');
    expect(c.usage?.supported, isTrue);
    expect(c.providerUsage?.supported, isTrue);
    expect(c.providerError, isNull);
  });
}
