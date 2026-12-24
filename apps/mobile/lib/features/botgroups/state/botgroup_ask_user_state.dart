import '../../../models/botgroup.dart';

class BotGroupAskCardState {
  const BotGroupAskCardState({
    required this.status,
    this.matchedReply,
    this.resolvedBySeq,
    this.resolvedAt,
    this.dismissReason,
  });

  final BotGroupAskUserStatus status;
  final String? matchedReply;
  final int? resolvedBySeq;
  final String? resolvedAt;
  final String? dismissReason;

  bool get isPending => status == BotGroupAskUserStatus.pending;
  bool get isResolved => status == BotGroupAskUserStatus.resolved;
  bool get isDismissed => status == BotGroupAskUserStatus.dismissed;
}

String? _firstLineSummary(String? raw) {
  if (raw == null) return null;
  for (final line in raw.split(RegExp(r'\r?\n'))) {
    final cleaned = line.trim().replaceFirst(RegExp(r'^[-*•>\s]+'), '').trim();
    if (cleaned.isNotEmpty) return cleaned;
  }
  return null;
}

String _compactSingleLine(String raw, {int maxLen = 120}) {
  final collapsed = raw.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (collapsed.length <= maxLen) return collapsed;
  return '${collapsed.substring(0, maxLen - 1).trimRight()}…';
}

/// 统一单卡三态判定（一卡一态 + 历史老卡防复活兜底）：
/// 1. 显式 pending 仅允许后续用户精确核销，绝不受后续普通用户消息影响；
/// 2. 缺失 `askUserStatus` 的历史老卡：优先检查后续 user 消息 `resolvedAskSeqs` 是否命中，
///    否则沿用 `msg.seq < lastUserMessageSeq` 判为 `resolved`，严禁一律复活为 `pending`；
/// 3. `resolved` 态回复摘要按 `askResolvedReply -> askResolvedBySeq 匹配消息 -> 老卡首条后续用户消息` 解析。
BotGroupAskCardState resolveBotGroupAskCardState({
  required BotGroupMessageModel message,
  required List<BotGroupMessageModel> allMessages,
  int? lastUserMessageSeq,
}) {
  final explicitStatus = message.askUserStatus;
  final explicitReply = _firstLineSummary(message.askResolvedReply);
  final explicitBySeq = message.askResolvedBySeq;

  if (explicitStatus == BotGroupAskUserStatus.dismissed) {
    return BotGroupAskCardState(
      status: BotGroupAskUserStatus.dismissed,
      resolvedAt: message.askResolvedAt,
      dismissReason: message.askDismissReason,
    );
  }

  String? findUserReplyBySeq(int seq) {
    for (final candidate in allMessages) {
      if (candidate.senderType == 'user' && candidate.seq == seq) {
        return _firstLineSummary(candidate.content);
      }
    }
    return null;
  }

  BotGroupMessageModel? findFirstUserAfter() {
    for (final candidate in allMessages) {
      if (candidate.senderType == 'user' && candidate.seq > message.seq) {
        return candidate;
      }
    }
    return null;
  }

  if (explicitStatus == BotGroupAskUserStatus.resolved) {
    var matchedReply = explicitReply;
    if ((matchedReply == null || matchedReply.isEmpty) &&
        explicitBySeq != null) {
      matchedReply = findUserReplyBySeq(explicitBySeq);
    }
    if ((matchedReply == null || matchedReply.isEmpty) &&
        explicitBySeq == null) {
      matchedReply = _firstLineSummary(findFirstUserAfter()?.content);
    }
    return BotGroupAskCardState(
      status: BotGroupAskUserStatus.resolved,
      matchedReply: matchedReply,
      resolvedBySeq: explicitBySeq,
      resolvedAt: message.askResolvedAt,
    );
  }

  // 用户回执可能先于卡片刷新到达。
  for (final candidate in allMessages) {
    if (candidate.senderType != 'user' || candidate.seq <= message.seq) {
      continue;
    }
    if (candidate.replyToAskSeq == message.seq ||
        candidate.resolvedAskSeqs.contains(message.seq)) {
      return BotGroupAskCardState(
        status: BotGroupAskUserStatus.resolved,
        matchedReply: _firstLineSummary(candidate.content) ?? explicitReply,
        resolvedBySeq: candidate.seq,
        resolvedAt: message.askResolvedAt,
      );
    }
  }

  if (explicitStatus == BotGroupAskUserStatus.pending) {
    return const BotGroupAskCardState(status: BotGroupAskUserStatus.pending);
  }

  var effectiveLastUserSeq = lastUserMessageSeq;
  if (effectiveLastUserSeq == null) {
    for (final candidate in allMessages) {
      if (candidate.senderType == 'user') {
        if (effectiveLastUserSeq == null ||
            candidate.seq > effectiveLastUserSeq) {
          effectiveLastUserSeq = candidate.seq;
        }
      }
    }
  }

  if (effectiveLastUserSeq != null && message.seq < effectiveLastUserSeq) {
    var matchedReply = explicitReply;
    if ((matchedReply == null || matchedReply.isEmpty) &&
        explicitBySeq != null) {
      matchedReply = findUserReplyBySeq(explicitBySeq);
    }
    final fallbackUser = (matchedReply == null || matchedReply.isEmpty)
        ? findFirstUserAfter()
        : null;
    matchedReply ??= _firstLineSummary(fallbackUser?.content);
    return BotGroupAskCardState(
      status: BotGroupAskUserStatus.resolved,
      matchedReply: matchedReply,
      resolvedBySeq: explicitBySeq ?? fallbackUser?.seq,
      resolvedAt: message.askResolvedAt,
    );
  }

  return const BotGroupAskCardState(status: BotGroupAskUserStatus.pending);
}

/// 合并服务端 `stats.pendingAsks` 与已加载消息中的未决 `ask_user` 卡片（按 `seq` 升序去重）。
List<BotGroupPendingAskItem> mergeBotGroupPendingAsks({
  List<BotGroupPendingAskItem>? statsPendingAsks,
  int? statsLatestSeq,
  required List<BotGroupMessageModel> messages,
  int? lastUserMessageSeq,
}) {
  final bySeq = <int, BotGroupPendingAskItem>{};
  if (statsPendingAsks != null) {
    for (final item in statsPendingAsks) {
      if (item.seq > 0) {
        bySeq[item.seq] = item;
      }
    }
  }
  final complete = statsPendingAsks != null && statsPendingAsks.length < 20;
  final settled = <int>{};
  for (final reply in messages) {
    if (reply.senderType != 'user') continue;
    for (final seq in botGroupReplyTargets(reply)) {
      settled.add(seq);
      bySeq.remove(seq);
    }
  }
  for (final msg in messages) {
    if (msg.senderType == 'user' || !msg.askUser) continue;
    final hasQuestion = msg.askUserQuestion?.trim().isNotEmpty == true;
    final hasOptions = msg.askUserOptions.isNotEmpty;
    if (!hasQuestion && !hasOptions) continue;
    // 回执已一次性索引，显式状态无需为每张卡重新遍历全部消息。
    if (settled.contains(msg.seq)) continue;
    final status =
        msg.askUserStatus ??
        resolveBotGroupAskCardState(
          message: msg,
          allMessages: messages,
          lastUserMessageSeq: lastUserMessageSeq,
        ).status;
    if (status != BotGroupAskUserStatus.pending) {
      bySeq.remove(msg.seq);
      continue;
    }
    // 未截断快照外只允许补入确实更新的卡片。
    if (complete &&
        (statsLatestSeq == null ||
            statsLatestSeq <= 0 ||
            msg.seq <= statsLatestSeq)) {
      continue;
    }
    bySeq.putIfAbsent(
      msg.seq,
      () => BotGroupPendingAskItem(
        messageId: msg.id,
        seq: msg.seq,
        botId: msg.senderBotId ?? '',
        senderName: msg.senderName,
        question: _compactSingleLine(
          msg.askUserQuestion?.trim().isNotEmpty == true
              ? msg.askUserQuestion!
              : msg.content,
        ),
        options: msg.askUserOptions.take(6).toList(growable: false),
        createdAt: msg.createdAt ?? '',
      ),
    );
  }
  final list = bySeq.values.toList(growable: false)
    ..sort((a, b) => a.seq.compareTo(b.seq));
  return list;
}

/// 拍板或忽略当前聚焦项后，自动顺延聚焦下一条未决卡。
int? resolveNextFocusedPendingAskSeq({
  required List<BotGroupPendingAskItem> items,
  int? currentFocusedSeq,
}) {
  if (items.isEmpty) return null;
  if (currentFocusedSeq != null &&
      items.any((item) => item.seq == currentFocusedSeq)) {
    return currentFocusedSeq;
  }
  if (currentFocusedSeq != null) {
    for (final item in items) {
      if (item.seq > currentFocusedSeq) return item.seq;
    }
  }
  return items.first.seq;
}

Set<int> botGroupReplyTargets(BotGroupMessageModel reply) {
  if (reply.senderType != 'user') return {};
  return {
    ...reply.resolvedAskSeqs,
    if (reply.replyToAskSeq != null) reply.replyToAskSeq!,
  }..removeWhere((seq) => seq <= 0 || seq >= reply.seq);
}

List<BotGroupMessageModel> settleBotGroupAskCards(
  List<BotGroupMessageModel> messages,
  BotGroupMessageModel reply,
) {
  final targets = botGroupReplyTargets(reply);
  if (targets.isEmpty) return messages;
  return messages
      .map((m) {
        if (!targets.contains(m.seq) ||
            !m.askUser ||
            m.askUserStatus == BotGroupAskUserStatus.dismissed ||
            m.askUserStatus == BotGroupAskUserStatus.resolved) {
          return m;
        }
        return m.copyWithAskSettlement(
          askUserStatus: BotGroupAskUserStatus.resolved,
          askResolvedBySeq: reply.seq,
          askResolvedReply: reply.content,
          askResolvedAt: reply.createdAt,
        );
      })
      .toList(growable: false);
}
