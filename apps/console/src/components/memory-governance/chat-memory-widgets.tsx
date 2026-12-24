import { memoryExcerpt, memoryPage } from "@/lib/chat-memory-display"
import * as React from "react"
import {
  ArrowUpRightIcon,
  BrainCircuitIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderGit2Icon,
  PinIcon,
  PinOffIcon,
  RotateCcwIcon,
  Trash2Icon,
  WrenchIcon,
} from "lucide-react"

import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
} from "@/components/ui/trace"
import {
  MEMORY_SCOPE_LABELS,
  emitMemoryJumpIntent,
  memoryV2Api,
  notifyMemoryBadgeSync,
  type MemoryEntrySummary,
  type MemoryJumpIntent,
  type MemoryRecallTrace,
  type MemoryScope,
  type MemoryTurnCapturedEvent,
} from "@/lib/memory-api"
import { cn } from "@/lib/utils"
import {
  MemoryPinnedBadge,
  MemoryScopeBadge,
  estimateTokenLabel,
} from "./memory-domain-badge"

function MemoryList<T>({ items, children }: {
  items: T[]
  children: (item: T, index: number) => React.ReactNode
}) {
  const [all, setAll] = React.useState(false)
  const { visible, more } = memoryPage(items, all)
  return (
    <div className="divide-y-[0.5px] divide-border/60">
      {visible.map(children)}
      {more > 0 && (
        <Button type="button" variant="ghost" size="xs" aria-expanded={all}
          className="py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          onClick={() => setAll(!all)}>
          {all ? "收起" : `展开其余 ${more} 条`}
        </Button>
      )}
    </div>
  )
}

function MemorySummary({ raw }: { raw?: string }) {
  const text = memoryExcerpt(raw)
  return text ? <p className="line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">{text}</p> : null
}

export function ChatMemoryCaptureCapsule({
  event,
  onJumpToMemory,
}: {
  event: MemoryTurnCapturedEvent
  onJumpToMemory?: (intent: MemoryJumpIntent) => void
}) {
  const [expanded, setExpanded] = React.useState(false)
  const safeCapturedEntries = React.useMemo(
    () => (Array.isArray(event.capturedEntries) ? event.capturedEntries : []),
    [event.capturedEntries],
  )
  const pendingProposals = React.useMemo(
    () => (Array.isArray(event.pendingProposals) ? event.pendingProposals : []),
    [event.pendingProposals],
  )
  const [entries, setEntries] = React.useState(safeCapturedEntries)
  const [forgottenIds, setForgottenIds] = React.useState<Record<string, boolean>>({})
  const [busyId, setBusyId] = React.useState<string | null>(null)

  React.useEffect(() => {
    setEntries(safeCapturedEntries)
  }, [safeCapturedEntries])

  if (entries.length === 0 && pendingProposals.length === 0) return null

  const jump = (intent: MemoryJumpIntent) => {
    emitMemoryJumpIntent(intent)
    onJumpToMemory?.(intent)
  }

  const handleTogglePin = async (item: MemoryTurnCapturedEvent["capturedEntries"][number]) => {
    setBusyId(item.id)
    try {
      const res = await memoryV2Api.pinEntry(item.id, !item.pinned, item.version)
      setEntries((prev) =>
        prev.map((e) =>
          e.id === item.id ? { ...e, pinned: res.entry.pinned, version: res.entry.version } : e,
        ),
      )
      toast.add({
        title: res.entry.pinned ? "已置顶为长期约束" : "已取消置顶",
        type: "success",
      })
    } catch (error) {
      toast.add({
        title: "置顶失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleForget = async (item: MemoryTurnCapturedEvent["capturedEntries"][number]) => {
    setBusyId(item.id)
    try {
      await memoryV2Api.forgetEntry(item.id, {
        version: item.version,
        confirmPinned: item.pinned ? true : undefined,
      })
      setForgottenIds((prev) => ({ ...prev, [item.id]: true }))
      toast.add({
        title: "已撤销本轮沉淀记忆",
        description: `「${item.title}」已移入回收站（30 天内可恢复）。`,
        type: "info",
        timeout: 8000,
        actionProps: {
          children: (
            <span className="inline-flex items-center gap-1">
              <RotateCcwIcon className="size-3" />
              撤销
            </span>
          ),
          onClick: () => {
            void memoryV2Api.restoreEntry(item.id).then((res) => {
              setForgottenIds((prev) => ({ ...prev, [item.id]: false }))
              setEntries((prev) =>
                prev.map((e) => (e.id === item.id ? { ...e, version: res.entry.version } : e)),
              )
            })
          },
        },
      })
    } catch (error) {
      toast.add({
        title: "撤销记忆失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setBusyId(null)
    }
  }

  const singleItem = entries.length === 1 ? entries[0] : null

  return (
    <Collapsible open={expanded} onOpenChange={setExpanded} className="mt-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <CollapsibleTrigger
          render={
            <button
              type="button"
              className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full bg-muted/55 hover:bg-muted px-2.5 text-xs text-foreground/90 transition-colors"
            />
          }
        >
          <BrainCircuitIcon className="size-3.5 text-[var(--memory-domain-bot-fg)] shrink-0" />
          <span className="truncate max-w-[260px] sm:max-w-[360px]">
            {singleItem
              ? `本轮沉淀 1 条：${singleItem.title}`
              : entries.length > 1
                ? `本轮沉淀 ${entries.length} 条记忆`
                : `新增 ${pendingProposals.length} 条待审规范建议`}
          </span>
          {singleItem && <MemoryScopeBadge scope={singleItem.scope} className="h-4 px-1.5" />}
          {pendingProposals.length > 0 && entries.length > 0 && (
            <Badge variant="info" className="h-4 px-1.5 text-[10px]">
              {pendingProposals.length} 待审
            </Badge>
          )}
          {expanded ? (
            <ChevronDownIcon className="size-3 text-muted-foreground shrink-0" />
          ) : (
            <ChevronRightIcon className="size-3 text-muted-foreground shrink-0" />
          )}
        </CollapsibleTrigger>

        {(event.redactedSecretCount ?? 0) > 0 && (
          <span className="text-[11px] text-muted-foreground">
            已自动脱敏 {event.redactedSecretCount ?? 0} 处敏感信息
          </span>
        )}
      </div>

      <CollapsibleContent className="mt-2">
        <div className="border-l-2 border-border/60 pl-3 space-y-2">
          {pendingProposals.map((prop) => (
            <div
              key={prop.id}
              className="rounded-lg bg-info-soft/45 dark:bg-info-soft/25 px-3 py-2 flex items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0">
                <span className="font-medium text-foreground line-clamp-2 [overflow-wrap:anywhere]">{prop.title}</span>
                <span className="text-[11px] text-muted-foreground">高影响变更需在记忆中心确认</span>
              </div>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => jump({ tab: "inbox", proposalId: prop.id })}
              >
                前往审批
              </Button>
            </div>
          ))}
          <MemoryList items={entries}>{(item) => {
            const forgotten = forgottenIds[item.id]
            const busy = busyId === item.id
            return (
              <div
                key={item.id}
                className={cn(
                  "group py-3 space-y-1.5 text-xs",
                  forgotten && "opacity-60",
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className="min-w-[min(100%,10rem)] flex-1 line-clamp-2 text-[13px] font-medium text-foreground [overflow-wrap:anywhere]" title={item.title}>
                      {item.title}
                    </span>

                  {!forgotten && (
                    <div className="flex flex-wrap items-center gap-1 opacity-75 group-hover:opacity-100 focus-within:opacity-100">
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void handleTogglePin(item)}
                      >
                        {item.pinned ? (
                          <PinOffIcon className="size-3" />
                        ) : (
                          <PinIcon className="size-3" />
                        )}
                        {item.pinned ? "取消置顶" : "置顶"}
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => jump({ tab: "entries", entryId: item.id })}
                      >
                        查看/改域
                        <ArrowUpRightIcon className="size-3" />
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-destructive-foreground hover:bg-destructive-soft hover:text-destructive-foreground"
                        disabled={busy}
                        onClick={() => void handleForget(item)}
                      >
                        <Trash2Icon className="size-3" />
                        撤销
                      </Button>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                    <MemoryScopeBadge scope={item.scope} />
                    <MemoryPinnedBadge pinned={item.pinned} />
                    {forgotten && (
                      <Badge variant="secondary" className="text-[10px]">
                        已移入回收站
                      </Badge>
                    )}
                  </div>
                  <MemorySummary raw={item.abstract} />
              </div>
            )
          }}</MemoryList>

        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function ChatRememberDialog({
  open,
  initialRawText,
  channel,
  groupId,
  sessionId,
  messageId,
  botId,
  projectId,
  onOpenChange,
  onRemembered,
}: {
  open: boolean
  initialRawText: string
  channel: "botgroup" | "session"
  groupId?: string
  sessionId?: string
  messageId?: string
  botId?: string
  projectId?: string
  onOpenChange: (open: boolean) => void
  onRemembered?: (entry: MemoryEntrySummary) => void
}) {
  const [title, setTitle] = React.useState("")
  const [rawText, setRawText] = React.useState(initialRawText)
  const resolveDefaultScope = React.useCallback((): MemoryScope => {
    if (channel === "botgroup") return "group"
    return projectId ? "project" : "bot_global"
  }, [channel, projectId])
  const [scope, setScope] = React.useState<MemoryScope>(resolveDefaultScope)
  const [pinned, setPinned] = React.useState(false)
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => {
    if (!open) return
    const firstLine = initialRawText
      .split("\n")
      .map((l) => l.replace(/^#+\s*/, "").trim())
      .find(Boolean)
    setTitle((firstLine || "对话结论记录").slice(0, 60))
    setRawText(initialRawText)
    setScope(resolveDefaultScope())
    setPinned(false)
  }, [initialRawText, open, resolveDefaultScope])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rawText.trim()) return
    setSaving(true)
    try {
      const res = await memoryV2Api.chatRemember({
        channel,
        groupId,
        sessionId,
        messageId,
        botId,
        projectId,
        rawText: rawText.trim(),
        title: title.trim() || undefined,
        scope,
        pinned,
      })
      onOpenChange(false)
      notifyMemoryBadgeSync()
      if (res.conflictId) {
        toast.add({
          title: "检测到相似规则冲突",
          description: "已提交冲突裁决队列，请在记忆中心查看对比。",
          type: "warning",
        })
      } else if (res.entry) {
        const created = res.entry
        onRemembered?.(created)
        toast.add({
          title: `已记住：${created.title}`,
          description:
            res.redactedSecretCount > 0
              ? `已自动脱敏 ${res.redactedSecretCount} 处敏感凭证。`
              : `已写入${MEMORY_SCOPE_LABELS[created.scope]}。`,
          type: "success",
          timeout: 8000,
          actionProps: {
            children: (
              <span className="inline-flex items-center gap-1">
                <RotateCcwIcon className="size-3" />
                撤销
              </span>
            ),
            onClick: () => {
              void memoryV2Api.forgetEntry(created.id, {
                version: created.version,
                confirmPinned: created.pinned || undefined,
              })
            },
          },
        })
      }
    } catch (error) {
      toast.add({
        title: "保存记忆失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent
        showCloseButton={!saving}
        className="tonal-form bg-background flex max-h-[88vh] flex-col gap-0 p-0 sm:max-w-lg"
      >
        <DialogHeader className="shrink-0 border-b border-border/70 px-5 pt-5 pb-3.5 pr-12">
          <DialogTitle>记住此结论</DialogTitle>
          <DialogDescription>
            将对话中的核心共识、踩坑或约束直接固化到长期记忆库。
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <FieldGroup className="gap-3.5">
              <Field>
                <FieldLabel htmlFor="chat-remember-title" className="text-xs text-muted-foreground">
                  标题
                </FieldLabel>
                <Input
                  id="chat-remember-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel className="text-xs text-muted-foreground">保存位置</FieldLabel>
                <Select
                  value={scope}
                  items={MEMORY_SCOPE_LABELS}
                  onValueChange={(val) => {
                    if (val) setScope(val as MemoryScope)
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(MEMORY_SCOPE_LABELS) as MemoryScope[]).map((sc) => {
                      const projectRequiredDisabled =
                        channel === "session" && !projectId && (sc === "project" || sc === "bot_project")
                      return (
                        <SelectItem key={sc} value={sc} disabled={projectRequiredDisabled}>
                          {projectRequiredDisabled
                            ? `${MEMORY_SCOPE_LABELS[sc]}（需先关联项目）`
                            : MEMORY_SCOPE_LABELS[sc]}
                        </SelectItem>
                      )
                    })}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="chat-remember-content" className="text-xs text-muted-foreground">
                  记忆内容
                </FieldLabel>
                <Textarea
                  id="chat-remember-content"
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  rows={5}
                  required
                />
              </Field>
              <Label className="cursor-pointer text-xs font-normal">
                <Switch size="sm" checked={pinned} onCheckedChange={setPinned} />
                <span>设为置顶</span>
              </Label>
            </FieldGroup>
          </div>
          <DialogFooter className="shrink-0 border-t border-border/45 bg-background/95 px-5 py-3">
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" disabled={saving || !rawText.trim()}>
              {saving && <Spinner data-icon="inline-start" />}
              保存记忆
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ChatForgetCandidatesCapsule({
  query,
  channel,
  groupId,
  sessionId,
  botId,
  projectId,
  onDismiss,
}: {
  query: string
  channel: "botgroup" | "session"
  groupId?: string
  sessionId?: string
  botId?: string
  projectId?: string
  onDismiss: () => void
}) {
  const [loading, setLoading] = React.useState(true)
  const [candidates, setCandidates] = React.useState<
    Array<{
      id: string
      version: number
      uri: string
      title: string
      scope: MemoryScope
      pinned: boolean
      abstract: string
      score: number
    }>
  >([])
  const [selectedIds, setSelectedIds] = React.useState<string[]>([])
  const [confirmOpen, setConfirmOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    let active = true
    setLoading(true)
    void memoryV2Api
      .chatForgetCandidates({
        channel,
        groupId,
        sessionId,
        botId,
        projectId,
        query,
        limit: 3,
      })
      .then((res) => {
        if (active) setCandidates(res.candidates)
      })
      .catch((error) => {
        if (active) {
          toast.add({
            title: "检索待遗忘记忆失败",
            description: error instanceof Error ? error.message : String(error),
            type: "error",
          })
          onDismiss()
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [botId, channel, groupId, onDismiss, projectId, query, sessionId])

  const selectedHasPinned = candidates.some(
    (item) => selectedIds.includes(item.id) && item.pinned,
  )

  const executeForget = async () => {
    if (selectedIds.length === 0) return
    setBusy(true)
    try {
      const res = await memoryV2Api.batchForget({
        entryIds: selectedIds,
        confirmPinned: selectedHasPinned,
      })
      setConfirmOpen(false)
      onDismiss()
      notifyMemoryBadgeSync()
      toast.add({
        title: `已遗忘 ${res.succeededIds.length} 条相关记忆`,
        description: "30 天内可在记忆中心回收站恢复。",
        type: "info",
        timeout: 8000,
        actionProps:
          res.succeededIds.length > 0
            ? {
                children: (
                  <span className="inline-flex items-center gap-1">
                    <RotateCcwIcon className="size-3" />
                    撤销
                  </span>
                ),
                onClick: () => {
                  void memoryV2Api.batchRestore(res.succeededIds)
                },
              }
            : undefined,
      })
    } catch (error) {
      toast.add({
        title: "遗忘失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl bg-card p-3 space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">
          选择要遗忘的记忆（关键词：{query}）
        </span>
        <Button size="xs" variant="ghost" onClick={onDismiss}>
          关闭
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-muted-foreground py-2">
          <Spinner />
          <span>正在匹配最相关候选条目…</span>
        </div>
      ) : candidates.length === 0 ? (
        <p className="text-muted-foreground py-1">未找到与「{query}」匹配的生效记忆。</p>
      ) : (
        <>
          <div className="space-y-1.5">
            {candidates.map((item) => {
              const checked = selectedIds.includes(item.id)
              return (
                <Label
                  key={item.id}
                  className={cn(
                    "flex items-start gap-2 rounded-lg p-2 cursor-pointer font-normal transition-colors",
                    checked ? "bg-destructive-soft" : "bg-muted/60",
                  )}
                >
                  <Checkbox
                    className="mt-0.5 shrink-0"
                    checked={checked}
                    onCheckedChange={() =>
                      setSelectedIds((prev) =>
                        prev.includes(item.id)
                          ? prev.filter((id) => id !== item.id)
                          : [...prev, item.id],
                      )
                    }
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-foreground">{item.title}</span>
                      <MemoryScopeBadge scope={item.scope} />
                      <MemoryPinnedBadge pinned={item.pinned} />
                    </div>
                    <p className="text-muted-foreground line-clamp-1">{item.abstract}</p>
                  </div>
                </Label>
              )
            })}
          </div>
          <div className="flex justify-end gap-2">
            <Button size="xs" variant="secondary" onClick={onDismiss}>
              取消
            </Button>
            <Button
              size="xs"
              variant="destructive"
              disabled={busy || selectedIds.length === 0}
              onClick={() => {
                if (selectedHasPinned) {
                  setConfirmOpen(true)
                } else {
                  void executeForget()
                }
              }}
            >
              确认遗忘所选 ({selectedIds.length})
            </Button>
          </div>
        </>
      )}

      <ConfirmAlertDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="包含置顶记忆，确认遗忘？"
        description="所选记忆中包含「已置顶」规则，遗忘后将停止强制注入后续上下文。"
        confirmLabel="确认遗忘"
        pending={busy}
        onConfirm={executeForget}
      />
    </div>
  )
}

function formatMemoryToolLabel(tool: string): string {
  const normalized = tool.trim().toLowerCase()
  if (normalized.endsWith("memory_search")) return "搜索记忆"
  if (normalized.endsWith("memory_read")) return "读取详情"
  if (normalized.endsWith("memory_propose")) return "提交记录"
  if (normalized.endsWith("repo_map")) return "查看结构地图"
  return "记忆查询"
}

function formatToolReadLevel(level?: string): string | null {
  if (level === "abstract") return "摘要"
  if (level === "overview") return "概览"
  if (level === "full") return "全文"
  return null
}

function resolveOmittedReasonLabel(rawKey: string): string {
  if (rawKey === "duplicate" || rawKey === "deduped" || rawKey === "already_injected") {
    return "本会话已提供"
  }
  if (rawKey === "inapplicable" || rawKey === "scope_mismatch" || rawKey === "rule_not_matched") {
    return "当前场景不适用"
  }
  if (rawKey === "budget" || rawKey === "budget_exceeded") {
    return "超出预算"
  }
  if (rawKey === "stale" || rawKey === "superseded") {
    return "已过期或替代"
  }
  return "其他跳过"
}

function buildOmittedReasonItems(
  omittedCounts?: MemoryRecallTrace["omittedCounts"],
): Array<{ label: string; count: number }> {
  if (!omittedCounts || typeof omittedCounts !== "object") return []
  const merged = new Map<string, number>()
  for (const [key, val] of Object.entries(omittedCounts)) {
    if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) continue
    const label = resolveOmittedReasonLabel(key)
    merged.set(label, (merged.get(label) ?? 0) + Math.floor(val))
  }
  return Array.from(merged.entries()).map(([label, count]) => ({ label, count }))
}

export function MemoryRecallTraceBar({
  trace,
  onJumpToMemory,
}: {
  trace: MemoryRecallTrace
  onJumpToMemory?: (intent: MemoryJumpIntent) => void
}) {
  const safeRecalledEntries = React.useMemo(
    () => (Array.isArray(trace.recalledEntries) ? trace.recalledEntries : []),
    [trace.recalledEntries],
  )
  const toolCalls = Array.isArray(trace.toolCalls) ? trace.toolCalls : []
  const [entries, setEntries] = React.useState(safeRecalledEntries)
  const [busyKey, setBusyKey] = React.useState<string | null>(null)
  const [pendingForgetItem, setPendingForgetItem] = React.useState<
    MemoryRecallTrace["recalledEntries"][number] | null
  >(null)

  React.useEffect(() => {
    setEntries(safeRecalledEntries)
  }, [safeRecalledEntries])

  const isV2 = trace.schemaVersion === 2
  const delivery = isV2 ? (trace.delivery ?? "unknown") : undefined
  const omittedItems = React.useMemo(
    () => (isV2 ? buildOmittedReasonItems(trace.omittedCounts) : []),
    [isV2, trace.omittedCounts],
  )
  const omittedTotal = React.useMemo(
    () => omittedItems.reduce((sum, item) => sum + item.count, 0),
    [omittedItems],
  )

  // 仅当自动召回、结构地图、主动读取、候选省略均为空且非失败送达时隐藏该条
  if (
    entries.length === 0 &&
    toolCalls.length === 0 &&
    !trace.repoMapIncluded &&
    omittedTotal === 0 &&
    delivery !== "failed"
  ) {
    return null
  }

  const jump = (intent: MemoryJumpIntent) => {
    emitMemoryJumpIntent(intent)
    onJumpToMemory?.(intent)
  }

  const handleMarkStale = async (item: MemoryRecallTrace["recalledEntries"][number]) => {
    setBusyKey(`stale:${item.uri}`)
    try {
      await memoryV2Api.markStale({
        id: item.id,
        uri: item.uri,
        reason: "用户在对话溯源中反馈该记忆已过期",
      })
      setEntries((prev) =>
        prev.map((e) => (e.uri === item.uri ? { ...e, status: "stale" } : e)),
      )
      notifyMemoryBadgeSync()
      toast.add({ title: `已将「${item.title}」标为代码变更待核验`, type: "warning" })
    } catch (error) {
      toast.add({
        title: "标记过期失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setBusyKey(null)
    }
  }

  const executeForgetFromTrace = async (
    item: MemoryRecallTrace["recalledEntries"][number],
    confirmPinned = false,
  ) => {
    if (!item.id) return
    setBusyKey(`forget:${item.uri}`)
    try {
      const targetVersion =
        typeof item.version === "number" && item.version >= 1
          ? item.version
          : (await memoryV2Api.getEntryContent(item.id, "abstract")).version
      await memoryV2Api.forgetEntry(item.id, {
        version: targetVersion,
        confirmPinned: confirmPinned ? true : undefined,
      })
      setPendingForgetItem(null)
      setEntries((prev) => prev.filter((e) => e.uri !== item.uri))
      notifyMemoryBadgeSync()
      toast.add({
        title: "已遗忘该召回记忆",
        description: `「${item.title}」已移入回收站（30 天内可恢复）。`,
        type: "info",
        timeout: 8000,
        actionProps: {
          children: (
            <span className="inline-flex items-center gap-1">
              <RotateCcwIcon className="size-3" />
              撤销
            </span>
          ),
          onClick: () => {
            if (item.id) void memoryV2Api.restoreEntry(item.id)
          },
        },
      })
    } catch (error) {
      toast.add({
        title: "遗忘失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setBusyKey(null)
    }
  }

  const hasSearchOrProposeTool = toolCalls.some((c) => {
    const t = c.tool.trim().toLowerCase()
    return t.endsWith("memory_search") || t.endsWith("memory_propose")
  })
  const isZeroAttachedOnlySkipped =
    isV2 &&
    delivery === "accepted" &&
    entries.length === 0 &&
    toolCalls.length === 0 &&
    !trace.repoMapIncluded &&
    omittedTotal > 0

  let primarySummaryText: string
  if (isV2) {
    if (delivery === "failed") {
      primarySummaryText =
        entries.length > 0 ? `未送达 · 准备了 ${entries.length} 条记忆` : "本轮记忆未送达"
    } else if (delivery === "unknown") {
      primarySummaryText =
        entries.length > 0 ? `待确认 ${entries.length} 条记忆` : "记忆状态未知"
    } else if (entries.length > 0) {
      primarySummaryText = `已附加 ${entries.length} 条记忆`
    } else if (toolCalls.length > 0) {
      primarySummaryText = hasSearchOrProposeTool
        ? `记忆查询 ${toolCalls.length} 次`
        : `主动读取 ${toolCalls.length} 次`
    } else if (trace.repoMapIncluded) {
      primarySummaryText = "已附加项目结构地图"
    } else {
      primarySummaryText = `未附加记忆 · 跳过 ${omittedTotal} 条候选`
    }
  } else {
    if (entries.length > 0) {
      primarySummaryText = `历史候选 ${entries.length} 条`
    } else if (toolCalls.length > 0) {
      primarySummaryText = `调用记忆工具 ${toolCalls.length} 次`
    } else {
      primarySummaryText = "含项目结构地图"
    }
  }

  const iconClass =
    delivery === "failed"
      ? "text-warning-foreground"
      : delivery === "unknown"
        ? "text-muted-foreground"
        : isZeroAttachedOnlySkipped
          ? "text-muted-foreground/80"
          : "text-[var(--memory-domain-project-fg)]"

  const candidateTotal = Math.max(trace.candidateCount ?? 0, entries.length + omittedTotal)
  const pendingForgetBusy = Boolean(
    pendingForgetItem && busyKey === `forget:${pendingForgetItem.uri}`,
  )

  return (
    <>
      <TraceCollapsible className="mt-1">
        <TraceCollapsibleTrigger className="py-1 text-xs text-muted-foreground hover:text-foreground">
          <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs tabular-nums">
            <BrainCircuitIcon className={cn("size-3.5 shrink-0", iconClass)} />
            <span>{primarySummaryText}</span>
            {delivery === "unknown" && (
              <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal rounded-[5px]">
                状态未知
              </Badge>
            )}
            {delivery === "failed" && (
              <Badge variant="warning" className="h-4 px-1.5 text-[10px] font-medium rounded-[5px]">
                未送达
              </Badge>
            )}
            {isV2 && entries.length > 0 && omittedTotal > 0 && (
              <span className="text-[11px] text-muted-foreground tabular-nums">
                · 省略 {omittedTotal} 条
              </span>
            )}
            {entries.length > 0 && toolCalls.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11px] tabular-nums">
                <WrenchIcon className="size-3" />
                {isV2 ? `主动读取 ${toolCalls.length} 次` : `主动调用 ${toolCalls.length} 次`}
              </span>
            )}
            {trace.repoMapIncluded && (entries.length > 0 || toolCalls.length > 0) && (
              <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11px]">
                <FolderGit2Icon className="size-3" />
                {isV2 ? "结构地图" : "项目结构地图"}
              </span>
            )}
            {(trace.latencyMs > 0 || trace.estimatedTokens > 0) && (
              <span className="text-[11px] tabular-nums">
                · {trace.latencyMs}ms · {estimateTokenLabel(trace.estimatedTokens)}
              </span>
            )}
            {trace.mode === "fallback" && (
              <Badge variant="warning" className="h-4 px-1.5 text-[10px] rounded-[5px]">
                关键词降级
              </Badge>
            )}
          </span>
        </TraceCollapsibleTrigger>

        <TraceCollapsibleContent>
          <div className="space-y-2 border-l-2 border-border/60 pl-3 pt-1 pb-1.5">
            {isV2 && delivery === "failed" && (
              <div className="rounded-lg bg-warning-soft px-2.5 py-1.5 text-[11px] text-warning-foreground">
                本轮请求未送达模型，以下内容未计入曝光。
              </div>
            )}
            {isV2 && delivery === "unknown" && (
              <div className="rounded-lg bg-muted/45 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                未能确认本轮送达状态，以下仅表示待发送内容。
              </div>
            )}
            {!isV2 && (
              <div className="rounded-lg bg-muted/45 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                早期记录仅含候选列表，未记录实际附加。
              </div>
            )}

            {(entries.length > 0 || trace.repoMapIncluded) && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                  <span>{isV2 ? `实际附加（${entries.length}）` : `候选记忆（${entries.length}）`}</span>
                  {trace.repoMapIncluded && (
                    <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal rounded-[5px]">
                      结构地图
                    </Badge>
                  )}
                </div>
                <MemoryList items={entries}>{(item) => {
                  const busy = busyKey === `stale:${item.uri}` || busyKey === `forget:${item.uri}`
                  return (
                    <div
                      key={item.uri}
                      className="group py-3 text-xs space-y-1.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className="min-w-[min(100%,10rem)] flex-1 line-clamp-2 text-[13px] font-medium text-foreground [overflow-wrap:anywhere]" title={item.title}>
                      {item.title}
                    </span>

                        <div className="flex flex-wrap items-center gap-1 opacity-75 group-hover:opacity-100 focus-within:opacity-100">
                          {item.status !== "stale" && (
                            <Button
                              size="xs"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void handleMarkStale(item)}
                            >
                              标为过期
                            </Button>
                          )}
                          {item.id && (
                            <>
                              <Button
                                size="xs"
                                variant="ghost"
                                className="text-destructive-foreground hover:bg-destructive-soft hover:text-destructive-foreground"
                                disabled={busy}
                                onClick={() => {
                                  if (item.pinned) {
                                    setPendingForgetItem(item)
                                  } else {
                                    void executeForgetFromTrace(item, false)
                                  }
                                }}
                              >
                                遗忘
                              </Button>
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => jump({ tab: "entries", entryId: item.id })}
                              >
                                查看
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                    <MemoryScopeBadge scope={item.scope} />
                          <MemoryPinnedBadge pinned={item.pinned} />
                          {item.representation === "pointer" && (
                            <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal rounded-[5px]">
                              仅指针
                            </Badge>
                          )}
                          {item.status === "stale" && (
                            <Badge variant="warning" className="h-4 px-1.5 text-[10px] rounded-[5px]">
                              可能已过期
                            </Badge>
                          )}
                        </div>
                  <MemorySummary raw={item.abstract} />
                    </div>
                  )
                }}</MemoryList>
              </div>
            )}

            {isV2 && omittedTotal > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-muted-foreground">候选与省略</div>
                <div className="py-2 text-[11px] text-muted-foreground flex flex-wrap items-center gap-1.5 tabular-nums">
                  <span>
                    候选 {candidateTotal} 条，省略 {omittedTotal} 条
                  </span>
                  {omittedItems.map((item) => (
                    <Badge
                      key={item.label}
                      variant="secondary"
                      className="h-5 px-1.5 text-[10px] font-normal rounded-[5px] tabular-nums"
                    >
                      {item.label} ×{item.count}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {toolCalls.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-muted-foreground tabular-nums">
                  主动读取（{toolCalls.length}）
                </div>
                <MemoryList items={toolCalls}>{(call, idx) => {
                  const target = call.query || call.title || call.uri || call.summary || ""
                  const hitCount = call.hitCount ?? call.count
                  const latencyMs = call.latencyMs ?? call.durationMs
                  const levelLabel = formatToolReadLevel(call.level)
                  const forbidden = call.status === "forbidden"
                  const failed = !forbidden && (call.status === "error" || call.ok === false)
                  return (
                    <div
                      key={`${call.tool}-${call.at ?? idx}`}
                      className="py-1.5 text-xs flex flex-wrap items-center gap-1.5 tabular-nums"
                    >
                      <WrenchIcon className="size-3 text-muted-foreground shrink-0" />
                      <Badge variant="secondary" className="text-[10px] h-4 px-1.5 rounded-[5px]">
                        {formatMemoryToolLabel(call.tool)}
                      </Badge>
                      {levelLabel && (
                        <Badge variant="outline" className="h-4 px-1.5 text-[10px] font-normal rounded-[5px]">
                          {levelLabel}
                        </Badge>
                      )}
                      {target && (
                        <span
                          className="min-w-0 max-w-full sm:max-w-[260px] truncate text-foreground/90"
                          title={target}
                        >
                          {target}
                        </span>
                      )}
                      {typeof hitCount === "number" && (
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {`命中 ${hitCount} 条`}
                        </span>
                      )}
                      {typeof latencyMs === "number" && latencyMs > 0 && (
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {latencyMs}ms
                        </span>
                      )}
                      {forbidden && (
                        <Badge variant="warning" className="text-[10px] h-4 px-1.5 rounded-[5px]">
                          无权限
                        </Badge>
                      )}
                      {failed && (
                        <Badge variant="warning" className="text-[10px] h-4 px-1.5 rounded-[5px]">
                          调用失败
                        </Badge>
                      )}
                    </div>
                  )
                }}</MemoryList>
              </div>
            )}
          </div>
        </TraceCollapsibleContent>
      </TraceCollapsible>

      <ConfirmAlertDialog
        open={Boolean(pendingForgetItem)}
        onOpenChange={(next) => {
          if (!next && !pendingForgetBusy) setPendingForgetItem(null)
        }}
        title="确认遗忘置顶记忆？"
        description="遗忘后将停止强制附加到后续对话，30 天内可在回收站恢复。"
        confirmLabel="确认遗忘"
        pending={pendingForgetBusy}
        onConfirm={() => {
          if (pendingForgetItem) {
            return executeForgetFromTrace(pendingForgetItem, true)
          }
        }}
      />
    </>
  )
}
