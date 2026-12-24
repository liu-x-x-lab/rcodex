import 'provider_capabilities.dart';

// 与 Gateway 上限一致：保留旧 64 份配置，并容纳追加的官方 Codex 项。
const maxAgentProviderConfigs = 65;

enum AgentProviderType {
  codex('codex'),
  openAiCompatible('openai-compatible'),
  claudeCode('claude-code'),
  piAgent('pi-agent'),
  deepSeekHarness('deepseek-harness'),
  antigravity('antigravity'),
  devecoCode('deveco-code');

  const AgentProviderType(this.wireValue);

  final String wireValue;

  String get sessionProvider => switch (this) {
    AgentProviderType.codex || AgentProviderType.openAiCompatible => 'codex',
    AgentProviderType.claudeCode => 'claude-code',
    AgentProviderType.piAgent => 'pi-agent',
    AgentProviderType.deepSeekHarness => 'deepseek-harness',
    AgentProviderType.antigravity => 'antigravity',
    AgentProviderType.devecoCode => 'deveco-code',
  };

  // DevEco Code 与 Antigravity 一样依赖本机 CLI 登录态，无需 API Key。
  bool get usesCliDefaults =>
      this == AgentProviderType.antigravity ||
      this == AgentProviderType.devecoCode;

  // 仅 DevEco Code 屏蔽模型配置，Antigravity 开放模型列表与默认模型配置。
  bool get supportsModels => this != AgentProviderType.devecoCode;

  bool get allowEmptyDefault => this == AgentProviderType.antigravity;

  static AgentProviderType parse(Object? value) {
    final wireValue = value?.toString().trim() ?? '';
    for (final type in values) {
      if (type.wireValue == wireValue) {
        return type;
      }
    }
    throw FormatException('Unsupported provider type: $wireValue');
  }
}

class AgentProviderConfigModel {
  const AgentProviderConfigModel({
    required this.id,
    required this.type,
    required this.sessionProvider,
    required this.displayName,
    required this.enabled,
    required this.requiresApiKey,
    required this.hasApiKey,
    required this.models,
    required this.modelsSource,
    required this.order,
    this.capabilities = const ProviderCapabilitiesModel.safe(),
    this.baseUrl,
    this.updatedAt,
    this.providerName,
    this.command,
    this.homePath,
    this.defaultModel,
    this.permissionMode,
    this.autoApprove,
    this.modelProvider,
    this.modelApi = 'auto',
    this.modelCompat = const {},
    this.modelDefinitions = const [],
    this.thinkingLevel,
    this.sessionDir,
    this.trustMode,
    this.approvedTools = const [],
    this.plugins = const [],
  });

  static const maxModels = 256;

  final String id;
  final AgentProviderType type;
  final String sessionProvider;
  final String displayName;
  final bool enabled;
  final String? baseUrl;
  final bool requiresApiKey;
  final bool hasApiKey;
  final List<String> models;
  final String modelsSource;
  final DateTime? updatedAt;
  final int order;
  final ProviderCapabilitiesModel capabilities;
  final String? providerName;
  final String? command;
  final String? homePath;
  final String? defaultModel;
  final String? permissionMode;
  final bool? autoApprove;
  final String? modelProvider;
  final String modelApi;
  final Map<String, dynamic> modelCompat;
  final List<Map<String, dynamic>> modelDefinitions;
  final String? thinkingLevel;
  final String? sessionDir;
  final String? trustMode;
  final List<String> approvedTools;
  final List<String> plugins;

  factory AgentProviderConfigModel.fromJson(Map<String, dynamic> json) {
    final type = AgentProviderType.parse(json['type']);
    final id = json['id']?.toString().trim() ?? '';
    if (id.isEmpty) {
      throw const FormatException('Provider id is required.');
    }
    return AgentProviderConfigModel(
      id: id,
      type: type,
      sessionProvider:
          json['sessionProvider']?.toString().trim().isNotEmpty == true
          ? json['sessionProvider'].toString().trim()
          : type.sessionProvider,
      displayName: json['displayName']?.toString().trim() ?? '',
      enabled: json['enabled'] != false,
      baseUrl: _optionalString(json['baseUrl']),
      requiresApiKey: type == AgentProviderType.codex || type.usesCliDefaults
          ? false
          : json['requiresApiKey'] is bool
          ? json['requiresApiKey'] as bool
          : type != AgentProviderType.deepSeekHarness,
      hasApiKey:
          type != AgentProviderType.deepSeekHarness &&
          type != AgentProviderType.codex &&
          !type.usesCliDefaults &&
          json['hasApiKey'] == true,
      models: normalizeProviderStringList(json['models']),
      modelsSource: json['modelsSource']?.toString() == 'remote'
          ? 'remote'
          : 'manual',
      updatedAt: DateTime.tryParse(json['updatedAt']?.toString() ?? ''),
      order: _parseInt(json['order']),
      capabilities: ProviderCapabilitiesModel.resolve(
        json: json['capabilities'],
        providerType: type.wireValue,
        sessionProvider: json['sessionProvider']?.toString(),
      ),
      providerName: _optionalString(json['providerName']),
      command: _optionalString(json['command']),
      homePath: _optionalString(json['homePath']),
      defaultModel: _optionalString(json['defaultModel']),
      permissionMode: _optionalString(json['permissionMode']),
      autoApprove: json['autoApprove'] is bool
          ? json['autoApprove'] as bool
          : null,
      modelProvider: _optionalString(json['modelProvider']),
      modelApi: _optionalString(json['modelApi']) ?? 'auto',
      modelCompat: json['modelCompat'] is Map
          ? _copyProviderMap(json['modelCompat'] as Map)
          : const {},
      modelDefinitions: json['modelDefinitions'] is List
          ? (json['modelDefinitions'] as List)
                .whereType<Map>()
                .take(maxModels)
                .map(_copyProviderMap)
                .toList()
          : const [],
      thinkingLevel: _optionalString(json['thinkingLevel']),
      sessionDir: _optionalString(json['sessionDir']),
      trustMode: _optionalString(json['trustMode']),
      approvedTools: normalizeProviderStringList(json['approvedTools']),
      plugins: normalizeProviderStringList(json['plugins']),
    );
  }
}

class AgentProviderConfigDraft {
  const AgentProviderConfigDraft({
    required this.type,
    required this.displayName,
    this.baseUrl = '',
    this.apiKey = '',
    this.clearApiKey = false,
    this.models = const [],
    this.modelsSource = 'manual',
    this.providerName = '',
    this.enabled = true,
    this.command = '',
    this.homePath = '',
    this.defaultModel = '',
    this.permissionMode = 'default',
    this.autoApprove = false,
    this.modelProvider = '',
    this.modelApi = 'auto',
    this.modelCompat = const {},
    this.modelDefinitions = const [],
    this.thinkingLevel = 'medium',
    this.sessionDir = '',
    this.trustMode = 'ask',
    this.approvedTools = const [],
    this.plugins = const [],
  });

  final AgentProviderType type;
  final String displayName;
  final String baseUrl;
  final String apiKey;
  final bool clearApiKey;
  final List<String> models;
  final String modelsSource;
  final String providerName;
  final bool enabled;
  final String command;
  final String homePath;
  final String defaultModel;
  final String permissionMode;
  final bool autoApprove;
  final String modelProvider;
  final String modelApi;
  final Map<String, dynamic> modelCompat;
  final List<Map<String, dynamic>> modelDefinitions;
  final String thinkingLevel;
  final String sessionDir;
  final String trustMode;
  final List<String> approvedTools;
  final List<String> plugins;

  Map<String, dynamic> toJson({bool includeType = true}) {
    final requiresApiKey =
        type != AgentProviderType.deepSeekHarness &&
        type != AgentProviderType.codex;
    final common = <String, dynamic>{
      if (includeType) 'type': type.wireValue,
      'displayName': displayName.trim(),
      if (requiresApiKey && apiKey.trim().isNotEmpty) 'apiKey': apiKey.trim(),
      if (requiresApiKey && clearApiKey) 'clearApiKey': true,
      'models': normalizeProviderStringList(models),
      'defaultModel': defaultModel.trim(),
      'modelsSource': modelsSource == 'remote' ? 'remote' : 'manual',
    };
    switch (type) {
      case AgentProviderType.codex:
        return {...common, 'enabled': enabled};
      case AgentProviderType.openAiCompatible:
        return {
          ...common,
          'enabled': enabled,
          'providerName': providerName.trim(),
          'baseUrl': baseUrl.trim(),
        };
      case AgentProviderType.claudeCode:
        return {
          ...common,
          'enabled': enabled,
          'baseUrl': baseUrl.trim(),
          'command': command.trim(),
          'homePath': homePath.trim(),
          'permissionMode': permissionMode.trim(),
          'autoApprove': autoApprove,
        };
      case AgentProviderType.piAgent:
        return {
          ...common,
          'enabled': enabled,
          'baseUrl': baseUrl.trim(),
          'modelProvider': modelProvider.trim(),
          'modelApi': modelApi,
          'modelCompat': _copyProviderMap(modelCompat),
          'modelDefinitions': modelDefinitions
              .where(
                (model) =>
                    models.contains(model['id']) ||
                    model['id'] == defaultModel.trim(),
              )
              .map(_copyProviderMap)
              .toList(),
          'thinkingLevel': thinkingLevel.trim(),
          'sessionDir': sessionDir.trim(),
          'trustMode': trustMode.trim(),
          'approvedTools': normalizeProviderStringList(approvedTools),
        };
      case AgentProviderType.deepSeekHarness:
        return {
          ...common,
          'enabled': enabled,
          'baseUrl': baseUrl.trim(),
          'command': command.trim(),
          'homePath': homePath.trim(),
          'plugins': normalizeProviderStringList(plugins),
        };
      case AgentProviderType.antigravity:
        return {
          if (includeType) 'type': type.wireValue,
          'displayName': displayName.trim(),
          'enabled': enabled,
          'models': normalizeProviderStringList(models),
          'defaultModel': defaultModel.trim(),
          'modelsSource': modelsSource == 'remote' ? 'remote' : 'manual',
        };
      case AgentProviderType.devecoCode:
        // DevEco Code 复用 Antigravity 模式：仅名称与启用状态，登录态由本机 CLI 维护。
        return {
          if (includeType) 'type': type.wireValue,
          'displayName': displayName.trim(),
          'enabled': enabled,
        };
    }
  }
}

class ProviderTestResultModel {
  const ProviderTestResultModel({
    required this.ok,
    this.models = const [],
    this.version,
    this.message,
  });

  final bool ok;
  final List<String> models;
  final String? version;
  final String? message;

  factory ProviderTestResultModel.fromJson(Map<String, dynamic> json) {
    return ProviderTestResultModel(
      ok: json['ok'] == true,
      models: normalizeProviderStringList(json['models']),
      version: _optionalString(json['version']),
      message: _optionalString(json['message']),
    );
  }
}

List<String> normalizeProviderStringList(Object? value) {
  final source = value is Iterable ? value : const [];
  final result = <String>[];
  final seen = <String>{};
  for (final item in source) {
    final normalized = item.toString().trim();
    if (normalized.isEmpty || !seen.add(normalized)) {
      continue;
    }
    result.add(normalized);
    if (result.length >= AgentProviderConfigModel.maxModels) {
      break;
    }
  }
  return List.unmodifiable(result);
}

String? _optionalString(Object? value) {
  final normalized = value?.toString().trim() ?? '';
  return normalized.isEmpty ? null : normalized;
}

// 表单基线和请求快照含嵌套能力字段，必须与后续编辑分开。
Map<String, dynamic> _copyProviderMap(Map source) => source.map(
  (key, value) => MapEntry(
    key.toString(),
    value is Map
        ? _copyProviderMap(value)
        : value is List
        ? value
              .map((item) => item is Map ? _copyProviderMap(item) : item)
              .toList()
        : value,
  ),
);

int _parseInt(Object? value) {
  if (value is int) {
    return value;
  }
  return int.tryParse(value?.toString() ?? '') ?? 0;
}
