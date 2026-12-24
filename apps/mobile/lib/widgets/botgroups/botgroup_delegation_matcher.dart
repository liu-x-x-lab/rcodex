import '../../models/botgroup.dart';

/// 按 handle、昵称或 botId 统一解析群成员，自动将历史 @ops 还原为真实成员。
BotGroupMemberModel? resolveGroupMemberByToken(
  String token,
  List<BotGroupMemberModel> members,
) {
  final key = token.trim().replaceFirst(RegExp(r'^@+'), '').toLowerCase();
  if (key.isEmpty) return null;
  for (final member in members) {
    if (member.handle.trim().toLowerCase() == key ||
        member.displayName.trim().toLowerCase() == key ||
        member.name.trim().toLowerCase() == key ||
        member.botId.trim().toLowerCase() == key) {
      return member;
    }
  }
  return null;
}

bool _matchesTargetIdentity({
  String? candidateBotId,
  String? candidateToken,
  String? targetBotId,
  String? normalizedTargetName,
  List<BotGroupMemberModel> members = const [],
}) {
  final botIdStr = (candidateBotId ?? '').trim();
  if (targetBotId != null && targetBotId.isNotEmpty && botIdStr == targetBotId) {
    return true;
  }

  final tokenStr = (candidateToken ?? '').trim();
  if (tokenStr.isNotEmpty && members.isNotEmpty) {
    final resolved = resolveGroupMemberByToken(tokenStr, members);
    if (resolved != null) {
      if (targetBotId != null &&
          targetBotId.isNotEmpty &&
          resolved.botId == targetBotId) {
        return true;
      }
      if (normalizedTargetName != null &&
          normalizedTargetName.isNotEmpty &&
          (resolved.name.trim().toLowerCase() == normalizedTargetName ||
              resolved.displayName.trim().toLowerCase() ==
                  normalizedTargetName)) {
        return true;
      }
    }
  }

  final normalizedToken =
      tokenStr.replaceFirst(RegExp(r'^@+'), '').trim().toLowerCase();
  if (normalizedToken.isEmpty) return false;
  if (targetBotId != null &&
      targetBotId.isNotEmpty &&
      normalizedToken == targetBotId.trim().toLowerCase()) {
    return true;
  }
  if (normalizedTargetName != null &&
      normalizedTargetName.isNotEmpty &&
      normalizedToken == normalizedTargetName) {
    return true;
  }
  return false;
}

/// 判断某条群聊消息是否实际为指定成员生成了独立派发卡片
/// （排除已走中途追加 steamed / 排队状态胶囊 busyDeferred 的条目）。
bool doesMessageDispatchTarget({
  required BotGroupMessageModel msg,
  String? targetBotId,
  String? targetName,
  List<BotGroupMemberModel> members = const [],
}) {
  if (msg.kind != 'chat') return false;
  final normalizedTargetName = targetName?.trim().toLowerCase();

  if (msg.senderType != 'user') {
    if (msg.handoffs.isEmpty) return false;
    return msg.handoffs.take(3).any(
      (h) =>
          _matchesTargetIdentity(
            candidateBotId: h.botId,
            candidateToken:
                (h.handle != null && h.handle!.trim().isNotEmpty)
                    ? h.handle
                    : h.name,
            targetBotId: targetBotId,
            normalizedTargetName: normalizedTargetName,
            members: members,
          ) ||
          (h.name != null &&
              _matchesTargetIdentity(
                candidateToken: h.name,
                targetBotId: targetBotId,
                normalizedTargetName: normalizedTargetName,
                members: members,
              )),
    );
  }

  final handledByStatusBadgeIds = <String>{
    ...msg.steeredBotIds,
    ...msg.busyDeferredBotIds,
  };
  if (targetBotId != null && handledByStatusBadgeIds.contains(targetBotId)) {
    return false;
  }

  if (msg.claims.isNotEmpty) {
    return msg.claims.take(3).any((c) {
      if (handledByStatusBadgeIds.contains(c.botId)) return false;
      return _matchesTargetIdentity(
            candidateBotId: c.botId,
            candidateToken: c.handle.trim().isNotEmpty ? c.handle : c.name,
            targetBotId: targetBotId,
            normalizedTargetName: normalizedTargetName,
            members: members,
          ) ||
          _matchesTargetIdentity(
            candidateToken: c.name,
            targetBotId: targetBotId,
            normalizedTargetName: normalizedTargetName,
            members: members,
          );
    });
  }

  if (msg.mentions.isEmpty) return false;
  if (members.isNotEmpty) {
    final seen = <String>{};
    var count = 0;
    for (final token in msg.mentions) {
      final member = resolveGroupMemberByToken(token, members);
      if (member == null ||
          !seen.add(member.botId) ||
          handledByStatusBadgeIds.contains(member.botId)) {
        continue;
      }
      count += 1;
      if ((targetBotId != null && member.botId == targetBotId) ||
          (normalizedTargetName != null &&
              normalizedTargetName.isNotEmpty &&
              (member.name.trim().toLowerCase() == normalizedTargetName ||
                  member.displayName.trim().toLowerCase() ==
                      normalizedTargetName))) {
        return true;
      }
      if (count >= 3) break;
    }
    return false;
  }

  return msg.mentions.take(3).any(
    (token) => _matchesTargetIdentity(
      candidateToken: token,
      targetBotId: targetBotId,
      normalizedTargetName: normalizedTargetName,
    ),
  );
}

/// 判断某次派发之后是否已出现新的话题重置、强制打断或面向同一成员的新派发卡片，
/// 用于在缺少 sourceMessageSeqs 时阻断旧卡片跨阶段吸附新活动或新回复。
bool isDispatchSuperseded({
  required int? dispatchSeq,
  String? targetBotId,
  String? targetName,
  required List<BotGroupMessageModel> messages,
  List<BotGroupMemberModel> members = const [],
}) {
  if (dispatchSeq == null || messages.isEmpty) return false;
  for (final msg in messages) {
    if (msg.seq <= dispatchSeq) continue;
    if (msg.kind == 'stage_event' && msg.metaAction == 'reset_context') {
      return true;
    }
    if (msg.senderType == 'user' && msg.forcedInterrupt) return true;
    if (doesMessageDispatchTarget(
      msg: msg,
      targetBotId: targetBotId,
      targetName: targetName,
      members: members,
    )) {
      return true;
    }
  }
  return false;
}

/// 在派发消息之后检查被委派成员的对应回复：
/// - 若候选回复携带 `meta.sourceMessageSeqs`，严格按触发序号精确归属；
/// - 若为未带序号的历史消息，则在遇到针对同一成员的后续新派发或强制打断/重置后停止匹配，防止旧卡片串用后续阶段回复。
BotGroupMessageModel? findDelegationReply({
  required int? dispatchSeq,
  String? targetBotId,
  String? targetName,
  required List<BotGroupMessageModel> messages,
  List<BotGroupMemberModel> members = const [],
}) {
  if (dispatchSeq == null || messages.isEmpty) return null;
  final normalizedTargetName = targetName?.trim().toLowerCase();
  var hitNewerDispatch = false;

  for (final msg in messages) {
    if (msg.seq <= dispatchSeq) continue;
    // 开启新话题或管理员显式强制打断新开回合时，截断之前未完成的认领匹配。
    if (msg.kind == 'stage_event' && msg.metaAction == 'reset_context') break;
    if (msg.senderType == 'user' && msg.forcedInterrupt) break;

    if (msg.senderType == 'bot' &&
        msg.kind == 'chat' &&
        msg.content.trim().isNotEmpty) {
      final botMatch =
          targetBotId != null &&
          targetBotId.isNotEmpty &&
          msg.senderBotId == targetBotId;
      final nameMatch =
          normalizedTargetName != null &&
          normalizedTargetName.isNotEmpty &&
          msg.senderName.trim().toLowerCase() == normalizedTargetName;
      if (botMatch || nameMatch) {
        final sourceSeqs = msg.sourceMessageSeqs;
        if (sourceSeqs != null) {
          if (sourceSeqs.contains(dispatchSeq)) return msg;
          continue;
        }
        if (hitNewerDispatch) break;
        return msg;
      }
    }

    if (doesMessageDispatchTarget(
      msg: msg,
      targetBotId: targetBotId,
      targetName: targetName,
      members: members,
    )) {
      hitNewerDispatch = true;
    }
  }
  return null;
}

/// 将群实时活动严格绑定到触发它的那一张派发卡片：
/// - 优先依据后端下发的 `sourceMessageSeqs` 精确匹配 `dispatchSeq`；
/// - 兼容未携带该字段的旧数据时，仅允许绑定到未被后续阶段覆盖的最新派发卡片。
BotGroupLiveActivityModel? findDelegationLiveActivity({
  required int? dispatchSeq,
  String? targetBotId,
  String? targetName,
  required BotGroupLiveActivityModel? liveAct,
  required List<BotGroupMessageModel> messages,
  List<BotGroupMemberModel> members = const [],
}) {
  if (liveAct == null) return null;
  final sourceSeqs = liveAct.sourceMessageSeqs;
  if (sourceSeqs != null) {
    return dispatchSeq != null && sourceSeqs.contains(dispatchSeq)
        ? liveAct
        : null;
  }
  if (isDispatchSuperseded(
    dispatchSeq: dispatchSeq,
    targetBotId: targetBotId,
    targetName: targetName,
    messages: messages,
    members: members,
  )) {
    return null;
  }
  return liveAct;
}

enum BotGroupClaimTurnStatus {
  completed,
  waitingApproval,
  running,
  failed,
  interrupted,
}

class ClaimTurnResolution {
  const ClaimTurnResolution({required this.status, this.replyMsg});

  final BotGroupClaimTurnStatus status;
  final BotGroupMessageModel? replyMsg;
}

/// 过滤掉已被 Steer/排队接管的认领成员，避免与投递状态微胶囊重复展示。
List<BotGroupClaimItem> filterVisibleClaims(BotGroupMessageModel userMsg) {
  if (userMsg.claims.isEmpty) return const [];
  final suppressed = <String>{
    ...userMsg.steeredBotIds,
    ...userMsg.busyDeferredBotIds,
  };
  if (suppressed.isEmpty) return userMsg.claims;
  return userMsg.claims
      .where((c) => !suppressed.contains(c.botId))
      .toList(growable: false);
}

/// 判断认领成员在当前用户回合的实时状态（与 Console resolveClaimTurnStatus 对齐）。
ClaimTurnResolution resolveClaimTurnStatus({
  required int userMessageSeq,
  String? userCreatedAt,
  String? targetBotId,
  required String displayName,
  required int claimsCount,
  required List<BotGroupMessageModel> messages,
  required List<BotGroupMemberModel> members,
  required BotGroupLiveActivityModel? liveAct,
  required bool isLatestUserTurn,
  DateTime? now,
}) {
  final replyMsg = findDelegationReply(
    dispatchSeq: userMessageSeq,
    targetBotId: targetBotId,
    targetName: displayName,
    messages: messages,
    members: members,
  );
  if (replyMsg != null) {
    return ClaimTurnResolution(
      status: BotGroupClaimTurnStatus.completed,
      replyMsg: replyMsg,
    );
  }

  var hasFailedEvent = false;
  var hasResetEvent = false;
  for (final msg in messages) {
    if (msg.seq <= userMessageSeq) continue;
    if (msg.senderType == 'user') break;
    if (msg.kind != 'stage_event') continue;
    if (msg.metaAction == 'reset_context') {
      hasResetEvent = true;
      continue;
    }
    if (msg.content.contains('回复失败') &&
        (claimsCount == 1 || msg.content.contains(displayName))) {
      hasFailedEvent = true;
    }
  }

  if (hasFailedEvent) {
    return const ClaimTurnResolution(status: BotGroupClaimTurnStatus.failed);
  }
  if (hasResetEvent) {
    return const ClaimTurnResolution(
      status: BotGroupClaimTurnStatus.interrupted,
    );
  }
  if (liveAct != null) {
    return ClaimTurnResolution(
      status: liveAct.status == 'waiting_approval'
          ? BotGroupClaimTurnStatus.waitingApproval
          : BotGroupClaimTurnStatus.running,
    );
  }
  if (!isLatestUserTurn) {
    return const ClaimTurnResolution(
      status: BotGroupClaimTurnStatus.interrupted,
    );
  }

  // 刚发出消息后的短窗口内 liveActivities 尚未抵达，避免在初始化瞬间闪烁为“已中断”。
  final createdAt = userCreatedAt != null ? DateTime.tryParse(userCreatedAt) : null;
  if (createdAt != null) {
    final elapsedMs = (now ?? DateTime.now()).difference(createdAt).inMilliseconds;
    if (elapsedMs < 8000) {
      return const ClaimTurnResolution(status: BotGroupClaimTurnStatus.running);
    }
  }

  return const ClaimTurnResolution(status: BotGroupClaimTurnStatus.interrupted);
}
