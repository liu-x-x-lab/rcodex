import 'package:meta/meta.dart';

@immutable
final class PluginSettingOptionModel {
  const PluginSettingOptionModel({
    required this.value,
    required this.label,
  });

  final String value;
  final String label;

  factory PluginSettingOptionModel.fromDynamic(Object? raw) {
    if (raw is Map) {
      final v = raw['value']?.toString() ?? '';
      final l = raw['label']?.toString();
      return PluginSettingOptionModel(
        value: v,
        label: (l != null && l.isNotEmpty) ? l : v,
      );
    }
    final str = raw?.toString() ?? '';
    return PluginSettingOptionModel(value: str, label: str);
  }
}

@immutable
final class PluginSettingFieldModel {
  const PluginSettingFieldModel({
    required this.key,
    required this.label,
    required this.type,
    this.description,
    this.placeholder,
    this.required = false,
    this.secret = false,
    this.defaultValue,
    this.options = const [],
    this.min,
    this.max,
    this.step,
  });

  final String key;
  final String label;
  final String type;
  final String? description;
  final String? placeholder;
  final bool required;
  final bool secret;
  final Object? defaultValue;
  final List<PluginSettingOptionModel> options;
  final num? min;
  final num? max;
  final num? step;

  bool get isSecretField => secret || type == 'password';

  factory PluginSettingFieldModel.fromJson(Map<String, dynamic> json) =>
      PluginSettingFieldModel(
        key: json['key']?.toString() ?? '',
        label: json['label']?.toString() ?? '',
        type: json['type']?.toString() ?? 'string',
        description: json['description']?.toString(),
        placeholder: json['placeholder']?.toString(),
        required: json['required'] == true,
        secret: json['secret'] == true,
        defaultValue: json['default'],
        options: ((json['options'] as List?) ?? const [])
            .map(PluginSettingOptionModel.fromDynamic)
            .toList(growable: false),
        min: json['min'] is num ? json['min'] as num : null,
        max: json['max'] is num ? json['max'] as num : null,
        step: json['step'] is num ? json['step'] as num : null,
      );
}

@immutable
final class PluginHookCapabilityModel {
  const PluginHookCapabilityModel({
    this.id,
    this.events = const [],
    this.mode,
  });

  final String? id;
  final List<String> events;
  final String? mode;

  factory PluginHookCapabilityModel.fromJson(Map<String, dynamic> json) =>
      PluginHookCapabilityModel(
        id: json['id']?.toString(),
        events: _stringList(json['events']),
        mode: json['mode']?.toString(),
      );
}

@immutable
final class PluginFileViewerCapabilityModel {
  const PluginFileViewerCapabilityModel({
    required this.id,
    required this.title,
    this.extensions = const [],
    this.effectiveMode = 'offline',
    this.effectiveOrigin,
    this.embedUrl,
    this.embedProtocol = 'rcodex-v1',
    this.contentFormat = 'text',
    this.maxFileSizeBytes = 0,
    this.editable = false,
    this.exports = const [],
    this.paperThemes = false,
    this.multiPage = false,
    this.configError,
  });

  final String id;
  final String title;
  final List<String> extensions;
  final String effectiveMode;
  final String? effectiveOrigin;
  final String? embedUrl;
  final String embedProtocol;
  final String contentFormat;
  final int maxFileSizeBytes;
  final bool editable;
  final List<String> exports;
  final bool paperThemes;
  final bool multiPage;
  final String? configError;

  factory PluginFileViewerCapabilityModel.fromJson(Map<String, dynamic> json) {
    final caps = json['capabilities'] is Map
        ? (json['capabilities'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    return PluginFileViewerCapabilityModel(
      id: json['id']?.toString() ?? '',
      title: json['title']?.toString() ?? '',
      extensions: _stringList(json['extensions']),
      effectiveMode: json['effectiveMode']?.toString() ?? 'offline',
      effectiveOrigin: json['effectiveOrigin']?.toString(),
      embedUrl: json['embedUrl']?.toString(),
      embedProtocol: json['embedProtocol']?.toString() ?? 'rcodex-v1',
      contentFormat: json['contentFormat']?.toString() ?? 'text',
      maxFileSizeBytes: _parseInt(json['maxFileSizeBytes']),
      editable: json['editable'] == true,
      exports: _stringList(json['exports']),
      paperThemes: caps['paperThemes'] == true,
      multiPage: caps['multiPage'] == true,
      configError: json['configError']?.toString(),
    );
  }
}

@immutable
final class PluginUiOverrideModel {
  const PluginUiOverrideModel({
    this.placement,
    this.displayMode,
    this.openMode,
  });

  final String? placement;
  final String? displayMode;
  final String? openMode;

  factory PluginUiOverrideModel.fromJson(Map<String, dynamic> json) =>
      PluginUiOverrideModel(
        placement: json['placement']?.toString(),
        displayMode: json['displayMode']?.toString(),
        openMode: json['openMode']?.toString(),
      );

  Map<String, dynamic> toJson() => {
    if (placement != null) 'placement': placement,
    if (displayMode != null) 'displayMode': displayMode,
    if (openMode != null) 'openMode': openMode,
  };
}

@immutable
final class PluginPanelDefModel {
  const PluginPanelDefModel({
    required this.id,
    required this.title,
    this.icon,
    this.logo,
    this.logoDataUri,
    required this.location,
    this.placement,
    this.allowedPlacements = const [],
    this.openMode,
    this.displayMode,
    this.entry,
    this.defaultWidth,
  });

  final String id;
  final String title;
  final String? icon;
  final String? logo;
  final String? logoDataUri;
  final String location;
  final String? placement;
  final List<String> allowedPlacements;
  final String? openMode;
  final String? displayMode;
  final String? entry;
  final int? defaultWidth;

  factory PluginPanelDefModel.fromJson(Map<String, dynamic> json) =>
      PluginPanelDefModel(
        id: json['id']?.toString() ?? '',
        title: json['title']?.toString() ?? '',
        icon: json['icon']?.toString(),
        logo: json['logo']?.toString(),
        logoDataUri: json['logoDataUri']?.toString(),
        location: json['location']?.toString() ?? 'page',
        placement: json['placement']?.toString(),
        allowedPlacements: _stringList(json['allowedPlacements']),
        openMode: json['openMode']?.toString(),
        displayMode: json['displayMode']?.toString(),
        entry: json['entry']?.toString(),
        defaultWidth: _nullableInt(json['defaultWidth']),
      );
}

@immutable
final class PluginCommandDefModel {
  const PluginCommandDefModel({
    required this.id,
    required this.title,
    this.shortcut,
    this.when,
    this.handler,
    this.panelId,
  });

  final String id;
  final String title;
  final String? shortcut;
  final String? when;
  final String? handler;
  final String? panelId;

  factory PluginCommandDefModel.fromJson(Map<String, dynamic> json) =>
      PluginCommandDefModel(
        id: json['id']?.toString() ?? '',
        title: json['title']?.toString() ?? '',
        shortcut: json['shortcut']?.toString(),
        when: json['when']?.toString(),
        handler: json['handler']?.toString(),
        panelId: json['panelId']?.toString(),
      );
}

@immutable
final class PluginRecommendedSkillModel {
  const PluginRecommendedSkillModel({
    required this.id,
    required this.name,
    this.repoUrl,
    this.reason,
  });

  final String id;
  final String name;
  final String? repoUrl;
  final String? reason;

  factory PluginRecommendedSkillModel.fromJson(Map<String, dynamic> json) =>
      PluginRecommendedSkillModel(
        id: json['id']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        repoUrl: json['repoUrl']?.toString(),
        reason: json['reason']?.toString(),
      );
}

@immutable
final class PluginCapabilitiesModel {
  const PluginCapabilitiesModel({
    this.skills = const [],
    this.mcpServers = const [],
    this.hooks = const [],
    this.fileViewers = const [],
    this.panels = const [],
    this.commands = const [],
    this.declaredCapabilities = const [],
  });

  final List<String> skills;
  final List<String> mcpServers;
  final List<PluginHookCapabilityModel> hooks;
  final List<PluginFileViewerCapabilityModel> fileViewers;
  final List<PluginPanelDefModel> panels;
  final List<PluginCommandDefModel> commands;
  final List<String> declaredCapabilities;

  factory PluginCapabilitiesModel.fromJson(Map<String, dynamic> json) =>
      PluginCapabilitiesModel(
        skills: _stringList(json['skills']),
        mcpServers: _stringList(json['mcpServers']),
        hooks: ((json['hooks'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => PluginHookCapabilityModel.fromJson(
                item.cast<String, dynamic>(),
              ),
            )
            .toList(growable: false),
        fileViewers: ((json['fileViewers'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => PluginFileViewerCapabilityModel.fromJson(
                item.cast<String, dynamic>(),
              ),
            )
            .toList(growable: false),
        panels: ((json['panels'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) =>
                  PluginPanelDefModel.fromJson(item.cast<String, dynamic>()),
            )
            .toList(growable: false),
        commands: ((json['commands'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) =>
                  PluginCommandDefModel.fromJson(item.cast<String, dynamic>()),
            )
            .toList(growable: false),
        declaredCapabilities: _stringList(json['declaredCapabilities']),
      );
}

@immutable
final class PluginHookLogEntryModel {
  const PluginHookLogEntryModel({
    this.id,
    this.timestamp,
    this.hookId,
    required this.event,
    required this.status,
    this.durationMs,
    this.error,
    this.output,
  });

  final String? id;
  final String? timestamp;
  final String? hookId;
  final String event;
  final String status;
  final int? durationMs;
  final String? error;
  final String? output;

  factory PluginHookLogEntryModel.fromJson(Map<String, dynamic> json) =>
      PluginHookLogEntryModel(
        id: json['id']?.toString(),
        timestamp: (json['timestamp'] ?? json['ts'])?.toString(),
        hookId: json['hookId']?.toString(),
        event: json['event']?.toString() ?? '',
        status: json['status']?.toString() ?? '',
        durationMs: _nullableInt(json['durationMs']),
        error: json['error']?.toString(),
        output: json['output']?.toString(),
      );
}

@immutable
final class UserPluginModel {
  const UserPluginModel({
    required this.id,
    required this.name,
    this.version,
    this.description,
    this.author,
    this.homepage,
    this.schemaVersion,
    this.trustTier,
    this.profile,
    this.dirPath,
    this.pluginDir,
    this.source = 'local',
    this.repoUrl,
    this.ref,
    this.sourceCommitSha,
    this.enabled = false,
    this.manifestError,
    this.needsPermissionConfirm = false,
    this.declaredCapabilities = const [],
    this.approvedCapabilities = const [],
    this.addedCapabilities = const [],
    this.networkEgressAllowlist = const [],
    this.externalOrigins = const [],
    this.missingRequiredSettings = const [],
    this.recommendedSkills = const [],
    this.availableUpdateVersion,
    this.availableUpdateChangelog,
    this.latestVersion,
    this.latestCommitSha,
    this.hasUpdate = false,
    this.updateKind,
    this.lastUpdateCheckedAt,
    this.updateCheckError,
    this.previousVersion,
    this.canRollback = false,
    this.capabilities,
    this.settingsSchema = const [],
    this.settings = const {},
    this.uiOverrides = const {},
    this.configuredSecrets = const [],
    this.circuitOpen = false,
    this.consecutiveFailures,
    this.lastError,
    this.recentLogs = const [],
  });

  final String id;
  final String name;
  final String? version;
  final String? description;
  final String? author;
  final String? homepage;
  final int? schemaVersion;
  final String? trustTier;
  final String? profile;
  final String? dirPath;
  final String? pluginDir;
  final String source;
  final String? repoUrl;
  final String? ref;
  final String? sourceCommitSha;
  final bool enabled;
  final String? manifestError;
  final bool needsPermissionConfirm;
  final List<String> declaredCapabilities;
  final List<String> approvedCapabilities;
  final List<String> addedCapabilities;
  final List<String> networkEgressAllowlist;
  final List<String> externalOrigins;
  final List<String> missingRequiredSettings;
  final List<PluginRecommendedSkillModel> recommendedSkills;
  final String? availableUpdateVersion;
  final String? availableUpdateChangelog;
  final String? latestVersion;
  final String? latestCommitSha;
  final bool hasUpdate;
  final String? updateKind;
  final String? lastUpdateCheckedAt;
  final String? updateCheckError;
  final String? previousVersion;
  final bool canRollback;
  final PluginCapabilitiesModel? capabilities;
  final List<PluginSettingFieldModel> settingsSchema;
  final Map<String, dynamic> settings;
  final Map<String, PluginUiOverrideModel> uiOverrides;
  final List<String> configuredSecrets;
  final bool circuitOpen;
  final int? consecutiveFailures;
  final String? lastError;
  final List<PluginHookLogEntryModel> recentLogs;

  factory UserPluginModel.fromJson(Map<String, dynamic> json) {
    final availUpdate = json['availableUpdate'] is Map
        ? (json['availableUpdate'] as Map).cast<String, dynamic>()
        : null;
    final rawOverrides = json['uiOverrides'];
    final overrides = <String, PluginUiOverrideModel>{};
    if (rawOverrides is Map) {
      for (final entry in rawOverrides.entries) {
        if (entry.value is Map) {
          overrides[entry.key.toString()] = PluginUiOverrideModel.fromJson(
            (entry.value as Map).cast<String, dynamic>(),
          );
        }
      }
    }
    return UserPluginModel(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      version: json['version']?.toString(),
      description: json['description']?.toString(),
      author: json['author']?.toString(),
      homepage: json['homepage']?.toString(),
      schemaVersion: _nullableInt(json['schemaVersion']),
      trustTier: json['trustTier']?.toString(),
      profile: json['profile']?.toString(),
      dirPath: json['dirPath']?.toString(),
      pluginDir: json['pluginDir']?.toString(),
      source: json['source']?.toString() ?? 'local',
      repoUrl: json['repoUrl']?.toString(),
      ref: json['ref']?.toString(),
      sourceCommitSha: json['sourceCommitSha']?.toString(),
      enabled: json['enabled'] == true,
      manifestError: json['manifestError']?.toString(),
      needsPermissionConfirm: json['needsPermissionConfirm'] == true,
      declaredCapabilities: _stringList(json['declaredCapabilities']),
      approvedCapabilities: _stringList(json['approvedCapabilities']),
      addedCapabilities: _stringList(json['addedCapabilities']),
      networkEgressAllowlist: _stringList(json['networkEgressAllowlist']),
      externalOrigins: _stringList(json['externalOrigins']),
      missingRequiredSettings: _stringList(json['missingRequiredSettings']),
      recommendedSkills: ((json['recommendedSkills'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => PluginRecommendedSkillModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      availableUpdateVersion: availUpdate?['version']?.toString(),
      availableUpdateChangelog: availUpdate?['changelog']?.toString(),
      latestVersion: json['latestVersion']?.toString(),
      latestCommitSha: json['latestCommitSha']?.toString(),
      hasUpdate: json['hasUpdate'] == true,
      updateKind: json['updateKind']?.toString(),
      lastUpdateCheckedAt: json['lastUpdateCheckedAt']?.toString(),
      updateCheckError: json['updateCheckError']?.toString(),
      previousVersion: json['previousVersion']?.toString(),
      canRollback: json['canRollback'] == true,
      capabilities: json['capabilities'] is Map
          ? PluginCapabilitiesModel.fromJson(
              (json['capabilities'] as Map).cast<String, dynamic>(),
            )
          : null,
      settingsSchema: ((json['settingsSchema'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => PluginSettingFieldModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      settings: json['settings'] is Map
          ? Map<String, dynamic>.unmodifiable(
              (json['settings'] as Map).cast<String, dynamic>(),
            )
          : const {},
      uiOverrides: Map.unmodifiable(overrides),
      configuredSecrets: _stringList(json['configuredSecrets']),
      circuitOpen: json['circuitOpen'] == true,
      consecutiveFailures: _nullableInt(json['consecutiveFailures']),
      lastError: json['lastError']?.toString(),
      recentLogs: ((json['recentLogs'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => PluginHookLogEntryModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
    );
  }
}

@immutable
final class UserPluginsListResponse {
  const UserPluginsListResponse({
    this.pluginsDir = '',
    this.maxPlugins = 50,
    required this.plugins,
  });

  final String pluginsDir;
  final int maxPlugins;
  final List<UserPluginModel> plugins;

  factory UserPluginsListResponse.fromJson(Map<String, dynamic> json) =>
      UserPluginsListResponse(
        pluginsDir: json['pluginsDir']?.toString() ?? '',
        maxPlugins: _parseInt(json['maxPlugins'], fallback: 50),
        plugins: ((json['plugins'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => UserPluginModel.fromJson(item.cast<String, dynamic>()),
            )
            .toList(growable: false),
      );
}

@immutable
final class PluginMarketplaceSourceModel {
  const PluginMarketplaceSourceModel({
    required this.id,
    required this.name,
    required this.url,
    this.ref,
    this.builtin = false,
    this.verified = false,
    this.stale = false,
    this.lastError,
    this.cachedAt,
    this.pluginCount,
  });

  final String id;
  final String name;
  final String url;
  final String? ref;
  final bool builtin;
  final bool verified;
  final bool stale;
  final String? lastError;
  final String? cachedAt;
  final int? pluginCount;

  factory PluginMarketplaceSourceModel.fromJson(Map<String, dynamic> json) =>
      PluginMarketplaceSourceModel(
        id: json['id']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        url: json['url']?.toString() ?? '',
        ref: json['ref']?.toString(),
        builtin: json['builtin'] == true,
        verified: json['verified'] == true,
        stale: json['stale'] == true,
        lastError: json['lastError']?.toString(),
        cachedAt: json['cachedAt']?.toString(),
        pluginCount: _nullableInt(json['pluginCount']),
      );
}

@immutable
final class PluginCatalogItemModel {
  const PluginCatalogItemModel({
    required this.id,
    required this.name,
    required this.version,
    this.description = '',
    this.category,
    this.tags = const [],
    this.author,
    this.homepage,
    this.profile,
    this.capabilities = const [],
    this.networkEgressAllowlist = const [],
    this.contributesSummary = const [],
    required this.repoUrl,
    this.ref,
    this.marketId,
    this.marketName,
    this.trustTier,
    this.verified = false,
    this.compatible = true,
    this.installedVersion,
    this.hasUpdate = false,
    this.recommendedSkills = const [],
  });

  final String id;
  final String name;
  final String version;
  final String description;
  final String? category;
  final List<String> tags;
  final String? author;
  final String? homepage;
  final String? profile;
  final List<String> capabilities;
  final List<String> networkEgressAllowlist;
  final List<String> contributesSummary;
  final String repoUrl;
  final String? ref;
  final String? marketId;
  final String? marketName;
  final String? trustTier;
  final bool verified;
  final bool compatible;
  final String? installedVersion;
  final bool hasUpdate;
  final List<PluginRecommendedSkillModel> recommendedSkills;

  factory PluginCatalogItemModel.fromJson(Map<String, dynamic> json) =>
      PluginCatalogItemModel(
        id: json['id']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        version: json['version']?.toString() ?? '',
        description: json['description']?.toString() ?? '',
        category: json['category']?.toString(),
        tags: _stringList(json['tags']),
        author: json['author']?.toString(),
        homepage: json['homepage']?.toString(),
        profile: json['profile']?.toString(),
        capabilities: _stringList(json['capabilities']),
        networkEgressAllowlist: _stringList(json['networkEgressAllowlist']),
        contributesSummary: _stringList(json['contributesSummary']),
        repoUrl: json['repoUrl']?.toString() ?? '',
        ref: json['ref']?.toString(),
        marketId: json['marketId']?.toString(),
        marketName: json['marketName']?.toString(),
        trustTier: json['trustTier']?.toString(),
        verified: json['verified'] == true,
        compatible: json['compatible'] != false,
        installedVersion: json['installedVersion']?.toString(),
        hasUpdate: json['hasUpdate'] == true,
        recommendedSkills: ((json['recommendedSkills'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => PluginRecommendedSkillModel.fromJson(
                item.cast<String, dynamic>(),
              ),
            )
            .toList(growable: false),
      );
}

@immutable
final class PluginMarketplaceCatalogResponse {
  const PluginMarketplaceCatalogResponse({
    required this.items,
    this.total,
    this.staleMarkets = const [],
  });

  final List<PluginCatalogItemModel> items;
  final int? total;
  final List<({String id, String name, String? error})> staleMarkets;

  factory PluginMarketplaceCatalogResponse.fromJson(
    Map<String, dynamic> json,
  ) => PluginMarketplaceCatalogResponse(
    items: ((json['items'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (item) =>
              PluginCatalogItemModel.fromJson(item.cast<String, dynamic>()),
        )
        .toList(growable: false),
    total: _nullableInt(json['total']),
    staleMarkets: ((json['staleMarkets'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (item) => (
            id: item['id']?.toString() ?? '',
            name: item['name']?.toString() ?? '',
            error: item['error']?.toString(),
          ),
        )
        .toList(growable: false),
  );
}

@immutable
final class PluginAuditEntryModel {
  const PluginAuditEntryModel({
    this.id,
    required this.timestamp,
    required this.action,
    this.actor,
    this.status,
    this.capability,
    this.detail,
  });

  final String? id;
  final String timestamp;
  final String action;
  final String? actor;
  final String? status;
  final String? capability;
  final String? detail;

  factory PluginAuditEntryModel.fromJson(Map<String, dynamic> json) =>
      PluginAuditEntryModel(
        id: json['id']?.toString(),
        timestamp: json['timestamp']?.toString() ?? '',
        action: json['action']?.toString() ?? '',
        actor: json['actor']?.toString(),
        status: json['status']?.toString(),
        capability: json['capability']?.toString(),
        detail: json['detail']?.toString(),
      );
}

@immutable
final class PluginUpdateCheckItemModel {
  const PluginUpdateCheckItemModel({
    required this.pluginId,
    required this.status,
    required this.hasUpdate,
    required this.currentVersion,
    this.currentCommitSha,
    this.latestVersion,
    this.latestCommitSha,
    this.updateKind,
    required this.checkedAt,
    this.error,
  });

  final String pluginId;
  final String status;
  final bool hasUpdate;
  final String currentVersion;
  final String? currentCommitSha;
  final String? latestVersion;
  final String? latestCommitSha;
  final String? updateKind;
  final String checkedAt;
  final String? error;

  factory PluginUpdateCheckItemModel.fromJson(Map<String, dynamic> json) =>
      PluginUpdateCheckItemModel(
        pluginId: json['pluginId']?.toString() ?? '',
        status: json['status']?.toString() ?? 'error',
        hasUpdate: json['hasUpdate'] == true,
        currentVersion: json['currentVersion']?.toString() ?? '',
        currentCommitSha: json['currentCommitSha']?.toString(),
        latestVersion: json['latestVersion']?.toString(),
        latestCommitSha: json['latestCommitSha']?.toString(),
        updateKind: json['updateKind']?.toString(),
        checkedAt: json['checkedAt']?.toString() ?? '',
        error: json['error']?.toString(),
      );
}

@immutable
final class PluginBatchUpdateCheckResponse {
  const PluginBatchUpdateCheckResponse({
    required this.checkedAt,
    this.total = 0,
    this.checked = 0,
    this.updatable = 0,
    this.upToDate = 0,
    this.skipped = 0,
    this.failed = 0,
    this.results = const [],
    this.plugins = const [],
  });

  final String checkedAt;
  final int total;
  final int checked;
  final int updatable;
  final int upToDate;
  final int skipped;
  final int failed;
  final List<PluginUpdateCheckItemModel> results;
  final List<UserPluginModel> plugins;

  factory PluginBatchUpdateCheckResponse.fromJson(Map<String, dynamic> json) {
    final summary = json['summary'] is Map
        ? (json['summary'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    return PluginBatchUpdateCheckResponse(
      checkedAt: json['checkedAt']?.toString() ?? '',
      total: _parseInt(summary['total']),
      checked: _parseInt(summary['checked']),
      updatable: _parseInt(summary['updatable']),
      upToDate: _parseInt(summary['upToDate']),
      skipped: _parseInt(summary['skipped']),
      failed: _parseInt(summary['failed']),
      results: ((json['results'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => PluginUpdateCheckItemModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      plugins: ((json['plugins'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => UserPluginModel.fromJson(item.cast<String, dynamic>()),
          )
          .toList(growable: false),
    );
  }
}

@immutable
final class PluginMutationResponse {
  const PluginMutationResponse({
    this.ok = true,
    this.plugin,
    this.pluginDir,
    this.plugins = const [],
    this.deletedFiles,
    this.changed,
  });

  final bool ok;
  final UserPluginModel? plugin;
  final String? pluginDir;
  final List<UserPluginModel> plugins;
  final bool? deletedFiles;
  final bool? changed;

  factory PluginMutationResponse.fromJson(Map<String, dynamic> json) =>
      PluginMutationResponse(
        ok: json['ok'] != false,
        plugin: json['plugin'] is Map
            ? UserPluginModel.fromJson(
                (json['plugin'] as Map).cast<String, dynamic>(),
              )
            : null,
        pluginDir: json['pluginDir']?.toString(),
        plugins: ((json['plugins'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => UserPluginModel.fromJson(item.cast<String, dynamic>()),
            )
            .toList(growable: false),
        deletedFiles: json['deletedFiles'] is bool
            ? json['deletedFiles'] as bool
            : null,
        changed: json['changed'] is bool ? json['changed'] as bool : null,
      );
}

@immutable
final class InstallGitPluginRequest {
  const InstallGitPluginRequest({
    required this.repoUrl,
    this.ref,
    this.marketplaceId,
    this.confirmPermissions = false,
  });

  final String repoUrl;
  final String? ref;
  final String? marketplaceId;
  final bool confirmPermissions;

  Map<String, dynamic> toJson() => {
    'repoUrl': repoUrl,
    if (ref != null) 'ref': ref,
    if (marketplaceId != null) 'marketplaceId': marketplaceId,
    if (confirmPermissions) 'confirmPermissions': true,
  };
}

@immutable
final class ScaffoldPluginRequest {
  const ScaffoldPluginRequest({
    required this.id,
    required this.name,
    this.description,
    this.skill = false,
    this.hook = false,
    this.mcp = false,
    this.fileViewer = false,
  });

  final String id;
  final String name;
  final String? description;
  final bool skill;
  final bool hook;
  final bool mcp;
  final bool fileViewer;

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    if (description != null) 'description': description,
    'capabilities': {
      'skill': skill,
      'hook': hook,
      'mcp': mcp,
      'fileViewer': fileViewer,
    },
  };
}

int _parseInt(Object? raw, {int fallback = 0}) {
  if (raw is int) return raw;
  if (raw is num) return raw.round();
  return int.tryParse(raw?.toString() ?? '') ?? fallback;
}

int? _nullableInt(Object? raw) {
  if (raw == null) return null;
  if (raw is int) return raw;
  if (raw is num) return raw.round();
  return int.tryParse(raw.toString());
}

List<String> _stringList(Object? raw) => ((raw as List?) ?? const [])
    .map((item) => item?.toString() ?? '')
    .where((item) => item.isNotEmpty)
    .toList(growable: false);
