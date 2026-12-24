import { buildBotGroupMentionMatcher, findMentionMatchesInText, type BotGroupMentionMatcher } from "./botgroup-mention-matcher.ts"
import type {
  BotGroupLiveActivity,
  BotGroupMember,
  BotGroupMessage,
  TaskBotAvatar,
} from "./gateway-api.ts"
import {
  doesMessageDispatchTarget,
  findDelegationLiveActivity,
  resolveGroupMemberByToken,
} from "./botgroup-delegation.ts"

export type InteractionFlowNodeStatus =
  | "queued"
  | "running"
  | "completed"
  | "waiting"
  | "skipped"

export type InteractionFlowNodeKind = "root" | "step" | "synthesis" | "decision" | "folded"

export interface InteractionFlowFoldedItem {
  id: string
  name: string
  status: InteractionFlowNodeStatus
  seq?: number
  summary: string
}

export interface InteractionFlowNode {
  id: string
  kind: InteractionFlowNodeKind
  col: number
  botId?: string
  name: string
  role?: string
  memberRole?: string
  avatar?: TaskBotAvatar
  status: InteractionFlowNodeStatus
  seq?: number
  dispatchSeq?: number
  summary: string
  task: string
  output: string
  timeLabel: string
  elapsedLabel: string
  occurrenceIndex: number
  isFollowUp?: boolean
  isSynthesis?: boolean
  isVirtual?: boolean
  foldedItems?: InteractionFlowFoldedItem[]
}

export interface InteractionFlowEdge {
  id: string
  from: string
  to: string
  state: InteractionFlowNodeStatus
  isOrphan?: boolean
  isFanIn?: boolean
}

export interface InteractionFlowRound {
  id: string
  rootSeq: number
  isLatest: boolean
  tabLabel: string
  title: string
  badgeState: "running" | "queued" | "waiting" | "done"
  runningCount: number
  queuedCount: number
  waitingCount: number
  completedCount: number
  totalSteps: number
  rawNodeCount: number
  foldedCount: number
  durationLabel: string
  nodes: InteractionFlowNode[]
  edges: InteractionFlowEdge[]
  colTitles: string[]
}

export interface InteractionFlowPosition {
  x: number
  y: number
  branchIndex: number
}

export interface InteractionFlowLayout {
  width: number
  height: number
  maxCol: number
  colXs: number[]
  positions: Map<string, InteractionFlowPosition>
}

export const INTERACTION_FLOW_MAX_ROUNDS = 5
export const INTERACTION_FLOW_MAX_NODES = 30

export const FLOW_LAYOUT_METRICS = {
  nodeW: 214,
  nodeH: 98,
  colGap: 56,
  rowGap: 18,
  padX: 24,
  padTop: 46,
  padBottom: 22,
} as const

interface OpenDispatch {
  key: string
  parentNodeId: string
  parentCol: number
  dispatchSeq: number
  targetBotId?: string
  targetName: string
  targetRole?: string
  targetMemberRole?: string
  targetAvatar?: TaskBotAvatar
  task: string
  timeLabel: string
  fulfilledBySeq?: number
  skippedReason?: string
}

interface DispatchTargetSpec {
  targetBotId?: string
  targetName: string
  targetRole?: string
  targetMemberRole?: string
  targetAvatar?: TaskBotAvatar
  task: string
}

const ROLE_DISPLAY_LABEL: Record<string, string> = {
  lead: "负责人",
  dev: "研发",
  specialist: "专家",
  ops: "运维",
  reviewer: "评审",
}

function formatRoleLabel(role?: string, focus?: string): string {
  const mapped = role ? ROLE_DISPLAY_LABEL[role] || role : ""
  if (mapped && focus) return `${mapped} · ${focus}`
  return mapped || focus || "群成员"
}

function formatClockLabel(iso?: string): string {
  if (!iso) return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, "0")
  const mm = String(d.getMinutes()).padStart(2, "0")
  return `${hh}:${mm}`
}

function formatDurationCompact(durationMs?: number): string {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
    return ""
  }
  const sec = Math.max(1, Math.round(durationMs / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  const rem = sec % 60
  return rem > 0 ? `${min}m ${rem}s` : `${min}m`
}

function formatLiveElapsed(startedAt?: string, nowMs?: number): string {
  if (!startedAt || typeof nowMs !== "number") return ""
  const startMs = Date.parse(startedAt)
  if (!Number.isFinite(startMs)) return ""
  return formatDurationCompact(Math.max(1000, nowMs - startMs))
}

function summarizeText(raw: unknown, maxLen = 72): string {
  if (typeof raw !== "string") return ""
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s*/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
  if (!cleaned) return ""
  if (cleaned.length <= maxLen) return cleaned
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`
}

function truncateTabSnippet(raw: string, maxChars = 8): string {
  const clean = summarizeText(raw, 36).replace(/^@\S+\s*/, "").trim()
  if (!clean) return "协作"
  return clean.length > maxChars ? `${clean.slice(0, maxChars)}…` : clean
}

function matchesMember(
  botId: string | undefined,
  name: string | undefined,
  candidateBotId: string | undefined,
  candidateName: string | undefined
): boolean {
  if (botId && candidateBotId && botId === candidateBotId) return true
  const a = name?.trim().toLowerCase()
  const b = candidateName?.trim().toLowerCase()
  return Boolean(a && b && a === b)
}

function extractDispatchTargets(
  msg: BotGroupMessage,
  members: BotGroupMember[]
): DispatchTargetSpec[] {
  const memberById = new Map(members.map((m) => [m.botId, m]))
  const targets: DispatchTargetSpec[] = []

  if (msg.senderType === "user") {
    const handledByStatusBadgeIds = new Set<string>([
      ...(Array.isArray(msg.meta?.steeredBotIds) ? msg.meta.steeredBotIds.map(String) : []),
      ...(Array.isArray(msg.meta?.busyDeferredBotIds)
        ? msg.meta.busyDeferredBotIds.map(String)
        : []),
    ])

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
      for (const claim of claims) {
        const claimBotId = String(claim.botId)
        if (handledByStatusBadgeIds.has(claimBotId)) continue
        const token =
          typeof claim.handle === "string" && claim.handle.trim()
            ? claim.handle
            : typeof claim.name === "string"
              ? claim.name
              : claimBotId
        const member = memberById.get(claimBotId) ?? resolveGroupMemberByToken(token, members)
        targets.push({
          targetBotId: member?.botId ?? claimBotId,
          targetName:
            member?.name || (typeof claim.name === "string" && claim.name.trim()) || token,
          targetRole: formatRoleLabel(member?.role, member?.focus),
          targetMemberRole: member?.role,
          targetAvatar: member?.avatar,
          task: typeof claim.note === "string" ? claim.note.trim() : "",
        })
      }
      return targets
    }

    if (Array.isArray(msg.mentions) && msg.mentions.length > 0) {
      const seen = new Set<string>()
      for (const rawToken of msg.mentions) {
        const member = resolveGroupMemberByToken(String(rawToken ?? ""), members)
        if (!member || seen.has(member.botId) || handledByStatusBadgeIds.has(member.botId)) {
          continue
        }
        seen.add(member.botId)
        targets.push({
          targetBotId: member.botId,
          targetName: member.name,
          targetRole: formatRoleLabel(member.role, member.focus),
          targetMemberRole: member.role,
          targetAvatar: member.avatar,
          task: "",
        })
        if (targets.length >= 3) break
      }
    }
    return targets
  }

  const rawHandoffs = msg.meta?.handoffs
  if (!Array.isArray(rawHandoffs) || rawHandoffs.length === 0) return targets
  const handoffs = rawHandoffs
    .filter((h): h is Record<string, unknown> => typeof h === "object" && h !== null)
    .slice(0, 3)

  for (const handoff of handoffs) {
    const rawToken = String(handoff.handle || handoff.name || handoff.botId || "协作者").trim()
    const member =
      (typeof handoff.botId === "string" ? memberById.get(handoff.botId) : undefined) ??
      resolveGroupMemberByToken(rawToken, members)
    const botId =
      member?.botId ?? (typeof handoff.botId === "string" ? handoff.botId : undefined)
    targets.push({
      targetBotId: botId,
      targetName: member?.name || rawToken,
      targetRole: formatRoleLabel(member?.role, member?.focus),
      targetMemberRole: member?.role,
      targetAvatar: member?.avatar,
      task: typeof handoff.task === "string" ? handoff.task.trim() : "",
    })
  }
  return targets
}

function isProgressMessage(msg: BotGroupMessage): boolean {
  return msg.kind === "bot_progress" || msg.meta?.progress === true
}

// 与任务看板同步，只允许完整的短指令，避免「继续推进另一个需求」误并。
const FOLLOW_UP_TOKEN =
  /^(?:好的?|好呀|好滴|行|行的|可以|同意|确认|收到|继续|开始|执行|批准|通过|没问题|就这样|按这个来|就这么办|上线吧?|发布吧?|重启吧?|合并吧?|继续推进|推进|跟进|接着做|核对一下|可以上线|安排上线|补个测试|ok|okay|yes|sure|go|lgtm|done|approve|approved|confirm|confirmed|continue)$/iu

function isRecentFollowUp(msg: BotGroupMessage, previous: BotGroupMessage, matcher: BotGroupMentionMatcher) {
  if (msg.attachments?.length || !msg.createdAt || !previous.createdAt) return false
  const gap = Date.parse(msg.createdAt) - Date.parse(previous.createdAt)
  if (!(gap >= 0 && gap <= 15 * 60_000)) return false
  // 使用输入框的最长昵称匹配，保留紧贴 @成员 的新需求正文。
  let offset = 0
  let remainder = ""
  for (const match of findMentionMatchesInText(msg.content, matcher)) {
    remainder += msg.content.slice(offset, match.start)
    offset = match.end
  }
  const text = (remainder + msg.content.slice(offset)).trim()
  if (!text) return true
  if (text.length > 32 || [...text].length > 16) return false
  const tokens = text.split(/[,，、。!！?？~～\s]+/u).filter(Boolean)
  return tokens.length > 0 && tokens.length <= 2 && tokens.every(token => FOLLOW_UP_TOKEN.test(token))
}

function replySeqs(msg: BotGroupMessage): number[] {
  const meta = msg.meta
  return [
    ...(typeof meta?.replyToAskSeq === "number" ? [meta.replyToAskSeq] : []),
    ...(Array.isArray(meta?.resolvedAskSeqs) ? meta.resolvedAskSeqs : []),
  ]
}

function continuesRound(msg: BotGroupMessage, previous: BotGroupMessage, seqs: Set<number>, pending: boolean, matcher: BotGroupMentionMatcher) {
  const meta = msg.meta
  if (!seqs.size || meta?.forcedInterrupt === true || meta?.dispatchedFrom) return false
  // 定向回复不能因短语或其他轮次的待拍板状态串入本轮。
  const replies = replySeqs(msg)
  if (replies.length) return replies.some(seq => seqs.has(seq))
  if (typeof meta?.continueTaskRootSeq === "number") return seqs.has(meta.continueTaskRootSeq)
  // 忙碌排队只表示派发时机，只有插话或插话回退能直接证明任务延续。
  return pending || [meta?.steeredBotIds, meta?.steerFallbackBotIds].some(
    ids => Array.isArray(ids) && ids.length > 0
  ) || isRecentFollowUp(msg, previous, matcher)
}

function isEffectiveAdminMessage(msg: BotGroupMessage): boolean {
  return msg.senderType === "user" && msg.kind === "chat" && msg.content.trim().length > 0
}

function isPassOrSkipStageEvent(msg: BotGroupMessage): boolean {
  if (msg.kind !== "stage_event" || msg.senderType !== "bot") return false
  const action = typeof msg.meta?.action === "string" ? msg.meta.action : ""
  if (action === "pass" || action === "skipped" || action === "skip") return true
  return msg.content.includes("[PASS]") || msg.content.includes("跳过本轮")
}

function computeRoundDurationLabel(
  roundMessages: BotGroupMessage[],
  state: InteractionFlowRound["badgeState"],
  nowMs?: number
): string {
  if (roundMessages.length === 0) return ""
  const statusLabel = state === "running" ? "进行中"
    : state === "queued" ? "排队中"
      : state === "waiting" ? "待拍板" : ""
  const startMs = Date.parse(roundMessages[0].createdAt ?? "")
  const endMs = (state === "running" || state === "queued") && typeof nowMs === "number"
    ? nowMs
    : Date.parse(roundMessages[roundMessages.length - 1].createdAt ?? "")
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
    const diff = formatDurationCompact(endMs - startMs)
    if (diff) return statusLabel ? `${statusLabel} · ${diff}` : `耗时 ${diff}`
  }
  return statusLabel || "已收口"
}

function countFlowStatuses(nodes: InteractionFlowNode[]) {
  const counts = { running: 0, queued: 0, waiting: 0, completed: 0, skipped: 0 }
  for (const node of nodes) counts[node.status] += 1
  return counts
}

function getInFlightStatus({ running, queued, waiting }: ReturnType<typeof countFlowStatuses>) {
  if (running > 0) return "running"
  if (queued > 0) return "queued"
  if (waiting > 0) return "waiting"
}

function resolveLiveProgress(
  activity: BotGroupLiveActivity,
  runningFallback: string
): { status: InteractionFlowNodeStatus; output: string } {
  if (activity.status === "waiting_approval") {
    return { status: "waiting", output: activity.pendingApproval?.summary || activity.label || "敏感操作待管理员审批" }
  }
  if (activity.status === "queued") {
    return { status: "queued", output: activity.label || "已派发，等待成员开始执行…" }
  }
  return { status: "running", output: activity.label || summarizeText(activity.preview, 64) || runningFallback }
}

function foldExcessNodesIfNeeded(
  nodes: InteractionFlowNode[],
  edges: InteractionFlowEdge[],
  rootId: string
): { nodes: InteractionFlowNode[]; edges: InteractionFlowEdge[]; foldedCount: number } {
  if (nodes.length <= INTERACTION_FLOW_MAX_NODES) {
    return { nodes, edges, foldedCount: 0 }
  }

  const maxKeptBeforeFold = INTERACTION_FLOW_MAX_NODES - 1
  const keepIds = new Set<string>([rootId])

  // 优先保留：运行中、待拍板、汇总收口节点
  for (const node of nodes) {
    if (keepIds.size >= maxKeptBeforeFold) break
    if (
      node.status === "running" ||
      node.status === "waiting" ||
      node.isSynthesis ||
      node.kind === "synthesis"
    ) {
      keepIds.add(node.id)
    }
  }

  // 从后往前补足最新节点（高列深/大 seq 优先）
  const reverseByRecency = [...nodes]
    .filter((n) => !keepIds.has(n.id))
    .sort((a, b) => b.col - a.col || (b.seq ?? 0) - (a.seq ?? 0))

  for (const node of reverseByRecency) {
    if (keepIds.size >= maxKeptBeforeFold) break
    keepIds.add(node.id)
  }

  const foldedNodes = nodes.filter((n) => !keepIds.has(n.id))
  if (foldedNodes.length === 0) {
    return { nodes, edges, foldedCount: 0 }
  }

  const foldedIdSet = new Set(foldedNodes.map((n) => n.id))
  const foldedSummaryItems: InteractionFlowFoldedItem[] = foldedNodes.map((n) => ({
    id: n.id,
    name: n.name,
    status: n.status,
    seq: n.seq,
    summary: n.summary,
  }))

  const foldedNode: InteractionFlowNode = {
    id: `folded-${rootId}`,
    kind: "folded",
    col: 1,
    name: "已折叠历史批次",
    role: `${foldedNodes.length} 个中间步骤`,
    status: getInFlightStatus(countFlowStatuses(foldedNodes)) ?? "completed",
    summary: `已折叠 ${foldedNodes.length} 步过程`,
    task: `早期 ${foldedNodes.length} 步已自动折叠以保持画布流畅`,
    output: foldedNodes
      .slice(0, 4)
      .map((item) => `${item.name}${item.seq ? ` #${item.seq}` : ""}：${item.summary}`)
      .join("\n"),
    timeLabel: foldedNodes[0]?.timeLabel || "",
    elapsedLabel: "",
    occurrenceIndex: 1,
    foldedItems: foldedSummaryItems,
  }

  const keptNodes = nodes
    .filter((n) => keepIds.has(n.id))
    .map((n) => (n.id === rootId ? n : { ...n, col: Math.max(2, n.col) }))

  const nextNodes = [
    ...keptNodes.filter((n) => n.id === rootId),
    foldedNode,
    ...keptNodes.filter((n) => n.id !== rootId),
  ]

  // 重映射边并去重，消除自环
  const edgeDedup = new Map<string, InteractionFlowEdge>()
  for (const edge of edges) {
    const from = foldedIdSet.has(edge.from) ? foldedNode.id : edge.from
    const to = foldedIdSet.has(edge.to) ? foldedNode.id : edge.to
    if (from === to) continue
    const key = `${from}->${to}`
    if (!edgeDedup.has(key)) {
      edgeDedup.set(key, {
        ...edge,
        id: `edge-${key}`,
        from,
        to,
        state: to === foldedNode.id ? foldedNode.status : edge.state,
      })
    }
  }

  // 确保所有保留节点在剔除折叠后仍可达（若无入边且非根节点则连自 foldedNode）
  const hasIncoming = new Set(Array.from(edgeDedup.values()).map((e) => e.to))
  for (const n of nextNodes) {
    if (n.id !== rootId && !hasIncoming.has(n.id)) {
      const from = n.id === foldedNode.id ? rootId : foldedNode.id
      const key = `${from}->${n.id}`
      edgeDedup.set(key, {
        id: `edge-${key}`,
        from,
        to: n.id,
        state: n.status,
      })
    }
  }

  // 严格保证边的方向从左至右单调递增
  const nodeMap = new Map(nextNodes.map((n) => [n.id, n]))
  let changed = true
  let guard = 0
  while (changed && guard < nextNodes.length) {
    changed = false
    guard += 1
    for (const edge of edgeDedup.values()) {
      const src = nodeMap.get(edge.from)
      const dst = nodeMap.get(edge.to)
      if (src && dst && dst.col <= src.col) {
        dst.col = src.col + 1
        changed = true
      }
    }
  }

  return {
    nodes: nextNodes,
    edges: Array.from(edgeDedup.values()),
    foldedCount: foldedNodes.length,
  }
}

function normalizeColumnsAndTitles(
  nodes: InteractionFlowNode[]
): { nodes: InteractionFlowNode[]; colTitles: string[] } {
  const uniqueCols = Array.from(new Set(nodes.map((n) => n.col))).sort((a, b) => a - b)
  const colIndexMap = new Map<number, number>(uniqueCols.map((c, idx) => [c, idx]))

  const normalized = nodes.map((n) => ({
    ...n,
    col: colIndexMap.get(n.col) ?? 0,
  }))

  const byCol = new Map<number, InteractionFlowNode[]>()
  for (const node of normalized) {
    const bucket = byCol.get(node.col) ?? []
    bucket.push(node)
    byCol.set(node.col, bucket)
  }

  const maxCol = uniqueCols.length - 1
  const colTitles: string[] = []
  for (let c = 0; c <= maxCol; c += 1) {
    const colNodes = byCol.get(c) ?? []
    if (c === 0) {
      colTitles.push("需求起点")
    } else if (colNodes.some((n) => n.kind === "decision")) {
      colTitles.push(colNodes.some(n => n.isFollowUp) ? "管理员跟进" : "管理员拍板")
    } else if (c === maxCol && colNodes.some((n) => n.isSynthesis || n.status === "waiting")) {
      colTitles.push("汇总收口")
    } else if (c === maxCol && maxCol === 1 && colNodes.length === 1) {
      colTitles.push("成员响应")
    } else if (colNodes.some((n) => n.kind === "folded")) {
      colTitles.push("过程批次")
    } else if (colNodes.length > 1) {
      colTitles.push("并行推进")
    } else if (c === 1 && maxCol >= 2) {
      colTitles.push("任务拆解")
    } else if (c === maxCol) {
      colTitles.push("阶段收口")
    } else {
      colTitles.push("接力推进")
    }
  }

  return { nodes: normalized, colTitles }
}

function resolveAskUserNode(
  askNode: InteractionFlowNode | undefined,
  edges: InteractionFlowEdge[],
  fallbackSummary: string
): void {
  if (!askNode) return
  if (askNode.status === "waiting") {
    askNode.status = "completed"
  }
  const stripped = askNode.summary.replace(/^待拍板：/, "").trim()
  askNode.summary = stripped || fallbackSummary
  for (const edge of edges) {
    if (edge.to === askNode.id && edge.state === "waiting") {
      edge.state = "completed"
    }
  }
}

function buildSingleRound(params: {
  roundMessages: BotGroupMessage[]
  members: BotGroupMember[]
  liveActivities: BotGroupLiveActivity[]
  isLatest: boolean
  nowMs?: number
  adminDisplayName?: string
}): InteractionFlowRound {
  const { roundMessages, members, liveActivities, isLatest, nowMs, adminDisplayName } = params
  const rootMsg = roundMessages[0]
  const memberById = new Map(members.map((m) => [m.botId, m]))

  const resolvedAdminName = adminDisplayName?.trim() || rootMsg.senderName || "管理员"
  const rootTitle = summarizeText(rootMsg.content, 64) || "群内协作需求"
  const rootNode: InteractionFlowNode = {
    id: `root-${rootMsg.seq}`,
    kind: "root",
    col: 0,
    name: resolvedAdminName,
    role: "发起人",
    status: "completed",
    seq: rootMsg.seq,
    summary: summarizeText(rootMsg.content, 52) || "发起协作请求",
    task: summarizeText(rootMsg.content, 240) || "发起协作请求",
    output: `已发布需求至协作群（消息 #${rootMsg.seq}）`,
    timeLabel: formatClockLabel(rootMsg.createdAt),
    elapsedLabel: "",
    occurrenceIndex: 1,
  }

  const nodes: InteractionFlowNode[] = [rootNode]
  const nodeById = new Map<string, InteractionFlowNode>([[rootNode.id, rootNode]])
  const msgSeqToNodeId = new Map<number, string>([[rootMsg.seq, rootNode.id]])
  const edges: InteractionFlowEdge[] = []
  const edgeDedup = new Set<string>()
  const openDispatches: OpenDispatch[] = []
  const activeAskUserNodeIds: string[] = []
  let latestAdminAnchorId = rootNode.id

  const pushEdge = (
    fromId: string,
    toId: string,
    state: InteractionFlowNodeStatus,
    extra?: { isOrphan?: boolean; isFanIn?: boolean }
  ) => {
    if (fromId === toId) return
    const key = `${fromId}->${toId}`
    if (edgeDedup.has(key)) return
    edgeDedup.add(key)
    edges.push({
      id: `edge-${key}`,
      from: fromId,
      to: toId,
      state,
      ...extra,
    })
  }

  const registerDispatchesForMsg = (msg: BotGroupMessage, parentNode: InteractionFlowNode) => {
    const targets = extractDispatchTargets(msg, members)
    targets.forEach((t, idx) => {
      openDispatches.push({
        key: `dispatch-${msg.seq}-${t.targetBotId || t.targetName}-${idx}`,
        parentNodeId: parentNode.id,
        parentCol: parentNode.col,
        dispatchSeq: msg.seq,
        targetBotId: t.targetBotId,
        targetName: t.targetName,
        targetRole: t.targetRole,
        targetMemberRole: t.targetMemberRole,
        targetAvatar: t.targetAvatar,
        task: t.task,
        timeLabel: formatClockLabel(msg.createdAt),
      })
    })
  }

  // 注册根节点分派
  registerDispatchesForMsg(rootMsg, rootNode)

  let hitContextReset = false
  const effectiveMessages: BotGroupMessage[] = [rootMsg]

  for (let i = 1; i < roundMessages.length; i += 1) {
    const msg = roundMessages[i]
    if (msg.kind === "stage_event" && msg.meta?.action === "reset_context") {
      hitContextReset = true
      for (const askId of activeAskUserNodeIds) {
        resolveAskUserNode(nodeById.get(askId), edges, "已完成")
      }
      activeAskUserNodeIds.length = 0
      break
    }

    // 承接未闭环 askUser 的管理员回复：作为「管理员 · 拍板」决策节点挂接在对应 askUser 节点右侧
    if (isEffectiveAdminMessage(msg)) {
      effectiveMessages.push(msg)
      const askParents = activeAskUserNodeIds
        .map((id) => nodeById.get(id))
        .filter((n): n is InteractionFlowNode => Boolean(n))
      const isFollowUp = !askParents.length && !replySeqs(msg).length
      const parentList =
        askParents.length > 0
          ? askParents
          : [nodes[nodes.length - 1] ?? rootNode]

      for (const askNode of askParents) {
        resolveAskUserNode(askNode, edges, "已响应")
      }
      activeAskUserNodeIds.length = 0

      const col = Math.max(...parentList.map((p) => p.col)) + 1
      const decisionSummary = summarizeText(msg.content, 52) || "确认方案并继续推进"
      const parentNames = parentList.map((p) => p.name).join("、")
      const decisionNode: InteractionFlowNode = {
        id: `msg-${msg.seq}`,
        kind: "decision",
        col,
        name: adminDisplayName?.trim() || msg.senderName || "管理员",
        isFollowUp,
        role: isFollowUp ? "跟进" : "决策拍板",
        status: "completed",
        seq: msg.seq,
        dispatchSeq: parentList[0]?.seq,
        summary: decisionSummary,
        task:
          askParents.length > 0
            ? `响应 ${parentNames} 的拍板请求`
            : summarizeText(msg.content, 160),
        output: summarizeText(msg.content, 200) || "管理员已确认方案",
        timeLabel: formatClockLabel(msg.createdAt),
        elapsedLabel: "",
        occurrenceIndex: 1,
      }

      nodes.push(decisionNode)
      nodeById.set(decisionNode.id, decisionNode)
      msgSeqToNodeId.set(msg.seq, decisionNode.id)
      latestAdminAnchorId = decisionNode.id

      const isFanIn = parentList.length > 1
      for (const parent of parentList) {
        pushEdge(parent.id, decisionNode.id, "completed", { isFanIn })
      }
      registerDispatchesForMsg(msg, decisionNode)
      continue
    }

    if (isPassOrSkipStageEvent(msg)) {
      const botId =
        msg.senderBotId ?? resolveGroupMemberByToken(msg.senderName, members)?.botId
      const matched = openDispatches.find(
        (d) =>
          !d.fulfilledBySeq &&
          !d.skippedReason &&
          matchesMember(botId, msg.senderName, d.targetBotId, d.targetName)
      )
      if (matched) {
        matched.skippedReason = summarizeText(msg.content, 48) || "本步选择 [PASS] 跳过"
        matched.fulfilledBySeq = msg.seq
        const skipNode: InteractionFlowNode = {
          id: `skip-${msg.seq}`,
          kind: "step",
          col: matched.parentCol + 1,
          botId,
          name: msg.senderName || matched.targetName,
          role: matched.targetRole,
          memberRole: matched.targetMemberRole,
          avatar: msg.senderAvatar ?? matched.targetAvatar,
          status: "skipped",
          seq: msg.seq,
          dispatchSeq: matched.dispatchSeq,
          summary: matched.skippedReason,
          task: matched.task || "评估是否需要介入处理",
          output: matched.skippedReason,
          timeLabel: formatClockLabel(msg.createdAt),
          elapsedLabel: "",
          occurrenceIndex: 1,
        }
        nodes.push(skipNode)
        nodeById.set(skipNode.id, skipNode)
        pushEdge(matched.parentNodeId, skipNode.id, "skipped")
      }
      continue
    }

    if (msg.kind !== "chat" || msg.senderType !== "bot" || isProgressMessage(msg)) {
      continue
    }
    if (!msg.content || !msg.content.trim()) continue
    effectiveMessages.push(msg)

    const resolvedMember =
      (msg.senderBotId ? memberById.get(msg.senderBotId) : undefined) ??
      resolveGroupMemberByToken(msg.senderName, members)
    const botId = msg.senderBotId ?? resolvedMember?.botId
    const displayName = resolvedMember?.name || msg.senderName || "群成员"
    const isSynthesis = msg.meta?.synthesis === true
    const sourceSeqs = Array.isArray(msg.meta?.sourceMessageSeqs)
      ? msg.meta.sourceMessageSeqs.filter((s): s is number => typeof s === "number")
      : []

    // 1. 匹配上游开放派发记录
    const matchedDispatches: OpenDispatch[] = []
    if (sourceSeqs.length > 0) {
      for (const d of openDispatches) {
        if (d.fulfilledBySeq) continue
        if (
          sourceSeqs.includes(d.dispatchSeq) &&
          matchesMember(botId, displayName, d.targetBotId, d.targetName)
        ) {
          matchedDispatches.push(d)
        }
      }
    }
    const hasResolvedSourceParent = sourceSeqs.some(
      (srcSeq) => srcSeq !== msg.seq && msgSeqToNodeId.has(srcSeq)
    )
    if (matchedDispatches.length === 0 && !hasResolvedSourceParent) {
      // 仅在消息未携带有效 sourceMessageSeqs 时回退，且优先匹配最近一次未闭环派发，避免跨阶段误挂接早期派发
      for (let j = openDispatches.length - 1; j >= 0; j -= 1) {
        const d = openDispatches[j]!
        if (
          !d.fulfilledBySeq &&
          d.dispatchSeq < msg.seq &&
          matchesMember(botId, displayName, d.targetBotId, d.targetName)
        ) {
          matchedDispatches.push(d)
          break
        }
      }
    }

    // 2. 确定全部父节点（支持 Fan-in 多路汇合）
    const parentIds = new Set<string>()
    for (const d of matchedDispatches) {
      d.fulfilledBySeq = msg.seq
      parentIds.add(d.parentNodeId)
    }
    for (const srcSeq of sourceSeqs) {
      const srcNodeId = msgSeqToNodeId.get(srcSeq)
      if (srcNodeId && srcNodeId !== `msg-${msg.seq}`) {
        parentIds.add(srcNodeId)
      }
    }

    // 如果是明确标记为 Fan-in 汇总的发言但尚未关联多个并行叶子，仅汇入当前阶段锚点之后尚未向下游延伸的叶子，避免跨拍板节点长距离拉线
    if (isSynthesis && parentIds.size <= 1) {
      const nodesWithOutgoing = new Set(edges.map((e) => e.from))
      const phaseFloorSeq =
        latestAdminAnchorId !== rootNode.id
          ? (nodeById.get(latestAdminAnchorId)?.seq ?? rootNode.seq ?? 0)
          : (rootNode.seq ?? 0)
      const candidateLeaves = nodes.filter(
        (n) =>
          n.id !== rootNode.id &&
          (n.seq ?? 0) > phaseFloorSeq &&
          !nodesWithOutgoing.has(n.id) &&
          (n.status === "completed" || n.status === "waiting")
      )
      for (const leaf of candidateLeaves) {
        parentIds.add(leaf.id)
      }
    }

    let isOrphan = false
    if (parentIds.size === 0) {
      parentIds.add(latestAdminAnchorId)
      isOrphan = true
    }

    const parentList = Array.from(parentIds)
      .map((id) => nodeById.get(id))
      .filter((n): n is InteractionFlowNode => Boolean(n))

    const col =
      parentList.length > 0 ? Math.max(...parentList.map((p) => p.col)) + 1 : 1

    const hasAskUser = msg.meta?.askUser === true && msg.meta.askUserStatus !== "dismissed"
    const askUserWaiting = hasAskUser && isLatest && msg.meta?.askUserStatus !== "resolved"
    const status: InteractionFlowNodeStatus = askUserWaiting ? "waiting" : "completed"

    const taskText =
      matchedDispatches[0]?.task ||
      (isSynthesis ? "汇总并行分支产出并推进收口" : `响应来自 ${parentList[0]?.name || "管理员"} 的协作请求`)

    const askQuestion =
      typeof msg.meta?.askUserQuestion === "string" ? msg.meta.askUserQuestion.trim() : ""
    const outputSummary = askUserWaiting && askQuestion
      ? `待拍板：${summarizeText(askQuestion, 64)}`
      : summarizeText(msg.content, 68) || "已完成本步回复"

    const node: InteractionFlowNode = {
      id: `msg-${msg.seq}`,
      kind: isSynthesis ? "synthesis" : "step",
      col,
      botId,
      name: displayName,
      role: formatRoleLabel(msg.senderRole ?? resolvedMember?.role, resolvedMember?.focus),
      memberRole: msg.senderRole ?? resolvedMember?.role,
      avatar: msg.senderAvatar ?? resolvedMember?.avatar,
      status,
      seq: msg.seq,
      dispatchSeq: matchedDispatches[0]?.dispatchSeq,
      summary: outputSummary,
      task: summarizeText(taskText, 160),
      output: summarizeText(msg.content, 200) || outputSummary,
      timeLabel: formatClockLabel(msg.createdAt),
      elapsedLabel: formatDurationCompact(msg.meta?.usage?.durationMs),
      occurrenceIndex: 1,
      isSynthesis,
    }

    nodes.push(node)
    nodeById.set(node.id, node)
    msgSeqToNodeId.set(msg.seq, node.id)

    const isFanIn = parentList.length > 1
    for (const parent of parentList) {
      pushEdge(parent.id, node.id, status, { isOrphan, isFanIn })
    }

    // 无论当前是否最新轮，凡 askUser 节点均须登记给同轮后续管理员拍板节点承接，防止切换新轮后历史多轮拍板链路塌缩回根节点导致前后分叉交叉
    if (hasAskUser) {
      activeAskUserNodeIds.push(node.id)
    } else {
      registerDispatchesForMsg(msg, node)
    }
  }

  // 3. 补全尚未收到回复的在途派发（running / waiting_approval / queued / skipped）
  const matchedLiveBotIds = new Set<string>()
  const roundMessageSeqs = new Set(
    !hitContextReset && liveActivities.length > 0 ? roundMessages.map((msg) => msg.seq) : []
  )
  // 历史轮只承接来源可核对的活动；无来源的旧协议快照只允许落在最新轮。
  const roundActivities = hitContextReset ? [] : liveActivities.filter((activity) =>
    activity.sourceMessageSeqs?.length
      ? activity.sourceMessageSeqs.some((seq) => roundMessageSeqs.has(seq))
      : isLatest
  )
  const liveByBotId = new Map(roundActivities.map((activity) => [activity.botId, activity]))
  const canShowQueue = !hitContextReset && (isLatest || roundActivities.length > 0)
  const queueBoundarySeq = nodes.reduce(
    (latest, node) => node.isSynthesis || node.kind === "decision" || node.status === "waiting"
      ? Math.max(latest, node.seq ?? 0)
      : latest,
    0
  )
  const lastMessageNode = nodes[nodes.length - 1] ?? rootNode

  for (const d of openDispatches) {
    if (d.fulfilledBySeq) continue
    const candidateLive = d.targetBotId ? liveByBotId.get(d.targetBotId) : undefined
    const matchedLive = candidateLive
      ? findDelegationLiveActivity(
          d.dispatchSeq,
          d.targetBotId,
          d.targetName,
          candidateLive.sourceMessageSeqs?.length === 0
            ? { ...candidateLive, sourceMessageSeqs: undefined }
            : candidateLive,
          roundMessages,
          members
        )
      : undefined

    let status: InteractionFlowNodeStatus = "skipped"
    let output = "本轮未产生独立发言"
    let elapsed = ""
    let isVirtual = false

    if (matchedLive) {
      matchedLiveBotIds.add(matchedLive.botId)
      const progress = resolveLiveProgress(matchedLive, "正在执行任务…")
      status = progress.status
      output = progress.output
      isVirtual = true
      elapsed = formatLiveElapsed(matchedLive.startedAt, nowMs)
    } else if (canShowQueue && queueBoundarySeq <= d.dispatchSeq) {
      status = "queued"
      isVirtual = true
      output = "已派发，等待成员开始执行…"
    }

    const virtualNode: InteractionFlowNode = {
      id: `virtual-${d.key}`,
      kind: "step",
      col: d.parentCol + 1,
      botId: d.targetBotId,
      name: d.targetName,
      role: d.targetRole,
      memberRole: d.targetMemberRole,
      avatar: d.targetAvatar,
      status,
      dispatchSeq: d.dispatchSeq,
      summary: summarizeText(d.task || output, 56) || output,
      task: summarizeText(d.task || "承接上游派发任务", 160),
      output: summarizeText(output, 180),
      timeLabel: d.timeLabel,
      elapsedLabel: elapsed,
      occurrenceIndex: 1,
      isVirtual,
    }

    nodes.push(virtualNode)
    nodeById.set(virtualNode.id, virtualNode)
    pushEdge(d.parentNodeId, virtualNode.id, status)
  }

  // 4. 补全虽未显式出现在 claims/handoffs 但当前正属于本轮活跃执行的实时成员（如 Fan-in 正在生成的 Lead）
  for (const act of roundActivities) {
    if (matchedLiveBotIds.has(act.botId)) continue
    const actSeqs = (act.sourceMessageSeqs ?? []).filter((seq) => roundMessageSeqs.has(seq))

    const parentCandidates = actSeqs
      .map((s) => msgSeqToNodeId.get(s))
      .filter((id): id is string => Boolean(id))
      .map((id) => nodeById.get(id))
      .filter((n): n is InteractionFlowNode => Boolean(n))

    const fallbackParents = parentCandidates.length > 0 ? parentCandidates : [lastMessageNode]
    const col = Math.max(...fallbackParents.map((p) => p.col)) + 1
    const { status, output: liveOutput } = resolveLiveProgress(act, "正在汇总或执行中…")
    const member = memberById.get(act.botId)

    const liveNode: InteractionFlowNode = {
      id: `live-${act.botId}-${rootMsg.seq}`,
      kind: fallbackParents.length > 1 ? "synthesis" : "step",
      col,
      botId: act.botId,
      name: member?.name || act.botName,
      role: formatRoleLabel(act.role ?? member?.role, member?.focus),
      memberRole: act.role ?? member?.role,
      avatar: act.avatar ?? member?.avatar,
      status,
      dispatchSeq: actSeqs[0] ?? rootMsg.seq,
      summary: summarizeText(liveOutput, 56),
      task: fallbackParents.length > 1 ? "汇总上游并发结果" : "实时承接本轮协作",
      output: summarizeText(liveOutput, 180),
      timeLabel: formatClockLabel(act.startedAt),
      elapsedLabel: formatLiveElapsed(act.startedAt, nowMs),
      occurrenceIndex: 1,
      isVirtual: true,
      isSynthesis: fallbackParents.length > 1,
    }

    nodes.push(liveNode)
    nodeById.set(liveNode.id, liveNode)
    for (const p of fallbackParents) {
      pushEdge(p.id, liveNode.id, status, { isFanIn: fallbackParents.length > 1 })
    }
  }

  // 5. 计算同一成员在同轮内的出场次序（第 2 次 / 第 3 次…）
  const orderedForCount = [...nodes].sort((a, b) => a.col - b.col || (a.seq ?? 0) - (b.seq ?? 0))
  const seenBotCount = new Map<string, number>()
  for (const node of orderedForCount) {
    if (!node.botId) continue
    const nextCount = (seenBotCount.get(node.botId) ?? 0) + 1
    seenBotCount.set(node.botId, nextCount)
    node.occurrenceIndex = nextCount
  }

  const rawNodeCount = nodes.length
  // 轮次汇总使用折叠前的步骤，避免把折叠的排队节点误报为收口。
  const counts = countFlowStatuses(nodes)
  const badgeState = getInFlightStatus(counts) ?? "done"

  // 6. 超过 30 个节点时折叠早期中间批次
  const foldedResult = foldExcessNodesIfNeeded(nodes, edges, rootNode.id)
  const { nodes: finalNodes, colTitles } = normalizeColumnsAndTitles(foldedResult.nodes)

  const snippet = truncateTabSnippet(rootMsg.content, 8)
  const tabLabel = isLatest ? `本轮 · ${snippet}` : `#${rootMsg.seq} · ${snippet}`

  return {
    id: `round-${rootMsg.seq}`,
    rootSeq: rootMsg.seq,
    isLatest,
    tabLabel,
    title: rootTitle,
    badgeState,
    runningCount: counts.running,
    queuedCount: counts.queued,
    waitingCount: counts.waiting,
    completedCount: counts.completed,
    totalSteps: rawNodeCount,
    rawNodeCount,
    foldedCount: foldedResult.foldedCount,
    durationLabel: computeRoundDurationLabel(effectiveMessages, badgeState, nowMs),
    nodes: finalNodes,
    edges: foldedResult.edges,
    colTitles,
  }
}

/**
 * 将群消息流、成员花名册和实时活动快照编译为最近 5 轮「从左至右无环发散树」。
 * 单轮可视节点数硬封顶 30，折叠不影响状态汇总。
 */
export function buildInteractionFlowRounds(params: {
  messages: BotGroupMessage[]
  members: BotGroupMember[]
  liveActivities: BotGroupLiveActivity[]
  nowMs?: number
  adminDisplayName?: string
}): InteractionFlowRound[] {
  const { messages, members, liveActivities, nowMs, adminDisplayName } = params
  if (!Array.isArray(messages) || messages.length === 0) return []

  const sorted = [...messages].sort((a, b) => a.seq - b.seq)
  const rootIndices: number[] = []
  const matcher = buildBotGroupMentionMatcher(members)
  const roundSeqs = new Set<number>()
  let pendingAskUser = false

  for (let i = 0; i < sorted.length; i += 1) {
    const msg = sorted[i]
    if (msg.kind === "stage_event" && msg.meta?.action === "reset_context") {
      roundSeqs.clear()
      pendingAskUser = false
      continue
    }
    if (isEffectiveAdminMessage(msg)) {
      if (!continuesRound(msg, sorted[i - 1], roundSeqs, pendingAskUser, matcher)) {
        rootIndices.push(i)
        roundSeqs.clear()
      }
      pendingAskUser = false
    } else if (roundSeqs.size === 0) {
      continue
    } else if (
      msg.kind === "chat" && msg.senderType === "bot" && !isProgressMessage(msg) &&
      msg.content.trim() && msg.meta?.askUser === true &&
      (!msg.meta.askUserStatus || msg.meta.askUserStatus === "pending")
    ) {
      pendingAskUser = true
    }
    roundSeqs.add(msg.seq)
  }
  if (rootIndices.length === 0) return []

  const recentRootIndices = rootIndices.slice(-INTERACTION_FLOW_MAX_ROUNDS)
  const rounds: InteractionFlowRound[] = []

  for (let idx = recentRootIndices.length - 1; idx >= 0; idx -= 1) {
    const startIdx = recentRootIndices[idx]
    const endIdx =
      idx + 1 < recentRootIndices.length ? recentRootIndices[idx + 1] : sorted.length
    const isLatest = idx === recentRootIndices.length - 1
    const roundSlice = sorted.slice(startIdx, endIdx)

    rounds.push(
      buildSingleRound({
        roundMessages: roundSlice,
        members,
        liveActivities,
        isLatest,
        nowMs,
        adminDisplayName,
      })
    )
  }

  return rounds
}

/**
 * 计算发散树的画布几何坐标，保证纵向居中对齐且列间距均匀。
 */
export function computeInteractionFlowLayout(round: InteractionFlowRound): InteractionFlowLayout {
  if (round.nodes.length === 0) {
    return {
      width: 480,
      height: 160,
      maxCol: 0,
      colXs: [],
      positions: new Map(),
    }
  }

  const byCol = new Map<number, InteractionFlowNode[]>()
  let maxCol = 0
  for (const node of round.nodes) {
    maxCol = Math.max(maxCol, node.col)
    const bucket = byCol.get(node.col) ?? []
    bucket.push(node)
    byCol.set(node.col, bucket)
  }

  let maxRows = 1
  for (const list of byCol.values()) {
    maxRows = Math.max(maxRows, list.length)
  }

  const contentH =
    maxRows * FLOW_LAYOUT_METRICS.nodeH +
    Math.max(0, maxRows - 1) * FLOW_LAYOUT_METRICS.rowGap
  const totalH = Math.max(
    182,
    FLOW_LAYOUT_METRICS.padTop + contentH + FLOW_LAYOUT_METRICS.padBottom
  )
  const totalW =
    FLOW_LAYOUT_METRICS.padX * 2 +
    (maxCol + 1) * FLOW_LAYOUT_METRICS.nodeW +
    maxCol * FLOW_LAYOUT_METRICS.colGap

  const incomingByNode = new Map<string, string[]>()
  for (const edge of round.edges) {
    const parents = incomingByNode.get(edge.to) ?? []
    parents.push(edge.from)
    incomingByNode.set(edge.to, parents)
  }

  const positions = new Map<string, InteractionFlowPosition>()
  const colXs: number[] = []

  for (let c = 0; c <= maxCol; c += 1) {
    const rawList = byCol.get(c) ?? []
    // 按上游父节点垂直重心排序，减少并行分支间无谓交叉
    const list =
      c === 0 || rawList.length <= 1
        ? rawList
        : rawList
            .map((node, origIdx) => {
              const parentIds = incomingByNode.get(node.id) ?? []
              let sumY = 0
              let count = 0
              for (const pid of parentIds) {
                const pPos = positions.get(pid)
                if (pPos) {
                  sumY += pPos.y
                  count += 1
                }
              }
              return {
                node,
                origIdx,
                parentY: count > 0 ? sumY / count : Number.POSITIVE_INFINITY,
              }
            })
            .sort((a, b) => {
              if (Math.abs(a.parentY - b.parentY) > 0.5) {
                return a.parentY - b.parentY
              }
              return a.origIdx - b.origIdx
            })
            .map((entry) => entry.node)

    const colH =
      list.length * FLOW_LAYOUT_METRICS.nodeH +
      Math.max(0, list.length - 1) * FLOW_LAYOUT_METRICS.rowGap
    const startY = FLOW_LAYOUT_METRICS.padTop + (contentH - colH) / 2
    const x = FLOW_LAYOUT_METRICS.padX + c * (FLOW_LAYOUT_METRICS.nodeW + FLOW_LAYOUT_METRICS.colGap)
    colXs[c] = x

    list.forEach((node, idx) => {
      positions.set(node.id, {
        x,
        y: startY + idx * (FLOW_LAYOUT_METRICS.nodeH + FLOW_LAYOUT_METRICS.rowGap),
        branchIndex: idx,
      })
    })
  }

  return {
    width: totalW,
    height: totalH,
    maxCol,
    colXs,
    positions,
  }
}

/**
 * 计算任意节点的完整因果溯源子图（上游祖先 + 下游后代）。
 */
export function collectInteractionFlowRelatedPath(
  edges: InteractionFlowEdge[],
  targetNodeId: string
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>([targetNodeId])
  const edgeIds = new Set<string>()

  const upQueue: string[] = [targetNodeId]
  while (upQueue.length > 0) {
    const cur = upQueue.shift()!
    for (const edge of edges) {
      if (edge.to === cur) {
        edgeIds.add(edge.id)
        if (!nodeIds.has(edge.from)) {
          nodeIds.add(edge.from)
          upQueue.push(edge.from)
        }
      }
    }
  }

  const downQueue: string[] = [targetNodeId]
  while (downQueue.length > 0) {
    const cur = downQueue.shift()!
    for (const edge of edges) {
      if (edge.from === cur) {
        edgeIds.add(edge.id)
        if (!nodeIds.has(edge.to)) {
          nodeIds.add(edge.to)
          downQueue.push(edge.to)
        }
      }
    }
  }

  return { nodeIds, edgeIds }
}

/** 检查单条群消息是否显式派发过成员（复用 botgroup-delegation 的判定语义） */
export { doesMessageDispatchTarget }
