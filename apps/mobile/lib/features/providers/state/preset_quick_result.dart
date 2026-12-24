import '../../../models/agent_provider_config.dart';

class PresetQuickConnectCreatedItem {
  const PresetQuickConnectCreatedItem({
    required this.provider,
    this.syncedModelCount,
    this.refreshError,
  });

  final AgentProviderConfigModel provider;
  final int? syncedModelCount;
  final String? refreshError;
}

class PresetQuickConnectResult {
  const PresetQuickConnectResult({required this.created, required this.failed});

  final List<PresetQuickConnectCreatedItem> created;
  final List<String> failed;
}
