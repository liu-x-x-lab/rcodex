import '../../../models/auth_config.dart';
import '../../../models/provider_quota_summary.dart';
import '../../../services/gateway_api.dart';
export '../../../services/gateway_api.dart' show GatewayApi;

/// 过滤无效/未登录/无限额条目并按 providerId:accountId 去重。
List<ProviderQuotaSummaryItem> filterVisibleQuotaItems(
  List<ProviderQuotaSummaryItem> items,
) {
  final seenKeys = <String>{};
  final visible = <ProviderQuotaSummaryItem>[];
  for (final item in items) {
    if (item.loggedIn == false) continue;
    if (item.kind == 'unsupported' && item.error == null) continue;
    if (item.kind == 'balance' && item.balance?.unlimited == true) continue;
    if (item.kind == 'antigravity' && item.antigravity?.installed == false) {
      continue;
    }
    if (!seenKeys.add(item.itemKey)) continue;
    visible.add(item);
  }
  return visible;
}

Future<void> clearProviderCooldown(
  GatewayApi api,
  AuthConfig config,
  ProviderQuotaSummaryItem item,
  String scopeKey,
) async {
  final accountId = item.accountId ?? item.antigravity?.accountId ?? 'default';
  final isAntigravity =
      item.kind == 'antigravity' || item.providerType == 'antigravity';
  if (isAntigravity) {
    await api.clearAntigravityCooldown(
      config,
      item.providerId,
      accountId,
      scopeKey: scopeKey,
    );
  } else {
    await api.clearCodexCooldown(
      config,
      item.providerId,
      accountId,
      scopeKey: scopeKey,
    );
  }
}
