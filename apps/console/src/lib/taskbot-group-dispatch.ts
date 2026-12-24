import type {
  BotGroupDispatchTargetMember,
  BotGroupDispatchTargetSummary,
  DispatchTaskBotToGroupInput,
  TaskBotAttachment,
  TaskBotGroupDispatchAttachmentSource,
} from "./gateway-api"

export interface TaskBotDispatchDisplayAttachment {
  key: string
  ref: TaskBotGroupDispatchAttachmentSource
  label: string
}

/** 生成跨群投放幂等键；同一确认草稿原地重试时复用同一键值，防止重复投群。 */
export function createDispatchIdempotencyKey(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.()
  if (randomUuid) return `dsp_${randomUuid}`
  return `dsp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

/** 构建面向用户的附件展示名，严禁暴露内部存储路径或调试字段。 */
export function formatGroupDispatchAttachmentLabel(
  ref: TaskBotGroupDispatchAttachmentSource,
  chatAttachments?: readonly TaskBotAttachment[]
): string {
  if (ref.source === "chat_attachment") {
    const matched = chatAttachments?.find((item) => item.id === ref.attachmentId)
    return matched?.originalName || "对话附件"
  }
  const normalized = ref.path.replace(/\\/g, "/").replace(/^\/+/, "")
  const segments = normalized.split("/").filter(Boolean)
  return segments[segments.length - 1] || normalized || "附件"
}

export function buildGroupDispatchAttachmentKey(
  ref: TaskBotGroupDispatchAttachmentSource,
  index: number
): string {
  if (ref.source === "chat_attachment") {
    return `chat:${ref.attachmentId}:${index}`
  }
  return `${ref.source}:${ref.path}:${index}`
}

export function buildDisplayDispatchAttachments(
  refs: readonly TaskBotGroupDispatchAttachmentSource[],
  chatAttachments?: readonly TaskBotAttachment[]
): TaskBotDispatchDisplayAttachment[] {
  return refs.map((ref, index) => ({
    key: buildGroupDispatchAttachmentKey(ref, index),
    ref,
    label: formatGroupDispatchAttachmentLabel(ref, chatAttachments),
  }))
}

export function buildChatAttachmentDispatchRefs(
  attachments?: readonly TaskBotAttachment[]
): TaskBotGroupDispatchAttachmentSource[] {
  if (!Array.isArray(attachments) || attachments.length === 0) return []
  return attachments
    .filter((item) => typeof item.id === "string" && item.id.trim().length > 0)
    .map((item) => ({
      source: "chat_attachment" as const,
      attachmentId: item.id,
    }))
}

/**
 * 解析目标群的可选成员列表（界面只展示成员真实昵称 `name`，不直接暴露英文 handle）。
 * 若成员元数据尚未加载完成，不凭空拼接英文 handle 展示。
 */
export function resolveDispatchTargetMembers(
  group: BotGroupDispatchTargetSummary | undefined
): BotGroupDispatchTargetMember[] {
  if (!group || !Array.isArray(group.members)) return []
  const seen = new Set<string>()
  const result: BotGroupDispatchTargetMember[] = []
  for (const member of group.members) {
    const handle = member.handle?.trim()
    const name = member.name?.trim()
    if (!handle || !name || seen.has(handle)) continue
    seen.add(handle)
    result.push({
      handle,
      name,
      role: member.role,
    })
  }
  return result
}

export function toggleDispatchMention(
  mentions: readonly string[],
  handle: string
): string[] {
  const clean = handle.trim()
  if (!clean) return [...mentions]
  if (mentions.includes(clean)) {
    return mentions.filter((item) => item !== clean)
  }
  return [...mentions, clean]
}

export interface RankedBotGroupDispatchTarget {
  group: BotGroupDispatchTargetSummary
  isRecommended: boolean
  isPrimaryRecommended: boolean
}

/** 按 AI 推荐主目标与候选列表置顶排序协作群，并支持按群名/简介简短筛选。 */
export function rankDispatchTargetGroups(
  groups: readonly BotGroupDispatchTargetSummary[],
  options?: {
    recommendedGroupId?: string | null
    candidateGroupIds?: readonly string[] | null
    query?: string
  }
): RankedBotGroupDispatchTarget[] {
  const primaryId = options?.recommendedGroupId?.trim() || ""
  const candidateOrder = new Map<string, number>()
  if (primaryId) {
    candidateOrder.set(primaryId, 0)
  }
  if (Array.isArray(options?.candidateGroupIds)) {
    for (const rawId of options.candidateGroupIds) {
      const id = typeof rawId === "string" ? rawId.trim() : ""
      if (id && !candidateOrder.has(id)) {
        candidateOrder.set(id, candidateOrder.size)
      }
    }
  }

  const cleanQuery = (options?.query || "").trim().toLowerCase()
  const filtered = cleanQuery
    ? groups.filter((item) => {
        const nameMatch = item.name.toLowerCase().includes(cleanQuery)
        const descMatch = (item.description || "").toLowerCase().includes(cleanQuery)
        return nameMatch || descMatch
      })
    : [...groups]

  return filtered
    .map((group, index) => {
      const rank = candidateOrder.get(group.groupId)
      return {
        group,
        isRecommended: rank !== undefined,
        isPrimaryRecommended: Boolean(primaryId && group.groupId === primaryId),
        rank: rank ?? Number.MAX_SAFE_INTEGER,
        index,
      }
    })
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ group, isRecommended, isPrimaryRecommended }) => ({
      group,
      isRecommended,
      isPrimaryRecommended,
    }))
}

export function buildDispatchToGroupInput(params: {
  autoCallback?: boolean
  wakeSourceBot?: boolean
  proposalId?: string
  groupId: string
  content: string
  mentions: readonly string[]
  attachments: readonly TaskBotGroupDispatchAttachmentSource[]
  deliveryMode?: "auto" | "queue"
  sourceMessageId?: string
  idempotencyKey?: string
}): DispatchTaskBotToGroupInput {
  const cleanMentions = Array.from(
    new Set(params.mentions.map((item) => item.trim()).filter(Boolean))
  )
  return {
    ...(params.proposalId ? { proposalId: params.proposalId } : {}),
    groupId: params.groupId.trim(),
    content: params.content.trim(),
    mentions: cleanMentions,
    attachments: [...params.attachments],
    ...(params.autoCallback !== undefined && {
      autoCallback: params.autoCallback,
      wakeSourceBot: params.autoCallback && (params.wakeSourceBot ?? true),
    }),
    deliveryMode: params.deliveryMode ?? "auto",
    ...(params.sourceMessageId ? { sourceMessageId: params.sourceMessageId } : {}),
    ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
  }
}

const DISPATCH_ERROR_MESSAGES: Record<string, string> = {
  taskbot_group_dispatch_invalid: "请先选择目标协作群并填写内容或选择附件",
  taskbot_group_dispatch_file_forbidden: "部分文件无权访问，无法投放到协作群",
  taskbot_group_dispatch_target_not_found: "目标协作群或提案不存在，请刷新后重试",
  taskbot_group_dispatch_file_not_found: "找不到要附带的文件，可能已被移动或删除",
  taskbot_group_dispatch_target_disabled: "该协作群已停用或暂无可用成员",
  taskbot_group_dispatch_cancelled: "该投放提案已取消，无法再次发送",
  taskbot_group_dispatch_already_dispatched: "该提案已投放到协作群，无需取消",
  taskbot_group_dispatch_payload_too_large: "内容或附件超出单次投放限制，请精简后再试",
  taskbot_group_dispatch_rate_limited: "投放过于频繁，请稍等一分钟后再试",
  taskbot_group_dispatch_unavailable: "当前服务暂不支持投放到协作群",
}

/** 将服务端错误统一映射为克制的人话提示，避免暴露内部错误码或技术细节。 */
export function formatTaskBotGroupDispatchError(error: unknown): string {
  const err = error as { code?: unknown; status?: unknown; message?: unknown } | null
  const code = typeof err?.code === "string" ? err.code.trim() : ""
  if (code && code in DISPATCH_ERROR_MESSAGES) {
    return DISPATCH_ERROR_MESSAGES[code]!
  }
  const status = typeof err?.status === "number" ? err.status : undefined
  if (status === 429) return DISPATCH_ERROR_MESSAGES.taskbot_group_dispatch_rate_limited!
  if (status === 413) return DISPATCH_ERROR_MESSAGES.taskbot_group_dispatch_payload_too_large!
  if (status === 403) return DISPATCH_ERROR_MESSAGES.taskbot_group_dispatch_file_forbidden!
  if (status === 503) return DISPATCH_ERROR_MESSAGES.taskbot_group_dispatch_unavailable!

  const rawMsg =
    error instanceof Error
      ? error.message
      : typeof err?.message === "string"
        ? err.message
        : ""
  const cleanMsg = rawMsg.trim()
  if (
    cleanMsg &&
    !/taskbot_group_dispatch_/i.test(cleanMsg) &&
    !/^(?:HTTP\s+\d+|Request\s+failed)/i.test(cleanMsg)
  ) {
    return cleanMsg
  }
  return "投放失败，请稍后重试"
}

const callbackErrors = new Map<string, string>([
  ["来源智能体不存在", "来源智能体已删除"],
  ["来源智能体已停用", "来源智能体已停用"],
  ["botgroup_not_found", "协作群不存在"],
  ["botgroup_callback_task_not_found", "未找到派单任务"],
  ["botgroup_callback_invalid", "请选择该任务的群回复"],
  ["botgroup_callback_source_bot_not_found", "来源智能体已删除"],
  ["botgroup_callback_source_bot_unavailable", "来源智能体已停用"],
  ["botgroup_callback_unavailable", "回传暂不可用"],
])

export function formatCallbackError(error: unknown) {
  const code = typeof error === "object" && error && "code" in error ? error.code : error
  return callbackErrors.get(String(code)) ??
    "回传失败，请重试"
}
