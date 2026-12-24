class AssistantSessionCapabilityModel {
  const AssistantSessionCapabilityModel({
    required this.supported,
    required this.reason,
    this.codexVersion,
  });

  const AssistantSessionCapabilityModel.unsupported({
    this.reason = 'gateway_unsupported',
    this.codexVersion,
  }) : supported = false;

  final bool supported;
  final String? reason;
  final String? codexVersion;

  factory AssistantSessionCapabilityModel.fromJson(Map<String, dynamic> json) {
    final supported = json['supported'] == true;
    final rawReason = json['reason']?.toString().trim();
    final rawCodexVersion = json['codexVersion']?.toString().trim();
    return AssistantSessionCapabilityModel(
      supported: supported,
      reason: supported
          ? null
          : rawReason == null || rawReason.isEmpty
          ? 'gateway_unsupported'
          : rawReason,
      codexVersion: rawCodexVersion == null || rawCodexVersion.isEmpty
          ? null
          : rawCodexVersion,
    );
  }
}

class GatewayProtocolCapabilitiesModel {
  const GatewayProtocolCapabilitiesModel({required this.assistantSessions});

  const GatewayProtocolCapabilitiesModel.unsupported()
    : assistantSessions = const AssistantSessionCapabilityModel.unsupported();

  final AssistantSessionCapabilityModel assistantSessions;

  factory GatewayProtocolCapabilitiesModel.fromJson(Map<String, dynamic> json) {
    final rawCapabilities = json['capabilities'];
    if (rawCapabilities is! Map) {
      return const GatewayProtocolCapabilitiesModel.unsupported();
    }
    final rawAssistantSessions = rawCapabilities['assistantSessions'];
    if (rawAssistantSessions is! Map) {
      return const GatewayProtocolCapabilitiesModel.unsupported();
    }
    return GatewayProtocolCapabilitiesModel(
      assistantSessions: AssistantSessionCapabilityModel.fromJson(
        rawAssistantSessions.cast<String, dynamic>(),
      ),
    );
  }
}
