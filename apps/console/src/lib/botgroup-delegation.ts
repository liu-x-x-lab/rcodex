import type {
  BotGroupLiveActivity,
  BotGroupMember,
  BotGroupMessage,
} from "./gateway-api"

/** 按 handle、昵称或 botId 统一反查群成员，自动把历史 @ops 映射到真实头像与昵称。 */
export function resolveGroupMemberByToken(
  token: string,
  members: BotGroupMember[]
): BotGroupMember | undefined {
  const key = token.trim().replace(/^@+/, "").toLowerCase()
  if (!key) return undefined
  return members.find(
    (m) =>
      m.handle?.trim().toLowerCase() === key ||
      m.name.trim().toLowerCase() === key ||
      m.botId.trim().toLowerCase() === key
  )
}

function normalizeTextKey(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : ""
}

function matchesTargetIdentity(params: {
  candidateBotId?: unknown
  candidateToken?: unknown
  targetBotId?: string
  normalizedTargetName?: string
  members?: BotGroupMember[]
}): boolean {
  const { candidateBotId, candidateToken, targetBotId, normalizedTargetName, members } = params
  const botIdStr = typeof candidateBotId === "string" ? candidateBotId.trim() : ""
  if (targetBotId && botIdStr && botIdStr === targetBotId) {
    return true
  }

  const tokenStr = typeof candidateToken === "string" ? candidateToken.trim() : ""
  if (tokenStr && members && members.length > 0) {
    const resolved = resolveGroupMemberByToken(tokenStr, members)
    if (resolved) {
      if (targetBotId && resolved.botId === targetBotId) return true
      if (normalizedTargetName && resolved.name.trim().toLowerCase() === normalizedTargetName) {
        return true
      }
    }
  }

  const normalizedToken = normalizeTextKey(tokenStr.replace(/^@+/, ""))
  if (!normalizedToken) return false
  if (targetBotId && normalizedToken === targetBotId.trim().toLowerCase()) return true
  if (normalizedTargetName && normalizedToken === normalizedTargetName) return true
  return false
}

/**
 * 判断某条群聊消息是否实际为指定成员生成了独立派发卡片（与 botgroups-view.tsx 保持一致，
 * 排除已走中途追加 steamed / 排队状态胶囊 busyDeferred 的条目）。
 */
export function doesMessageDispatchTarget(
  msg: BotGroupMessage,
  targetBotId: string | undefined,
  targetName: string | undefined,
  members?: BotGroupMember[]
): boolean {
  if (msg.kind !== "chat") return false
  const normalizedTargetName = targetName?.trim().toLowerCase()

  if (msg.senderType !== "user") {
    const rawHandoffs = msg.meta?.handoffs
    if (!Array.isArray(rawHandoffs) || rawHandoffs.length === 0) return false
    const handoffs = rawHandoffs
      .filter((h): h is Record<string, unknown> => typeof h === "object" && h !== null)
      .slice(0, 3)
    return handoffs.some((h) =>
      matchesTargetIdentity({
        candidateBotId: h.botId,
        candidateToken: typeof h.handle === "string" && h.handle.trim() ? h.handle : h.name,
        targetBotId,
        normalizedTargetName,
        members,
      }) || (
        typeof h.name === "string" &&
        matchesTargetIdentity({
          candidateToken: h.name,
          targetBotId,
          normalizedTargetName,
          members,
        })
      )
    )
  }

  const handledByStatusBadgeIds = new Set<string>([
    ...(Array.isArray(msg.meta?.steeredBotIds) ? msg.meta.steeredBotIds.map(String) : []),
    ...(Array.isArray(msg.meta?.busyDeferredBotIds)
      ? msg.meta.busyDeferredBotIds.map(String)
      : []),
  ])
  if (targetBotId && handledByStatusBadgeIds.has(targetBotId)) {
    return false
  }

  const rawClaims = msg.meta?.claims
  const claims = Array.isArray(rawClaims)
    ? rawClaims
        .filter(
          (c): c is Record<string, unknown> =>
            typeof c === "object" && c !== null && typeof c.botId === "string"
        )
        .slice(0, 3)
    : []
  if (claims.length > 0) {
    return claims.some((c) => {
      const claimBotId = String(c.botId)
      if (handledByStatusBadgeIds.has(claimBotId)) return false
      return (
        matchesTargetIdentity({
          candidateBotId: claimBotId,
          candidateToken: typeof c.handle === "string" && c.handle.trim() ? c.handle : c.name,
          targetBotId,
          normalizedTargetName,
          members,
        }) ||
        (typeof c.name === "string" &&
          matchesTargetIdentity({
            candidateToken: c.name,
            targetBotId,
            normalizedTargetName,
            members,
          }))
      )
    })
  }

  if (!Array.isArray(msg.mentions) || msg.mentions.length === 0) return false
  if (members && members.length > 0) {
    const seen = new Set<string>()
    let count = 0
    for (const token of msg.mentions) {
      const member = resolveGroupMemberByToken(String(token ?? ""), members)
      if (!member || seen.has(member.botId) || handledByStatusBadgeIds.has(member.botId)) {
        continue
      }
      seen.add(member.botId)
      count += 1
      if (
        (targetBotId && member.botId === targetBotId) ||
        (normalizedTargetName && member.name.trim().toLowerCase() === normalizedTargetName)
      ) {
        return true
      }
      if (count >= 3) break
    }
    return false
  }

  return msg.mentions.slice(0, 3).some((token) =>
    matchesTargetIdentity({
      candidateToken: String(token ?? ""),
      targetBotId,
      normalizedTargetName,
    })
  )
}

/**
 * 判断某次派发之后是否已出现新的话题重置、强制打断或面向同一成员的新派发卡片，
 * 用于在缺少 sourceMessageSeqs 时阻断旧卡片跨阶段吸附新活动或新回复。
 */
export function isDispatchSuperseded(
  dispatchSeq: number | undefined,
  targetBotId: string | undefined,
  targetName: string | undefined,
  messages: BotGroupMessage[] | undefined,
  members?: BotGroupMember[]
): boolean {
  if (dispatchSeq == null || !messages || messages.length === 0) return false
  for (const msg of messages) {
    if (msg.seq <= dispatchSeq) continue
    if (msg.kind === "stage_event" && msg.meta?.action === "reset_context") return true
    if (msg.senderType === "user" && msg.meta?.forcedInterrupt === true) return true
    if (doesMessageDispatchTarget(msg, targetBotId, targetName, members)) return true
  }
  return false
}

/**
 * 在派发消息之后检查被委派成员的对应回复：
 * - 若候选回复携带 `meta.sourceMessageSeqs`，严格按触发序号精确归属；
 * - 若为未带序号的历史消息，则在遇到针对同一成员的后续新派发或强制打断/重置后停止匹配，防止旧卡片串用后续阶段回复。
 */
export function findDelegationReply(
  dispatchSeq: number | undefined,
  targetBotId: string | undefined,
  targetName: string | undefined,
  messages: BotGroupMessage[] | undefined,
  members?: BotGroupMember[]
): BotGroupMessage | undefined {
  if (dispatchSeq == null || !messages || messages.length === 0) return undefined
  const normalizedTargetName = targetName?.trim().toLowerCase()
  let hitNewerDispatch = false

  for (const msg of messages) {
    if (msg.seq <= dispatchSeq) continue
    // 开启新话题或管理员显式强制打断新开回合时，截断之前未完成的认领匹配。
    if (msg.kind === "stage_event" && msg.meta?.action === "reset_context") break
    if (msg.senderType === "user" && msg.meta?.forcedInterrupt === true) break

    if (msg.senderType === "bot" && msg.kind === "chat" && msg.content && msg.content.trim()) {
      const botMatch = Boolean(targetBotId && msg.senderBotId === targetBotId)
      const nameMatch = Boolean(
        normalizedTargetName && msg.senderName.trim().toLowerCase() === normalizedTargetName
      )
      if (botMatch || nameMatch) {
        const sourceSeqs = msg.meta?.sourceMessageSeqs
        if (Array.isArray(sourceSeqs)) {
          if (sourceSeqs.includes(dispatchSeq)) return msg
          continue
        }
        if (hitNewerDispatch) break
        return msg
      }
    }

    if (doesMessageDispatchTarget(msg, targetBotId, targetName, members)) {
      hitNewerDispatch = true
    }
  }
  return undefined
}

export type DelegationTerminalStatus = "failed" | "skipped" | "interrupted"

/** 查找指定派发卡片的失败、跳过或中断终态，避免终态消息被误判为仍在运行。 */
export function findDelegationTerminal(
  dispatchSeq: number | undefined,
  targetBotId: string | undefined,
  targetName: string | undefined,
  messages: BotGroupMessage[] | undefined,
  members?: BotGroupMember[]
): { message: BotGroupMessage; status: DelegationTerminalStatus } | undefined {
  if (dispatchSeq == null || !messages || messages.length === 0) return undefined
  const normalizedTargetName = targetName?.trim().toLowerCase()
  for (const msg of messages) {
    if (msg.seq <= dispatchSeq) continue
    if (msg.kind === "stage_event" && msg.meta?.action === "reset_context") break
    if (msg.senderType === "user" && msg.meta?.forcedInterrupt === true) break

    const rawStatus = msg.meta?.handoffTerminal
    const isInterruptedReply =
      msg.senderType === "bot" && msg.kind === "chat" && msg.meta?.interrupted === true
    const status: DelegationTerminalStatus | undefined =
      rawStatus === "failed" || rawStatus === "skipped" || rawStatus === "interrupted"
        ? rawStatus
        : isInterruptedReply
          ? "interrupted"
          : undefined
    if (!status) continue

    const candidateBotId = msg.meta?.botId ?? msg.senderBotId
    const candidateToken = msg.senderName
    const matchesTarget = matchesTargetIdentity({
      candidateBotId,
      candidateToken,
      targetBotId,
      normalizedTargetName,
      members,
    })
    if (!matchesTarget) continue
    const sourceSeqs = msg.meta?.sourceMessageSeqs
    if (Array.isArray(sourceSeqs) && !sourceSeqs.includes(dispatchSeq)) continue
    return { message: msg, status }
  }
  return undefined
}

/**
 * 将群实时活动严格绑定到触发它的那一张派发卡片：
 * - 优先依据后端下发的 `sourceMessageSeqs` 精确匹配 `dispatchSeq`；
 * - 兼容未携带该字段的旧数据时，仅允许绑定到未被后续阶段覆盖的最新派发卡片。
 */
export function findDelegationLiveActivity(
  dispatchSeq: number | undefined,
  targetBotId: string | undefined,
  targetName: string | undefined,
  liveAct: BotGroupLiveActivity | undefined,
  messages: BotGroupMessage[] | undefined,
  members?: BotGroupMember[]
): BotGroupLiveActivity | undefined {
  if (!liveAct) return undefined
  if (Array.isArray(liveAct.sourceMessageSeqs)) {
    return dispatchSeq != null && liveAct.sourceMessageSeqs.includes(dispatchSeq)
      ? liveAct
      : undefined
  }
  if (isDispatchSuperseded(dispatchSeq, targetBotId, targetName, messages, members)) {
    return undefined
  }
  return liveAct
}
