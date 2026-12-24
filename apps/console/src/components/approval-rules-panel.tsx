import * as React from "react"
import {
  BlocksIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FilePenLineIcon,
  FolderIcon,
  GlobeIcon,
  SearchIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  TerminalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { getConsoleDateLocale } from "@/lib/i18n"
import { platformApi, type ApprovalRuleItem } from "@/lib/platform-api"
import { cn } from "cn"

const UNSPECIFIED_GROUP_KEY = "__unspecified__"
const DEFAULT_EXPAND_RULE_THRESHOLD = 12
const DEFAULT_EXPAND_TOP_GROUPS = 2
const DELETE_CONCURRENCY = 4

interface PermissionMeta {
  label: string
  Icon: React.ComponentType<{ className?: string }>
}

interface RuleGroup {
  key: string
  workspaceName: string
  workspacePath: string
  rules: ApprovalRuleItem[]
  highRiskCount: number
  latestAt: number
}

function workspaceTail(workspacePath?: string): string {
  const normalized = (workspacePath || "").trim().replace(/[\\/]+$/, "")
  if (!normalized) return ""
  const parts = normalized.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || normalized
}

function resolvePermissionMeta(requestMethod?: string): PermissionMeta {
  const method = String(requestMethod || "").toLowerCase()
  if (
    method.includes("commandexecution") ||
    method.includes("bash") ||
    method.includes("exec") ||
    method.includes("command")
  ) {
    return { label: "命令执行", Icon: TerminalIcon }
  }
  if (
    method.includes("filechange") ||
    method.includes("write") ||
    method.includes("edit") ||
    method.includes("patch")
  ) {
    return { label: "文件修改", Icon: FilePenLineIcon }
  }
  if (method.includes("network") || method.includes("http") || method.includes("fetch")) {
    return { label: "网络访问", Icon: GlobeIcon }
  }
  if (method.includes("mcp") || method.includes("tool")) {
    return { label: "扩展调用", Icon: BlocksIcon }
  }
  return { label: "通用授权", Icon: ShieldCheckIcon }
}

function resolveRiskBadgeVariant(riskLevel?: string): "danger" | "warning" | "secondary" {
  if (riskLevel === "risk") return "danger"
  if (riskLevel === "attention" || riskLevel === "warn") return "warning"
  return "secondary"
}

function resolveRiskLabel(rule: ApprovalRuleItem): string {
  if (rule.riskLabel && rule.riskLabel.trim()) return rule.riskLabel.trim()
  if (rule.riskLevel === "risk") return "高风险命令"
  if (rule.riskLevel === "attention" || rule.riskLevel === "warn") return "缺少命令摘要"
  return "常规授权"
}

function parseTimestamp(iso?: string): number {
  if (!iso) return 0
  const ts = Date.parse(iso)
  return Number.isFinite(ts) ? ts : 0
}

function formatRuleTimestamp(iso?: string): string {
  const ts = parseTimestamp(iso)
  if (!ts) return "—"
  try {
    return new Date(ts).toLocaleString(getConsoleDateLocale(), {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return iso || "—"
  }
}

function formatRuleTimestampFull(iso?: string): string {
  const ts = parseTimestamp(iso)
  if (!ts) return ""
  try {
    return new Date(ts).toLocaleString(getConsoleDateLocale())
  } catch {
    return iso || ""
  }
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let cursor = 0
  const workerCount = Math.min(limit, items.length)
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      const idx = cursor
      cursor += 1
      await worker(items[idx]!)
    }
  })
  await Promise.all(workers)
}

function groupAndSortRules(rules: ApprovalRuleItem[]): RuleGroup[] {
  const map = new Map<string, RuleGroup>()
  for (const rule of rules) {
    const path = (rule.workspacePath || "").trim()
    const key = path || UNSPECIFIED_GROUP_KEY
    const ts = parseTimestamp(rule.createdAt)
    const isRisk = rule.riskLevel === "risk"
    let group = map.get(key)
    if (!group) {
      group = {
        key,
        workspaceName: (rule.workspaceName || "").trim() || workspaceTail(path) || "未指定项目",
        workspacePath: path,
        rules: [],
        highRiskCount: 0,
        latestAt: 0,
      }
      map.set(key, group)
    }
    group.rules.push(rule)
    if (isRisk) group.highRiskCount += 1
    if (ts > group.latestAt) group.latestAt = ts
  }

  const groups = Array.from(map.values())
  for (const group of groups) {
    group.rules.sort((a, b) => parseTimestamp(b.createdAt) - parseTimestamp(a.createdAt))
  }
  groups.sort((a, b) => {
    const aHasRisk = a.highRiskCount > 0 ? 1 : 0
    const bHasRisk = b.highRiskCount > 0 ? 1 : 0
    if (aHasRisk !== bHasRisk) return bHasRisk - aHasRisk
    if (a.latestAt !== b.latestAt) return b.latestAt - a.latestAt
    return a.workspaceName.localeCompare(b.workspaceName)
  })
  return groups
}

function computeDefaultExpandedKeys(groups: RuleGroup[], totalRules: number): Set<string> {
  if (totalRules <= DEFAULT_EXPAND_RULE_THRESHOLD) {
    return new Set(groups.map((g) => g.key))
  }
  const expanded = new Set<string>()
  groups.forEach((group, idx) => {
    if (idx < DEFAULT_EXPAND_TOP_GROUPS || group.highRiskCount > 0) {
      expanded.add(group.key)
    }
  })
  return expanded
}

export interface ApprovalRulesSectionProps {
  rules: ApprovalRuleItem[]
  loading: boolean
  onRulesRemoved: (removedIds: string[]) => void
  onRefresh?: () => Promise<void> | void
}

/**
 * 已保存的自动放行规则管理面板：按项目分组折叠、语义化权限卡片、搜索与高风险筛选、批量清理。
 */
export function ApprovalRulesSection({
  rules,
  loading,
  onRulesRemoved,
  onRefresh,
}: ApprovalRulesSectionProps) {
  const [searchQuery, setSearchQuery] = React.useState("")
  const [riskOnly, setRiskOnly] = React.useState(false)
  const [deletingIds, setDeletingIds] = React.useState<Record<string, boolean>>({})
  const [pendingClearGroup, setPendingClearGroup] = React.useState<RuleGroup | null>(null)
  const [clearingGroupKey, setClearingGroupKey] = React.useState<string | null>(null)

  const allGroups = React.useMemo(() => groupAndSortRules(rules), [rules])
  const highRiskTotal = React.useMemo(
    () => rules.filter((r) => r.riskLevel === "risk").length,
    [rules]
  )

  const [expandedKeys, setExpandedKeys] = React.useState<Set<string>>(() =>
    computeDefaultExpandedKeys(allGroups, rules.length)
  )
  const initializedRef = React.useRef(false)

  // 首次拿到非空数据时应用默认展开策略（避免规则加载前空集合锁死默认态）
  React.useEffect(() => {
    if (rules.length === 0) {
      initializedRef.current = false
      setExpandedKeys(new Set())
      return
    }
    if (!initializedRef.current) {
      initializedRef.current = true
      setExpandedKeys(computeDefaultExpandedKeys(allGroups, rules.length))
    }
  }, [allGroups, rules.length])

  const normalizedQuery = searchQuery.trim().toLowerCase()
  const isFiltering = Boolean(normalizedQuery || riskOnly)

  const filteredGroups = React.useMemo(() => {
    if (!isFiltering) return allGroups
    const out: RuleGroup[] = []
    for (const group of allGroups) {
      const groupMatchesQuery =
        !normalizedQuery ||
        group.workspaceName.toLowerCase().includes(normalizedQuery) ||
        group.workspacePath.toLowerCase().includes(normalizedQuery)

      const matchedRules = group.rules.filter((rule) => {
        if (riskOnly && rule.riskLevel !== "risk") return false
        if (!normalizedQuery) return true
        if (groupMatchesQuery) return true
        const permLabel = resolvePermissionMeta(rule.requestMethod).label.toLowerCase()
        const riskLabel = resolveRiskLabel(rule).toLowerCase()
        const preview = (rule.commandPreview || "").toLowerCase()
        return (
          permLabel.includes(normalizedQuery) ||
          riskLabel.includes(normalizedQuery) ||
          preview.includes(normalizedQuery)
        )
      })

      if (matchedRules.length > 0) {
        out.push({
          ...group,
          rules: matchedRules,
          highRiskCount: matchedRules.filter((r) => r.riskLevel === "risk").length,
        })
      }
    }
    return out
  }, [allGroups, isFiltering, normalizedQuery, riskOnly])

  const allExpanded =
    filteredGroups.length > 0 && filteredGroups.every((group) => expandedKeys.has(group.key))

  function toggleGroup(key: string) {
    setExpandedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function handleToggleAll() {
    if (allExpanded) {
      setExpandedKeys(new Set())
    } else {
      setExpandedKeys(new Set(filteredGroups.map((g) => g.key)))
    }
  }

  async function handleDeleteSingleRule(ruleId: string) {
    if (deletingIds[ruleId]) return
    setDeletingIds((prev) => ({ ...prev, [ruleId]: true }))
    try {
      await platformApi.deleteApprovalRule(ruleId)
      toast.add({ title: "已移除自动放行规则", type: "info" })
      onRulesRemoved([ruleId])
    } catch (err) {
      toast.add({
        title: "移除规则失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setDeletingIds((prev) => {
        const next = { ...prev }
        delete next[ruleId]
        return next
      })
    }
  }

  async function confirmClearProjectRules() {
    const target = pendingClearGroup
    if (!target || clearingGroupKey) return
    setClearingGroupKey(target.key)
    const ids = target.rules.map((r) => r.id)
    const removedIds: string[] = []
    let failedCount = 0

    try {
      await runWithConcurrency(ids, DELETE_CONCURRENCY, async (id) => {
        try {
          await platformApi.deleteApprovalRule(id)
          removedIds.push(id)
        } catch {
          failedCount += 1
        }
      })

      if (removedIds.length > 0) {
        onRulesRemoved(removedIds)
      }

      if (failedCount === 0) {
        toast.add({
          title: `已清空「${target.workspaceName}」的 ${removedIds.length} 条放行规则`,
          type: "success",
        })
      } else {
        toast.add({
          title: "部分规则清空失败",
          description: `已移除 ${removedIds.length} 条规则，另有 ${failedCount} 条删除失败，请重试`,
          type: "error",
        })
        await onRefresh?.()
      }
      setPendingClearGroup(null)
    } finally {
      setClearingGroupKey(null)
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl bg-muted/35 p-5">
      {/* 标题与全部展开/折叠 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheckIcon className="size-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold">{`已保存的自动放行规则（${rules.length}）`}</h3>
        </div>
        {filteredGroups.length > 1 && (
          <Button type="button" size="xs" variant="ghost" onClick={handleToggleAll}>
            {allExpanded ? "全部折叠" : "全部展开"}
          </Button>
        )}
      </div>

      {/* 统计概览 + 搜索与风险筛选 */}
      {rules.length > 0 && (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="secondary" className="font-normal">
              {`总规则 ${rules.length}`}
            </Badge>
            <Badge variant="secondary" className="font-normal">
              {`涉及项目 ${allGroups.length}`}
            </Badge>
            <button
              type="button"
              onClick={() => setRiskOnly((prev) => !prev)}
              className={cn(
                "inline-flex h-5 cursor-pointer items-center gap-1 rounded-4xl border px-2 text-xs font-medium transition-colors",
                highRiskTotal > 0
                  ? riskOnly
                    ? "border-danger-border bg-danger-soft text-danger-foreground ring-2 ring-danger-border/40"
                    : "border-danger-border/70 bg-danger-soft/70 text-danger-foreground hover:bg-danger-soft"
                  : riskOnly
                    ? "border-border bg-secondary text-foreground"
                    : "border-border/70 bg-background/70 text-muted-foreground hover:text-foreground"
              )}
            >
              <ShieldAlertIcon className="size-3" />
              <span>{`高风险 ${highRiskTotal}`}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索项目名、路径、权限类型或命令示例…"
                aria-label="搜索自动放行规则"
                className="h-8 bg-background/90 pr-7 pl-8 text-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="清空搜索关键词"
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <XIcon className="size-3.5" />
                </button>
              )}
            </div>

            <div className="inline-flex items-center rounded-lg border border-border/70 bg-background/70 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setRiskOnly(false)}
                className={cn(
                  "rounded-md px-2.5 py-1 transition-colors",
                  !riskOnly
                    ? "bg-muted font-medium text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                全部
              </button>
              <button
                type="button"
                onClick={() => setRiskOnly(true)}
                className={cn(
                  "rounded-md px-2.5 py-1 transition-colors",
                  riskOnly
                    ? "bg-danger-soft font-medium text-danger-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                仅看高风险
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 主体：加载态 / 空态 / 筛选无结果 / 按项目分组列表 */}
      {loading && rules.length === 0 ? (
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-20 w-full rounded-lg" />
          <Skeleton className="h-20 w-full rounded-lg" />
        </div>
      ) : rules.length === 0 ? (
        <Empty className="border border-dashed border-border/70 bg-background/40 py-8">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldCheckIcon />
            </EmptyMedia>
            <EmptyTitle className="text-sm">暂无已保存的自动放行规则</EmptyTitle>
            <EmptyDescription className="text-xs">
              在会话审批时选择自动放行后，对应的项目授权规则会记录于此。
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : filteredGroups.length === 0 ? (
        <Empty className="border border-dashed border-border/70 bg-background/40 py-8">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchIcon />
            </EmptyMedia>
            <EmptyTitle className="text-sm">未找到匹配的放行规则</EmptyTitle>
            <EmptyDescription className="text-xs">
              可以尝试调整搜索关键词，或取消「仅看高风险」筛选条件。
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                setSearchQuery("")
                setRiskOnly(false)
              }}
            >
              清空筛选
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3">
          {filteredGroups.map((group) => {
            // 筛选态下默认展开所有命中分组，方便用户直接看到结果
            const isExpanded = isFiltering || expandedKeys.has(group.key)
            const isClearing = clearingGroupKey === group.key
            const rawGroup = allGroups.find((g) => g.key === group.key) || group

            return (
              <section
                key={group.key}
                className="overflow-hidden rounded-lg border border-border/60 bg-background/85"
              >
                {/* 项目分组头 */}
                <div className="flex items-start justify-between gap-2 px-3.5 py-2.5">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleGroup(group.key)}
                    className="flex min-w-0 flex-1 items-start gap-2 text-left"
                  >
                    <span className="mt-0.5 shrink-0 text-muted-foreground">
                      {isExpanded ? (
                        <ChevronDownIcon className="size-4" />
                      ) : (
                        <ChevronRightIcon className="size-4" />
                      )}
                    </span>
                    <FolderIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          data-i18n-ignore="true"
                          className="truncate text-xs font-semibold text-foreground"
                        >
                          {group.workspaceName}
                        </span>
                        <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px] font-normal">
                          {`${group.rules.length} 条`}
                        </Badge>
                        {group.highRiskCount > 0 && (
                          <Badge variant="danger" className="h-4.5 px-1.5 text-[11px]">
                            {`${group.highRiskCount} 条高风险`}
                          </Badge>
                        )}
                      </div>
                      {group.workspacePath ? (
                        <div
                          data-i18n-ignore="true"
                          title={group.workspacePath}
                          className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground"
                        >
                          {group.workspacePath}
                        </div>
                      ) : (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          未绑定具体工作区目录
                        </div>
                      )}
                    </div>
                  </button>

                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={isClearing}
                    onClick={() => setPendingClearGroup(rawGroup)}
                    className="shrink-0 text-muted-foreground hover:bg-destructive-soft hover:text-destructive-foreground"
                  >
                    {isClearing && <Spinner className="size-3" />}
                    清空本项目
                  </Button>
                </div>

                {/* 组内规则信息卡片（2 列网格） */}
                {isExpanded && (
                  <div className="border-t border-border/50 bg-muted/20 p-3">
                    <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                      {group.rules.map((rule) => {
                        const { label: permLabel, Icon: PermIcon } = resolvePermissionMeta(
                          rule.requestMethod
                        )
                        const riskVariant = resolveRiskBadgeVariant(rule.riskLevel)
                        const riskLabel = resolveRiskLabel(rule)
                        const preview = (rule.commandPreview || "").trim()
                        const isDeleting = Boolean(deletingIds[rule.id])

                        return (
                          <article
                            key={rule.id}
                            className="flex flex-col justify-between gap-2.5 rounded-lg border border-border/60 bg-background p-3 text-xs shadow-2xs"
                          >
                            {/* 卡片头部：权限类型 + 风险标签 + 单条撤销 */}
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 font-medium text-foreground">
                                  <PermIcon className="size-3.5 shrink-0 text-muted-foreground" />
                                  <span>{permLabel}</span>
                                </span>
                                <Badge variant={riskVariant} className="h-4.5 px-1.5 text-[11px]">
                                  {riskLabel}
                                </Badge>
                              </div>

                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                disabled={isDeleting || isClearing}
                                onClick={() => void handleDeleteSingleRule(rule.id)}
                                className="shrink-0 text-muted-foreground hover:text-destructive"
                                aria-label="删除规则"
                              >
                                {isDeleting ? <Spinner className="size-3" /> : <Trash2Icon />}
                              </Button>
                            </div>

                            {/* 卡片主体：命令/操作示例 */}
                            {preview ? (
                              <code
                                data-i18n-ignore="true"
                                title={preview}
                                className="line-clamp-2 rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed break-all text-foreground/90"
                              >
                                {preview}
                              </code>
                            ) : (
                              <p className="rounded-md bg-muted/35 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                                该项目下该类型操作已设为自动放行
                              </p>
                            )}

                            {/* 卡片底部：授权范围 + 创建时间 */}
                            <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                              <span>本项目同类自动放行</span>
                              <time
                                data-i18n-ignore="true"
                                dateTime={rule.createdAt || undefined}
                                title={formatRuleTimestampFull(rule.createdAt)}
                                className="shrink-0 tabular-nums"
                              >
                                {formatRuleTimestamp(rule.createdAt)}
                              </time>
                            </div>
                          </article>
                        )
                      })}
                    </div>
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}

      {/* 清空本项目规则二次确认弹窗 */}
      <ConfirmAlertDialog
        open={Boolean(pendingClearGroup)}
        onOpenChange={(open) => {
          if (!open && !clearingGroupKey) setPendingClearGroup(null)
        }}
        title="清空项目自动放行规则"
        description={
          pendingClearGroup
            ? `确定清空「${pendingClearGroup.workspaceName}」下的全部 ${pendingClearGroup.rules.length} 条自动放行规则吗？清空后，该项目后续敏感操作将重新请求你的审批。`
            : ""
        }
        confirmLabel="确认清除"
        pending={Boolean(clearingGroupKey)}
        onConfirm={() => void confirmClearProjectRules()}
      />
    </div>
  )
}
