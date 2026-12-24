class CodexExtensionErrorModel {
  const CodexExtensionErrorModel({required this.message});

  final String message;

  factory CodexExtensionErrorModel.fromJson(Map<String, dynamic> json) {
    return CodexExtensionErrorModel(message: json['message']?.toString() ?? '');
  }
}

class CodexExtensionListModel<T> {
  const CodexExtensionListModel({
    required this.items,
    required this.truncated,
    required this.errors,
    this.supported = true,
    this.accountType,
    this.emptyReason,
  });

  final List<T> items;
  final bool truncated;
  final List<CodexExtensionErrorModel> errors;
  final bool supported;
  final String? accountType;
  final String? emptyReason;

  factory CodexExtensionListModel.fromJson(
    Map<String, dynamic> json,
    T Function(Map<String, dynamic> json) parseItem,
  ) {
    return CodexExtensionListModel<T>(
      items: ((json['items'] as List?) ?? const [])
          .whereType<Map>()
          .map((item) => parseItem(item.cast<String, dynamic>()))
          .toList(growable: false),
      truncated: json['truncated'] == true,
      errors: ((json['errors'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) =>
                CodexExtensionErrorModel.fromJson(item.cast<String, dynamic>()),
          )
          .toList(growable: false),
      supported: json['supported'] != false,
      accountType: _optionalString(json['accountType']),
      emptyReason: _optionalString(json['emptyReason']),
    );
  }
}

class CodexSkillDependencyModel {
  const CodexSkillDependencyModel({
    required this.type,
    required this.value,
    this.description,
  });

  final String type;
  final String value;
  final String? description;

  factory CodexSkillDependencyModel.fromJson(Map<String, dynamic> json) {
    return CodexSkillDependencyModel(
      type: json['type']?.toString() ?? '',
      value: json['value']?.toString() ?? '',
      description: _optionalString(json['description']),
    );
  }
}

class CodexSkillModel {
  const CodexSkillModel({
    required this.id,
    required this.name,
    required this.displayName,
    required this.description,
    required this.enabled,
    required this.scope,
    required this.dependencies,
    this.shortDescription,
    this.brandColor,
    this.defaultPrompt,
  });

  final String id;
  final String name;
  final String displayName;
  final String description;
  final String? shortDescription;
  final bool enabled;
  final String scope;
  final String? brandColor;
  final String? defaultPrompt;
  final List<CodexSkillDependencyModel> dependencies;

  bool get isAvailable => enabled;

  factory CodexSkillModel.fromJson(Map<String, dynamic> json) {
    final name = json['name']?.toString() ?? '';
    return CodexSkillModel(
      id: json['id']?.toString() ?? '',
      name: name,
      displayName: _optionalString(json['displayName']) ?? name,
      description: json['description']?.toString() ?? '',
      shortDescription: _optionalString(json['shortDescription']),
      enabled: json['enabled'] == true,
      scope: json['scope']?.toString() ?? 'user',
      brandColor: _optionalString(json['brandColor']),
      defaultPrompt: _optionalString(json['defaultPrompt']),
      dependencies: ((json['dependencies'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => CodexSkillDependencyModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
    );
  }
}

class CodexPluginModel {
  const CodexPluginModel({
    required this.id,
    required this.name,
    required this.displayName,
    required this.marketplaceName,
    required this.installed,
    required this.enabled,
    required this.installPolicy,
    required this.capabilities,
    required this.keywords,
    this.description,
    this.availability,
    this.version,
    this.localVersion,
    this.logoUrl,
    this.logoUrlDark,
    this.brandColor,
    this.sourceType = 'unknown',
  });

  final String id;
  final String name;
  final String displayName;
  final String? description;
  final String marketplaceName;
  final bool installed;
  final bool enabled;
  final String installPolicy;
  final String? availability;
  final String? version;
  final String? localVersion;
  final String? logoUrl;
  final String? logoUrlDark;
  final String? brandColor;
  final String sourceType;
  final List<String> capabilities;
  final List<String> keywords;

  factory CodexPluginModel.fromJson(Map<String, dynamic> json) {
    final name = json['name']?.toString() ?? '';
    return CodexPluginModel(
      id: json['id']?.toString() ?? '',
      name: name,
      displayName: _optionalString(json['displayName']) ?? name,
      description: _optionalString(json['description']),
      marketplaceName: json['marketplaceName']?.toString() ?? '',
      installed: json['installed'] == true,
      enabled: json['enabled'] == true,
      installPolicy: json['installPolicy']?.toString() ?? '',
      availability: _optionalString(json['availability']),
      version: _optionalString(json['version']),
      localVersion: _optionalString(json['localVersion']),
      logoUrl: _optionalString(json['logoUrl']),
      logoUrlDark: _optionalString(json['logoUrlDark']),
      brandColor: _optionalString(json['brandColor']),
      sourceType: _safePluginSourceType(json['sourceType']),
      capabilities: _stringList(json['capabilities']),
      keywords: _stringList(json['keywords']),
    );
  }
}

class CodexPluginSkillModel {
  const CodexPluginSkillModel({
    required this.name,
    required this.description,
    required this.enabled,
  });

  final String name;
  final String description;
  final bool enabled;

  factory CodexPluginSkillModel.fromJson(Map<String, dynamic> json) {
    return CodexPluginSkillModel(
      name: json['name']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      enabled: json['enabled'] == true,
    );
  }
}

class CodexPluginAppModel {
  const CodexPluginAppModel({
    required this.id,
    required this.name,
    this.description,
  });

  final String id;
  final String name;
  final String? description;

  factory CodexPluginAppModel.fromJson(Map<String, dynamic> json) {
    return CodexPluginAppModel(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      description: _optionalString(json['description']),
    );
  }
}

class CodexPluginHookModel {
  const CodexPluginHookModel({required this.event, this.command});

  final String event;
  final String? command;

  factory CodexPluginHookModel.fromJson(Map<String, dynamic> json) {
    return CodexPluginHookModel(
      event: json['event']?.toString() ?? '',
      command: _optionalString(json['command']),
    );
  }
}

class CodexPluginDetailModel extends CodexPluginModel {
  const CodexPluginDetailModel({
    required super.id,
    required super.name,
    required super.displayName,
    required super.marketplaceName,
    required super.installed,
    required super.enabled,
    required super.installPolicy,
    required super.capabilities,
    required super.keywords,
    required this.skills,
    required this.mcpServers,
    required this.apps,
    required this.hooks,
    required this.defaultPrompts,
    super.description,
    super.availability,
    super.version,
    super.localVersion,
    super.logoUrl,
    super.logoUrlDark,
    super.brandColor,
    super.sourceType,
    this.longDescription,
  });

  final String? longDescription;
  final List<CodexPluginSkillModel> skills;
  final List<String> mcpServers;
  final List<CodexPluginAppModel> apps;
  final List<CodexPluginHookModel> hooks;
  final List<String> defaultPrompts;

  factory CodexPluginDetailModel.fromJson(Map<String, dynamic> json) {
    final base = CodexPluginModel.fromJson(json);
    return CodexPluginDetailModel(
      id: base.id,
      name: base.name,
      displayName: base.displayName,
      marketplaceName: base.marketplaceName,
      installed: base.installed,
      enabled: base.enabled,
      installPolicy: base.installPolicy,
      capabilities: base.capabilities,
      keywords: base.keywords,
      description: base.description,
      availability: base.availability,
      version: base.version,
      localVersion: base.localVersion,
      logoUrl: base.logoUrl,
      logoUrlDark: base.logoUrlDark,
      brandColor: base.brandColor,
      sourceType: base.sourceType,
      longDescription: _optionalString(json['longDescription']),
      skills: _mapList(json['skills'], CodexPluginSkillModel.fromJson),
      mcpServers: _stringList(json['mcpServers']),
      apps: _mapList(json['apps'], CodexPluginAppModel.fromJson),
      hooks: _mapList(json['hooks'], CodexPluginHookModel.fromJson),
      defaultPrompts: _stringList(json['defaultPrompts']),
    );
  }
}

class CodexMcpServerModel {
  const CodexMcpServerModel({
    required this.name,
    required this.authStatus,
    required this.toolCount,
    required this.resourceCount,
    this.title,
    this.description,
    this.version,
  });

  final String name;
  final String? title;
  final String? description;
  final String? version;
  final String authStatus;
  final int toolCount;
  final int resourceCount;

  factory CodexMcpServerModel.fromJson(Map<String, dynamic> json) {
    return CodexMcpServerModel(
      name: json['name']?.toString() ?? '',
      title: _optionalString(json['title']),
      description: _optionalString(json['description']),
      version: _optionalString(json['version']),
      authStatus: json['authStatus']?.toString() ?? 'unsupported',
      toolCount: (json['toolCount'] as num?)?.toInt() ?? 0,
      resourceCount: (json['resourceCount'] as num?)?.toInt() ?? 0,
    );
  }
}

class CodexAppModel {
  const CodexAppModel({
    required this.id,
    required this.name,
    required this.isAccessible,
    required this.isEnabled,
    required this.runtimeEnabled,
    required this.callable,
    required this.pluginDisplayNames,
    this.description,
    this.installUrl,
    this.runtimeName,
    this.logoUrl,
    this.logoUrlDark,
  });

  final String id;
  final String name;
  final String? description;
  final String? installUrl;
  final bool isAccessible;
  final bool isEnabled;
  final bool runtimeEnabled;
  final bool callable;
  final String? runtimeName;
  final String? logoUrl;
  final String? logoUrlDark;
  final List<String> pluginDisplayNames;

  factory CodexAppModel.fromJson(Map<String, dynamic> json) {
    return CodexAppModel(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      description: _optionalString(json['description']),
      installUrl: _optionalString(json['installUrl']),
      isAccessible: json['isAccessible'] == true,
      isEnabled: json['isEnabled'] != false,
      runtimeEnabled: json['runtimeEnabled'] == true,
      callable: json['callable'] == true,
      runtimeName: _optionalString(json['runtimeName']),
      logoUrl: _optionalString(json['logoUrl']),
      logoUrlDark: _optionalString(json['logoUrlDark']),
      pluginDisplayNames: _stringList(json['pluginDisplayNames']),
    );
  }
}

class CodexHookModel {
  const CodexHookModel({
    required this.id,
    required this.name,
    required this.eventName,
    required this.handlerType,
    required this.enabled,
    required this.managed,
    required this.source,
    required this.trustStatus,
    required this.timeoutSec,
    this.pluginId,
    this.matcher,
    this.statusMessage,
  });

  final String id;
  final String name;
  final String eventName;
  final String handlerType;
  final bool enabled;
  final bool managed;
  final String source;
  final String trustStatus;
  final int timeoutSec;
  final String? pluginId;
  final String? matcher;
  final String? statusMessage;

  factory CodexHookModel.fromJson(Map<String, dynamic> json) {
    return CodexHookModel(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      eventName: json['eventName']?.toString() ?? '',
      handlerType: json['handlerType']?.toString() ?? '',
      enabled: json['enabled'] == true,
      managed: json['managed'] == true,
      source: json['source']?.toString() ?? '',
      trustStatus: json['trustStatus']?.toString() ?? '',
      timeoutSec: (json['timeoutSec'] as num?)?.toInt() ?? 0,
      pluginId: _optionalString(json['pluginId']),
      matcher: _optionalString(json['matcher']),
      statusMessage: _optionalString(json['statusMessage']),
    );
  }
}

class CodexPluginInstallResultModel {
  const CodexPluginInstallResultModel({
    required this.authPolicy,
    required this.appsNeedingAuth,
  });

  final String authPolicy;
  final List<CodexPluginAppModel> appsNeedingAuth;

  factory CodexPluginInstallResultModel.fromJson(Map<String, dynamic> json) {
    return CodexPluginInstallResultModel(
      authPolicy: json['authPolicy']?.toString() ?? 'ON_USE',
      appsNeedingAuth: _mapList(
        json['appsNeedingAuth'],
        CodexPluginAppModel.fromJson,
      ),
    );
  }
}

String? _optionalString(Object? value) {
  final text = value?.toString().trim() ?? '';
  return text.isEmpty ? null : text;
}

String _safePluginSourceType(Object? value) {
  final type = value?.toString().trim() ?? '';
  return const {'local', 'git', 'npm', 'remote'}.contains(type)
      ? type
      : 'unknown';
}

List<String> _stringList(Object? value) {
  return ((value as List?) ?? const [])
      .map((item) => item.toString().trim())
      .where((item) => item.isNotEmpty)
      .toList(growable: false);
}

List<T> _mapList<T>(
  Object? value,
  T Function(Map<String, dynamic> json) parser,
) {
  return ((value as List?) ?? const [])
      .whereType<Map>()
      .map((item) => parser(item.cast<String, dynamic>()))
      .toList(growable: false);
}
