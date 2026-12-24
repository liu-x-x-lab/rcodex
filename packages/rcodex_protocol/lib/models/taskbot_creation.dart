import 'taskbot.dart';

/// 取消 AI 草稿生成时抛出的异常（由调用方静默收口回退至编辑态）。
class TaskBotAiDraftCancelledException implements Exception {
  const TaskBotAiDraftCancelledException();

  @override
  String toString() => 'TaskBotAiDraftCancelledException';
}

/// 智能体 AI 草稿请求取消令牌（用于取消进行中的 `POST /taskbots/ai-draft`）。
class TaskBotAiDraftCancellation {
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

/// 新建智能体请求体（对齐 Gateway `POST /taskbots` 的 `CreateTaskBotInput`）。
class TaskBotCreatePayload {
  const TaskBotCreatePayload({
    required this.name,
    this.description,
    this.avatar,
    this.template,
    this.roleTemplateId,
    this.executionMode,
    this.permissionMode,
    this.worktreeMode,
    this.workspacePath,
    this.provider,
    this.providerConfigId,
    this.model,
    this.reasoningEffort,
    this.identity,
    this.soul,
  });

  final String name;
  final String? description;
  final TaskBotAvatarConfig? avatar;
  final String? template;
  final String? roleTemplateId;
  final String? executionMode;
  final String? permissionMode;
  final String? worktreeMode;
  final String? workspacePath;
  final String? provider;
  final String? providerConfigId;
  final String? model;
  final String? reasoningEffort;
  final String? identity;
  final String? soul;

  Map<String, dynamic> toJson() {
    final trimmedName = name.trim();
    final trimmedDesc = description?.trim();
    final trimmedWorkspace = workspacePath?.trim();
    final trimmedProvider = provider?.trim();
    final trimmedProviderConfigId = providerConfigId?.trim();
    final trimmedModel = model?.trim();
    final trimmedEffort = reasoningEffort?.trim();
    final trimmedTemplate = template?.trim();
    final trimmedRoleTemplateId = roleTemplateId?.trim();
    final trimmedExecutionMode = executionMode?.trim();
    final trimmedPermissionMode = permissionMode?.trim();
    final trimmedWorktreeMode = worktreeMode?.trim();
    final trimmedIdentity = identity?.trim();
    final trimmedSoul = soul?.trim();

    return {
      'name': trimmedName,
      if (trimmedDesc != null && trimmedDesc.isNotEmpty)
        'description': trimmedDesc,
      if (avatar != null) 'avatar': avatar!.toJson(),
      if (trimmedTemplate != null && trimmedTemplate.isNotEmpty)
        'template': trimmedTemplate,
      if (trimmedRoleTemplateId != null && trimmedRoleTemplateId.isNotEmpty)
        'roleTemplateId': trimmedRoleTemplateId,
      if (trimmedExecutionMode != null && trimmedExecutionMode.isNotEmpty)
        'executionMode': trimmedExecutionMode,
      if (trimmedPermissionMode != null && trimmedPermissionMode.isNotEmpty)
        'permissionMode': trimmedPermissionMode,
      if (trimmedWorktreeMode != null && trimmedWorktreeMode.isNotEmpty)
        'worktreeMode': trimmedWorktreeMode,
      if (trimmedWorkspace != null && trimmedWorkspace.isNotEmpty)
        'workspacePath': trimmedWorkspace,
      if (trimmedProvider != null && trimmedProvider.isNotEmpty)
        'provider': trimmedProvider,
      if (trimmedProviderConfigId != null && trimmedProviderConfigId.isNotEmpty)
        'providerConfigId': trimmedProviderConfigId,
      if (trimmedModel != null && trimmedModel.isNotEmpty)
        'model': trimmedModel,
      if (trimmedEffort != null && trimmedEffort.isNotEmpty)
        'reasoningEffort': trimmedEffort,
      if (trimmedIdentity != null && trimmedIdentity.isNotEmpty)
        'identity': trimmedIdentity,
      if (trimmedSoul != null && trimmedSoul.isNotEmpty) 'soul': trimmedSoul,
    };
  }
}

/// 新建智能体响应结果（对应 Gateway `POST /taskbots` 返回）。
class TaskBotCreateResult {
  const TaskBotCreateResult({
    required this.bot,
    this.hookToken,
    this.missingSkills = const [],
  });

  final TaskBotModel bot;
  final String? hookToken;
  final List<String> missingSkills;

  factory TaskBotCreateResult.fromJson(Map<String, dynamic> json) {
    final botJson = json['bot'] is Map
        ? (json['bot'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final rawMissing = json['missingSkills'];
    final rawHook = json['hookToken']?.toString().trim();
    return TaskBotCreateResult(
      bot: TaskBotModel.fromJson(botJson),
      hookToken: rawHook != null && rawHook.isNotEmpty ? rawHook : null,
      missingSkills: rawMissing is List
          ? rawMissing
              .map((item) => item.toString().trim())
              .where((item) => item.isNotEmpty)
              .toList(growable: false)
          : const [],
    );
  }
}

/// AI 生成的智能体草稿（对应 Gateway `POST /taskbots/ai-draft` 返回的 `draft`）。
class TaskBotAiDraftModel {
  const TaskBotAiDraftModel({
    required this.name,
    this.description,
    this.identity,
    this.soul,
    this.template,
    this.executionMode,
    this.avatar,
  });

  final String name;
  final String? description;
  final String? identity;
  final String? soul;
  final String? template;
  final String? executionMode;
  final TaskBotAvatarConfig? avatar;

  factory TaskBotAiDraftModel.fromJson(Map<String, dynamic> json) {
    String? pick(String key) {
      final value = json[key]?.toString().trim();
      return value != null && value.isNotEmpty ? value : null;
    }

    return TaskBotAiDraftModel(
      name: json['name']?.toString().trim() ?? '',
      description: pick('description'),
      identity: pick('identity'),
      soul: pick('soul'),
      template: pick('template'),
      executionMode: pick('executionMode'),
      avatar: json['avatar'] is Map
          ? TaskBotAvatarConfig.fromJson(
              (json['avatar'] as Map).cast<String, dynamic>(),
            )
          : null,
    );
  }

  Map<String, dynamic> toJson() => {
    'name': name,
    if (description != null) 'description': description,
    if (identity != null) 'identity': identity,
    if (soul != null) 'soul': soul,
    if (template != null) 'template': template,
    if (executionMode != null) 'executionMode': executionMode,
    if (avatar != null) 'avatar': avatar!.toJson(),
  };
}

/// AI 草稿生成接口完整返回。
class TaskBotAiDraftResult {
  const TaskBotAiDraftResult({required this.draft, this.warnings = const []});

  final TaskBotAiDraftModel draft;
  final List<String> warnings;

  factory TaskBotAiDraftResult.fromJson(Map<String, dynamic> json) {
    final draftMap = json['draft'] is Map
        ? (json['draft'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final rawWarnings = json['warnings'];
    return TaskBotAiDraftResult(
      draft: TaskBotAiDraftModel.fromJson(draftMap),
      warnings: rawWarnings is List
          ? rawWarnings
              .map((item) => item.toString().trim())
              .where((item) => item.isNotEmpty)
              .toList(growable: false)
          : const [],
    );
  }
}

/// 模板库角色模板轻量摘要（对应 Gateway `GET /templates/roles`）。
class RoleTemplateSummaryModel {
  const RoleTemplateSummaryModel({
    required this.id,
    required this.source,
    required this.readonly,
    required this.name,
    required this.description,
    required this.category,
    this.tags = const [],
    this.avatar = const TaskBotAvatarConfig(),
    this.executionMode = 'plan-then-execute',
    this.permissionMode = 'default',
    this.worktreeMode = 'isolated',
    this.recommendedSkills = const [],
  });

  final String id;
  final String source;
  final bool readonly;
  final String name;
  final String description;
  final String category;
  final List<String> tags;
  final TaskBotAvatarConfig avatar;
  final String executionMode;
  final String permissionMode;
  final String worktreeMode;
  final List<String> recommendedSkills;

  bool get isBuiltin => source == 'builtin';

  factory RoleTemplateSummaryModel.fromJson(Map<String, dynamic> json) {
    return RoleTemplateSummaryModel(
      id: json['id']?.toString().trim() ?? '',
      source: json['source']?.toString().trim() ?? 'builtin',
      readonly: json['readonly'] == true,
      name: json['name']?.toString().trim() ?? '',
      description: json['description']?.toString().trim() ?? '',
      category: json['category']?.toString().trim() ?? 'general',
      tags: json['tags'] is List
          ? (json['tags'] as List)
              .map((item) => item.toString().trim())
              .where((item) => item.isNotEmpty)
              .toList(growable: false)
          : const [],
      avatar: TaskBotAvatarConfig.fromJson(
        json['avatar'] is Map
            ? (json['avatar'] as Map).cast<String, dynamic>()
            : null,
      ),
      executionMode:
          json['executionMode']?.toString().trim().isNotEmpty == true
          ? json['executionMode'].toString().trim()
          : 'plan-then-execute',
      permissionMode:
          json['permissionMode']?.toString().trim().isNotEmpty == true
          ? json['permissionMode'].toString().trim()
          : 'default',
      worktreeMode: json['worktreeMode']?.toString().trim().isNotEmpty == true
          ? json['worktreeMode'].toString().trim()
          : 'isolated',
      recommendedSkills: json['recommendedSkills'] is List
          ? (json['recommendedSkills'] as List)
              .map((item) => item.toString().trim())
              .where((item) => item.isNotEmpty)
              .toList(growable: false)
          : const [],
    );
  }
}

/// 模板库完整角色模板详情（对应 Gateway `GET /templates/roles/:id`）。
class RoleTemplateDetailModel extends RoleTemplateSummaryModel {
  const RoleTemplateDetailModel({
    required super.id,
    required super.source,
    required super.readonly,
    required super.name,
    required super.description,
    required super.category,
    super.tags,
    super.avatar,
    super.executionMode,
    super.permissionMode,
    super.worktreeMode,
    super.recommendedSkills,
    this.identity = '',
    this.soul = '',
  });

  final String identity;
  final String soul;

  factory RoleTemplateDetailModel.fromJson(Map<String, dynamic> json) {
    final base = RoleTemplateSummaryModel.fromJson(json);
    return RoleTemplateDetailModel(
      id: base.id,
      source: base.source,
      readonly: base.readonly,
      name: base.name,
      description: base.description,
      category: base.category,
      tags: base.tags,
      avatar: base.avatar,
      executionMode: base.executionMode,
      permissionMode: base.permissionMode,
      worktreeMode: base.worktreeMode,
      recommendedSkills: base.recommendedSkills,
      identity: json['identity']?.toString() ?? '',
      soul: json['soul']?.toString() ?? '',
    );
  }
}
