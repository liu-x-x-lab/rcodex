import 'dart:math';

import '../services/gateway_api_exception.dart';
import 'botgroup.dart';
import 'taskbot.dart';
import 'taskbot_creation.dart';

/// 取消协作群 AI 草稿生成时抛出的异常（由调用方静默收口回退至输入态）。
class BotGroupAiDraftCancelledException implements Exception {
  const BotGroupAiDraftCancelledException();

  @override
  String toString() => 'BotGroupAiDraftCancelledException';
}

/// 协作群 AI 草稿请求取消令牌（用于取消进行中的 `POST /botgroups/ai-draft`）。
class BotGroupAiDraftCancellation {
  bool _cancelled = false;
  final List<void Function()> _listeners = [];

  bool get isCancelled => _cancelled;

  void addListener(void Function() listener) {
    if (_cancelled) {
      listener();
      return;
    }
    _listeners.add(listener);
  }

  void removeListener(void Function() listener) {
    _listeners.remove(listener);
  }

  void cancel() {
    if (_cancelled) return;
    _cancelled = true;
    for (final listener in List<void Function()>.from(_listeners)) {
      listener();
    }
    _listeners.clear();
  }
}

/// 生成用于 `/botgroups/ai-commit` 与 `/templates/blueprints/:id/apply` 的幂等请求 ID。
String createBotGroupIdempotencyRequestId() {
  final rand = Random.secure();
  final ts = DateTime.now().millisecondsSinceEpoch.toRadixString(36);
  final suffix = List<int>.generate(8, (_) => rand.nextInt(36))
      .map((n) => n.toRadixString(36))
      .join();
  return 'mob-$ts-$suffix';
}

/// AI 生成 / 蓝图应用建群提交失败异常（含后端事务回滚明细）。
class BotGroupAiCommitException extends GatewayApiException {
  const BotGroupAiCommitException({
    required super.message,
    super.statusCode,
    super.code,
    this.rolledBack,
    this.partialCreatedBotIds = const [],
    this.rollbackWarnings = const [],
  });

  final bool? rolledBack;
  final List<String> partialCreatedBotIds;
  final List<String> rollbackWarnings;
}

/// AI 生成协作群草稿中的单条成员编排。
class BotGroupAiDraftMemberModel {
  const BotGroupAiDraftMemberModel({
    required this.mode,
    this.existingBotId,
    required this.role,
    required this.handle,
    required this.focus,
    this.newBotDraft,
  });

  final String mode; // 'reuse' | 'create'
  final String? existingBotId;
  final String role;
  final String handle;
  final String focus;
  final TaskBotAiDraftModel? newBotDraft;

  bool get isReuse => mode == 'reuse' && (existingBotId?.isNotEmpty ?? false);

  factory BotGroupAiDraftMemberModel.fromJson(Map<String, dynamic> json) {
    final rawMode = json['mode']?.toString().trim().toLowerCase();
    final existingId = json['existingBotId']?.toString().trim();
    final newDraftRaw = json['newBotDraft'];
    final mode = rawMode == 'reuse' && (existingId?.isNotEmpty ?? false)
        ? 'reuse'
        : 'create';
    return BotGroupAiDraftMemberModel(
      mode: mode,
      existingBotId: (existingId != null && existingId.isNotEmpty)
          ? existingId
          : null,
      role: json['role']?.toString().trim().isNotEmpty == true
          ? json['role'].toString().trim()
          : 'specialist',
      handle: json['handle']?.toString().trim() ?? '',
      focus: json['focus']?.toString().trim() ?? '',
      newBotDraft: newDraftRaw is Map
          ? TaskBotAiDraftModel.fromJson(newDraftRaw.cast<String, dynamic>())
          : null,
    );
  }
}

/// AI 生成的协作群草稿（对应 `POST /botgroups/ai-draft` 的 `draft`）。
class BotGroupAiDraftModel {
  const BotGroupAiDraftModel({
    required this.name,
    this.description,
    this.worktreeMode,
    this.guidelines,
    this.members = const [],
  });

  final String name;
  final String? description;
  final String? worktreeMode;
  final String? guidelines;
  final List<BotGroupAiDraftMemberModel> members;

  factory BotGroupAiDraftModel.fromJson(Map<String, dynamic> json) {
    String? pick(String key) {
      final value = json[key]?.toString().trim();
      return value != null && value.isNotEmpty ? value : null;
    }

    final rawMembers = json['members'];
    return BotGroupAiDraftModel(
      name: json['name']?.toString().trim() ?? '',
      description: pick('description'),
      worktreeMode: pick('worktreeMode'),
      guidelines: pick('guidelines'),
      members: rawMembers is List
          ? rawMembers
                .whereType<Map>()
                .map(
                  (item) => BotGroupAiDraftMemberModel.fromJson(
                    item.cast<String, dynamic>(),
                  ),
                )
                .toList(growable: false)
          : const [],
    );
  }
}

/// AI 生成协作群方案接口返回。
class BotGroupAiDraftResult {
  const BotGroupAiDraftResult({
    required this.draft,
    this.warnings = const [],
  });

  final BotGroupAiDraftModel draft;
  final List<String> warnings;

  factory BotGroupAiDraftResult.fromJson(Map<String, dynamic> json) {
    final draftMap = json['draft'] is Map
        ? (json['draft'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final rawWarnings = json['warnings'];
    return BotGroupAiDraftResult(
      draft: BotGroupAiDraftModel.fromJson(draftMap),
      warnings: rawWarnings is List
          ? rawWarnings
                .map((item) => item.toString().trim())
                .where((item) => item.isNotEmpty)
                .toList(growable: false)
          : const [],
    );
  }
}

/// `POST /botgroups/ai-commit` 单条成员提交载荷。
class BotGroupAiCommitMemberPayload {
  const BotGroupAiCommitMemberPayload.reuse({
    required this.botId,
    required this.role,
    this.handle,
    this.focus,
  }) : mode = 'reuse',
       bot = null;

  const BotGroupAiCommitMemberPayload.create({
    required this.role,
    required this.bot,
    this.handle,
    this.focus,
  }) : mode = 'create',
       botId = null;

  final String mode;
  final String? botId;
  final String role;
  final String? handle;
  final String? focus;
  final TaskBotCreatePayload? bot;

  Map<String, dynamic> toJson() {
    final trimmedHandle = handle?.trim();
    final trimmedFocus = focus?.trim();
    return {
      'mode': mode,
      if (mode == 'reuse' && botId != null) 'botId': botId,
      'role': role,
      if (trimmedHandle != null && trimmedHandle.isNotEmpty)
        'handle': trimmedHandle,
      if (trimmedFocus != null && trimmedFocus.isNotEmpty)
        'focus': trimmedFocus,
      if (mode == 'create' && bot != null) 'bot': bot!.toJson(),
    };
  }
}

/// `POST /botgroups/ai-commit` 完整请求体。
class BotGroupAiCommitPayload {
  const BotGroupAiCommitPayload({
    required this.clientRequestId,
    required this.name,
    this.description,
    this.workspacePath,
    this.worktreeMode,
    this.guidelines,
    this.autonomousEnabled = true,
    this.maxAutonomousHops = 12,
    required this.members,
  });

  final String clientRequestId;
  final String name;
  final String? description;
  final String? workspacePath;
  final String? worktreeMode;
  final String? guidelines;
  final bool autonomousEnabled;
  final int maxAutonomousHops;
  final List<BotGroupAiCommitMemberPayload> members;

  Map<String, dynamic> toJson() {
    final trimmedDesc = description?.trim();
    final trimmedWorkspace = workspacePath?.trim();
    final trimmedGuidelines = guidelines?.trim();
    return {
      'clientRequestId': clientRequestId,
      'group': {
        'name': name.trim(),
        if (trimmedDesc != null && trimmedDesc.isNotEmpty)
          'description': trimmedDesc,
        if (trimmedWorkspace != null && trimmedWorkspace.isNotEmpty)
          'workspacePath': trimmedWorkspace,
        if (trimmedWorkspace != null &&
            trimmedWorkspace.isNotEmpty &&
            worktreeMode != null &&
            worktreeMode!.trim().isNotEmpty)
          'worktreeMode': worktreeMode!.trim(),
        'orchestration': {
          'autonomousEnabled': autonomousEnabled,
          'maxAutonomousHops': maxAutonomousHops,
          if (trimmedGuidelines != null && trimmedGuidelines.isNotEmpty)
            'guidelines': trimmedGuidelines,
        },
      },
      'members': members.map((m) => m.toJson()).toList(growable: false),
    };
  }
}

/// 蓝图应用返回的主机缺失技能提示。
class OrgBlueprintMissingSkillNotice {
  const OrgBlueprintMissingSkillNotice({
    required this.skillName,
    this.memberHandles = const [],
  });

  final String skillName;
  final List<String> memberHandles;

  factory OrgBlueprintMissingSkillNotice.fromJson(Map<String, dynamic> json) {
    final rawHandles = json['memberHandles'];
    return OrgBlueprintMissingSkillNotice(
      skillName: json['skillName']?.toString().trim() ?? '',
      memberHandles: rawHandles is List
          ? rawHandles
                .map((e) => e.toString().trim())
                .where((e) => e.isNotEmpty)
                .toList(growable: false)
          : const [],
    );
  }
}

/// 建群统一返回结果（覆盖 AI 创建 / 从模板创建 / 手动创建）。
class BotGroupCreateResult {
  const BotGroupCreateResult({
    required this.group,
    this.createdBots = const [],
    this.reusedBotIds = const [],
    this.missingSkills = const [],
    this.warnings = const [],
  });

  final BotGroupModel group;
  final List<TaskBotModel> createdBots;
  final List<String> reusedBotIds;
  final List<OrgBlueprintMissingSkillNotice> missingSkills;
  final List<String> warnings;

  factory BotGroupCreateResult.fromJson(Map<String, dynamic> json) {
    final groupMap = json['group'] is Map
        ? (json['group'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final rawCreated = json['createdBots'];
    final rawReused = json['reusedBotIds'];
    final rawMissing = json['missingSkills'];
    final rawWarnings = json['warnings'];
    return BotGroupCreateResult(
      group: BotGroupModel.fromJson(groupMap),
      createdBots: rawCreated is List
          ? rawCreated
                .whereType<Map>()
                .map((e) => TaskBotModel.fromJson(e.cast<String, dynamic>()))
                .toList(growable: false)
          : const [],
      reusedBotIds: rawReused is List
          ? rawReused
                .map((e) => e.toString().trim())
                .where((e) => e.isNotEmpty)
                .toList(growable: false)
          : const [],
      missingSkills: rawMissing is List
          ? rawMissing
                .whereType<Map>()
                .map(
                  (e) => OrgBlueprintMissingSkillNotice.fromJson(
                    e.cast<String, dynamic>(),
                  ),
                )
                .where((e) => e.skillName.isNotEmpty)
                .toList(growable: false)
          : const [],
      warnings: rawWarnings is List
          ? rawWarnings
                .map((e) => e.toString().trim())
                .where((e) => e.isNotEmpty)
                .toList(growable: false)
          : const [],
    );
  }
}

/// 组织蓝图中的成员预览 / 槽位定义。
class OrgBlueprintMemberPreviewModel {
  const OrgBlueprintMemberPreviewModel({
    required this.memberKey,
    this.roleTemplateId,
    required this.name,
    required this.role,
    required this.handle,
    this.focus = '',
    this.avatar = const TaskBotAvatarConfig(),
    this.description,
    this.recommendedSkills = const [],
  });

  final String memberKey;
  final String? roleTemplateId;
  final String name;
  final String role;
  final String handle;
  final String focus;
  final TaskBotAvatarConfig avatar;
  final String? description;
  final List<String> recommendedSkills;

  bool get isLead => role == 'lead';

  factory OrgBlueprintMemberPreviewModel.fromJson(Map<String, dynamic> json) {
    final rawSkills = json['recommendedSkills'];
    final rawTemplateId = json['roleTemplateId']?.toString().trim();
    return OrgBlueprintMemberPreviewModel(
      memberKey: json['memberKey']?.toString().trim() ?? '',
      roleTemplateId: (rawTemplateId != null && rawTemplateId.isNotEmpty)
          ? rawTemplateId
          : null,
      name: json['name']?.toString().trim() ?? '',
      role: json['role']?.toString().trim().isNotEmpty == true
          ? json['role'].toString().trim()
          : 'specialist',
      handle: json['handle']?.toString().trim() ?? '',
      focus: json['focus']?.toString().trim() ?? '',
      avatar: TaskBotAvatarConfig.fromJson(
        json['avatar'] is Map
            ? (json['avatar'] as Map).cast<String, dynamic>()
            : null,
      ),
      description: json['description']?.toString().trim(),
      recommendedSkills: rawSkills is List
          ? rawSkills
                .map((e) => e.toString().trim())
                .where((e) => e.isNotEmpty)
                .toList(growable: false)
          : const [],
    );
  }
}

/// 组织蓝图摘要（对应 `GET /templates/blueprints`）。
class OrgBlueprintSummaryModel {
  const OrgBlueprintSummaryModel({
    required this.id,
    required this.source,
    required this.readonly,
    required this.name,
    this.description = '',
    this.category = 'general',
    required this.memberCount,
    this.memberPreviews = const [],
    this.requiresWorkspace = false,
    this.defaultWorktreeMode = 'isolated',
    this.tags = const [],
  });

  final String id;
  final String source; // 'builtin' | 'custom'
  final bool readonly;
  final String name;
  final String description;
  final String category;
  final int memberCount;
  final List<OrgBlueprintMemberPreviewModel> memberPreviews;
  final bool requiresWorkspace;
  final String defaultWorktreeMode;
  final List<String> tags;

  bool get isBuiltin => source == 'builtin';

  factory OrgBlueprintSummaryModel.fromJson(Map<String, dynamic> json) {
    final rawPreviews = json['memberPreviews'];
    final previews = rawPreviews is List
        ? rawPreviews
              .whereType<Map>()
              .map(
                (e) => OrgBlueprintMemberPreviewModel.fromJson(
                  e.cast<String, dynamic>(),
                ),
              )
              .toList(growable: false)
        : const <OrgBlueprintMemberPreviewModel>[];
    final rawCount = (json['memberCount'] as num?)?.toInt();
    final rawWorktree = json['defaultWorktreeMode']?.toString().trim();
    return OrgBlueprintSummaryModel(
      id: json['id']?.toString().trim() ?? '',
      source: json['source']?.toString().trim() ?? 'builtin',
      readonly: json['readonly'] == true,
      name: json['name']?.toString().trim() ?? '',
      description: json['description']?.toString().trim() ?? '',
      category: json['category']?.toString().trim().isNotEmpty == true
          ? json['category'].toString().trim()
          : 'general',
      memberCount: rawCount ?? previews.length,
      memberPreviews: previews,
      requiresWorkspace: json['requiresWorkspace'] == true,
      defaultWorktreeMode: rawWorktree == 'direct' ? 'direct' : 'isolated',
      tags: json['tags'] is List
          ? (json['tags'] as List)
                .map((e) => e.toString().trim())
                .where((e) => e.isNotEmpty)
                .toList(growable: false)
          : const [],
    );
  }
}

/// 组织蓝图详情（对应 `GET /templates/blueprints/:id` 中的 `blueprint`）。
class OrgBlueprintDetailModel extends OrgBlueprintSummaryModel {
  const OrgBlueprintDetailModel({
    required super.id,
    required super.source,
    required super.readonly,
    required super.name,
    super.description,
    super.category,
    required super.memberCount,
    super.memberPreviews,
    super.requiresWorkspace,
    super.defaultWorktreeMode,
    super.tags,
    this.orchestration = const BotGroupOrchestrationModel(),
    this.members = const [],
  });

  final BotGroupOrchestrationModel orchestration;
  final List<OrgBlueprintMemberPreviewModel> members;

  factory OrgBlueprintDetailModel.fromJson(Map<String, dynamic> json) {
    final base = OrgBlueprintSummaryModel.fromJson(json);
    final rawMembers = json['members'];
    final members = rawMembers is List
        ? rawMembers
              .whereType<Map>()
              .map(
                (e) => OrgBlueprintMemberPreviewModel.fromJson(
                  e.cast<String, dynamic>(),
                ),
              )
              .toList(growable: false)
        : base.memberPreviews;
    return OrgBlueprintDetailModel(
      id: base.id,
      source: base.source,
      readonly: base.readonly,
      name: base.name,
      description: base.description,
      category: base.category,
      memberCount: members.isNotEmpty ? members.length : base.memberCount,
      memberPreviews: base.memberPreviews,
      requiresWorkspace: base.requiresWorkspace,
      defaultWorktreeMode: base.defaultWorktreeMode,
      tags: base.tags,
      orchestration: json['orchestration'] is Map
          ? BotGroupOrchestrationModel.fromJson(
              (json['orchestration'] as Map).cast<String, dynamic>(),
            )
          : const BotGroupOrchestrationModel(),
      members: members,
    );
  }
}

/// 蓝图详情中后端自动匹配到的可复用智能体候选。
class OrgBlueprintReusableBotModel {
  const OrgBlueprintReusableBotModel({
    required this.botId,
    required this.name,
    this.avatar = const TaskBotAvatarConfig(),
  });

  final String botId;
  final String name;
  final TaskBotAvatarConfig avatar;

  factory OrgBlueprintReusableBotModel.fromJson(Map<String, dynamic> json) {
    return OrgBlueprintReusableBotModel(
      botId: json['botId']?.toString().trim() ?? '',
      name: json['name']?.toString().trim() ?? '',
      avatar: TaskBotAvatarConfig.fromJson(
        json['avatar'] is Map
            ? (json['avatar'] as Map).cast<String, dynamic>()
            : null,
      ),
    );
  }
}

/// 蓝图详情接口完整返回（`blueprint` + `reusableBots`）。
class OrgBlueprintDetailResponse {
  const OrgBlueprintDetailResponse({
    required this.blueprint,
    this.reusableBots = const {},
  });

  final OrgBlueprintDetailModel blueprint;
  final Map<String, OrgBlueprintReusableBotModel> reusableBots;

  factory OrgBlueprintDetailResponse.fromJson(Map<String, dynamic> json) {
    final bpMap = json['blueprint'] is Map
        ? (json['blueprint'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final rawReusable = json['reusableBots'];
    final reusableMap = <String, OrgBlueprintReusableBotModel>{};
    if (rawReusable is Map) {
      for (final entry in rawReusable.entries) {
        if (entry.value is Map) {
          final parsed = OrgBlueprintReusableBotModel.fromJson(
            (entry.value as Map).cast<String, dynamic>(),
          );
          if (parsed.botId.isNotEmpty) {
            reusableMap[entry.key.toString()] = parsed;
          }
        }
      }
    }
    return OrgBlueprintDetailResponse(
      blueprint: OrgBlueprintDetailModel.fromJson(bpMap),
      reusableBots: reusableMap,
    );
  }
}

/// `POST /templates/blueprints/:id/apply` 请求体。
class ApplyOrgBlueprintPayload {
  const ApplyOrgBlueprintPayload({
    this.clientRequestId,
    required this.groupName,
    this.description,
    this.workspacePath,
    this.worktreeMode,
    this.reuseExistingStrategy = 'reuse',
    this.provider,
    this.providerConfigId,
    this.model,
    this.reasoningEffort,
  });

  final String? clientRequestId;
  final String groupName;
  final String? description;
  final String? workspacePath;
  final String? worktreeMode;
  final String reuseExistingStrategy; // 'reuse' | 'create_new'
  final String? provider;
  final String? providerConfigId;
  final String? model;
  final String? reasoningEffort;

  Map<String, dynamic> toJson() {
    final trimmedReqId = clientRequestId?.trim();
    final trimmedDesc = description?.trim();
    final trimmedWorkspace = workspacePath?.trim();
    final trimmedProvider = provider?.trim();
    final trimmedProviderConfigId = providerConfigId?.trim();
    final trimmedModel = model?.trim();
    final trimmedEffort = reasoningEffort?.trim();
    final hasModelSelection =
        (trimmedProvider != null && trimmedProvider.isNotEmpty) ||
        (trimmedModel != null && trimmedModel.isNotEmpty);
    return {
      if (trimmedReqId != null && trimmedReqId.isNotEmpty)
        'clientRequestId': trimmedReqId,
      'groupName': groupName.trim(),
      if (trimmedDesc != null && trimmedDesc.isNotEmpty)
        'description': trimmedDesc,
      if (trimmedWorkspace != null && trimmedWorkspace.isNotEmpty)
        'workspacePath': trimmedWorkspace,
      if (trimmedWorkspace != null &&
          trimmedWorkspace.isNotEmpty &&
          worktreeMode != null &&
          worktreeMode!.trim().isNotEmpty)
        'worktreeMode': worktreeMode!.trim(),
      'reuseExistingStrategy': reuseExistingStrategy,
      if (hasModelSelection)
        'defaultModelSelection': {
          if (trimmedProvider != null && trimmedProvider.isNotEmpty)
            'provider': trimmedProvider,
          if (trimmedProviderConfigId != null &&
              trimmedProviderConfigId.isNotEmpty)
            'providerConfigId': trimmedProviderConfigId,
          if (trimmedModel != null && trimmedModel.isNotEmpty)
            'model': trimmedModel,
          if (trimmedEffort != null && trimmedEffort.isNotEmpty)
            'reasoningEffort': trimmedEffort,
        },
    };
  }
}
