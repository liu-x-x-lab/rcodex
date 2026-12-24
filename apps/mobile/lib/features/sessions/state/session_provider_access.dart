import '../../../models/agent_provider_config.dart';
import '../../../services/agent_provider_repository.dart';
import '../../../services/gateway_api_exception.dart';

typedef SessionProviderRepository = AgentProviderRepository;
typedef ProviderRequestException = GatewayApiException;

AgentProviderConfigModel? resolveSessionProvider(
  List<AgentProviderConfigModel> providers, {
  required List<AgentProviderConfigModel> allProviders,
  required String? selectedConfigId,
  required String selectedProvider,
}) {
  final selectedId = selectedConfigId?.trim() ?? '';
  if (selectedId.isNotEmpty) {
    for (final provider in providers) {
      if (provider.id == selectedId) {
        return provider;
      }
    }
    // 原配置依然启用但被当前 sessionType 过滤掉（例如切到日常助手时原实验性运行时不支持）
    // 时自动回落至首个兼容模型源；若原配置已删除/禁用则保持 null，避免静默切换失效配置。
    final disabledBySessionType = allProviders.any(
      (p) => p.id == selectedId && p.enabled,
    );
    if (!disabledBySessionType) {
      return null;
    }
  }
  if (selectedProvider == 'codex') {
    final compatible = providers
        .where((p) => p.type == AgentProviderType.openAiCompatible)
        .firstOrNull;
    if (compatible != null) return compatible;
  }
  for (final provider in providers) {
    if (provider.sessionProvider == selectedProvider) {
      return provider;
    }
  }
  return providers.firstOrNull;
}
