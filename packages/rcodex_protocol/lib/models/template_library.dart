import 'package:meta/meta.dart';

import 'botgroup.dart';
import 'taskbot.dart';

/// 人才市场来源过滤。
enum TemplateSource { builtin, custom }

/// 人才市场业务分类。
enum TemplateCategory {
  engineering('engineering'),
  productDesign('product-design'),
  contentGrowth('content-growth'),
  general('general');

  const TemplateCategory(this.wireValue);
  final String wireValue;

  static TemplateCategory fromWire(String? raw) {
    return switch (raw?.trim()) {
      'engineering' => TemplateCategory.engineering,
      'product-design' => TemplateCategory.productDesign,
      'content-growth' => TemplateCategory.contentGrowth,
      _ => TemplateCategory.general,
    };
  }
}

/// 模板列表筛选查询参数。
@immutable
final class TemplateListQuery {
  const TemplateListQuery({
    this.source,
    this.category,
    this.q,
    this.limit,
    this.offset,
  });

  final String? source;
  final String? category;
  final String? q;
  final int? limit;
  final int? offset;

  Map<String, String> toQueryParameters() => {
    if (source != null && source!.trim().isNotEmpty && source != 'all')
      'source': source!.trim(),
    if (category != null && category!.trim().isNotEmpty && category != 'all')
      'category': category!.trim(),
    if (q != null && q!.trim().isNotEmpty) 'q': q!.trim(),
    if (limit != null && limit! > 0) 'limit': '$limit',
    if (offset != null && offset! >= 0) 'offset': '$offset',
  };
}

@immutable
final class TemplateCountsModel {
  const TemplateCountsModel({
    this.all = 0,
    this.builtin = 0,
    this.custom = 0,
  });

  final int all;
  final int builtin;
  final int custom;

  factory TemplateCountsModel.fromJson(Map<String, dynamic> json) =>
      TemplateCountsModel(
        all: _parseInt(json['all']),
        builtin: _parseInt(json['builtin']),
        custom: _parseInt(json['custom']),
      );
}

@immutable
final class TemplateKnowledgeFileModel {
  const TemplateKnowledgeFileModel({
    required this.path,
    required this.content,
  });

  final String path;
  final String content;

  factory TemplateKnowledgeFileModel.fromJson(Map<String, dynamic> json) =>
      TemplateKnowledgeFileModel(
        path: json['path']?.toString() ?? '',
        content: json['content']?.toString() ?? '',
      );

  Map<String, dynamic> toJson() => {'path': path, 'content': content};
}

@immutable
final class SanitizationFindingModel {
  const SanitizationFindingModel({
    this.ruleId,
    this.severity,
    required this.field,
    this.line,
    this.matchPreview,
    this.snippet,
    required this.suggestion,
  });

  final String? ruleId;
  final String? severity;
  final String field;
  final int? line;
  final String? matchPreview;
  final String? snippet;
  final String suggestion;

  factory SanitizationFindingModel.fromJson(Map<String, dynamic> json) =>
      SanitizationFindingModel(
        ruleId: json['ruleId']?.toString(),
        severity: json['severity']?.toString(),
        field: json['field']?.toString() ?? '',
        line: _parseNullableInt(json['line']),
        matchPreview: json['matchPreview']?.toString(),
        snippet: json['snippet']?.toString(),
        suggestion: json['suggestion']?.toString() ?? '',
      );
}

@immutable
final class KnowledgeCandidateFileModel {
  const KnowledgeCandidateFileModel({
    required this.path,
    required this.sizeBytes,
    required this.selectable,
    this.reason,
  });

  final String path;
  final int sizeBytes;
  final bool selectable;
  final String? reason;

  factory KnowledgeCandidateFileModel.fromJson(Map<String, dynamic> json) =>
      KnowledgeCandidateFileModel(
        path: json['path']?.toString() ?? '',
        sizeBytes: _parseInt(json['sizeBytes']),
        selectable: json['selectable'] == true,
        reason: json['reason']?.toString(),
      );
}

@immutable
final class RoleTemplateSummaryModel {
  const RoleTemplateSummaryModel({
    required this.id,
    this.schemaVersion,
    required this.source,
    this.readonly = false,
    required this.name,
    required this.description,
    required this.category,
    required this.recommendedRole,
    this.defaultHandle,
    this.defaultFocus,
    this.avatar,
    this.recommendedSkills = const [],
    this.knowledgeFileCount = 0,
    this.executionMode = 'plan-then-execute',
    this.permissionMode,
    this.worktreeMode,
    this.modelPreference,
    this.tags = const [],
    this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final int? schemaVersion;
  final String source;
  final bool readonly;
  final String name;
  final String description;
  final String category;
  final String recommendedRole;
  final String? defaultHandle;
  final String? defaultFocus;
  final TaskBotAvatarConfig? avatar;
  final List<String> recommendedSkills;
  final int knowledgeFileCount;
  final String executionMode;
  final String? permissionMode;
  final String? worktreeMode;
  final String? modelPreference;
  final List<String> tags;
  final String? createdAt;
  final String updatedAt;

  factory RoleTemplateSummaryModel.fromJson(Map<String, dynamic> json) =>
      RoleTemplateSummaryModel(
        id: json['id']?.toString() ?? '',
        schemaVersion: _parseNullableInt(json['schemaVersion']),
        source: json['source']?.toString() ?? 'custom',
        readonly: json['readonly'] == true,
        name: json['name']?.toString() ?? '',
        description: json['description']?.toString() ?? '',
        category: json['category']?.toString() ?? 'general',
        recommendedRole: json['recommendedRole']?.toString() ?? 'specialist',
        defaultHandle: json['defaultHandle']?.toString(),
        defaultFocus: json['defaultFocus']?.toString(),
        avatar: json['avatar'] is Map
            ? TaskBotAvatarConfig.fromJson(
                (json['avatar'] as Map).cast<String, dynamic>(),
              )
            : null,
        recommendedSkills: _stringList(json['recommendedSkills']),
        knowledgeFileCount: _parseInt(json['knowledgeFileCount']),
        executionMode: json['executionMode']?.toString() ?? 'plan-then-execute',
        permissionMode: json['permissionMode']?.toString(),
        worktreeMode: json['worktreeMode']?.toString(),
        modelPreference: json['modelPreference']?.toString(),
        tags: _stringList(json['tags']),
        createdAt: json['createdAt']?.toString(),
        updatedAt: json['updatedAt']?.toString() ?? '',
      );
}

@immutable
final class RoleTemplateModel extends RoleTemplateSummaryModel {
  const RoleTemplateModel({
    required super.id,
    super.schemaVersion,
    required super.source,
    super.readonly,
    required super.name,
    required super.description,
    required super.category,
    required super.recommendedRole,
    super.defaultHandle,
    super.defaultFocus,
    super.avatar,
    super.recommendedSkills,
    super.knowledgeFileCount,
    super.executionMode,
    super.permissionMode,
    super.worktreeMode,
    super.modelPreference,
    super.tags,
    super.createdAt,
    required super.updatedAt,
    this.identity = '',
    this.soul = '',
    this.knowledgeFiles = const [],
  });

  final String identity;
  final String soul;
  final List<TemplateKnowledgeFileModel> knowledgeFiles;

  factory RoleTemplateModel.fromJson(Map<String, dynamic> json) {
    final summary = RoleTemplateSummaryModel.fromJson(json);
    final rawFiles = (json['knowledgeFiles'] as List?) ?? const [];
    return RoleTemplateModel(
      id: summary.id,
      schemaVersion: summary.schemaVersion,
      source: summary.source,
      readonly: summary.readonly,
      name: summary.name,
      description: summary.description,
      category: summary.category,
      recommendedRole: summary.recommendedRole,
      defaultHandle: summary.defaultHandle,
      defaultFocus: summary.defaultFocus,
      avatar: summary.avatar,
      recommendedSkills: summary.recommendedSkills,
      knowledgeFileCount: summary.knowledgeFileCount,
      executionMode: summary.executionMode,
      permissionMode: summary.permissionMode,
      worktreeMode: summary.worktreeMode,
      modelPreference: summary.modelPreference,
      tags: summary.tags,
      createdAt: summary.createdAt,
      updatedAt: summary.updatedAt,
      identity: json['identity']?.toString() ?? '',
      soul: json['soul']?.toString() ?? '',
      knowledgeFiles: rawFiles
          .whereType<Map>()
          .map(
            (item) => TemplateKnowledgeFileModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
    );
  }
}

@immutable
final class OrgBlueprintMemberPreviewModel {
  const OrgBlueprintMemberPreviewModel({
    required this.memberKey,
    this.roleTemplateId,
    required this.name,
    required this.role,
    required this.handle,
    this.focus = '',
    this.avatar,
  });

  final String memberKey;
  final String? roleTemplateId;
  final String name;
  final String role;
  final String handle;
  final String focus;
  final TaskBotAvatarConfig? avatar;

  factory OrgBlueprintMemberPreviewModel.fromJson(Map<String, dynamic> json) =>
      OrgBlueprintMemberPreviewModel(
        memberKey: json['memberKey']?.toString() ?? '',
        roleTemplateId: json['roleTemplateId']?.toString(),
        name: json['name']?.toString() ?? '',
        role: json['role']?.toString() ?? 'specialist',
        handle: json['handle']?.toString() ?? '',
        focus: json['focus']?.toString() ?? '',
        avatar: json['avatar'] is Map
            ? TaskBotAvatarConfig.fromJson(
                (json['avatar'] as Map).cast<String, dynamic>(),
              )
            : null,
      );

  Map<String, dynamic> toJson() => {
    'memberKey': memberKey,
    if (roleTemplateId != null) 'roleTemplateId': roleTemplateId,
    'name': name,
    'role': role,
    'handle': handle,
    'focus': focus,
    if (avatar != null) 'avatar': avatar!.toJson(),
  };
}

@immutable
final class OrgBlueprintMemberSpecModel extends OrgBlueprintMemberPreviewModel {
  const OrgBlueprintMemberSpecModel({
    required super.memberKey,
    super.roleTemplateId,
    required super.name,
    required super.role,
    required super.handle,
    super.focus,
    super.avatar,
    this.description,
    this.executionMode,
    this.permissionMode,
    this.worktreeMode,
    this.modelPreference,
    this.recommendedSkills = const [],
    this.identity = '',
    this.soul = '',
    this.knowledgeFiles = const [],
  });

  final String? description;
  final String? executionMode;
  final String? permissionMode;
  final String? worktreeMode;
  final String? modelPreference;
  final List<String> recommendedSkills;
  final String identity;
  final String soul;
  final List<TemplateKnowledgeFileModel> knowledgeFiles;

  factory OrgBlueprintMemberSpecModel.fromJson(Map<String, dynamic> json) {
    final preview = OrgBlueprintMemberPreviewModel.fromJson(json);
    final rawFiles = (json['knowledgeFiles'] as List?) ?? const [];
    return OrgBlueprintMemberSpecModel(
      memberKey: preview.memberKey,
      roleTemplateId: preview.roleTemplateId,
      name: preview.name,
      role: preview.role,
      handle: preview.handle,
      focus: preview.focus,
      avatar: preview.avatar,
      description: json['description']?.toString(),
      executionMode: json['executionMode']?.toString(),
      permissionMode: json['permissionMode']?.toString(),
      worktreeMode: json['worktreeMode']?.toString(),
      modelPreference: json['modelPreference']?.toString(),
      recommendedSkills: _stringList(json['recommendedSkills']),
      identity: json['identity']?.toString() ?? '',
      soul: json['soul']?.toString() ?? '',
      knowledgeFiles: rawFiles
          .whereType<Map>()
          .map(
            (item) => TemplateKnowledgeFileModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
    );
  }

  @override
  Map<String, dynamic> toJson() => {
    ...super.toJson(),
    if (description != null) 'description': description,
    if (executionMode != null) 'executionMode': executionMode,
    if (permissionMode != null) 'permissionMode': permissionMode,
    if (worktreeMode != null) 'worktreeMode': worktreeMode,
    if (modelPreference != null) 'modelPreference': modelPreference,
    'recommendedSkills': recommendedSkills,
    'identity': identity,
    'soul': soul,
    if (knowledgeFiles.isNotEmpty)
      'knowledgeFiles': [for (final file in knowledgeFiles) file.toJson()],
  };
}

@immutable
final class OrgBlueprintOrchestrationModel {
  const OrgBlueprintOrchestrationModel({
    this.autonomousEnabled = true,
    this.maxAutonomousHops = 6,
    this.guidelines = '',
  });

  final bool autonomousEnabled;
  final int maxAutonomousHops;
  final String guidelines;

  factory OrgBlueprintOrchestrationModel.fromJson(Map<String, dynamic> json) =>
      OrgBlueprintOrchestrationModel(
        autonomousEnabled: json['autonomousEnabled'] != false,
        maxAutonomousHops: _parseInt(json['maxAutonomousHops'], fallback: 6),
        guidelines: json['guidelines']?.toString() ?? '',
      );

  Map<String, dynamic> toJson() => {
    'autonomousEnabled': autonomousEnabled,
    'maxAutonomousHops': maxAutonomousHops,
    'guidelines': guidelines,
  };
}

@immutable
final class OrgBlueprintSummaryModel {
  const OrgBlueprintSummaryModel({
    required this.id,
    this.schemaVersion,
    required this.source,
    this.readonly = false,
    required this.name,
    required this.description,
    required this.category,
    this.memberCount = 0,
    this.memberPreviews = const [],
    this.requiresWorkspace = false,
    this.defaultWorktreeMode = 'direct',
    this.tags = const [],
    this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final int? schemaVersion;
  final String source;
  final bool readonly;
  final String name;
  final String description;
  final String category;
  final int memberCount;
  final List<OrgBlueprintMemberPreviewModel> memberPreviews;
  final bool requiresWorkspace;
  final String defaultWorktreeMode;
  final List<String> tags;
  final String? createdAt;
  final String updatedAt;

  factory OrgBlueprintSummaryModel.fromJson(Map<String, dynamic> json) {
    final rawPreviews = (json['memberPreviews'] as List?) ?? const [];
    return OrgBlueprintSummaryModel(
      id: json['id']?.toString() ?? '',
      schemaVersion: _parseNullableInt(json['schemaVersion']),
      source: json['source']?.toString() ?? 'custom',
      readonly: json['readonly'] == true,
      name: json['name']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      category: json['category']?.toString() ?? 'general',
      memberCount: _parseInt(json['memberCount']),
      memberPreviews: rawPreviews
          .whereType<Map>()
          .map(
            (item) => OrgBlueprintMemberPreviewModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      requiresWorkspace: json['requiresWorkspace'] == true,
      defaultWorktreeMode: json['defaultWorktreeMode']?.toString() ?? 'direct',
      tags: _stringList(json['tags']),
      createdAt: json['createdAt']?.toString(),
      updatedAt: json['updatedAt']?.toString() ?? '',
    );
  }
}

@immutable
final class OrgBlueprintModel extends OrgBlueprintSummaryModel {
  const OrgBlueprintModel({
    required super.id,
    super.schemaVersion,
    required super.source,
    super.readonly,
    required super.name,
    required super.description,
    required super.category,
    super.memberCount,
    super.memberPreviews,
    super.requiresWorkspace,
    super.defaultWorktreeMode,
    super.tags,
    super.createdAt,
    required super.updatedAt,
    this.orchestration = const OrgBlueprintOrchestrationModel(),
    this.members = const [],
  });

  final OrgBlueprintOrchestrationModel orchestration;
  final List<OrgBlueprintMemberSpecModel> members;

  factory OrgBlueprintModel.fromJson(Map<String, dynamic> json) {
    final summary = OrgBlueprintSummaryModel.fromJson(json);
    final rawMembers = (json['members'] as List?) ?? const [];
    return OrgBlueprintModel(
      id: summary.id,
      schemaVersion: summary.schemaVersion,
      source: summary.source,
      readonly: summary.readonly,
      name: summary.name,
      description: summary.description,
      category: summary.category,
      memberCount: summary.memberCount,
      memberPreviews: summary.memberPreviews,
      requiresWorkspace: summary.requiresWorkspace,
      defaultWorktreeMode: summary.defaultWorktreeMode,
      tags: summary.tags,
      createdAt: summary.createdAt,
      updatedAt: summary.updatedAt,
      orchestration: json['orchestration'] is Map
          ? OrgBlueprintOrchestrationModel.fromJson(
              (json['orchestration'] as Map).cast<String, dynamic>(),
            )
          : const OrgBlueprintOrchestrationModel(),
      members: rawMembers
          .whereType<Map>()
          .map(
            (item) => OrgBlueprintMemberSpecModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
    );
  }
}

@immutable
final class ReusableBotCandidateModel {
  const ReusableBotCandidateModel({
    required this.botId,
    required this.name,
    this.avatar,
  });

  final String botId;
  final String name;
  final TaskBotAvatarConfig? avatar;

  factory ReusableBotCandidateModel.fromJson(Map<String, dynamic> json) =>
      ReusableBotCandidateModel(
        botId: json['botId']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        avatar: json['avatar'] is Map
            ? TaskBotAvatarConfig.fromJson(
                (json['avatar'] as Map).cast<String, dynamic>(),
              )
            : null,
      );
}

@immutable
final class OrgBlueprintDetailResponse {
  const OrgBlueprintDetailResponse({
    required this.blueprint,
    this.reusableBots = const {},
  });

  final OrgBlueprintModel blueprint;
  final Map<String, ReusableBotCandidateModel> reusableBots;

  factory OrgBlueprintDetailResponse.fromJson(Map<String, dynamic> json) {
    final rawReusable = json['reusableBots'];
    final map = <String, ReusableBotCandidateModel>{};
    if (rawReusable is Map) {
      for (final entry in rawReusable.entries) {
        if (entry.value is Map) {
          map[entry.key.toString()] = ReusableBotCandidateModel.fromJson(
            (entry.value as Map).cast<String, dynamic>(),
          );
        }
      }
    }
    return OrgBlueprintDetailResponse(
      blueprint: OrgBlueprintModel.fromJson(
        (json['blueprint'] as Map?)?.cast<String, dynamic>() ?? const {},
      ),
      reusableBots: Map.unmodifiable(map),
    );
  }
}

@immutable
final class RoleTemplateListResponse {
  const RoleTemplateListResponse({
    required this.roles,
    this.counts = const TemplateCountsModel(),
  });

  final List<RoleTemplateSummaryModel> roles;
  final TemplateCountsModel counts;

  factory RoleTemplateListResponse.fromJson(Map<String, dynamic> json) =>
      RoleTemplateListResponse(
        roles: ((json['roles'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => RoleTemplateSummaryModel.fromJson(
                item.cast<String, dynamic>(),
              ),
            )
            .toList(growable: false),
        counts: json['counts'] is Map
            ? TemplateCountsModel.fromJson(
                (json['counts'] as Map).cast<String, dynamic>(),
              )
            : const TemplateCountsModel(),
      );
}

@immutable
final class OrgBlueprintListResponse {
  const OrgBlueprintListResponse({
    required this.blueprints,
    this.counts = const TemplateCountsModel(),
  });

  final List<OrgBlueprintSummaryModel> blueprints;
  final TemplateCountsModel counts;

  factory OrgBlueprintListResponse.fromJson(Map<String, dynamic> json) =>
      OrgBlueprintListResponse(
        blueprints: ((json['blueprints'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => OrgBlueprintSummaryModel.fromJson(
                item.cast<String, dynamic>(),
              ),
            )
            .toList(growable: false),
        counts: json['counts'] is Map
            ? TemplateCountsModel.fromJson(
                (json['counts'] as Map).cast<String, dynamic>(),
              )
            : const TemplateCountsModel(),
      );
}

@immutable
final class BlueprintModelSelectionInput {
  const BlueprintModelSelectionInput({
    required this.provider,
    this.providerConfigId,
    this.model,
    this.reasoningEffort,
  });

  final String provider;
  final String? providerConfigId;
  final String? model;
  final String? reasoningEffort;

  Map<String, dynamic> toJson() => {
    'provider': provider,
    if (providerConfigId != null) 'providerConfigId': providerConfigId,
    if (model != null) 'model': model,
    if (reasoningEffort != null) 'reasoningEffort': reasoningEffort,
  };
}

@immutable
final class ApplyOrgBlueprintSelectedMember {
  const ApplyOrgBlueprintSelectedMember({
    required this.memberKey,
    this.enabled,
    this.reuseBotId,
    this.role,
    this.handle,
    this.modelSelection,
  });

  final String memberKey;
  final bool? enabled;
  final String? reuseBotId;
  final String? role;
  final String? handle;
  final BlueprintModelSelectionInput? modelSelection;

  Map<String, dynamic> toJson() => {
    'memberKey': memberKey,
    if (enabled != null) 'enabled': enabled,
    if (reuseBotId != null) 'reuseBotId': reuseBotId,
    if (role != null) 'role': role,
    if (handle != null) 'handle': handle,
    if (modelSelection != null) 'modelSelection': modelSelection!.toJson(),
  };
}

@immutable
final class ApplyOrgBlueprintRequest {
  const ApplyOrgBlueprintRequest({
    this.clientRequestId,
    required this.groupName,
    this.description,
    this.workspacePath,
    this.worktreeMode,
    this.reuseExistingStrategy,
    this.defaultModelSelection,
    this.selectedMembers,
  });

  final String? clientRequestId;
  final String groupName;
  final String? description;
  final String? workspacePath;
  final String? worktreeMode;
  final String? reuseExistingStrategy;
  final BlueprintModelSelectionInput? defaultModelSelection;
  final List<ApplyOrgBlueprintSelectedMember>? selectedMembers;

  Map<String, dynamic> toJson() => {
    if (clientRequestId != null) 'clientRequestId': clientRequestId,
    'groupName': groupName,
    if (description != null) 'description': description,
    if (workspacePath != null) 'workspacePath': workspacePath,
    if (worktreeMode != null) 'worktreeMode': worktreeMode,
    if (reuseExistingStrategy != null)
      'reuseExistingStrategy': reuseExistingStrategy,
    if (defaultModelSelection != null)
      'defaultModelSelection': defaultModelSelection!.toJson(),
    if (selectedMembers != null)
      'selectedMembers': [for (final m in selectedMembers!) m.toJson()],
  };
}

@immutable
final class BlueprintMissingSkillNoticeModel {
  const BlueprintMissingSkillNoticeModel({
    required this.skillName,
    this.memberHandles = const [],
  });

  final String skillName;
  final List<String> memberHandles;

  factory BlueprintMissingSkillNoticeModel.fromJson(
    Map<String, dynamic> json,
  ) => BlueprintMissingSkillNoticeModel(
    skillName: json['skillName']?.toString() ?? '',
    memberHandles: _stringList(json['memberHandles']),
  );
}

@immutable
final class ApplyOrgBlueprintResultModel {
  const ApplyOrgBlueprintResultModel({
    required this.group,
    this.createdBots = const [],
    this.reusedBotIds = const [],
    this.missingSkills = const [],
    this.warnings = const [],
  });

  final BotGroupModel group;
  final List<TaskBotModel> createdBots;
  final List<String> reusedBotIds;
  final List<BlueprintMissingSkillNoticeModel> missingSkills;
  final List<String> warnings;

  factory ApplyOrgBlueprintResultModel.fromJson(Map<String, dynamic> json) =>
      ApplyOrgBlueprintResultModel(
        group: BotGroupModel.fromJson(
          (json['group'] as Map?)?.cast<String, dynamic>() ?? const {},
        ),
        createdBots: ((json['createdBots'] as List?) ?? const [])
            .whereType<Map>()
            .map((item) => TaskBotModel.fromJson(item.cast<String, dynamic>()))
            .toList(growable: false),
        reusedBotIds: _stringList(json['reusedBotIds']),
        missingSkills: ((json['missingSkills'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => BlueprintMissingSkillNoticeModel.fromJson(
                item.cast<String, dynamic>(),
              ),
            )
            .toList(growable: false),
        warnings: _stringList(json['warnings']),
      );
}

@immutable
final class RoleTemplateDraftModel {
  const RoleTemplateDraftModel({
    required this.name,
    this.description,
    this.category,
    this.recommendedRole,
    this.defaultHandle,
    this.defaultFocus,
    this.identity,
    this.soul,
    this.recommendedSkills = const [],
    this.tags = const [],
    this.knowledgeFiles = const [],
  });

  final String name;
  final String? description;
  final String? category;
  final String? recommendedRole;
  final String? defaultHandle;
  final String? defaultFocus;
  final String? identity;
  final String? soul;
  final List<String> recommendedSkills;
  final List<String> tags;
  final List<TemplateKnowledgeFileModel> knowledgeFiles;

  factory RoleTemplateDraftModel.fromJson(Map<String, dynamic> json) =>
      RoleTemplateDraftModel(
        name: json['name']?.toString() ?? '',
        description: json['description']?.toString(),
        category: json['category']?.toString(),
        recommendedRole: json['recommendedRole']?.toString(),
        defaultHandle: json['defaultHandle']?.toString(),
        defaultFocus: json['defaultFocus']?.toString(),
        identity: json['identity']?.toString(),
        soul: json['soul']?.toString(),
        recommendedSkills: _stringList(json['recommendedSkills']),
        tags: _stringList(json['tags']),
        knowledgeFiles: ((json['knowledgeFiles'] as List?) ?? const [])
            .whereType<Map>()
            .map(
              (item) => TemplateKnowledgeFileModel.fromJson(
                item.cast<String, dynamic>(),
              ),
            )
            .toList(growable: false),
      );

  Map<String, dynamic> toJson() => {
    'name': name,
    if (description != null) 'description': description,
    if (category != null) 'category': category,
    if (recommendedRole != null) 'recommendedRole': recommendedRole,
    if (defaultHandle != null) 'defaultHandle': defaultHandle,
    if (defaultFocus != null) 'defaultFocus': defaultFocus,
    if (identity != null) 'identity': identity,
    if (soul != null) 'soul': soul,
    if (recommendedSkills.isNotEmpty) 'recommendedSkills': recommendedSkills,
    if (tags.isNotEmpty) 'tags': tags,
    if (knowledgeFiles.isNotEmpty)
      'knowledgeFiles': [for (final f in knowledgeFiles) f.toJson()],
  };
}

@immutable
final class OrgBlueprintDraftModel {
  const OrgBlueprintDraftModel({
    required this.name,
    this.description,
    this.category,
    this.requiresWorkspace,
    this.defaultWorktreeMode,
    this.orchestration,
    this.tags = const [],
  });

  final String name;
  final String? description;
  final String? category;
  final bool? requiresWorkspace;
  final String? defaultWorktreeMode;
  final OrgBlueprintOrchestrationModel? orchestration;
  final List<String> tags;

  factory OrgBlueprintDraftModel.fromJson(Map<String, dynamic> json) =>
      OrgBlueprintDraftModel(
        name: json['name']?.toString() ?? '',
        description: json['description']?.toString(),
        category: json['category']?.toString(),
        requiresWorkspace: json['requiresWorkspace'] is bool
            ? json['requiresWorkspace'] as bool
            : null,
        defaultWorktreeMode: json['defaultWorktreeMode']?.toString(),
        orchestration: json['orchestration'] is Map
            ? OrgBlueprintOrchestrationModel.fromJson(
                (json['orchestration'] as Map).cast<String, dynamic>(),
              )
            : null,
        tags: _stringList(json['tags']),
      );

  Map<String, dynamic> toJson() => {
    'name': name,
    if (description != null) 'description': description,
    if (category != null) 'category': category,
    if (requiresWorkspace != null) 'requiresWorkspace': requiresWorkspace,
    if (defaultWorktreeMode != null)
      'defaultWorktreeMode': defaultWorktreeMode,
    if (orchestration != null) 'orchestration': orchestration!.toJson(),
    if (tags.isNotEmpty) 'tags': tags,
  };
}

@immutable
final class FromBotOrGroupScanResponse<TDraft> {
  const FromBotOrGroupScanResponse({
    this.dryRun = false,
    this.draft,
    this.findings = const [],
    this.strippedFields = const [],
    this.availableKnowledgeFiles = const [],
    this.blocked = false,
    this.role,
    this.blueprint,
  });

  final bool dryRun;
  final TDraft? draft;
  final List<SanitizationFindingModel> findings;
  final List<String> strippedFields;
  final List<KnowledgeCandidateFileModel> availableKnowledgeFiles;
  final bool blocked;
  final RoleTemplateModel? role;
  final OrgBlueprintModel? blueprint;
}

@immutable
final class CreateOrUpdateRoleTemplateInput {
  const CreateOrUpdateRoleTemplateInput({
    required this.name,
    this.description,
    this.category,
    this.recommendedRole,
    this.defaultHandle,
    this.defaultFocus,
    this.avatar,
    this.recommendedSkills,
    this.executionMode,
    this.permissionMode,
    this.worktreeMode,
    this.tags,
    this.identity,
    this.soul,
    this.knowledgeFiles,
  });

  final String name;
  final String? description;
  final String? category;
  final String? recommendedRole;
  final String? defaultHandle;
  final String? defaultFocus;
  final TaskBotAvatarConfig? avatar;
  final List<String>? recommendedSkills;
  final String? executionMode;
  final String? permissionMode;
  final String? worktreeMode;
  final List<String>? tags;
  final String? identity;
  final String? soul;
  final List<TemplateKnowledgeFileModel>? knowledgeFiles;

  Map<String, dynamic> toJson() => {
    'name': name,
    if (description != null) 'description': description,
    if (category != null) 'category': category,
    if (recommendedRole != null) 'recommendedRole': recommendedRole,
    if (defaultHandle != null) 'defaultHandle': defaultHandle,
    if (defaultFocus != null) 'defaultFocus': defaultFocus,
    if (avatar != null) 'avatar': avatar!.toJson(),
    if (recommendedSkills != null) 'recommendedSkills': recommendedSkills,
    if (executionMode != null) 'executionMode': executionMode,
    if (permissionMode != null) 'permissionMode': permissionMode,
    if (worktreeMode != null) 'worktreeMode': worktreeMode,
    if (tags != null) 'tags': tags,
    if (identity != null) 'identity': identity,
    if (soul != null) 'soul': soul,
    if (knowledgeFiles != null)
      'knowledgeFiles': [for (final f in knowledgeFiles!) f.toJson()],
  };
}

@immutable
final class CreateOrUpdateOrgBlueprintInput {
  const CreateOrUpdateOrgBlueprintInput({
    required this.name,
    this.description,
    this.category,
    this.requiresWorkspace,
    this.defaultWorktreeMode,
    this.orchestration,
    this.tags,
    required this.members,
  });

  final String name;
  final String? description;
  final String? category;
  final bool? requiresWorkspace;
  final String? defaultWorktreeMode;
  final OrgBlueprintOrchestrationModel? orchestration;
  final List<String>? tags;
  final List<OrgBlueprintMemberSpecModel> members;

  Map<String, dynamic> toJson() => {
    'name': name,
    if (description != null) 'description': description,
    if (category != null) 'category': category,
    if (requiresWorkspace != null) 'requiresWorkspace': requiresWorkspace,
    if (defaultWorktreeMode != null)
      'defaultWorktreeMode': defaultWorktreeMode,
    if (orchestration != null) 'orchestration': orchestration!.toJson(),
    if (tags != null) 'tags': tags,
    'members': [for (final m in members) m.toJson()],
  };
}

int _parseInt(Object? raw, {int fallback = 0}) {
  if (raw is int) return raw;
  if (raw is num) return raw.round();
  return int.tryParse(raw?.toString() ?? '') ?? fallback;
}

int? _parseNullableInt(Object? raw) {
  if (raw == null) return null;
  if (raw is int) return raw;
  if (raw is num) return raw.round();
  return int.tryParse(raw.toString());
}

List<String> _stringList(Object? raw) => ((raw as List?) ?? const [])
    .map((item) => item?.toString() ?? '')
    .where((item) => item.isNotEmpty)
    .toList(growable: false);
