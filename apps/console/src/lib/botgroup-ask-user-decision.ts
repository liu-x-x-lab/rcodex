import type { ParsedAskUserOption } from "./botgroup-ask-user-parser.ts"

const SCHEME_PREFIX_RE = /^((?:选择方案|Option)\s*[A-Za-z0-9_.-]+\s*[：:]\s*)/i
const STRUCTURED_CHOICE_RE = /(?:选择方案|Option)\s*([A-Za-z0-9_.-]+)/i
const PREFIX_KEY_RE = /^([1-6A-Fa-f])(?:[\s.、)）:：]|$)/

/** 构造拍板预设选项的标准回复文本。 */
export function buildAskOptionReplyText(
  option: Pick<ParsedAskUserOption, "key" | "label">
): string {
  return `选择方案 ${option.key}：${option.label}`
}

/** 判定当前编辑草稿相对初始预设模板是否发生过实质修改。 */
export function isAskOptionDraftDirty(draft: string, baseTemplate: string): boolean {
  return draft.trim() !== baseTemplate.trim()
}

export type SwitchAskOptionDraftResult =
  | {
      status: "switched"
      nextDraft: string
      nextBaseTemplate: string
    }
  | {
      status: "confirm_needed"
      nextBaseTemplate: string
    }

/**
 * 切换预设选项时的草稿保护逻辑：
 * - 未手动改动（!isDirty）时无感替换为新模板；
 * - 已修改且仍保留「选择方案 X：」首行前缀时，保留用户补充内容并仅替换方案前缀（若仅在原模板末尾追加，则替换为新模板 + 追加尾部）；
 * - 若用户已重写全文且不含方案前缀，返回 confirm_needed 触发 1 行轻量内联提示，绝不静默清空草稿。
 */
export function switchAskOptionDraft(params: {
  currentDraft: string
  currentBaseTemplate: string
  nextOption: Pick<ParsedAskUserOption, "key" | "label">
}): SwitchAskOptionDraftResult {
  const nextBaseTemplate = buildAskOptionReplyText(params.nextOption)
  const { currentDraft, currentBaseTemplate, nextOption } = params

  if (!isAskOptionDraftDirty(currentDraft, currentBaseTemplate)) {
    return {
      status: "switched",
      nextDraft: nextBaseTemplate,
      nextBaseTemplate,
    }
  }

  if (currentBaseTemplate && currentDraft.startsWith(currentBaseTemplate)) {
    const tail = currentDraft.slice(currentBaseTemplate.length)
    if (tail === "" || /^[\s\r\n，,。.!！;；:：（）()【】[\]-]/.test(tail)) {
      return {
        status: "switched",
        nextDraft: `${nextBaseTemplate}${tail}`,
        nextBaseTemplate,
      }
    }
  }

  const prefixMatch = SCHEME_PREFIX_RE.exec(currentDraft)
  if (prefixMatch) {
    const remainder = currentDraft.slice(prefixMatch[0].length).trim()
    if (remainder.length > 0) {
      const nextPrefix = buildAskOptionReplyText({ key: nextOption.key, label: "" })
      return {
        status: "switched",
        nextDraft: `${nextPrefix}${currentDraft.slice(prefixMatch[0].length)}`,
        nextBaseTemplate,
      }
    }
    return {
      status: "switched",
      nextDraft: nextBaseTemplate,
      nextBaseTemplate,
    }
  }

  return {
    status: "confirm_needed",
    nextBaseTemplate,
  }
}

/** 根据后续用户回复文本匹配当时选中的方案 Key。 */
export function resolveMatchedChoiceKey(
  options: ParsedAskUserOption[],
  explicitKey?: string,
  matchedReply?: string
): string | null {
  if (explicitKey?.trim()) {
    const normalized = explicitKey.trim().toUpperCase()
    const found = options.find((opt) => opt.key.toUpperCase() === normalized)
    if (found) return found.key
  }

  const reply = matchedReply?.trim()
  if (!reply) return null

  const structuredMatch = STRUCTURED_CHOICE_RE.exec(reply)
  if (structuredMatch?.[1]) {
    const target = structuredMatch[1].toUpperCase()
    const found = options.find((opt) => opt.key.toUpperCase() === target)
    if (found) return found.key
  }

  const prefixMatch = PREFIX_KEY_RE.exec(reply)
  if (prefixMatch?.[1]) {
    const target = prefixMatch[1].toUpperCase()
    const found = options.find((opt) => opt.key.toUpperCase() === target)
    if (found) return found.key
  }

  const exactByLabel = options.find(
    (opt) => opt.label.length >= 4 && reply.includes(opt.label)
  )
  return exactByLabel ? exactByLabel.key : null
}

function compactSingleLine(raw: string, maxLen = 120): string {
  const collapsed = raw.replace(/\s+/g, " ").trim()
  if (!collapsed) return ""
  if (collapsed.length <= maxLen) return collapsed
  return `${collapsed.slice(0, maxLen - 1).trimEnd()}…`
}

function normalizeForExactComparison(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .replace(/\s*[:：]\s*/g, "：")
    .trim()
}

export interface AskMatchedDecisionSummary {
  selectedKey: string | null
  kind: "exact" | "supplemented" | "custom" | "none"
  summaryText: string
}

/**
 * 解析已拍板状态下的方案命中与补充回显：
 * - 命中预设且无实质改写 -> exact（标「已选」）；
 * - 命中预设且含补充/改写 -> supplemented（标「已选（含补充）」并返回 1 行补充摘要）；
 * - 未命中预设的自定义回复 -> custom（返回 1 行回复摘要）。
 */
export function resolveAskMatchedDecisionSummary(params: {
  options: ParsedAskUserOption[]
  explicitKey?: string
  matchedReply?: string
}): AskMatchedDecisionSummary {
  const reply = params.matchedReply?.trim() ?? ""
  const selectedKey = resolveMatchedChoiceKey(params.options, params.explicitKey, reply)

  if (!selectedKey) {
    if (!reply) {
      return { selectedKey: null, kind: "none", summaryText: "" }
    }
    return {
      selectedKey: null,
      kind: "custom",
      summaryText: compactSingleLine(reply, 120),
    }
  }

  const matchedOption = params.options.find((opt) => opt.key === selectedKey)
  if (!matchedOption || !reply) {
    return { selectedKey, kind: "exact", summaryText: "" }
  }

  const canonical = buildAskOptionReplyText(matchedOption)
  const normReply = normalizeForExactComparison(reply)
  const normCanonical = normalizeForExactComparison(canonical)
  const normLabel = normalizeForExactComparison(matchedOption.label)
  const normKeyDotLabel = normalizeForExactComparison(`${matchedOption.key}. ${matchedOption.label}`)

  if (
    normReply === normCanonical ||
    normReply === normLabel ||
    normReply === normKeyDotLabel
  ) {
    return { selectedKey, kind: "exact", summaryText: "" }
  }

  let extracted = ""
  if (reply.startsWith(canonical)) {
    extracted = reply.slice(canonical.length).replace(/^[\s，,。.!！;；:：-]+/, "").trim()
  } else {
    const prefixMatch = SCHEME_PREFIX_RE.exec(reply)
    if (prefixMatch) {
      extracted = reply.slice(prefixMatch[0].length).trim()
    }
  }

  return {
    selectedKey,
    kind: "supplemented",
    summaryText: compactSingleLine(extracted || reply, 120),
  }
}

export type BotGroupAskCardStatus = "pending" | "resolved" | "dismissed"

export interface BotGroupAskCardMessageLike {
  seq: number
  id?: string
  senderType?: string
  content?: string
  meta?: Record<string, unknown>
}

export interface BotGroupAskCardState {
  status: BotGroupAskCardStatus
  matchedReply?: string
  resolvedBySeq?: number
  resolvedAt?: string
  dismissReason?: string
}

function parseExplicitAskStatus(raw: unknown): BotGroupAskCardStatus | null {
  if (raw === "pending" || raw === "resolved" || raw === "dismissed") {
    return raw
  }
  return null
}

function findMaxUserMessageSeq(
  messages: ReadonlyArray<BotGroupAskCardMessageLike>
): number {
  let maxSeq = 0
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]
    if (msg?.senderType === "user" && msg.seq > maxSeq) {
      maxSeq = msg.seq
    }
  }
  return maxSeq
}

export function readResolvedAskSeqs(meta?: Record<string, unknown>): number[] {
  const raw = meta?.resolvedAskSeqs
  const target = meta?.replyToAskSeq
  const out = typeof target === "number" ? [target] : []
  if (!Array.isArray(raw)) return out
  for (const entry of raw) {
    if (typeof entry === "number" && Number.isFinite(entry)) {
      out.push(entry)
    }
  }
  return out
}

/**
 * 统一单卡三态判定（一卡一态 + 历史老卡防复活兜底）：
 * 1. 显式 pending 仅允许后续用户精确核销，绝不受后续普通用户消息影响；
 * 2. 缺失 askUserStatus 的历史老卡：优先检查后续 user 消息 meta.resolvedAskSeqs 是否包含当前 seq，
 *    否则沿用 msg.seq < lastUserMessageSeq 判为 resolved，严禁一律复活为 pending；
 * 3. resolved 态的 matchedReply 依次取 askResolvedReply -> askResolvedBySeq 匹配消息 -> 老卡首条后续用户消息。
 */
export function resolveBotGroupAskCardState(params: {
  msg: BotGroupAskCardMessageLike
  messages: ReadonlyArray<BotGroupAskCardMessageLike>
  lastUserMessageSeq?: number
}): BotGroupAskCardState {
  const { msg, messages } = params
  const meta = msg.meta
  const explicitStatus = parseExplicitAskStatus(meta?.askUserStatus)
  const explicitReply =
    typeof meta?.askResolvedReply === "string" ? meta.askResolvedReply.trim() : ""
  const explicitBySeq =
    typeof meta?.askResolvedBySeq === "number" && Number.isFinite(meta.askResolvedBySeq)
      ? meta.askResolvedBySeq
      : undefined
  const resolvedAt =
    typeof meta?.askResolvedAt === "string" && meta.askResolvedAt.trim()
      ? meta.askResolvedAt.trim()
      : undefined
  const dismissReason =
    typeof meta?.askDismissReason === "string" && meta.askDismissReason.trim()
      ? meta.askDismissReason.trim()
      : undefined

  if (explicitStatus === "dismissed") {
    return {
      status: "dismissed",
      resolvedAt,
      dismissReason,
    }
  }

  const findUserReplyBySeq = (seq: number): string | undefined => {
    const hit = messages.find(
      (candidate) => candidate.senderType === "user" && candidate.seq === seq
    )
    return hit?.content?.trim() ? hit.content : undefined
  }

  const findFirstUserAfter = (): { seq: number; content?: string } | undefined => {
    for (const candidate of messages) {
      if (candidate.senderType === "user" && candidate.seq > msg.seq) {
        return { seq: candidate.seq, content: candidate.content }
      }
    }
    return undefined
  }

  if (explicitStatus === "resolved") {
    let matchedReply = explicitReply
    if (!matchedReply && explicitBySeq !== undefined) {
      matchedReply = findUserReplyBySeq(explicitBySeq) ?? ""
    }
    if (!matchedReply && explicitBySeq === undefined) {
      matchedReply = findFirstUserAfter()?.content?.trim() ?? ""
    }
    return {
      status: "resolved",
      matchedReply: matchedReply || undefined,
      resolvedBySeq: explicitBySeq,
      resolvedAt,
    }
  }

  // 旧卡可能比用户回执晚刷新，不能用普通聊天推断显式待拍板卡的结果。
  for (const candidate of messages) {
    if (candidate.senderType !== "user" || candidate.seq <= msg.seq) continue
    if (readResolvedAskSeqs(candidate.meta).includes(msg.seq)) {
      const matchedReply = candidate.content?.trim() || explicitReply
      return {
        status: "resolved",
        matchedReply: matchedReply || undefined,
        resolvedBySeq: candidate.seq,
        resolvedAt,
      }
    }
  }

  if (explicitStatus === "pending") {
    return { status: "pending" }
  }

  const effectiveLastUserSeq =
    params.lastUserMessageSeq ?? findMaxUserMessageSeq(messages)
  if (msg.seq < effectiveLastUserSeq) {
    let matchedReply = explicitReply
    if (!matchedReply && explicitBySeq !== undefined) {
      matchedReply = findUserReplyBySeq(explicitBySeq) ?? ""
    }
    const fallbackUser = !matchedReply ? findFirstUserAfter() : undefined
    if (!matchedReply && fallbackUser?.content) {
      matchedReply = fallbackUser.content.trim()
    }
    return {
      status: "resolved",
      matchedReply: matchedReply || undefined,
      resolvedBySeq: explicitBySeq ?? fallbackUser?.seq,
      resolvedAt,
    }
  }

  return { status: "pending" }
}

// 发送回执先于 SSE 到达时，同步更新本地卡片，避免消息分页后丢失核销状态。
export function settleBotGroupAskCards<T extends BotGroupAskCardMessageLike>(
  messages: T[], reply: BotGroupAskCardMessageLike, targetSeq?: number
): T[] {
  if (reply.senderType !== "user") return messages
  const targets = new Set(readResolvedAskSeqs(reply.meta))
  if (targetSeq !== undefined) targets.add(targetSeq)
  if (!targets.size) return messages
  return messages.map((msg) => {
    const status = msg.meta?.askUserStatus
    if (!targets.has(msg.seq) || msg.seq >= reply.seq || !msg.meta?.askUser ||
        status === "dismissed" || status === "resolved") return msg
    return {
      ...msg,
      meta: {
        ...msg.meta,
        askUserStatus: "resolved",
        askResolvedBySeq: reply.seq,
        askResolvedReply: reply.content,
      },
    }
  })
}
