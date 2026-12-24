import 'provider_capabilities.dart';

class RuntimeModelCatalogModel {
  const RuntimeModelCatalogModel({required this.providers});

  final List<RuntimeModelProviderModel> providers;

  RuntimeModelProviderModel? provider(String providerId) {
    for (final item in providers) {
      if (item.provider == providerId) {
        return item;
      }
    }
    return null;
  }

  RuntimeModelProviderModel? providerConfig(
    String? providerConfigId, {
    String? fallbackProvider,
  }) {
    final normalizedConfigId = providerConfigId?.trim() ?? '';
    if (normalizedConfigId.isNotEmpty) {
      for (final item in providers) {
        if (item.providerConfigId == normalizedConfigId) {
          return item;
        }
      }
    }
    final normalizedFallback = fallbackProvider?.trim() ?? '';
    return normalizedFallback.isEmpty ? null : provider(normalizedFallback);
  }

  factory RuntimeModelCatalogModel.fromJson(Map<String, dynamic> json) {
    return RuntimeModelCatalogModel(
      providers: ((json['providers'] as List?) ?? const [])
          .map(
            (item) => RuntimeModelProviderModel.fromJson(
              (item as Map).cast<String, dynamic>(),
            ),
          )
          .take(65)
          .toList(),
    );
  }

  Map<String, dynamic> toJson() => {
    'providers': providers.take(65).map((item) => item.toJson()).toList(),
  };
}

class RuntimeModelProviderModel {
  const RuntimeModelProviderModel({
    required this.provider,
    required this.label,
    required this.models,
    required this.capabilities,
    this.providerConfigId,
    this.providerType,
    this.defaultModel,
    this.defaultModelSource,
    this.enabled = true,
  });

  final String provider;
  final String? providerConfigId;
  final String? providerType;
  final String? defaultModel;
  final String? defaultModelSource;
  final String label;
  final bool enabled;
  final List<RuntimeModelOptionModel> models;
  final ProviderCapabilitiesModel capabilities;

  RuntimeModelOptionModel? get defaultModelOption {
    final normalized = defaultModel?.trim() ?? '';
    if (normalized.isEmpty) {
      return null;
    }
    for (final model in models) {
      if (model.id.trim() == normalized) {
        return model;
      }
    }
    return null;
  }

  factory RuntimeModelProviderModel.fromJson(Map<String, dynamic> json) {
    final provider = json['provider']?.toString() ?? '';
    return RuntimeModelProviderModel(
      provider: provider,
      providerConfigId: _optionalString(json['providerConfigId']),
      providerType: _optionalString(json['providerType']),
      defaultModel: _optionalString(json['defaultModel']),
      defaultModelSource: _normalizeDefaultModelSource(
        json['defaultModelSource'],
      ),
      label: json['label']?.toString() ?? provider,
      enabled: json['enabled'] != false,
      models: _parseModelOptions(json['models']),
      capabilities: ProviderCapabilitiesModel.resolve(
        json: json['capabilities'],
        providerType: json['providerType']?.toString(),
        sessionProvider: provider,
      ),
    );
  }

  Map<String, dynamic> toJson() => {
    'provider': provider,
    if (providerConfigId != null) 'providerConfigId': providerConfigId,
    if (providerType != null) 'providerType': providerType,
    if (defaultModel != null) 'defaultModel': defaultModel,
    if (defaultModelSource != null) 'defaultModelSource': defaultModelSource,
    'label': label,
    'enabled': enabled,
    'models': models.take(256).map((item) => item.toJson()).toList(),
    'capabilities': capabilities.toJson(),
  };
}

String? _normalizeDefaultModelSource(dynamic value) {
  final normalized = value?.toString().trim() ?? '';
  return switch (normalized) {
    'provider-default' => 'provider-default',
    'catalog-first' => 'catalog-first',
    'unconfigured' => 'unconfigured',
    'runtime-default' => 'runtime-default',
    _ => null,
  };
}

class RuntimeModelOptionModel {
  const RuntimeModelOptionModel({
    required this.id,
    required this.label,
    required this.source,
    this.supportedReasoningEfforts = const [],
    this.supportedServiceTiers = const [],
    this.reasoningEffortLabels = const {},
    this.reasoningStatus,
    this.defaultReasoningEffort,
    this.reasoningSource,
  });

  final String id;
  final String label;
  final String source;
  final List<String> supportedReasoningEfforts;
  final List<String> supportedServiceTiers;
  final Map<String, String> reasoningEffortLabels;
  final String? reasoningStatus;
  final String? defaultReasoningEffort;
  final String? reasoningSource;

  factory RuntimeModelOptionModel.fromJson(Map<String, dynamic> json) {
    final id = json['id']?.toString() ?? '';
    final reasoning = json['reasoning'];
    final labels = <String, String>{};
    if (reasoning is Map && reasoning['efforts'] is List) {
      for (final effort in (reasoning['efforts'] as List).take(32)) {
        if (effort is! Map) continue;
        final effortId = _optionalString(effort['id']);
        final label = _optionalString(effort['label']);
        if (effortId != null && label != null) labels[effortId] = label;
      }
    }
    return RuntimeModelOptionModel(
      id: id,
      label: json['label']?.toString() ?? id,
      source: json['source']?.toString() ?? '',
      supportedReasoningEfforts:
          reasoning is Map &&
              (reasoning['status'] == 'unknown' ||
                  reasoning['status'] == 'unsupported')
          ? const []
          : _parseUniqueStrings(
              json['supportedReasoningEfforts'] ?? labels.keys.toList(),
            ),
      supportedServiceTiers: _parseUniqueStrings(
        json['supportedServiceTiers'],
        lowercase: true,
      ),
      reasoningEffortLabels: Map.unmodifiable(labels),
      reasoningStatus: reasoning is Map
          ? _optionalString(reasoning['status'])
          : null,
      defaultReasoningEffort: reasoning is Map
          ? _optionalString(reasoning['defaultEffort'])
          : null,
      reasoningSource: reasoning is Map
          ? _optionalString(reasoning['source'])
          : null,
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'label': label,
    'source': source,
    'supportedReasoningEfforts': supportedReasoningEfforts,
    'supportedServiceTiers': supportedServiceTiers,
    if (reasoningStatus != null ||
        defaultReasoningEffort != null ||
        reasoningSource != null ||
        reasoningEffortLabels.isNotEmpty)
      'reasoning': {
        if (reasoningStatus != null) 'status': reasoningStatus,
        if (defaultReasoningEffort != null)
          'defaultEffort': defaultReasoningEffort,
        if (reasoningSource != null) 'source': reasoningSource,
        if (reasoningEffortLabels.isNotEmpty)
          'efforts': [
            for (final entry in reasoningEffortLabels.entries)
              {'id': entry.key, 'label': entry.value},
          ],
      },
  };
}

List<String> _parseUniqueStrings(dynamic value, {bool lowercase = false}) {
  if (value is! List) {
    return const [];
  }

  final result = <String>[];
  final seen = <String>{};
  for (final item in value) {
    final raw = item is String ? item.trim() : '';
    final normalized = lowercase ? raw.toLowerCase() : raw;
    if (normalized.isEmpty || !seen.add(normalized)) {
      continue;
    }
    result.add(normalized);
    if (result.length >= 32) break;
  }
  return List.unmodifiable(result);
}

List<RuntimeModelOptionModel> _parseModelOptions(dynamic value) {
  if (value is! List) {
    return const [];
  }
  final models = <RuntimeModelOptionModel>[];
  final seen = <String>{};
  for (final item in value.whereType<Map>()) {
    final model = RuntimeModelOptionModel.fromJson(
      item.cast<String, dynamic>(),
    );
    if (model.id.trim().isEmpty || !seen.add(model.id)) {
      continue;
    }
    models.add(model);
    if (models.length >= 256) {
      break;
    }
  }
  return List.unmodifiable(models);
}

String? _optionalString(dynamic value) {
  final normalized = value?.toString().trim() ?? '';
  return normalized.isEmpty ? null : normalized;
}
