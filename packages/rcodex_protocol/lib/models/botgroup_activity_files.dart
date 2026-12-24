part of 'botgroup.dart';

class BotGroupLiveStepModel {
  const BotGroupLiveStepModel({
    required this.id,
    required this.kind,
    required this.title,
    required this.status,
    this.at,
  });

  final String id;
  final String kind;
  final String title;
  final String status;
  final String? at;

  factory BotGroupLiveStepModel.fromJson(Map<String, dynamic> json) {
    return BotGroupLiveStepModel(
      id: json['id']?.toString() ?? '',
      kind: json['kind']?.toString() ?? 'tool',
      title: json['title']?.toString() ?? '',
      status: json['status']?.toString() ?? 'running',
      at: json['at']?.toString(),
    );
  }
}

class BotGroupPendingApprovalModel {
  const BotGroupPendingApprovalModel({
    required this.id,
    required this.sessionId,
    required this.summary,
    this.reason,
    this.allowedDecisions,
    this.createdAt,
  });

  final String id;
  final String sessionId;
  final String summary;
  final String? reason;
  final List<String>? allowedDecisions;
  final String? createdAt;

  bool get allowsAlways =>
      allowedDecisions == null || allowedDecisions!.contains('always');

  factory BotGroupPendingApprovalModel.fromJson(Map<String, dynamic> json) {
    final rawAllowed = json['allowedDecisions'];
    final rawReason = json['reason']?.toString().trim();
    return BotGroupPendingApprovalModel(
      id: json['id']?.toString() ?? '',
      sessionId: json['sessionId']?.toString() ?? '',
      summary: json['summary']?.toString() ?? '',
      reason: (rawReason != null && rawReason.isNotEmpty) ? rawReason : null,
      allowedDecisions: rawAllowed is List
          ? rawAllowed
                .map((e) => e?.toString().trim() ?? '')
                .where((e) => e.isNotEmpty)
                .toList(growable: false)
          : null,
      createdAt: json['createdAt']?.toString(),
    );
  }
}

class BotGroupLiveActivityModel {
  const BotGroupLiveActivityModel({
    required this.botId,
    required this.botName,
    required this.status,
    required this.label,
    this.role,
    this.model,
    this.sessionId,
    this.sourceMessageSeqs,
    this.pendingApproval,
    this.pendingInput,
    this.botAvatar,
    this.reasoning,
    this.turnId,
    this.preview,
    this.startedAt,
    this.updatedAt,
    this.steps = const [],
    this.plan,
  });

  final String botId;
  final String botName;
  final String status;
  final String label;
  final String? role;
  final String? model;
  final String? sessionId;
  final List<int>? sourceMessageSeqs;
  final BotGroupPendingApprovalModel? pendingApproval;
  final InputRequestModel? pendingInput;
  final TaskBotAvatarConfig? botAvatar;
  final String? reasoning;
  final String? turnId;
  final String? preview;
  final String? startedAt;
  final String? updatedAt;
  final List<BotGroupLiveStepModel> steps;
  final SessionPlanSnapshotModel? plan;

  String get liveKey => turnId?.trim().isNotEmpty == true
      ? turnId!.trim()
      : (sessionId != null && sessionId!.trim().isNotEmpty)
      ? sessionId!.trim()
      : 'chat:$botId';

  factory BotGroupLiveActivityModel.fromJson(Map<String, dynamic> json) {
    final rawSteps = json['steps'];
    final rawAvatar = json['botAvatar'];
    final rawPending = json['pendingApproval'];
    final rawPendingInput = json['pendingInput'];
    return BotGroupLiveActivityModel(
      botId: json['botId']?.toString() ?? '',
      botName: json['botName']?.toString() ?? '',
      status: json['status']?.toString() ?? 'running',
      label: json['label']?.toString() ?? '',
      role: json['role']?.toString(),
      model: json['model']?.toString(),
      sessionId: json['sessionId']?.toString(),
      sourceMessageSeqs: BotGroupMessageModel._parseSeqList(
        json['sourceMessageSeqs'],
      ),
      pendingApproval: rawPending is Map
          ? BotGroupPendingApprovalModel.fromJson(
              rawPending.cast<String, dynamic>(),
            )
          : null,
      pendingInput: rawPendingInput is Map
          ? InputRequestModel.fromJson(rawPendingInput.cast<String, dynamic>())
          : null,
      botAvatar: rawAvatar is Map<String, dynamic>
          ? TaskBotAvatarConfig.fromJson(rawAvatar)
          : null,
      reasoning: json['reasoning']?.toString(),
      turnId: json['turnId']?.toString(),
      preview: json['preview']?.toString(),
      startedAt: json['startedAt']?.toString(),
      updatedAt: json['updatedAt']?.toString(),
      steps: rawSteps is List
          ? rawSteps
                .whereType<Map<String, dynamic>>()
                .map(BotGroupLiveStepModel.fromJson)
                .toList(growable: false)
          : const [],
      plan: SessionPlanSnapshotModel.tryParse(json['plan']),
    );
  }
}

class BotGroupTimelineResponse {
  const BotGroupTimelineResponse({
    required this.group,
    required this.messages,
    required this.latestSeq,
    required this.hasMore,
    this.liveActivities = const [],
  });

  final BotGroupModel group;
  final List<BotGroupMessageModel> messages;
  final int latestSeq;
  final bool hasMore;
  final List<BotGroupLiveActivityModel> liveActivities;

  factory BotGroupTimelineResponse.fromJson(Map<String, dynamic> json) {
    List<T> parseList<T>(dynamic raw, T Function(Map<String, dynamic>) fn) {
      if (raw is! List) return const [];
      return raw
          .whereType<Map<String, dynamic>>()
          .map(fn)
          .toList(growable: false);
    }

    return BotGroupTimelineResponse(
      group: BotGroupModel.fromJson(
        (json['group'] as Map<String, dynamic>?) ?? const {},
      ),
      messages: parseList(json['messages'], BotGroupMessageModel.fromJson),
      latestSeq: (json['latestSeq'] as num?)?.toInt() ?? 0,
      hasMore: json['hasMore'] == true,
      liveActivities: parseList(
        json['liveActivities'],
        BotGroupLiveActivityModel.fromJson,
      ),
    );
  }
}

/// 研发群文件浏览器作用域：群交付目录、绑定工作区、或群聊天附件。
enum BotGroupFileScope {
  deliverables('deliverables', '交付物'),
  workspace('workspace', '工作区'),
  attachments('attachments', '群附件');

  const BotGroupFileScope(this.wireValue, this.label);

  final String wireValue;
  final String label;

  static BotGroupFileScope fromWire(String? value) {
    return switch (value?.trim()) {
      'workspace' => BotGroupFileScope.workspace,
      'attachments' => BotGroupFileScope.attachments,
      _ => BotGroupFileScope.deliverables,
    };
  }
}

class BotGroupFileEntryModel {
  const BotGroupFileEntryModel({
    required this.name,
    required this.kind,
    required this.path,
    this.size,
    this.modifiedAt,
    this.displayName,
    this.previewKind,
  });

  final String name;
  final String kind;
  final String path;
  final int? size;
  final String? modifiedAt;
  final String? displayName;
  final String? previewKind;

  bool get isDirectory => kind == 'directory';
  bool get isImage => previewKind == 'image';
  bool get isTextPreviewable => previewKind == 'text';
  String get effectiveLabel =>
      displayName?.trim().isNotEmpty == true ? displayName!.trim() : name;

  String get readableSize {
    final bytes = size;
    if (bytes == null) return '';
    if (bytes < 1024) return '$bytes B';
    final kb = bytes / 1024;
    if (kb < 1024) return '${kb.toStringAsFixed(kb >= 100 ? 0 : 1)} KB';
    final mb = kb / 1024;
    return '${mb.toStringAsFixed(mb >= 100 ? 0 : 1)} MB';
  }

  factory BotGroupFileEntryModel.fromJson(Map<String, dynamic> json) {
    // Gateway 目录接口返回 type: 'directory' | 'file'，兼容历史或本地 mock 的 kind/isDirectory 字段。
    final rawType = (json['type'] ?? json['kind'])?.toString().trim();
    final normalizedKind =
        (rawType == 'directory' ||
            rawType == 'dir' ||
            json['isDirectory'] == true)
        ? 'directory'
        : (rawType != null && rawType.isNotEmpty ? rawType : 'file');
    return BotGroupFileEntryModel(
      name: json['name']?.toString() ?? '',
      kind: normalizedKind,
      path: json['path']?.toString() ?? '',
      size: (json['size'] as num?)?.toInt(),
      modifiedAt: json['modifiedAt']?.toString(),
      displayName: json['displayName']?.toString(),
      previewKind: json['previewKind']?.toString(),
    );
  }
}

class BotGroupResolvedFileModel {
  const BotGroupResolvedFileModel({
    required this.scope,
    required this.relativePath,
    required this.displayName,
    required this.size,
    required this.modifiedAt,
    required this.previewKind,
    this.mimeType = '',
    this.line,
    this.column,
  });

  final BotGroupFileScope scope;
  final String relativePath;
  final String displayName;
  final int size;
  final String modifiedAt;
  final String previewKind;
  final String mimeType;
  final int? line;
  final int? column;

  bool get isImage => previewKind == 'image';
  bool get isBinary => previewKind == 'binary';
  bool get isTextPreviewable => previewKind == 'text';
  String get effectiveLabel => displayName.trim().isNotEmpty
      ? displayName.trim()
      : relativePath.replaceAll('\\', '/').split('/').last;

  BotGroupFileEntryModel toFileEntry() {
    return BotGroupFileEntryModel(
      name: effectiveLabel,
      kind: 'file',
      path: relativePath,
      size: size,
      modifiedAt: modifiedAt,
      displayName: displayName,
      previewKind: previewKind,
    );
  }

  factory BotGroupResolvedFileModel.fromJson(Map<String, dynamic> json) {
    return BotGroupResolvedFileModel(
      scope: BotGroupFileScope.fromWire(json['scope']?.toString()),
      relativePath: json['relativePath']?.toString() ?? '',
      displayName: json['displayName']?.toString() ?? '',
      size: (json['size'] as num?)?.toInt() ?? 0,
      modifiedAt: json['modifiedAt']?.toString() ?? '',
      previewKind: json['previewKind']?.toString() ?? 'text',
      mimeType: json['mimeType']?.toString() ?? '',
      line: (json['line'] as num?)?.toInt(),
      column: (json['column'] as num?)?.toInt(),
    );
  }
}

class BotGroupDirectoryListingModel {
  const BotGroupDirectoryListingModel({
    required this.groupId,
    required this.scope,
    required this.workspaceKind,
    required this.path,
    this.parentPath,
    required this.entries,
    required this.totalCount,
    this.truncated = false,
  });

  final String groupId;
  final BotGroupFileScope scope;
  final String workspaceKind;
  final String path;
  final String? parentPath;
  final List<BotGroupFileEntryModel> entries;
  final int totalCount;
  final bool truncated;

  factory BotGroupDirectoryListingModel.fromJson(Map<String, dynamic> json) {
    final rawEntries = json['entries'];
    return BotGroupDirectoryListingModel(
      groupId: json['groupId']?.toString() ?? '',
      scope: BotGroupFileScope.fromWire(json['scope']?.toString()),
      workspaceKind: json['workspaceKind']?.toString() ?? 'deliverables',
      path: json['path']?.toString() ?? '',
      parentPath: json['parentPath']?.toString(),
      entries: rawEntries is List
          ? rawEntries
                .whereType<Map>()
                .map(
                  (e) => BotGroupFileEntryModel.fromJson(
                    e.cast<String, dynamic>(),
                  ),
                )
                .toList(growable: false)
          : const [],
      totalCount: (json['totalCount'] as num?)?.toInt() ?? 0,
      truncated: json['truncated'] == true,
    );
  }
}

/// 群聊消息发送响应结果，携带服务端即时落盘消息与路由/追加目标，供前端 0ms 无缝衔接回执与唤醒态。
class BotGroupSendResult {
  const BotGroupSendResult({
    this.userMessage,
    this.routedBotIds = const [],
    this.routeReason = '',
    this.steeredBotIds = const [],
    this.alreadyResolved = false,
    this.askStatus,
    this.resolvedBySeq,
    this.pendingAsk,
    this.pendingAskCount,
    this.pendingAskQuestion,
    this.pendingAsks,
  });

  final BotGroupMessageModel? userMessage;
  final List<String> routedBotIds;
  final String routeReason;
  final List<String> steeredBotIds;
  final bool alreadyResolved;
  final BotGroupAskUserStatus? askStatus;
  final int? resolvedBySeq;
  final bool? pendingAsk;
  final int? pendingAskCount;
  final String? pendingAskQuestion;
  final List<BotGroupPendingAskItem>? pendingAsks;

  factory BotGroupSendResult.fromJson(Map<String, dynamic> json) {
    final rawUserMessage = json['userMessage'];
    final rawRouted = json['routedBotIds'];
    final rawSteered = json['steeredBotIds'];
    final rawPendingAsks = json['pendingAsks'];
    return BotGroupSendResult(
      userMessage: rawUserMessage is Map
          ? BotGroupMessageModel.fromJson(
              rawUserMessage.cast<String, dynamic>(),
            )
          : null,
      routedBotIds: rawRouted is List
          ? rawRouted
                .map((e) => e?.toString().trim() ?? '')
                .where((e) => e.isNotEmpty)
                .toList(growable: false)
          : const [],
      routeReason: json['routeReason']?.toString().trim() ?? '',
      steeredBotIds: rawSteered is List
          ? rawSteered
                .map((e) => e?.toString().trim() ?? '')
                .where((e) => e.isNotEmpty)
                .toList(growable: false)
          : const [],
      alreadyResolved: json['alreadyResolved'] == true,
      askStatus: BotGroupAskUserStatus.tryParse(json['askStatus']?.toString()),
      resolvedBySeq: (json['resolvedBySeq'] as num?)?.toInt(),
      pendingAsk: json['pendingAsk'] is bool
          ? json['pendingAsk'] as bool
          : null,
      pendingAskCount: (json['pendingAskCount'] as num?)?.toInt(),
      pendingAskQuestion: json['pendingAskQuestion']?.toString(),
      pendingAsks: rawPendingAsks is List
          ? rawPendingAsks
                .whereType<Map>()
                .map(
                  (e) => BotGroupPendingAskItem.fromJson(
                    e.cast<String, dynamic>(),
                  ),
                )
                .where((item) => item.seq > 0)
                .toList(growable: false)
          : null,
    );
  }
}

/// 单卡忽略响应结果（对齐 `POST /botgroups/:groupId/asks/:askRef/dismiss`）。
class BotGroupDismissAskResult {
  const BotGroupDismissAskResult({
    this.ok = true,
    this.alreadySettled = false,
    this.messageId = '',
    this.seq = 0,
    this.askUserStatus = BotGroupAskUserStatus.dismissed,
    this.askResolvedAt,
    this.pendingAsk = false,
    this.pendingAskCount = 0,
    this.pendingAskQuestion,
    this.pendingAsks = const [],
  });

  final bool ok;
  final bool alreadySettled;
  final String messageId;
  final int seq;
  final BotGroupAskUserStatus askUserStatus;
  final String? askResolvedAt;
  final bool pendingAsk;
  final int pendingAskCount;
  final String? pendingAskQuestion;
  final List<BotGroupPendingAskItem> pendingAsks;

  factory BotGroupDismissAskResult.fromJson(Map<String, dynamic> json) {
    final askMap = json['ask'] is Map
        ? (json['ask'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final rawPendingAsks = json['pendingAsks'];
    final parsedPendingAsks = rawPendingAsks is List
        ? rawPendingAsks
              .whereType<Map>()
              .map(
                (e) =>
                    BotGroupPendingAskItem.fromJson(e.cast<String, dynamic>()),
              )
              .where((item) => item.seq > 0)
              .toList(growable: false)
        : const <BotGroupPendingAskItem>[];
    final count =
        (json['pendingAskCount'] as num?)?.toInt() ?? parsedPendingAsks.length;
    return BotGroupDismissAskResult(
      ok: json['ok'] != false,
      alreadySettled: json['alreadySettled'] == true,
      messageId: askMap['messageId']?.toString().trim() ?? '',
      seq: (askMap['seq'] as num?)?.toInt() ?? 0,
      askUserStatus:
          BotGroupAskUserStatus.tryParse(askMap['askUserStatus']?.toString()) ??
          BotGroupAskUserStatus.dismissed,
      askResolvedAt: askMap['askResolvedAt']?.toString(),
      pendingAsk: json['pendingAsk'] == true || count > 0,
      pendingAskCount: count,
      pendingAskQuestion: json['pendingAskQuestion']?.toString(),
      pendingAsks: parsedPendingAsks,
    );
  }
}
