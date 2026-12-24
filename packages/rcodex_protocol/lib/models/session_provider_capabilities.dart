import 'provider_capabilities.dart';

bool supportsSessionPermission(String? provider) {
  return sessionPermissionModesForProvider(provider).isNotEmpty;
}

List<String> sessionPermissionModesForProvider(String? provider) {
  return ProviderCapabilitiesModel.fallback(
    sessionProvider: provider,
  ).runtimeConfig.permissionModes;
}

bool supportsSessionAgentPreset(String? provider) {
  return ProviderCapabilitiesModel.fallback(
    sessionProvider: provider,
  ).features.agentPresets;
}
