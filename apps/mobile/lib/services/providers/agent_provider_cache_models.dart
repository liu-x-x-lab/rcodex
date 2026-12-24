import '../../models/agent_provider_config.dart';

enum AgentProviderBindingState { available, missing, disabled }

class AgentProviderBindingResult {
  const AgentProviderBindingResult({required this.state, this.provider});

  final AgentProviderBindingState state;
  final AgentProviderConfigModel? provider;
}
