import 'agent_provider_config.dart';
import 'provider_capabilities.dart';
import 'session_provider_model_selection.dart';

class SessionProviderSelection {
  const SessionProviderSelection({
    required this.provider,
    required this.label,
    this.capabilities = const ProviderCapabilitiesModel.safe(),
    this.providerConfigId,
    this.providerType,
    this.defaultModel,
    this.modelSelection,
  });

  final String provider;
  final String label;
  final ProviderCapabilitiesModel capabilities;
  final String? providerConfigId;
  final AgentProviderType? providerType;
  final String? defaultModel;
  final SessionProviderModelSelection? modelSelection;
}
