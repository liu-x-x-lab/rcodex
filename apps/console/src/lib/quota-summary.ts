import type {
  AccountCooldownView,
  OfficialCodexAccountSlot,
  QuotaSummaryItem,
  QuotaSummaryResponse,
  QuotaSummaryCursor,
  QuotaSummaryWindow,
  QuotaSummaryBucket,
} from "@/lib/platform-api"

export function formatQuotaResetTime(resetsAt?: string | number): string {
  let ms = Number.NaN
  if (typeof resetsAt === "string" && resetsAt.trim()) {
    ms = Date.parse(resetsAt)
  } else if (typeof resetsAt === "number" && Number.isFinite(resetsAt)) {
    ms = resetsAt > 1e12 ? resetsAt : resetsAt * 1000
  }
  if (!Number.isFinite(ms) || ms <= 86_400_000) return ""
  const diffMin = Math.max(0, Math.round((ms - Date.now()) / 60_000))
  if (diffMin < 60) return `${diffMin}m`
  const hours = Math.floor(diffMin / 60)
  const mins = diffMin % 60
  if (hours < 24) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
  const days = Math.floor(hours / 24)
  return `${days}d ${hours % 24}h`
}

export function formatQuotaMoney(value?: number, unit = "USD", symbol?: string): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "--"
  if (unit === "TOKENS") return `${Math.round(value).toLocaleString()} tokens`
  const prefix = symbol || (unit === "CNY" ? "¥" : "$")
  return `${prefix}${value.toFixed(2)}`
}

export function getQuotaAccountId(item: QuotaSummaryItem): string | undefined {
  const id = item.accountId ?? item.antigravity?.accountId ?? item.snapshot?.accountId
  return typeof id === "string" && id.trim() ? id.trim() : undefined
}

export function getQuotaItemKey(item: QuotaSummaryItem): string {
  return `${encodeURIComponent(item.providerId)}:${encodeURIComponent(getQuotaAccountId(item) ?? "default")}`
}

export interface QuotaCacheState {
  checkedAt?: string
  stale: boolean
  refreshing: boolean
}

/** 提取条目级缓存新鲜度与后台刷新状态（兼容顶层与嵌套 antigravity/snapshot 字段）。 */
export function getQuotaCacheState(item: QuotaSummaryItem): QuotaCacheState {
  const checkedAt =
    item.checkedAt?.trim() ||
    item.antigravity?.checkedAt?.trim() ||
    item.snapshot?.checkedAt?.trim() ||
    item.snapshot?.fetchedAt?.trim() ||
    undefined
  const stale =
    item.stale === true ||
    item.antigravity?.stale === true ||
    item.snapshot?.stale === true
  const refreshing =
    item.refreshing === true ||
    item.antigravity?.refreshing === true ||
    item.snapshot?.refreshing === true
  return { checkedAt, stale, refreshing }
}

export function formatQuotaCheckedAgo(iso?: string): string {
  if (!iso) return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  const diffMin = Math.max(0, Math.round((Date.now() - ms) / 60_000))
  if (diffMin < 1) return "刚刚"
  if (diffMin < 60) return `${diffMin}分钟前`
  const hours = Math.floor(diffMin / 60)
  if (hours < 24) return `${hours}小时前`
  return `${Math.floor(hours / 24)}天前`
}

/** 仅保留已就绪且有效的额度条目，过滤 unsupported、未登录、未安装及无限额度项。 */
export function isVisibleQuotaItem(item: QuotaSummaryItem): boolean {
  if (item.kind === "unsupported" || item.loggedIn === false) {
    return false
  }
  const pending = getQuotaCacheState(item).refreshing
  if (item.kind === "balance") {
    if (item.snapshot?.unlimited === true) return false
    return Boolean(item.snapshot || item.error || pending)
  }
  if (item.kind === "rate-limits") {
    return Boolean(item.snapshot || item.error || pending)
  }
  if (item.kind === "antigravity") {
    const agy = item.antigravity
    if (!agy) return Boolean(item.error || pending)
    if (agy.installed === false || agy.loggedIn === false) return false
    const hasGroups = Array.isArray(agy.groups) && agy.groups.length > 0
    // 兼容旧版或未显式下发 loggedIn 的响应：无额度组且未确认已登录时视为未就绪并隐藏
    if (!hasGroups && agy.loggedIn !== true && !item.error && !pending) return false
    return true
  }
  return false
}

/** 从状态栏点某个渠道时只列该渠道的账号；渠道已不在列表里（如刚被移除）就退回全部。 */
export function scopeQuotaItems<T extends Pick<QuotaSummaryItem, "providerId">>(items: T[], providerId?: string): T[] {
  const scoped = providerId ? items.filter(item => item.providerId === providerId) : []
  return scoped.length ? scoped : items
}

/** 过滤无效条目并按 `${providerId}:${accountId ?? "default"}` 去重，避免 React 渲染键冲突错位。 */
export function buildVisibleQuotaItems(items: QuotaSummaryItem[] | null): QuotaSummaryItem[] {
  if (!items) return []
  const seenKeys = new Set<string>()
  const result: QuotaSummaryItem[] = []
  for (const item of items) {
    if (!isVisibleQuotaItem(item)) continue
    const key = getQuotaItemKey(item)
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    result.push(item)
  }
  return result
}

export function isQuotaAccountActive(item: QuotaSummaryItem) {
  return (item.isActive ?? item.antigravity?.isActive ?? item.snapshot?.isActive) === true
}

export function activeFirstQuotaItems(items: QuotaSummaryItem[] | null) {
  const visible = buildVisibleQuotaItems(items)
  return [...visible.filter(isQuotaAccountActive), ...visible.filter(item => !isQuotaAccountActive(item))]
}

export function resolveQuotaEntitlementBadge(item: QuotaSummaryItem, isEnglish = false) {
  const tier = item.kind === "antigravity" ? item.antigravity?.tierName?.trim() : ""
  const fullLabel = tier || item.snapshot?.planType?.trim()
  if (!fullLabel) {
    if (item.kind !== "balance") return null
    const label = isEnglish ? "Balance" : "余额"
    return { label, fullLabel: label, tone: "neutral", i18nIgnore: false } as const
  }
  const name = fullLabel.replace(/_/g, " ").replace(/\s+/g, " ")
    .replace(/^(google ai|chatgpt|claude) /i, "").replace(/ (tier|plan)$/i, "").trim()
  if (!name || /^(unknown|none|n\/a|unset)$/i.test(name)) return null
  const key = name.toLowerCase()
  const label = /^(api|payg)$/.test(key) ? key.toUpperCase()
    : name === key ? name.charAt(0).toUpperCase() + name.slice(1) : name
  const openAI = item.kind !== "antigravity" && /codex|openai|gpt/i.test(item.providerType || item.providerId)
  const tone = /^(free|go|api|payg)$/.test(key) ? "neutral"
    : /^(team|business|enterprise|edu)$/.test(key) ? "org"
    : /^(ultra|max( \d+x)?)$/.test(key) || (key === "pro" && openAI) ? "flagship" : "tiered"
  return { label, fullLabel, tone, i18nIgnore: true } as const
}

export function resolveAntigravityBucketLabel(bucket: QuotaSummaryBucket, isEnglish = false) {
  const label = bucket.window?.trim() || bucket.name?.trim() || ""
  if (/^weekly\b/i.test(label)) return isEnglish ? "Weekly" : "周额度"
  if (/^(5h|five[ -]hour)\b/i.test(label)) return "5h"
  return label || (isEnglish ? "Quota window" : "额度窗口")
}

/** Gemini 窗口固定先展示 5h，其他窗口保留接口顺序供详情区继续表达完整数据。 */
export function sortAntigravityQuotaBuckets<T extends Pick<QuotaSummaryBucket, "window" | "name">>(
  buckets: readonly T[]
): T[] {
  return buckets
    .map((bucket, index) => ({ bucket, index }))
    .sort((left, right) => {
      const leftLabel = left.bucket.window?.trim() || left.bucket.name?.trim() || ""
      const rightLabel = right.bucket.window?.trim() || right.bucket.name?.trim() || ""
      const leftPriority = /^(5h|five[ -]hour)\b/i.test(leftLabel) ? 0 : 1
      const rightPriority = /^(5h|five[ -]hour)\b/i.test(rightLabel) ? 0 : 1
      return leftPriority - rightPriority || left.index - right.index
    })
    .map(({ bucket }) => bucket)
}

export function resolveQuotaAccountDisplay(
  item: QuotaSummaryItem,
  slotCountsOrAntigravityCount:
    | number
    | { antigravityCount?: number; codexCount?: number }
): {
  itemKey: string
  accountLabel: string
  isActive: boolean
} {
  const counts =
    typeof slotCountsOrAntigravityCount === "number"
      ? { antigravityCount: slotCountsOrAntigravityCount, codexCount: 0 }
      : slotCountsOrAntigravityCount
  const antigravityCount = counts.antigravityCount ?? 0
  const codexCount = counts.codexCount ?? 0

  const accountId = getQuotaAccountId(item)
  const itemKey = getQuotaItemKey(item)
  const isActive = isQuotaAccountActive(item)

  const slotLabel =
    item.accountLabel?.trim() ||
    item.antigravity?.accountLabel?.trim() ||
    item.snapshot?.accountLabel?.trim() ||
    ""
  const email = item.kind === "rate-limits" ? item.snapshot?.email?.trim() || "" : ""
  const rawLabel =
    slotLabel && email && slotLabel !== email
      ? `${slotLabel} · ${email}`
      : slotLabel || email

  const hasMultiContext =
    (item.kind === "antigravity" &&
      (Boolean(accountId) || antigravityCount > 1 || isActive)) ||
    (item.kind === "rate-limits" && (Boolean(accountId) || codexCount > 1 || isActive))
  const fallbackSlotLabel = hasMultiContext
    ? !accountId || accountId === "default"
      ? "默认账号"
      : accountId
    : ""
  return {
    itemKey,
    accountLabel: rawLabel || fallbackSlotLabel,
    isActive,
  }
}

/** 校验冷却记录是否仍生效且未到达预计恢复时间。 */
export function isAccountCooldownActive(
  cooldown?: AccountCooldownView | null,
  nowMs = Date.now()
): cooldown is AccountCooldownView {
  if (!cooldown || cooldown.active !== true) return false
  const untilMs = Date.parse(cooldown.cooldownUntil)
  if (Number.isFinite(untilMs)) {
    return untilMs > nowMs
  }
  return typeof cooldown.remainingSeconds === "number" && cooldown.remainingSeconds > 0
}

/** 合并单个与分组冷却列表并按 scopeKey 去重，仅保留当前有效冷却项。 */
export function resolveAccountCooldowns(
  source?: {
    cooldown?: AccountCooldownView | null
    cooldowns?: AccountCooldownView[] | null
  } | null,
  nowMs = Date.now()
): AccountCooldownView[] {
  if (!source) return []
  const candidates: AccountCooldownView[] = []
  if (Array.isArray(source.cooldowns)) {
    candidates.push(...source.cooldowns)
  }
  if (source.cooldown) {
    candidates.push(source.cooldown)
  }
  const byScope = new Map<string, AccountCooldownView>()
  for (const entry of candidates) {
    if (!isAccountCooldownActive(entry, nowMs)) continue
    const key = entry.scopeKey?.trim() || "*"
    if (!byScope.has(key)) {
      byScope.set(key, entry)
    }
  }
  return Array.from(byScope.values())
}

/** 提取额度摘要项的生效冷却记录（兼容顶层与 snapshot / antigravity 嵌套字段）。 */
export function resolveQuotaCooldowns(
  item: QuotaSummaryItem,
  nowMs = Date.now()
): AccountCooldownView[] {
  return resolveAccountCooldowns(
    {
      cooldown: item.cooldown ?? item.antigravity?.cooldown ?? item.snapshot?.cooldown,
      cooldowns: item.cooldowns ?? item.antigravity?.cooldowns ?? item.snapshot?.cooldowns,
    },
    nowMs
  )
}

const EN_SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const

/** 格式化极简冷却提示（同自然日展示 HH:mm；跨日补全月日，跨年附年份）。 */
export function formatAccountCooldownBadge(
  cooldown: AccountCooldownView,
  options?: { isEnglish?: boolean; nowMs?: number }
): string {
  const isEnglish = options?.isEnglish === true
  const nowMs = options?.nowMs ?? Date.now()
  let targetMs = Date.parse(cooldown.cooldownUntil)
  if (!Number.isFinite(targetMs)) {
    const secs =
      typeof cooldown.remainingSeconds === "number" && Number.isFinite(cooldown.remainingSeconds)
        ? Math.max(0, cooldown.remainingSeconds)
        : 0
    targetMs = nowMs + secs * 1000
  }
  const dt = new Date(targetMs)
  const nowDt = new Date(nowMs)
  const hh = String(dt.getHours()).padStart(2, "0")
  const mm = String(dt.getMinutes()).padStart(2, "0")
  const hmText = `${hh}:${mm}`

  const sameYear = dt.getFullYear() === nowDt.getFullYear()
  const sameDay =
    sameYear &&
    dt.getMonth() === nowDt.getMonth() &&
    dt.getDate() === nowDt.getDate()

  const timeText = sameDay
    ? hmText
    : isEnglish
      ? sameYear
        ? `${EN_SHORT_MONTHS[dt.getMonth()] ?? String(dt.getMonth() + 1)} ${dt.getDate()} ${hmText}`
        : `${EN_SHORT_MONTHS[dt.getMonth()] ?? String(dt.getMonth() + 1)} ${dt.getDate()}, ${dt.getFullYear()} ${hmText}`
      : sameYear
        ? `${dt.getMonth() + 1}月${dt.getDate()}日 ${hmText}`
        : `${dt.getFullYear()}年${dt.getMonth() + 1}月${dt.getDate()}日 ${hmText}`

  const scopeKey = cooldown.scopeKey?.trim() || "*"
  const scopeName = cooldown.scopeLabel?.trim() || (scopeKey !== "*" ? scopeKey : "")

  if (scopeKey !== "*" && scopeName) {
    return isEnglish
      ? `${scopeName} cooling · ${timeText}`
      : `${scopeName} 冷却中 · ${timeText} 恢复`
  }
  // 按本地日历判断明日，避免夏令时切换时按 24 小时误判。
  const tomorrow = new Date(nowMs)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const nextDay = sameYear && dt.toDateString() === tomorrow.toDateString()
  const month = String(dt.getMonth() + 1).padStart(2, "0")
  const day = String(dt.getDate()).padStart(2, "0")
  const date = nextDay
    ? isEnglish ? `Tomorrow ${hmText}` : `明日 ${hmText}`
    : sameDay || isEnglish ? timeText : `${sameYear ? "" : dt.getFullYear() + "/"}${month}/${day} ${hmText}`
  const weekly = cooldown.windowType === "weekly"
  const short = cooldown.windowType === "5h"
  const minutes = Math.max(1, Math.floor((targetMs - nowMs) / 60000))
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  const duration = days
    ? isEnglish ? `${days}d ${hours % 24}h` : `${days}天${hours % 24}时`
    : isEnglish
      ? `${hours ? hours + "h " : ""}${minutes % 60}m`
      : `${hours ? hours + "小时" : ""}${minutes % 60}分`
  const label = isEnglish
    ? weekly ? "Weekly cooldown" : short ? "5h cooldown" : "Cooldown"
    : weekly ? "周冷却中" : short ? "5h 冷却中" : "冷却中"
  const relative = !sameYear ? "" : isEnglish ? ` (~${duration})` : `（约 ${duration}）`
  return isEnglish
    ? `${label} · Resets ${date}${relative}`
    : `${label} · 预计 ${date} 恢复${relative}`
}

/**
 * 为官方 Codex 多账号槽位匹配对应的 `rate-limits` 额度摘要条目；
 * 严格按 providerId + accountId 精确匹配，并对 default 槽位兼容缺省或 `"default"` 的 accountId。
 */
export function matchCodexQuotaSummaryItem(
  items: readonly QuotaSummaryItem[],
  providerId: string,
  slot: Pick<OfficialCodexAccountSlot, "id" | "isDefault">
): QuotaSummaryItem | undefined {
  const candidates = items.filter(
    (item) => item.providerId === providerId && item.kind === "rate-limits"
  )
  const slotId = slot.id.trim()
  const exact = candidates.find((item) => {
    const itemAccId = item.accountId ?? item.snapshot?.accountId
    return typeof itemAccId === "string" && itemAccId.trim() === slotId
  })
  if (exact) return exact
  if (slotId === "default" || slot.isDefault) {
    return candidates.find((item) => {
      const itemAccId = item.accountId ?? item.snapshot?.accountId
      return !itemAccId || itemAccId.trim() === "" || itemAccId.trim() === "default"
    })
  }
  return undefined
}

/** 格式化官方 Codex 限额窗口标题（5h 主窗口 / 7天周额度 / 其他时长）。 */
export function resolveRateLimitWindowLabel(
  win: Pick<QuotaSummaryWindow, "period" | "windowDurationMins">,
  isEnglish = false
): string {
  const mins = typeof win.windowDurationMins === "number" ? win.windowDurationMins : 0
  if (mins > 0) {
    if (mins === 300) return "5h"
    if (mins === 10080) return isEnglish ? "Weekly" : "周额度"
    if (mins >= 1440) return `${Math.round(mins / 1440)}d`
    return `${Math.round(mins / 60)}h`
  }
  return win.period === "secondary"
    ? isEnglish
      ? "Secondary"
      : "次窗口"
    : isEnglish
      ? "Primary"
      : "主窗口"
}

export function resolveCodexResetCreditsAvailable(
  item?: Pick<QuotaSummaryItem, "resetCreditsAvailable" | "snapshot"> | null
): number | undefined {
  const raw = item?.resetCreditsAvailable ?? item?.snapshot?.resetCreditsAvailable
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0
    ? Math.floor(raw)
    : undefined
}

export function quotaItemError(item: QuotaSummaryItem): string {
  return item.error?.trim() || item.snapshot?.error?.trim() || ""
}

// 只为仍在响应中的同一账号保留额度数值，登录、活跃和刷新状态均以本次响应为准。
export function mergeQuotaItems(
  previous: QuotaSummaryItem[] | null,
  incoming: QuotaSummaryItem[]
) {
  const byKey = new Map(previous?.map((item) => [getQuotaItemKey(item), item]))
  return incoming.map((item) => {
    if (
      item.loggedIn === false ||
      (!getQuotaCacheState(item).refreshing && !quotaItemError(item))
    )
      return item
    const old = byKey.get(getQuotaItemKey(item))
    if (!old || old.kind !== item.kind || old.loggedIn === false) return item
    if (
      item.snapshot?.email &&
      old.snapshot?.email &&
      item.snapshot.email !== old.snapshot.email
    )
      return item
    if (
      item.kind === "rate-limits" &&
      !item.snapshot?.windows?.length &&
      old.snapshot?.windows?.length
    ) {
      return {
        ...item,
        stale: true,
        snapshot: { ...item.snapshot, windows: old.snapshot.windows },
      }
    }
    if (item.kind === "balance" && !item.snapshot && old.snapshot) {
      const { remaining, limit, unit, unitSymbol, unlimited } = old.snapshot
      return {
        ...item,
        stale: true,
        snapshot: { remaining, limit, unit, unitSymbol, unlimited },
      }
    }
    if (
      item.kind === "antigravity" &&
      !item.antigravity?.groups?.length &&
      old.antigravity?.groups?.length
    ) {
      return {
        ...item,
        stale: true,
        antigravity: { ...item.antigravity, groups: old.antigravity.groups },
      }
    }
    return item
  })
}

// 首包确定账号顺序，后续按账号替换，避免快速账号先完成时把慢账号挤到列表末尾。
function orderQuotaItems(
  previous: QuotaSummaryItem[],
  incoming: QuotaSummaryItem[]
) {
  const next = new Map(incoming.map((item) => [getQuotaItemKey(item), item]))
  const ordered: QuotaSummaryItem[] = []
  for (const item of previous) {
    const key = getQuotaItemKey(item)
    const replacement = next.get(key)
    if (replacement) ordered.push(replacement)
    next.delete(key)
  }
  return ordered.concat([...next.values()])
}

export function startQuotaRefresh(
  force: boolean,
  signal: AbortSignal,
  read: (
    refresh: boolean,
    signal: AbortSignal,
    cursor?: QuotaSummaryCursor
  ) => Promise<QuotaSummaryResponse>,
  update: (
    items: QuotaSummaryItem[],
    pending: boolean,
    response: QuotaSummaryResponse
  ) => void,
  fail: (message: string, retryAfterMs?: number) => void
) {
  const legacyDelays = [1000, 2000, 4000, 8000, 10000, 10000, 10000, 10000]
  const reconnectDelays = [500, 1000, 2000]
  let cursor: QuotaSummaryCursor | undefined
  let previous: QuotaSummaryItem[] = []
  let legacyStep = 0
  let retries = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true })

  async function run(refresh = false) {
    while (!signal.aborted) {
      let result: QuotaSummaryResponse
      try {
        result = await read(refresh, signal, cursor)
      } catch (error) {
        if (signal.aborted) return
        const apiError = error as {
          status?: number
          details?: { retryAfterMs?: number }
        } | null
        const status = apiError?.status
        const retryAfterMs = apiError?.details?.retryAfterMs
        if (
          cursor &&
          !retryAfterMs &&
          (!status || status >= 500 || status === 408 || status === 429) &&
          retries < reconnectDelays.length
        ) {
          timer = setTimeout(() => void run(), reconnectDelays[retries++])
        } else {
          fail(
            error instanceof Error
              ? error.message
              : "获取额度失败，请点击刷新重试",
            retryAfterMs
          )
        }
        return
      }
      if (signal.aborted) return
      refresh = false
      retries = 0
      const { batchId, revision } = result
      const next =
        batchId &&
        typeof revision === "number" &&
        Number.isSafeInteger(revision) &&
        revision >= 0
          ? { batchId, revision }
          : undefined
      if (
        cursor &&
        (!next ||
          next.batchId !== cursor.batchId ||
          next.revision < cursor.revision)
      ) {
        fail("部分额度尚未更新，请稍后刷新")
        return
      }
      const incoming = Array.isArray(result.items) ? result.items : []
      const items = cursor ? orderQuotaItems(previous, incoming) : incoming
      // 已结束的批次不会再唤醒。仅旧版和未返回 pending 的服务用条目补判。
      const pending =
        result.pending === true ||
        ((!next || result.pending === undefined) &&
          items.some((item) => getQuotaCacheState(item).refreshing))
      if (!pending || !cursor || next?.revision !== cursor.revision)
        update(items, pending, result)
      if (!pending || signal.aborted) return
      if (next) {
        // 服务端在任一账号完成时唤醒等候请求，心跳超时也按原游标立即续接。
        previous = items
        cursor = next
        continue
      }
      // 无批次的旧版响应只做有限补拉，绝不重复发送强刷。
      if (legacyStep === legacyDelays.length)
        fail("部分额度尚未更新，请稍后刷新")
      else timer = setTimeout(() => void run(), legacyDelays[legacyStep++])
      return
    }
  }
  void run(force)
}
