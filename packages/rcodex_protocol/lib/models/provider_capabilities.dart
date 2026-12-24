enum ProviderExtensionAccess {
  manage,
  read,
  contextRequired,
  isolated,
  unavailable;

  String get wireValue => switch (this) {
    ProviderExtensionAccess.manage => 'manage',
    ProviderExtensionAccess.read => 'read',
    ProviderExtensionAccess.contextRequired => 'context-required',
    ProviderExtensionAccess.isolated => 'isolated',
    ProviderExtensionAccess.unavailable => 'unavailable',
  };

  factory ProviderExtensionAccess.fromWireValue(Object? value) {
    return switch (value?.toString()) {
      'manage' => ProviderExtensionAccess.manage,
      'read' => ProviderExtensionAccess.read,
      'context-required' => ProviderExtensionAccess.contextRequired,
      'isolated' => ProviderExtensionAccess.isolated,
      _ => ProviderExtensionAccess.unavailable,
    };
  }
}

class ProviderCapabilitiesModel {
  const ProviderCapabilitiesModel({
    required this.sessionTypes,
    required this.actions,
    required this.runtimeConfig,
    required this.features,
  });

  const ProviderCapabilitiesModel.safe()
    : sessionTypes = const ['development'],
      actions = const ProviderActionCapabilitiesModel(
        canContinue: false,
        canInterrupt: false,
        canSteer: false,
        canFork: false,
        canRebuild: false,
        canUpdateRuntimeConfig: false,
      ),
      runtimeConfig = const ProviderRuntimeConfigCapabilitiesModel(
        model: false,
        reasoningEffort: false,
        serviceTier: false,
        permissionModes: [],
      ),
      features = const ProviderFeatureCapabilitiesModel(
        memory: false,
        agentPresets: false,
        contextUsage: false,
        accountUsage: false,
        extensions: false,
        extensionAccess: ProviderExtensionAccess.unavailable,
        externalSessionImport: false,
        diagnostics: false,
      );

  final List<String> sessionTypes;
  final ProviderActionCapabilitiesModel actions;
  final ProviderRuntimeConfigCapabilitiesModel runtimeConfig;
  final ProviderFeatureCapabilitiesModel features;

  bool supportsSessionType(String? sessionType) {
    final normalized = sessionType?.trim().toLowerCase() ?? '';
    return normalized.isNotEmpty && sessionTypes.contains(normalized);
  }

  bool supportsPermissionMode(String? permissionMode) {
    final normalized = permissionMode?.trim().toLowerCase() ?? '';
    return normalized.isNotEmpty &&
        runtimeConfig.permissionModes.contains(normalized);
  }

  /// 服务端能力存在时严格按服务端字段解析；字段缺失时只按已知 Provider
  /// 使用保守矩阵，避免异常 JSON 意外放大高风险权限。
  factory ProviderCapabilitiesModel.resolve({
    Object? json,
    String? providerType,
    String? sessionProvider,
  }) {
    if (json is Map) {
      return ProviderCapabilitiesModel.fromJson(json.cast<String, dynamic>());
    }
    return ProviderCapabilitiesModel.fallback(
      providerType: providerType,
      sessionProvider: sessionProvider,
    );
  }

  factory ProviderCapabilitiesModel.fromJson(Map<String, dynamic> json) {
    return ProviderCapabilitiesModel(
      sessionTypes: _parseKnownList(
        json['sessionTypes'],
        allowed: _knownSessionTypes,
      ),
      actions: ProviderActionCapabilitiesModel.fromJson(json['actions']),
      runtimeConfig: ProviderRuntimeConfigCapabilitiesModel.fromJson(
        json['runtimeConfig'],
      ),
      features: ProviderFeatureCapabilitiesModel.fromJson(json['features']),
    );
  }

  Map<String, dynamic> toJson() => {
    'sessionTypes': sessionTypes,
    'actions': actions.toJson(),
    'runtimeConfig': runtimeConfig.toJson(),
    'features': features.toJson(),
  };

  factory ProviderCapabilitiesModel.fallback({
    String? providerType,
    String? sessionProvider,
  }) {
    final normalizedType = providerType?.trim().toLowerCase() ?? '';
    final normalizedProvider = sessionProvider?.trim().toLowerCase() ?? '';
    final type = normalizedType.isNotEmpty
        ? normalizedType
        : normalizedProvider;
    return switch (type) {
      'codex' || 'openai-compatible' => _codexCapabilities(),
      'claude-code' => _claudeCodeCapabilities(),
      'pi-agent' => _piAgentCapabilities(),
      'deepseek-harness' => _deepSeekHarnessCapabilities(),
      'antigravity' => _antigravityCapabilities(),
      'deveco-code' => _devecoCodeCapabilities(),
      _ => _safeCapabilities(),
    };
  }
}

class ProviderActionCapabilitiesModel {
  const ProviderActionCapabilitiesModel({
    required this.canContinue,
    required this.canInterrupt,
    required this.canSteer,
    required this.canFork,
    this.canHandoff = false,
    required this.canRebuild,
    required this.canUpdateRuntimeConfig,
  });

  final bool canContinue;
  final bool canInterrupt;
  final bool canSteer;
  final bool canFork;
  final bool canHandoff;
  final bool canRebuild;
  final bool canUpdateRuntimeConfig;

  factory ProviderActionCapabilitiesModel.fromJson(Object? value) {
    final json = value is Map
        ? value.cast<String, dynamic>()
        : const <String, dynamic>{};
    return ProviderActionCapabilitiesModel(
      canContinue: json['continue'] == true,
      canInterrupt: json['interrupt'] == true,
      canSteer: json['steer'] == true,
      canFork: json['fork'] == true,
      canHandoff: json['handoff'] == true,
      canRebuild: json['rebuild'] == true,
      canUpdateRuntimeConfig: json['updateRuntimeConfig'] == true,
    );
  }

  Map<String, dynamic> toJson() => {
    'continue': canContinue,
    'interrupt': canInterrupt,
    'steer': canSteer,
    'fork': canFork,
    'handoff': canHandoff,
    'rebuild': canRebuild,
    'updateRuntimeConfig': canUpdateRuntimeConfig,
  };
}

class ProviderRuntimeConfigCapabilitiesModel {
  const ProviderRuntimeConfigCapabilitiesModel({
    required this.model,
    required this.reasoningEffort,
    required this.serviceTier,
    required this.permissionModes,
  });

  final bool model;
  final bool reasoningEffort;
  final bool serviceTier;
  final List<String> permissionModes;

  factory ProviderRuntimeConfigCapabilitiesModel.fromJson(Object? value) {
    final json = value is Map
        ? value.cast<String, dynamic>()
        : const <String, dynamic>{};
    return ProviderRuntimeConfigCapabilitiesModel(
      model: json['model'] == true,
      reasoningEffort: json['reasoningEffort'] == true,
      serviceTier: json['serviceTier'] == true,
      permissionModes: _parseKnownList(
        json['permissionModes'],
        allowed: _knownPermissionModes,
      ),
    );
  }

  Map<String, dynamic> toJson() => {
    'model': model,
    'reasoningEffort': reasoningEffort,
    'serviceTier': serviceTier,
    'permissionModes': permissionModes,
  };
}

class ProviderFeatureCapabilitiesModel {
  const ProviderFeatureCapabilitiesModel({
    required this.memory,
    required this.agentPresets,
    required this.contextUsage,
    required this.accountUsage,
    required this.extensions,
    required this.extensionAccess,
    required this.externalSessionImport,
    required this.diagnostics,
  });

  final bool memory;
  final bool agentPresets;
  final bool contextUsage;
  final bool accountUsage;
  final bool extensions;
  final ProviderExtensionAccess extensionAccess;
  final bool externalSessionImport;
  final bool diagnostics;

  factory ProviderFeatureCapabilitiesModel.fromJson(Object? value) {
    final json = value is Map
        ? value.cast<String, dynamic>()
        : const <String, dynamic>{};
    return ProviderFeatureCapabilitiesModel(
      memory: json['memory'] == true,
      agentPresets: json['agentPresets'] == true,
      contextUsage: json['contextUsage'] == true,
      accountUsage: json['accountUsage'] == true,
      extensions: json['extensions'] == true,
      extensionAccess: ProviderExtensionAccess.fromWireValue(
        json['extensionAccess'],
      ),
      externalSessionImport: json['externalSessionImport'] == true,
      diagnostics: json['diagnostics'] == true,
    );
  }

  Map<String, dynamic> toJson() => {
    'memory': memory,
    'agentPresets': agentPresets,
    'contextUsage': contextUsage,
    'accountUsage': accountUsage,
    'extensions': extensions,
    'extensionAccess': extensionAccess.wireValue,
    'externalSessionImport': externalSessionImport,
    'diagnostics': diagnostics,
  };
}

const _knownSessionTypes = <String>{'development', 'assistant'};
const _assistantCapableSessionTypes = <String>['development', 'assistant'];
const _knownPermissionModes = <String>{'ask', 'auto', 'full'};

List<String> _parseKnownList(Object? value, {required Set<String> allowed}) {
  if (value is! List) {
    return const [];
  }
  final result = <String>[];
  final seen = <String>{};
  for (final item in value) {
    final normalized = item?.toString().trim().toLowerCase() ?? '';
    if (!allowed.contains(normalized) || !seen.add(normalized)) {
      continue;
    }
    result.add(normalized);
    if (result.length >= allowed.length) {
      break;
    }
  }
  return List.unmodifiable(result);
}

ProviderCapabilitiesModel _safeCapabilities() {
  return const ProviderCapabilitiesModel.safe();
}

ProviderCapabilitiesModel _antigravityCapabilities() {
  return ProviderCapabilitiesModel(
    sessionTypes: _assistantCapableSessionTypes,
    actions: const ProviderActionCapabilitiesModel(
      canContinue: true,
      canInterrupt: true,
      canSteer: true,
      canFork: false,
      canRebuild: false,
      canUpdateRuntimeConfig: true,
    ),
    runtimeConfig: ProviderRuntimeConfigCapabilitiesModel(
      model: true,
      // Gateway 目录缺失时仍允许沿用 ACP 的 thought_level 与权限模式选择。
      reasoningEffort: true,
      serviceTier: false,
      permissionModes: List.unmodifiable(const ['ask', 'auto', 'full']),
    ),
    features: const ProviderFeatureCapabilitiesModel(
      memory: false,
      agentPresets: false,
      contextUsage: true,
      accountUsage: false,
      extensions: false,
      extensionAccess: ProviderExtensionAccess.unavailable,
      externalSessionImport: false,
      diagnostics: false,
    ),
  );
}

ProviderCapabilitiesModel _devecoCodeCapabilities() {
  return ProviderCapabilitiesModel(
    sessionTypes: _assistantCapableSessionTypes,
    actions: const ProviderActionCapabilitiesModel(
      canContinue: true,
      canInterrupt: true,
      canSteer: true,
      canFork: false,
      canRebuild: false,
      canUpdateRuntimeConfig: true,
    ),
    runtimeConfig: const ProviderRuntimeConfigCapabilitiesModel(
      model: true,
      reasoningEffort: true,
      serviceTier: false,
      // ask/auto/full 由网关在 ACP 审批流内代答实现。
      permissionModes: ['ask', 'auto', 'full'],
    ),
    features: const ProviderFeatureCapabilitiesModel(
      memory: false,
      agentPresets: false,
      contextUsage: true,
      accountUsage: false,
      extensions: false,
      extensionAccess: ProviderExtensionAccess.unavailable,
      externalSessionImport: false,
      diagnostics: false,
    ),
  );
}

ProviderCapabilitiesModel _codexCapabilities() {
  return ProviderCapabilitiesModel(
    sessionTypes: _assistantCapableSessionTypes,
    actions: const ProviderActionCapabilitiesModel(
      canContinue: true,
      canInterrupt: true,
      canSteer: true,
      canFork: true,
      canRebuild: true,
      canUpdateRuntimeConfig: true,
    ),
    runtimeConfig: ProviderRuntimeConfigCapabilitiesModel(
      model: true,
      reasoningEffort: true,
      serviceTier: true,
      permissionModes: List.unmodifiable(const ['ask', 'auto', 'full']),
    ),
    features: const ProviderFeatureCapabilitiesModel(
      memory: true,
      agentPresets: false,
      contextUsage: true,
      accountUsage: true,
      extensions: true,
      extensionAccess: ProviderExtensionAccess.manage,
      externalSessionImport: true,
      diagnostics: true,
    ),
  );
}

ProviderCapabilitiesModel _claudeCodeCapabilities() {
  return ProviderCapabilitiesModel(
    sessionTypes: _assistantCapableSessionTypes,
    actions: const ProviderActionCapabilitiesModel(
      canContinue: true,
      canInterrupt: true,
      canSteer: true,
      canFork: false,
      canRebuild: true,
      canUpdateRuntimeConfig: true,
    ),
    runtimeConfig: ProviderRuntimeConfigCapabilitiesModel(
      model: true,
      reasoningEffort: false,
      serviceTier: false,
      permissionModes: List.unmodifiable(const []),
    ),
    features: const ProviderFeatureCapabilitiesModel(
      memory: false,
      agentPresets: false,
      contextUsage: true,
      accountUsage: false,
      extensions: true,
      extensionAccess: ProviderExtensionAccess.isolated,
      externalSessionImport: true,
      diagnostics: true,
    ),
  );
}

ProviderCapabilitiesModel _piAgentCapabilities() {
  return ProviderCapabilitiesModel(
    sessionTypes: _assistantCapableSessionTypes,
    actions: const ProviderActionCapabilitiesModel(
      canContinue: true,
      canInterrupt: true,
      canSteer: true,
      canFork: false,
      canRebuild: true,
      canUpdateRuntimeConfig: true,
    ),
    runtimeConfig: ProviderRuntimeConfigCapabilitiesModel(
      model: true,
      reasoningEffort: true,
      serviceTier: false,
      permissionModes: List.unmodifiable(const []),
    ),
    features: const ProviderFeatureCapabilitiesModel(
      memory: false,
      agentPresets: false,
      contextUsage: false,
      accountUsage: false,
      extensions: true,
      extensionAccess: ProviderExtensionAccess.read,
      externalSessionImport: false,
      diagnostics: true,
    ),
  );
}

ProviderCapabilitiesModel _deepSeekHarnessCapabilities() {
  return ProviderCapabilitiesModel(
    sessionTypes: _assistantCapableSessionTypes,
    actions: const ProviderActionCapabilitiesModel(
      canContinue: true,
      canInterrupt: true,
      canSteer: false,
      canFork: false,
      canRebuild: true,
      canUpdateRuntimeConfig: true,
    ),
    runtimeConfig: ProviderRuntimeConfigCapabilitiesModel(
      model: true,
      reasoningEffort: false,
      serviceTier: false,
      permissionModes: List.unmodifiable(const ['ask', 'full']),
    ),
    features: const ProviderFeatureCapabilitiesModel(
      memory: false,
      agentPresets: true,
      contextUsage: true,
      accountUsage: false,
      extensions: true,
      extensionAccess: ProviderExtensionAccess.contextRequired,
      externalSessionImport: false,
      diagnostics: true,
    ),
  );
}
