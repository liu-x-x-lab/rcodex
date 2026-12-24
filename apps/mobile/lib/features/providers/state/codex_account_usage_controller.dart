import 'dart:async';
import '../../../utils/view_controller.dart';
import '../../../models/auth_config.dart';
import '../../../models/codex_account_usage.dart';
import '../../../models/provider_usage.dart';
import '../../../services/gateway_api.dart';
export '../../../services/gateway_api.dart' show GatewayApi;

class CodexAccountUsageController extends ViewController {
  CodexAccountUsageController({required this.config, required this.gatewayApi});
  final AuthConfig config;
  final GatewayApi gatewayApi;
  CodexAccountUsageModel? usage;
  ProviderUsageModel? providerUsage;
  bool loading = true;
  String? accountError;
  String? providerError;

  int _request = 0;
  Future<void> load({bool refresh = false}) async {
    final request = ++_request;
    if (mounted) {
      update(() {
        loading = usage == null && providerUsage == null;
        accountError = null;
        providerError = null;
      });
    }
    final accountFuture = _capture(
      () => gatewayApi.fetchCodexAccountUsage(config, refresh: refresh),
    );
    final providerFuture = _capture(
      () => gatewayApi.fetchProviderUsage(config, refresh: refresh),
    );
    final accountResult = await accountFuture;
    final providerResult = await providerFuture;
    if (!mounted || request != _request) return;
    update(() {
      if (accountResult.data != null) usage = accountResult.data;
      if (providerResult.data != null) providerUsage = providerResult.data;
      accountError = accountResult.error;
      providerError = providerResult.error;
      loading = false;
    });
  }
}

Future<_LoadResult<T>> _capture<T>(Future<T> Function() action) async {
  try {
    return _LoadResult(data: await action());
  } catch (error) {
    return _LoadResult(error: error.toString().replaceFirst('Exception: ', ''));
  }
}

class _LoadResult<T> {
  const _LoadResult({this.data, this.error});

  final T? data;
  final String? error;
}
