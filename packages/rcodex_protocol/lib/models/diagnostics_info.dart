import 'provider_capabilities.dart';
import 'gateway_runtime_insights.dart';
import 'agent_provider_config.dart' show maxAgentProviderConfigs;

class DiagnosticsInfoModel {
  const DiagnosticsInfoModel({
    required this.gatewayName,
    required this.gatewayVersion,
    required this.timestamp,
    required this.updateSourceUrl,
    required this.gatewayUpdate,
    required this.appCompatibility,
    required this.allowedFilesystemRoots,
    required this.sessionCount,
    required this.runningCount,
    required this.pendingApprovalCount,
    required this.sessionRuntime,
    required this.agentProviders,
    this.serverHealth,
    this.clients,
  });

  final String gatewayName;
  final String gatewayVersion;
  final String timestamp;
  final String updateSourceUrl;
  final GatewayUpdateInfoModel? gatewayUpdate;
  final AppCompatibilityInfoModel? appCompatibility;
  final List<String> allowedFilesystemRoots;
  final int sessionCount;
  final int runningCount;
  final int pendingApprovalCount;
  final SessionRuntimeInfoModel sessionRuntime;
  final AgentProvidersInfoModel agentProviders;
  final GatewayRuntimeInsights? serverHealth;
  final GatewayClientStats? clients;

  factory DiagnosticsInfoModel.fromJson(Map<String, dynamic> json) {
    return DiagnosticsInfoModel(
      gatewayName: json['gatewayName'] as String? ?? '',
      serverHealth: json['serverHealth'] is Map
          ? GatewayRuntimeInsights.fromJson(
              (json['serverHealth'] as Map).cast<String, dynamic>(),
            )
          : null,
      clients: json['clients'] is Map
          ? GatewayClientStats.fromJson(
              (json['clients'] as Map).cast<String, dynamic>(),
            )
          : null,
      gatewayVersion: json['gatewayVersion'] as String? ?? '',
      timestamp: json['timestamp'] as String? ?? '',
      updateSourceUrl: json['updateSourceUrl'] as String? ?? '',
      gatewayUpdate: json['gatewayUpdate'] is Map
          ? GatewayUpdateInfoModel.fromJson(
              (json['gatewayUpdate'] as Map).cast<String, dynamic>(),
            )
          : null,
      appCompatibility: json['appCompatibility'] is Map
          ? AppCompatibilityInfoModel.fromJson(
              (json['appCompatibility'] as Map).cast<String, dynamic>(),
            )
          : null,
      allowedFilesystemRoots:
          ((json['allowedFilesystemRoots'] as List?) ?? const [])
              .map((item) => item.toString())
              .toList(),
      sessionCount: json['sessionCount'] as int? ?? 0,
      runningCount: json['runningCount'] as int? ?? 0,
      pendingApprovalCount: json['pendingApprovalCount'] as int? ?? 0,
      sessionRuntime: SessionRuntimeInfoModel.fromJson(
        (json['sessionRuntime'] as Map?)?.cast<String, dynamic>() ??
            const <String, dynamic>{},
      ),
      agentProviders: AgentProvidersInfoModel.fromJson(
        (json['agentProviders'] as Map?)?.cast<String, dynamic>() ??
            const <String, dynamic>{},
      ),
    );
  }
}

class SessionRuntimeInfoModel {
  const SessionRuntimeInfoModel({required this.turnLock});

  final SessionTurnLockInfoModel turnLock;

  factory SessionRuntimeInfoModel.fromJson(Map<String, dynamic> json) {
    return SessionRuntimeInfoModel(
      turnLock: SessionTurnLockInfoModel.fromJson(
        (json['turnLock'] as Map?)?.cast<String, dynamic>() ??
            const <String, dynamic>{},
      ),
    );
  }
}

class SessionTurnLockInfoModel {
  const SessionTurnLockInfoModel({
    required this.lockedCount,
    required this.lockedSessionIds,
  });

  final int lockedCount;
  final List<String> lockedSessionIds;

  factory SessionTurnLockInfoModel.fromJson(Map<String, dynamic> json) {
    return SessionTurnLockInfoModel(
      lockedCount: json['lockedCount'] as int? ?? 0,
      lockedSessionIds: ((json['lockedSessionIds'] as List?) ?? const [])
          .map((item) => item.toString())
          .toList(),
    );
  }
}

class AgentProvidersInfoModel {
  const AgentProvidersInfoModel({required this.items});

  final List<AgentProviderDiagnosticModel> items;

  factory AgentProvidersInfoModel.fromJson(Map<String, dynamic> json) {
    if (json['items'] is! List) {
      throw const FormatException('统一 Provider 诊断缺少 items');
    }
    return AgentProvidersInfoModel(
      items: _parseProviderDiagnosticItems(json['items']),
    );
  }
}

class AgentProviderDiagnosticModel {
  const AgentProviderDiagnosticModel({
    required this.providerConfigId,
    required this.type,
    required this.sessionProvider,
    required this.displayName,
    required this.enabled,
    required this.configured,
    required this.status,
    required this.capabilities,
    this.message,
  });

  final String providerConfigId;
  final String type;
  final String sessionProvider;
  final String displayName;
  final bool enabled;
  final bool configured;
  final String status;
  final String? message;
  final ProviderCapabilitiesModel capabilities;

  factory AgentProviderDiagnosticModel.fromJson(Map<String, dynamic> json) {
    final type = json['type']?.toString().trim() ?? '';
    final sessionProvider = json['sessionProvider']?.toString().trim() ?? '';
    final displayName = json['displayName']?.toString().trim() ?? '';
    return AgentProviderDiagnosticModel(
      providerConfigId: json['providerConfigId']?.toString().trim() ?? '',
      type: type,
      sessionProvider: sessionProvider,
      displayName: displayName.isEmpty
          ? _providerTypeDisplayName(type, sessionProvider)
          : displayName,
      enabled: json['enabled'] == true,
      configured: json['configured'] == true,
      status: _normalizeProviderDiagnosticStatus(json['status']),
      message: _optionalDiagnosticString(json['message']),
      capabilities: ProviderCapabilitiesModel.resolve(
        json: json['capabilities'],
        providerType: type,
        sessionProvider: sessionProvider,
      ),
    );
  }
}

List<AgentProviderDiagnosticModel> _parseProviderDiagnosticItems(
  Object? value,
) {
  if (value is! List) {
    return const [];
  }
  return List.unmodifiable(
    value
        .whereType<Map>()
        .map(
          (item) => AgentProviderDiagnosticModel.fromJson(
            item.cast<String, dynamic>(),
          ),
        )
        .take(maxAgentProviderConfigs),
  );
}

String _normalizeProviderDiagnosticStatus(Object? value) {
  return switch (value?.toString().trim()) {
    'ready' => 'ready',
    'needs-config' => 'needs-config',
    'on-demand' => 'on-demand',
    _ => 'unknown',
  };
}

String _providerTypeDisplayName(String type, String sessionProvider) {
  return switch (type.isNotEmpty ? type : sessionProvider) {
    'codex' => 'Codex',
    'openai-compatible' => 'OpenAI Compatible',
    'claude-code' => 'Claude Code',
    'pi-agent' => 'PI Agent',
    'deepseek-harness' => 'DeepSeek Harness',
    _ => 'AI Provider',
  };
}

String? _optionalDiagnosticString(Object? value) {
  final normalized = value?.toString().trim() ?? '';
  return normalized.isEmpty ? null : normalized;
}

class GatewayUpdateInfoModel {
  const GatewayUpdateInfoModel({
    required this.latestVersion,
    required this.hasUpdate,
    required this.image,
    required this.upgradeDocUrl,
    required this.lastCheckedAt,
    required this.errorMessage,
  });

  final String latestVersion;
  final bool hasUpdate;
  final String image;
  final String upgradeDocUrl;
  final String lastCheckedAt;
  final String errorMessage;

  factory GatewayUpdateInfoModel.fromJson(Map<String, dynamic> json) {
    return GatewayUpdateInfoModel(
      latestVersion: json['latestVersion'] as String? ?? '',
      hasUpdate: json['hasUpdate'] as bool? ?? false,
      image: json['image'] as String? ?? '',
      upgradeDocUrl: json['upgradeDocUrl'] as String? ?? '',
      lastCheckedAt: json['lastCheckedAt'] as String? ?? '',
      errorMessage: json['errorMessage'] as String? ?? '',
    );
  }
}

class AppCompatibilityInfoModel {
  const AppCompatibilityInfoModel({
    required this.latestVersion,
    required this.minSupportedVersion,
    required this.recommendedUpgrade,
    required this.forceUpgrade,
  });

  final String latestVersion;
  final String minSupportedVersion;
  final bool recommendedUpgrade;
  final bool forceUpgrade;

  factory AppCompatibilityInfoModel.fromJson(Map<String, dynamic> json) {
    return AppCompatibilityInfoModel(
      latestVersion: json['latestVersion'] as String? ?? '',
      minSupportedVersion: json['minSupportedVersion'] as String? ?? '',
      recommendedUpgrade: json['recommendedUpgrade'] as bool? ?? false,
      forceUpgrade: json['forceUpgrade'] as bool? ?? false,
    );
  }
}
