enum ExtensionRuntimeType {
  codex,
  claudeCode,
  deepSeekHarness,
  piAgent,
  unknown;

  factory ExtensionRuntimeType.fromWireValue(Object? value) {
    return switch (value?.toString()) {
      'codex' => ExtensionRuntimeType.codex,
      'claude-code' => ExtensionRuntimeType.claudeCode,
      'deepseek-harness' => ExtensionRuntimeType.deepSeekHarness,
      'pi-agent' => ExtensionRuntimeType.piAgent,
      _ => ExtensionRuntimeType.unknown,
    };
  }
}

enum ExtensionCategoryMode {
  manage,
  read,
  contextRequired,
  unavailable,
  unknown;

  factory ExtensionCategoryMode.fromWireValue(Object? value) {
    return switch (value?.toString()) {
      'manage' => ExtensionCategoryMode.manage,
      'read' => ExtensionCategoryMode.read,
      'context-required' => ExtensionCategoryMode.contextRequired,
      'unavailable' => ExtensionCategoryMode.unavailable,
      _ => ExtensionCategoryMode.unknown,
    };
  }
}

enum ExtensionSourceAvailability {
  available,
  disabled,
  unavailable,
  isolated,
  unknown;

  factory ExtensionSourceAvailability.fromWireValue(Object? value) {
    return switch (value?.toString()) {
      'available' => ExtensionSourceAvailability.available,
      'disabled' => ExtensionSourceAvailability.disabled,
      'unavailable' => ExtensionSourceAvailability.unavailable,
      'isolated' => ExtensionSourceAvailability.isolated,
      _ => ExtensionSourceAvailability.unknown,
    };
  }
}

class ExtensionCategoryModel {
  const ExtensionCategoryModel({
    required this.id,
    required this.label,
    required this.mode,
    required this.requiresWorkspace,
    this.reason,
  });

  final String id;
  final String label;
  final ExtensionCategoryMode mode;
  final bool requiresWorkspace;
  final String? reason;

  factory ExtensionCategoryModel.fromJson(Map<String, dynamic> json) {
    return ExtensionCategoryModel(
      id: json['id']?.toString() ?? '',
      label: json['label']?.toString() ?? '',
      mode: ExtensionCategoryMode.fromWireValue(json['mode']),
      requiresWorkspace: json['requiresWorkspace'] == true,
      reason: _optionalString(json['reason']),
    );
  }
}

class ExtensionSourceModel {
  const ExtensionSourceModel({
    required this.sourceId,
    required this.runtime,
    required this.displayName,
    required this.enabled,
    required this.availability,
    required this.categories,
    this.providerId,
    this.providerType,
    this.statusMessage,
  });

  static const String codexSourceId = 'codex:gateway';

  final String sourceId;
  final String? providerId;
  final String? providerType;
  final ExtensionRuntimeType runtime;
  final String displayName;
  final bool enabled;
  final ExtensionSourceAvailability availability;
  final String? statusMessage;
  final List<ExtensionCategoryModel> categories;

  bool get isCodex => runtime == ExtensionRuntimeType.codex;

  factory ExtensionSourceModel.fromJson(Map<String, dynamic> json) {
    return ExtensionSourceModel(
      sourceId: json['sourceId']?.toString() ?? '',
      providerId: _optionalString(json['providerId']),
      providerType: _optionalString(json['providerType']),
      runtime: ExtensionRuntimeType.fromWireValue(json['runtimeType']),
      displayName: json['displayName']?.toString() ?? '',
      enabled: json['enabled'] == true,
      availability: ExtensionSourceAvailability.fromWireValue(
        json['availability'],
      ),
      statusMessage: _optionalString(json['statusMessage']),
      categories: ((json['categories'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) =>
                ExtensionCategoryModel.fromJson(item.cast<String, dynamic>()),
          )
          .where((item) => item.id.isNotEmpty)
          .toList(growable: false),
    );
  }
}

class RuntimeExtensionItemModel {
  const RuntimeExtensionItemModel({
    required this.kind,
    required this.id,
    required this.name,
    this.displayName,
    this.description,
    this.scope,
    this.enabled,
    this.status,
    this.revision,
    this.model,
    this.pluginName,
    this.isDefault,
    this.authorable,
    this.modelInvocable,
  });

  final String kind;
  final String id;
  final String name;
  final String? displayName;
  final String? description;
  final String? scope;
  final bool? enabled;
  final String? status;
  final String? revision;

  /// Agent 定义里固定的模型；继承会话模型时为空。
  final String? model;

  /// 插件提供的扩展所属插件名，用于区分同名项。
  final String? pluginName;
  final bool? isDefault;
  final bool? authorable;
  final bool? modelInvocable;

  String get effectiveDisplayName {
    final display = displayName?.trim() ?? '';
    return display.isNotEmpty ? display : name;
  }

  factory RuntimeExtensionItemModel.fromJson(Map<String, dynamic> json) {
    return RuntimeExtensionItemModel(
      kind: json['kind']?.toString() ?? '',
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      displayName: _optionalString(json['displayName']),
      description: _optionalString(json['description']),
      scope: _optionalString(json['scope']),
      enabled: _optionalBool(json['enabled']),
      status: _optionalString(json['status']),
      revision: _optionalString(json['revision']),
      model: _optionalString(json['model']),
      pluginName: _optionalString(json['pluginName']),
      isDefault: _optionalBool(json['isDefault']),
      authorable: _optionalBool(json['authorable']),
      modelInvocable: _optionalBool(json['modelInvocable']),
    );
  }
}

class RuntimeExtensionErrorModel {
  const RuntimeExtensionErrorModel({required this.message});

  final String message;

  factory RuntimeExtensionErrorModel.fromJson(Map<String, dynamic> json) {
    return RuntimeExtensionErrorModel(
      message: json['message']?.toString() ?? '',
    );
  }
}

class RuntimeExtensionListModel {
  const RuntimeExtensionListModel({
    required this.sourceId,
    required this.category,
    required this.mode,
    required this.items,
    required this.truncated,
    required this.errors,
    this.statusMessage,
  });

  final String sourceId;
  final String category;
  final ExtensionCategoryMode mode;
  final List<RuntimeExtensionItemModel> items;
  final bool truncated;
  final List<RuntimeExtensionErrorModel> errors;
  final String? statusMessage;

  factory RuntimeExtensionListModel.fromJson(Map<String, dynamic> json) {
    return RuntimeExtensionListModel(
      sourceId: json['sourceId']?.toString() ?? '',
      category: json['category']?.toString() ?? '',
      mode: ExtensionCategoryMode.fromWireValue(json['mode']),
      items: ((json['items'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => RuntimeExtensionItemModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      truncated: json['truncated'] == true,
      errors: ((json['errors'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => RuntimeExtensionErrorModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .where((item) => item.message.isNotEmpty)
          .toList(growable: false),
      statusMessage: _optionalString(json['statusMessage']),
    );
  }
}

String? _optionalString(Object? value) {
  final text = value?.toString().trim() ?? '';
  return text.isEmpty ? null : text;
}

bool? _optionalBool(Object? value) {
  return value is bool ? value : null;
}
