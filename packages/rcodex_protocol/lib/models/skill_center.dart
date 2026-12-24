import 'package:meta/meta.dart';

/// 技能中心跨引擎目标运行时全集，对齐 Console `ALL_SKILL_TARGET_RUNTIMES`。
const List<String> allSkillTargetRuntimes = [
  'codex',
  'claude-code',
  'pi-agent',
  'antigravity',
  'deepseek-harness',
  'deveco-code',
];

@immutable
final class SkillBindingsModel {
  const SkillBindingsModel({
    this.scope = 'global',
    this.runtimes = const [],
    this.projectIds = const [],
    this.workspacePaths = const [],
    this.botIds = const [],
    this.groupIds = const [],
  });

  final String scope;
  final List<String> runtimes;
  final List<String> projectIds;
  final List<String> workspacePaths;
  final List<String> botIds;
  final List<String> groupIds;

  factory SkillBindingsModel.fromJson(Map<String, dynamic> json) =>
      SkillBindingsModel(
        scope: json['scope']?.toString() ?? 'global',
        runtimes: _stringList(json['runtimes']),
        projectIds: _stringList(json['projectIds']),
        workspacePaths: _stringList(json['workspacePaths']),
        botIds: _stringList(json['botIds']),
        groupIds: _stringList(json['groupIds']),
      );

  Map<String, dynamic> toJson() => {
    'scope': scope,
    if (runtimes.isNotEmpty) 'runtimes': runtimes,
    if (projectIds.isNotEmpty) 'projectIds': projectIds,
    if (workspacePaths.isNotEmpty) 'workspacePaths': workspacePaths,
    if (botIds.isNotEmpty) 'botIds': botIds,
    if (groupIds.isNotEmpty) 'groupIds': groupIds,
  };
}

@immutable
final class SkillProjectionStatusItemModel {
  const SkillProjectionStatusItemModel({
    required this.runtime,
    required this.mode,
    required this.state,
    this.targetCount,
    this.message,
  });

  final String runtime;
  final String mode;
  final String state;
  final int? targetCount;
  final String? message;

  factory SkillProjectionStatusItemModel.fromJson(Map<String, dynamic> json) =>
      SkillProjectionStatusItemModel(
        runtime: json['runtime']?.toString() ?? '',
        mode: json['mode']?.toString() ?? 'skipped',
        state: json['state']?.toString() ?? 'not_applicable',
        targetCount: _nullableInt(json['targetCount']),
        message: json['message']?.toString(),
      );
}

@immutable
final class SkillCenterSkillModel {
  const SkillCenterSkillModel({
    required this.id,
    required this.name,
    this.description,
    this.origin = 'center',
    this.readonly = false,
    this.source,
    this.pluginId,
    this.pluginName,
    this.enabled = true,
    this.markdown,
    this.repoUrl,
    this.gitRef,
    this.ref,
    this.subdir,
    this.adoptedFromPath,
    this.bindings = const SkillBindingsModel(),
    this.projections = const [],
    this.createdAt,
    this.updatedAt,
  });

  final String id;
  final String name;
  final String? description;
  final String origin;
  final bool readonly;
  final String? source;
  final String? pluginId;
  final String? pluginName;
  final bool enabled;
  final String? markdown;
  final String? repoUrl;
  final String? gitRef;
  final String? ref;
  final String? subdir;
  final String? adoptedFromPath;
  final SkillBindingsModel bindings;
  final List<SkillProjectionStatusItemModel> projections;
  final String? createdAt;
  final String? updatedAt;

  factory SkillCenterSkillModel.fromJson(Map<String, dynamic> json) =>
      SkillCenterSkillModel(
        id: json['id']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        description: json['description']?.toString(),
        origin: json['origin']?.toString() ?? 'center',
        readonly: json['readonly'] == true,
        source: json['source']?.toString(),
        pluginId: json['pluginId']?.toString(),
        pluginName: json['pluginName']?.toString(),
        enabled: json['enabled'] != false,
        markdown: json['markdown']?.toString(),
        repoUrl: json['repoUrl']?.toString(),
        gitRef: json['gitRef']?.toString(),
        ref: json['ref']?.toString(),
        subdir: json['subdir']?.toString(),
        adoptedFromPath: json['adoptedFromPath']?.toString(),
        bindings: json['bindings'] is Map
            ? SkillBindingsModel.fromJson(
                (json['bindings'] as Map).cast<String, dynamic>(),
              )
            : const SkillBindingsModel(),
        projections: ((json['projections'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => SkillProjectionStatusItemModel.fromJson(
                item.cast<String, dynamic>(),
              ),
            )
            .toList(growable: false),
        createdAt: json['createdAt']?.toString(),
        updatedAt: json['updatedAt']?.toString(),
      );
}

@immutable
final class SkillCenterSkillsResponse {
  const SkillCenterSkillsResponse({
    this.skillsDir,
    this.maxSkills,
    required this.items,
  });

  final String? skillsDir;
  final int? maxSkills;
  final List<SkillCenterSkillModel> items;

  factory SkillCenterSkillsResponse.fromJson(Map<String, dynamic> json) =>
      SkillCenterSkillsResponse(
        skillsDir: json['skillsDir']?.toString(),
        maxSkills: _nullableInt(json['maxSkills']),
        items: ((json['items'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => SkillCenterSkillModel.fromJson(
                item.cast<String, dynamic>(),
              ),
            )
            .toList(growable: false),
      );
}

@immutable
final class CreateSkillRequest {
  const CreateSkillRequest({
    required this.id,
    required this.name,
    this.description,
    this.markdown,
    this.repoUrl,
    this.gitRef,
    this.ref,
    this.subdir,
    this.bindings,
  });

  final String id;
  final String name;
  final String? description;
  final String? markdown;
  final String? repoUrl;
  final String? gitRef;
  final String? ref;
  final String? subdir;
  final SkillBindingsModel? bindings;

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    if (description != null) 'description': description,
    if (markdown != null) 'markdown': markdown,
    if (repoUrl != null) 'repoUrl': repoUrl,
    if (gitRef != null) 'gitRef': gitRef,
    if (ref != null) 'ref': ref,
    if (subdir != null) 'subdir': subdir,
    if (bindings != null) 'bindings': bindings!.toJson(),
  };
}

@immutable
final class UpdateSkillRequest {
  const UpdateSkillRequest({
    this.name,
    this.description,
    this.enabled,
    this.markdown,
    this.gitRef,
    this.ref,
    this.bindings,
  });

  final String? name;
  final String? description;
  final bool? enabled;
  final String? markdown;
  final String? gitRef;
  final String? ref;
  final SkillBindingsModel? bindings;

  Map<String, dynamic> toJson() => {
    if (name != null) 'name': name,
    if (description != null) 'description': description,
    if (enabled != null) 'enabled': enabled,
    if (markdown != null) 'markdown': markdown,
    if (gitRef != null) 'gitRef': gitRef,
    if (ref != null) 'ref': ref,
    if (bindings != null) 'bindings': bindings!.toJson(),
  };
}

@immutable
final class LocalSkillCandidateModel {
  const LocalSkillCandidateModel({
    required this.id,
    required this.suggestedId,
    required this.name,
    this.description = '',
    required this.source,
    required this.sourceDir,
    required this.sourcePath,
    required this.skillFilePath,
    this.isSymlink = false,
    this.conflictsWithGatewayId = false,
    this.duplicatePaths = const [],
  });

  final String id;
  final String suggestedId;
  final String name;
  final String description;
  final String source;
  final String sourceDir;
  final String sourcePath;
  final String skillFilePath;
  final bool isSymlink;
  final bool conflictsWithGatewayId;
  final List<String> duplicatePaths;

  factory LocalSkillCandidateModel.fromJson(Map<String, dynamic> json) =>
      LocalSkillCandidateModel(
        id: json['id']?.toString() ?? '',
        suggestedId: json['suggestedId']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        description: json['description']?.toString() ?? '',
        source: json['source']?.toString() ?? 'codex',
        sourceDir: json['sourceDir']?.toString() ?? '',
        sourcePath: json['sourcePath']?.toString() ?? '',
        skillFilePath: json['skillFilePath']?.toString() ?? '',
        isSymlink: json['isSymlink'] == true,
        conflictsWithGatewayId: json['conflictsWithGatewayId'] == true,
        duplicatePaths: _stringList(json['duplicatePaths']),
      );
}

@immutable
final class AdoptLocalSkillRequest {
  const AdoptLocalSkillRequest({
    required this.sourcePath,
    this.id,
    this.mode = 'move',
    this.name,
    this.description,
    this.bindings,
  });

  final String sourcePath;
  final String? id;
  final String mode;
  final String? name;
  final String? description;
  final SkillBindingsModel? bindings;

  Map<String, dynamic> toJson() => {
    'sourcePath': sourcePath,
    if (id != null) 'id': id,
    'mode': mode,
    if (name != null) 'name': name,
    if (description != null) 'description': description,
    if (bindings != null) 'bindings': bindings!.toJson(),
  };
}

@immutable
final class AdoptLocalSkillResponse {
  const AdoptLocalSkillResponse({
    required this.mode,
    required this.item,
    this.removedOriginalPath,
  });

  final String mode;
  final SkillCenterSkillModel item;
  final String? removedOriginalPath;

  factory AdoptLocalSkillResponse.fromJson(Map<String, dynamic> json) =>
      AdoptLocalSkillResponse(
        mode: json['mode']?.toString() ?? 'move',
        item: SkillCenterSkillModel.fromJson(
          (json['item'] as Map?)?.cast<String, dynamic>() ?? const {},
        ),
        removedOriginalPath: json['removedOriginalPath']?.toString(),
      );
}

@immutable
final class SyncProjectionsResponse {
  const SyncProjectionsResponse({
    required this.syncedAt,
    required this.skillCount,
  });

  final String syncedAt;
  final int skillCount;

  factory SyncProjectionsResponse.fromJson(Map<String, dynamic> json) =>
      SyncProjectionsResponse(
        syncedAt: json['syncedAt']?.toString() ?? '',
        skillCount: _nullableInt(json['skillCount']) ?? 0,
      );
}

@immutable
final class McpLastTestResultModel {
  const McpLastTestResultModel({
    required this.ok,
    this.latencyMs,
    this.toolCount,
    this.toolsPreview = const [],
    this.error,
    this.testedAt,
  });

  final bool ok;
  final int? latencyMs;
  final int? toolCount;
  final List<String> toolsPreview;
  final String? error;
  final String? testedAt;

  factory McpLastTestResultModel.fromJson(Map<String, dynamic> json) =>
      McpLastTestResultModel(
        ok: json['ok'] == true,
        latencyMs: _nullableInt(json['latencyMs']),
        toolCount: _nullableInt(json['toolCount']),
        toolsPreview: _stringList(json['toolsPreview']),
        error: json['error']?.toString(),
        testedAt: json['testedAt']?.toString(),
      );
}

@immutable
final class SkillCenterMcpServerModel {
  const SkillCenterMcpServerModel({
    required this.id,
    required this.name,
    this.origin,
    this.pluginId,
    this.pluginName,
    required this.transport,
    this.enabled = true,
    this.command,
    this.args = const [],
    this.cwd,
    this.url,
    this.headers = const {},
    this.env = const {},
    this.configuredSecrets = const [],
    this.runtimes = const [],
    this.shadowedBySkillCenter = false,
    this.lastTest,
  });

  final String id;
  final String name;
  final String? origin;
  final String? pluginId;
  final String? pluginName;
  final String transport;
  final bool enabled;
  final String? command;
  final List<String> args;
  final String? cwd;
  final String? url;
  final Map<String, String> headers;
  final Map<String, String> env;
  final List<String> configuredSecrets;
  final List<String> runtimes;
  final bool shadowedBySkillCenter;
  final McpLastTestResultModel? lastTest;

  factory SkillCenterMcpServerModel.fromJson(Map<String, dynamic> json) =>
      SkillCenterMcpServerModel(
        id: json['id']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        origin: json['origin']?.toString(),
        pluginId: json['pluginId']?.toString(),
        pluginName: json['pluginName']?.toString(),
        transport: json['transport']?.toString() ?? 'stdio',
        enabled: json['enabled'] != false,
        command: json['command']?.toString(),
        args: _stringList(json['args']),
        cwd: json['cwd']?.toString(),
        url: json['url']?.toString(),
        headers: _stringMap(json['headers']),
        env: _stringMap(json['env']),
        configuredSecrets: _stringList(json['configuredSecrets']),
        runtimes: _stringList(json['runtimes']),
        shadowedBySkillCenter: json['shadowedBySkillCenter'] == true,
        lastTest: json['lastTest'] is Map
            ? McpLastTestResultModel.fromJson(
                (json['lastTest'] as Map).cast<String, dynamic>(),
              )
            : null,
      );
}

@immutable
final class SkillCenterMcpListResponse {
  const SkillCenterMcpListResponse({
    this.maxServers,
    required this.items,
  });

  final int? maxServers;
  final List<SkillCenterMcpServerModel> items;

  factory SkillCenterMcpListResponse.fromJson(Map<String, dynamic> json) =>
      SkillCenterMcpListResponse(
        maxServers: _nullableInt(json['maxServers']),
        items: ((json['items'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => SkillCenterMcpServerModel.fromJson(
                item.cast<String, dynamic>(),
              ),
            )
            .toList(growable: false),
      );
}

@immutable
final class CreateMcpServerRequest {
  const CreateMcpServerRequest({
    required this.id,
    required this.name,
    required this.transport,
    this.command,
    this.args,
    this.cwd,
    this.url,
    this.headers,
    this.env,
    this.secrets,
    this.enabled,
    this.runtimes,
  });

  final String id;
  final String name;
  final String transport;
  final String? command;
  final List<String>? args;
  final String? cwd;
  final String? url;
  final Map<String, String>? headers;
  final Map<String, String>? env;
  final Map<String, String>? secrets;
  final bool? enabled;
  final List<String>? runtimes;

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'transport': transport,
    if (command != null) 'command': command,
    if (args != null) 'args': args,
    if (cwd != null) 'cwd': cwd,
    if (url != null) 'url': url,
    if (headers != null) 'headers': headers,
    if (env != null) 'env': env,
    if (secrets != null) 'secrets': secrets,
    if (enabled != null) 'enabled': enabled,
    if (runtimes != null) 'runtimes': runtimes,
  };
}

@immutable
final class UpdateMcpServerRequest {
  const UpdateMcpServerRequest({
    this.name,
    this.transport,
    this.command,
    this.args,
    this.cwd,
    this.url,
    this.headers,
    this.env,
    this.secrets,
    this.clearSecrets,
    this.enabled,
    this.runtimes,
  });

  final String? name;
  final String? transport;
  final String? command;
  final List<String>? args;
  final String? cwd;
  final String? url;
  final Map<String, String>? headers;
  final Map<String, String>? env;
  final Map<String, String>? secrets;
  final List<String>? clearSecrets;
  final bool? enabled;
  final List<String>? runtimes;

  Map<String, dynamic> toJson() => {
    if (name != null) 'name': name,
    if (transport != null) 'transport': transport,
    if (command != null) 'command': command,
    if (args != null) 'args': args,
    if (cwd != null) 'cwd': cwd,
    if (url != null) 'url': url,
    if (headers != null) 'headers': headers,
    if (env != null) 'env': env,
    if (secrets != null) 'secrets': secrets,
    if (clearSecrets != null) 'clearSecrets': clearSecrets,
    if (enabled != null) 'enabled': enabled,
    if (runtimes != null) 'runtimes': runtimes,
  };
}

@immutable
final class MigrateFromPluginResponse {
  const MigrateFromPluginResponse({
    required this.ok,
    this.migratedSkills = 0,
    this.migratedMcpServers = 0,
    this.skipped = const [],
  });

  final bool ok;
  final int migratedSkills;
  final int migratedMcpServers;
  final List<String> skipped;

  factory MigrateFromPluginResponse.fromJson(Map<String, dynamic> json) =>
      MigrateFromPluginResponse(
        ok: json['ok'] == true,
        migratedSkills: _nullableInt(json['migratedSkills']) ?? 0,
        migratedMcpServers: _nullableInt(json['migratedMcpServers']) ?? 0,
        skipped: _stringList(json['skipped']),
      );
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

Map<String, String> _stringMap(Object? raw) {
  if (raw is! Map) return const {};
  return {
    for (final entry in raw.entries)
      entry.key.toString(): entry.value?.toString() ?? '',
  };
}
