import { copyTextToClipboard } from "@/lib/clipboard-files"
import * as React from "react"
import {
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  RotateCcwIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react"

import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import { Separator } from "@/components/ui/separator"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  CONSTITUTION_TYPE_LABELS,
  MEMORY_RULE_PLATFORM_LABELS,
  MEMORY_RULE_TASK_TYPE_LABELS,
  MEMORY_SCOPE_LABELS,
  formatMemoryExposureAdoption,
  memoryV2Api,
  type ConstitutionTargetType,
  type MemoryEntryContentResponse,
  type MemoryEntrySummary,
  type MemoryGovernanceStatusResponse,
  type MemoryRuleApplicability,
  type MemoryRulePlatform,
  type MemoryRuleTaskType,
  type MemoryScope,
} from "@/lib/memory-api"
import { GatewayApiError } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"
import {
  MemoryApplicabilityBadge,
  MemoryKindBadge,
  MemoryPinnedBadge,
  MemoryScopeBadge,
  MemoryStatusBadge,
  estimateTokenLabel,
  formatMemoryRelativeTime,
} from "./memory-domain-badge"

export function MemoryEntryDrawer({
  entry,
  native = false,
  readOnly = false,
  open,
  facets,
  onOpenChange,
  onEntryUpdated,
  onEntryForgotten,
  onJumpToInbox,
}: {
  entry: MemoryEntrySummary | null
  native?: boolean
  readOnly?: boolean
  open: boolean
  facets?: MemoryGovernanceStatusResponse["facets"]
  onOpenChange: (open: boolean) => void
  onEntryUpdated: (entry: MemoryEntrySummary) => void
  onEntryForgotten: (entryId: string) => void
  onJumpToInbox: (proposalId?: string) => void
}) {
  const [activeLayer, setActiveLayer] = React.useState<"abstract" | "overview" | "full">("overview")
  const [overviewRes, setOverviewRes] = React.useState<MemoryEntryContentResponse | null>(null)
  const [overviewError, setOverviewError] = React.useState<string | null>(null)
  const [fullRes, setFullRes] = React.useState<MemoryEntryContentResponse | null>(null)
  const [loadingOverview, setLoadingOverview] = React.useState(false)
  const [loadingFull, setLoadingFull] = React.useState(false)
  const overviewAbortRef = React.useRef<AbortController | null>(null)

  const [editing, setEditing] = React.useState(false)
  const [editTitle, setEditTitle] = React.useState("")
  const [editContent, setEditContent] = React.useState("")
  const [editPathsText, setEditPathsText] = React.useState("")
  const [editScope, setEditScope] = React.useState<MemoryScope>("project")
  const [editProjectId, setEditProjectId] = React.useState<string>("")
  const [editGroupId, setEditGroupId] = React.useState<string>("")
  const [editBotId, setEditBotId] = React.useState<string>("")
  const [refreshBaselineOnSave, setRefreshBaselineOnSave] = React.useState(false)
  const [versionConflictMsg, setVersionConflictMsg] = React.useState<string | null>(null)
  const [versionConflictLatest, setVersionConflictLatest] = React.useState<MemoryEntrySummary | null>(null)
  const [editingApplicability, setEditingApplicability] = React.useState(false)
  const [appMode, setAppMode] = React.useState<"none" | "always" | "conditional">("none")
  const [appTaskTypes, setAppTaskTypes] = React.useState<MemoryRuleTaskType[]>([])
  const [appPlatforms, setAppPlatforms] = React.useState<MemoryRulePlatform[]>([])
  const [appPathPrefixesText, setAppPathPrefixesText] = React.useState("")
  const [appKeywordsText, setAppKeywordsText] = React.useState("")
  const [confirmDiscardOpen, setConfirmDiscardOpen] = React.useState(false)
  const [editSnapshot, setEditSnapshot] = React.useState<{
    title: string
    content: string
    scope: MemoryScope
    projectId: string
    groupId: string
    botId: string
    pathsText: string
  } | null>(null)

  const [promoteOpen, setPromoteOpen] = React.useState(false)
  const [promoteType, setPromoteType] = React.useState<ConstitutionTargetType>("project_constitution")
  const [promoteRationale, setPromoteRationale] = React.useState("")

  const [confirmPinnedForgetOpen, setConfirmPinnedForgetOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [copiedUri, setCopiedUri] = React.useState(false)

  const projectItems = React.useMemo(
    () => Object.fromEntries((facets?.projects ?? []).map((p) => [p.projectId, p.name])),
    [facets?.projects],
  )
  const groupItems = React.useMemo(
    () => Object.fromEntries((facets?.groups ?? []).map((g) => [g.groupId, g.name])),
    [facets?.groups],
  )
  const botItems = React.useMemo(
    () => Object.fromEntries((facets?.bots ?? []).map((b) => [b.botId, b.name])),
    [facets?.bots],
  )

  const loadOverview = React.useCallback(async (targetId: string) => {
    overviewAbortRef.current?.abort()
    const controller = new AbortController()
    overviewAbortRef.current = controller
    setLoadingOverview(true)
    setOverviewError(null)
    try {
      const res = await memoryV2Api.getEntryContent(targetId, "overview", controller.signal)
      if (!controller.signal.aborted) {
        setOverviewRes(res)
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setOverviewError(error instanceof Error ? error.message : String(error))
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoadingOverview(false)
      }
    }
  }, [])

  // 切换条目时重置抽屉状态并加载 概览
  React.useEffect(() => {
    if (!open || !entry) return
    setActiveLayer("overview")
    setOverviewRes(null)
    setOverviewError(null)
    setFullRes(null)
    setEditing(false)
    setEditingApplicability(false)
    setPromoteOpen(false)
    setVersionConflictMsg(null)
    setVersionConflictLatest(null)
    setAppMode(entry.applicability?.mode ?? "none")
    setAppTaskTypes(entry.applicability?.taskTypes ?? [])
    setAppPlatforms(entry.applicability?.platforms ?? [])
    setAppPathPrefixesText((entry.applicability?.pathPrefixes ?? []).join(", "))
    setAppKeywordsText((entry.applicability?.keywords ?? []).join(", "))
    setEditTitle(entry.title)
    setEditScope(entry.scope)
    setEditProjectId(entry.projectId ?? facets?.projects[0]?.projectId ?? "")
    setEditGroupId(entry.groupId ?? facets?.groups[0]?.groupId ?? "")
    setEditBotId(entry.botId ?? facets?.bots[0]?.botId ?? "")
    setEditPathsText((entry.relatedPaths ?? []).join("\n"))
    setRefreshBaselineOnSave(entry.status === "stale")

    void loadOverview(entry.id)
    return () => {
      overviewAbortRef.current?.abort()
    }
  }, [entry, facets, loadOverview, open])

  // 仅当用户切换到 全文标签页或点击编辑时按需加载 全文
  const ensureFullLoaded = React.useCallback(async (): Promise<string> => {
    if (!entry) return ""
    if (fullRes) return fullRes.content
    setLoadingFull(true)
    try {
      const res = await memoryV2Api.getEntryContent(entry.id, "full")
      setFullRes(res)
      return res.content
    } catch (error) {
      toast.add({
        title: "加载全文失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
      return overviewRes?.content ?? entry.abstract
    } finally {
      setLoadingFull(false)
    }
  }, [entry, fullRes, overviewRes])

  React.useEffect(() => {
    if (open && entry && activeLayer === "full" && !fullRes && !loadingFull) {
      void ensureFullLoaded()
    }
  }, [activeLayer, ensureFullLoaded, entry, fullRes, loadingFull, open])

  // 必须放在条件 return null 之前，确保 entry 从 null 变为非空时 Hooks 调用序严格一致
  const editDirty = React.useMemo(() => {
    if (!editing || !editSnapshot) return false
    return (
      editTitle !== editSnapshot.title ||
      editContent !== editSnapshot.content ||
      editScope !== editSnapshot.scope ||
      editProjectId !== editSnapshot.projectId ||
      editGroupId !== editSnapshot.groupId ||
      editBotId !== editSnapshot.botId ||
      editPathsText !== editSnapshot.pathsText ||
      refreshBaselineOnSave
    )
  }, [
    editBotId,
    editContent,
    editGroupId,
    editPathsText,
    editProjectId,
    editScope,
    editSnapshot,
    editTitle,
    editing,
    refreshBaselineOnSave,
  ])

  if (!entry) return null

  const relatedPaths = entry.relatedPaths ?? []

  const handleCopyUri = async () => {
    try {
      await copyTextToClipboard(entry.uri)
      setCopiedUri(true)
      setTimeout(() => setCopiedUri(false), 1800)
    } catch {
      toast.add({ title: "复制路径失败", type: "error" })
    }
  }

  const handleVersionConflict = (error: unknown, fallbackTitle: string) => {
    if (error instanceof GatewayApiError && error.status === 409) {
      const latest = error.details?.latestEntry as MemoryEntrySummary | undefined
      setVersionConflictMsg("该记忆刚刚在别处被修改，请先同步最新版本后再操作。")
      setVersionConflictLatest(latest ?? null)
      return true
    }
    const msg = error instanceof Error ? error.message : String(error)
    if (msg.includes("version") || msg.includes("409")) {
      setVersionConflictMsg("该记忆刚刚在别处被修改，请先关闭后重新打开以获取最新版本。")
      setVersionConflictLatest(null)
      return true
    }
    toast.add({
      title: fallbackTitle,
      description: msg,
      type: "error",
    })
    return false
  }

  const handleTogglePin = async () => {
    setBusy(true)
    setVersionConflictMsg(null)
    try {
      const res = await memoryV2Api.pinEntry(entry.id, !entry.pinned, entry.version)
      onEntryUpdated(res.entry)
      toast.add({
        title: res.entry.pinned ? "已设为置顶" : "已取消置顶",
        type: "success",
      })
    } catch (error) {
      handleVersionConflict(error, "更新置顶状态失败")
    } finally {
      setBusy(false)
    }
  }

  const handleSaveApplicability = async () => {
    setBusy(true)
    setVersionConflictMsg(null)
    try {
      const splitTokens = (raw: string) =>
        raw
          .split(/[\n,，]/)
          .map((s) => s.trim())
          .filter(Boolean)
      const nextApplicability: MemoryRuleApplicability | null =
        appMode === "none"
          ? null
          : appMode === "always"
            ? { mode: "always" }
            : {
                mode: "conditional",
                ...(appTaskTypes.length > 0 ? { taskTypes: appTaskTypes } : {}),
                ...(appPlatforms.length > 0 ? { platforms: appPlatforms } : {}),
                ...(splitTokens(appPathPrefixesText).length > 0
                  ? { pathPrefixes: splitTokens(appPathPrefixesText) }
                  : {}),
                ...(splitTokens(appKeywordsText).length > 0
                  ? { keywords: splitTokens(appKeywordsText) }
                  : {}),
                ...(entry.applicability?.antiExamples?.length
                  ? { antiExamples: entry.applicability.antiExamples }
                  : {}),
              }
      const res = await memoryV2Api.updateApplicability(entry.id, {
        applicability: nextApplicability,
        version: entry.version,
      })
      setEditingApplicability(false)
      onEntryUpdated(res.entry)
      toast.add({
        title: "触发规则分类已更新",
        type: "success",
      })
    } catch (error) {
      handleVersionConflict(error, "更新触发分类失败")
    } finally {
      setBusy(false)
    }
  }

  const startEditing = async () => {
    const content = await ensureFullLoaded()
    const nextProjectId = entry.projectId ?? facets?.projects[0]?.projectId ?? ""
    const nextGroupId = entry.groupId ?? facets?.groups[0]?.groupId ?? ""
    const nextBotId = entry.botId ?? facets?.bots[0]?.botId ?? ""
    const nextPathsText = relatedPaths.join("\n")
    setEditTitle(entry.title)
    setEditContent(content)
    setEditScope(entry.scope)
    setEditProjectId(nextProjectId)
    setEditGroupId(nextGroupId)
    setEditBotId(nextBotId)
    setEditPathsText(nextPathsText)
    setRefreshBaselineOnSave(false)
    setEditSnapshot({
      title: entry.title,
      content,
      scope: entry.scope,
      projectId: nextProjectId,
      groupId: nextGroupId,
      botId: nextBotId,
      pathsText: nextPathsText,
    })
    setVersionConflictMsg(null)
    setEditing(true)
  }

  const requestSheetOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      onOpenChange(true)
      return
    }
    if (busy) return
    if (editing && editDirty) {
      setConfirmDiscardOpen(true)
      return
    }
    onOpenChange(false)
  }

  const handleSaveEdit = async () => {
    setBusy(true)
    setVersionConflictMsg(null)
    try {
      const parsedPaths = editPathsText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean)
      const scopeChanged = editScope !== entry.scope
      const res = await memoryV2Api.patchEntry(entry.id, {
        version: entry.version,
        title: editTitle.trim(),
        content: editContent,
        relatedPaths: parsedPaths,
        refreshBaseline: entry.status === "stale" ? refreshBaselineOnSave : undefined,
        targetScope: scopeChanged ? editScope : undefined,
        targetProjectId:
          editScope === "project" || editScope === "bot_project" ? editProjectId || undefined : undefined,
        targetGroupId: editScope === "group" ? editGroupId || undefined : undefined,
        targetBotId:
          editScope === "bot_project" || editScope === "bot_global" ? editBotId || undefined : undefined,
        confirmPinned: entry.pinned ? true : undefined,
      })
      setEditing(false)
      setOverviewRes(null)
      setFullRes(null)
      onEntryUpdated(res.entry)
      toast.add({
        title: res.migratedFromUri ? "已保存并迁移所属域" : "记忆已保存更新",
        description:
          res.redactedSecretCount > 0
            ? `已自动脱敏 ${res.redactedSecretCount} 处疑似敏感字段。`
            : undefined,
        type: "success",
      })
    } catch (error) {
      handleVersionConflict(error, "保存失败")
    } finally {
      setBusy(false)
    }
  }

  const executeForget = async (confirmPinned = false) => {
    setBusy(true)
    try {
      await memoryV2Api.forgetEntry(entry.id, {
        version: entry.version,
        confirmPinned,
      })
      setConfirmPinnedForgetOpen(false)
      onOpenChange(false)
      onEntryForgotten(entry.id)
      toast.add({
        title: "已遗忘该记忆",
        description: native ? undefined : "已移入回收站（保留 30 天）。",
        type: "info",
        timeout: 8000,
        actionProps: native ? undefined : {
          children: (
            <span className="inline-flex items-center gap-1">
              <RotateCcwIcon className="size-3" />
              撤销
            </span>
          ),
          onClick: () => {
            void memoryV2Api.restoreEntry(entry.id).then((res) => {
              onEntryUpdated(res.entry)
            })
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
      setBusy(false)
    }
  }

  const handleSubmitPromotion = async () => {
    setBusy(true)
    try {
      const fullContent = await ensureFullLoaded()
      const res = await memoryV2Api.createProposal({
        targetType: promoteType,
        title: entry.title,
        content: fullContent,
        sourceEntryId: entry.id,
        scopeContext: {
          projectId: entry.projectId,
          groupId: entry.groupId,
          botId: entry.botId,
        },
        rationale: promoteRationale.trim() || "用户在记忆中心发起长期规范晋升申请",
      })
      setPromoteOpen(false)
      setPromoteRationale("")
      toast.add({
        title: "已提交至待审晋升",
        description: `提案「${res.proposal.title}」已生成，审批后生效。`,
        type: "success",
        actionProps: {
          children: "前往审批",
          onClick: () => {
            onOpenChange(false)
            onJumpToInbox(res.proposal.id)
          },
        },
      })
    } catch (error) {
      toast.add({
        title: "提交晋升失败",
        description: error instanceof Error ? error.message : String(error),
        type: "error",
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Sheet open={open} onOpenChange={requestSheetOpenChange}>
        <SheetContent
          side="right"
          showCloseButton={!busy}
          className="tonal-form bg-background flex w-full flex-col gap-0 p-0 sm:max-w-[520px]"
        >
          <SheetHeader className="shrink-0 space-y-2 border-b border-border/70 px-5 pt-5 pb-3.5 pr-12">
            <div className="flex flex-wrap items-center gap-1.5">
              <MemoryScopeBadge scope={entry.scope} />
              <MemoryKindBadge kind={entry.kind} />
              <MemoryStatusBadge status={entry.status} />
              <MemoryPinnedBadge pinned={entry.pinned} />
              <MemoryApplicabilityBadge
                applicability={entry.applicability}
                pinned={entry.pinned}
                showUnclassified
              />
            </div>
            <SheetTitle className="text-base leading-snug">{entry.title}</SheetTitle>
            <SheetDescription className="flex flex-wrap items-center gap-2 text-xs">
              <span>版本 v{entry.version}</span>
              <span>·</span>
              <span className="tabular-nums">
                {formatMemoryExposureAdoption(entry.hitCount, entry.readCount)}
              </span>
              {entry.lastReadAt && (
                <>
                  <span>·</span>
                  <span>最近采纳 {formatMemoryRelativeTime(entry.lastReadAt)}</span>
                </>
              )}
              <span>·</span>
              <span>更新于 {formatMemoryRelativeTime(entry.updatedAt)}</span>
            </SheetDescription>
          </SheetHeader>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {versionConflictMsg && !editing && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning-foreground">
                <span>{versionConflictMsg}</span>
                {versionConflictLatest && (
                  <Button
                    size="xs"
                    variant="secondary"
                    className="border-warning-border bg-card text-foreground"
                    onClick={() => {
                      onEntryUpdated(versionConflictLatest)
                      setVersionConflictMsg(null)
                      setVersionConflictLatest(null)
                    }}
                  >
                    同步最新版本
                  </Button>
                )}
              </div>
            )}
            {editing ? (
              <FieldGroup className="gap-3.5">
                {entry.pinned && (
                  <div className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning-foreground">
                    该条目已置顶，保存后将立即应用于后续对话上下文。
                  </div>
                )}
                {versionConflictMsg && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-destructive-soft px-3 py-2 text-xs text-destructive-foreground">
                    <span>{versionConflictMsg}</span>
                    {versionConflictLatest && (
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          onEntryUpdated(versionConflictLatest)
                          setEditing(false)
                          setVersionConflictMsg(null)
                          setVersionConflictLatest(null)
                        }}
                      >
                        同步最新版本
                      </Button>
                    )}
                  </div>
                )}
                <Field>
                  <FieldLabel htmlFor="mem-edit-title" className="text-xs text-muted-foreground">
                    标题
                  </FieldLabel>
                  <Input
                    id="mem-edit-title"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                  />
                </Field>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <Field>
                    <FieldLabel className="text-xs text-muted-foreground">归属作用域</FieldLabel>
                    <Select
                      value={editScope}
                      items={MEMORY_SCOPE_LABELS}
                      onValueChange={(val) => {
                        if (val) setEditScope(val as MemoryScope)
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.keys(MEMORY_SCOPE_LABELS) as MemoryScope[]).map((sc) => (
                          <SelectItem key={sc} value={sc}>
                            {MEMORY_SCOPE_LABELS[sc]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>

                  {(editScope === "project" || editScope === "bot_project") &&
                    (facets?.projects.length ?? 0) > 0 && (
                      <Field>
                        <FieldLabel className="text-xs text-muted-foreground">所属项目</FieldLabel>
                        <Select
                          value={editProjectId}
                          items={projectItems}
                          onValueChange={(val) => {
                            if (val) setEditProjectId(val)
                          }}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="选择项目" />
                          </SelectTrigger>
                          <SelectContent>
                            {facets?.projects.map((p) => (
                              <SelectItem key={p.projectId} value={p.projectId}>
                                {p.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    )}

                  {editScope === "group" && (facets?.groups.length ?? 0) > 0 && (
                    <Field>
                      <FieldLabel className="text-xs text-muted-foreground">所属协作群</FieldLabel>
                      <Select
                        value={editGroupId}
                        items={groupItems}
                        onValueChange={(val) => {
                          if (val) setEditGroupId(val)
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="选择协作群" />
                        </SelectTrigger>
                        <SelectContent>
                          {facets?.groups.map((g) => (
                            <SelectItem key={g.groupId} value={g.groupId}>
                              {g.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  )}

                  {(editScope === "bot_project" || editScope === "bot_global") &&
                    (facets?.bots.length ?? 0) > 0 && (
                      <Field>
                        <FieldLabel className="text-xs text-muted-foreground">所属智能体</FieldLabel>
                        <Select
                          value={editBotId}
                          items={botItems}
                          onValueChange={(val) => {
                            if (val) setEditBotId(val)
                          }}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="选择智能体" />
                          </SelectTrigger>
                          <SelectContent>
                            {facets?.bots.map((b) => (
                              <SelectItem key={b.botId} value={b.botId}>
                                {b.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    )}
                </div>

                <Field>
                  <FieldLabel htmlFor="mem-edit-content" className="text-xs text-muted-foreground">
                    正文内容
                  </FieldLabel>
                  <Textarea
                    id="mem-edit-content"
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    rows={10}
                    className="font-mono text-xs leading-relaxed"
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="mem-edit-paths" className="text-xs text-muted-foreground">
                    关联代码路径（每行一条）
                  </FieldLabel>
                  <Textarea
                    id="mem-edit-paths"
                    value={editPathsText}
                    onChange={(e) => setEditPathsText(e.target.value)}
                    rows={3}
                    className="font-mono text-xs"
                    placeholder="services/gateway/src/..."
                  />
                </Field>

                {entry.status === "stale" && (
                  <Label className="cursor-pointer text-xs font-normal">
                    <Checkbox
                      checked={refreshBaselineOnSave}
                      onCheckedChange={setRefreshBaselineOnSave}
                    />
                    <span>保存后同步刷新代码基线（清除「代码已变更」状态）</span>
                  </Label>
                )}
              </FieldGroup>
            ) : (
              <>
                <Tabs
                  value={activeLayer}
                  onValueChange={(val) => {
                    if (val === "abstract" || val === "overview" || val === "full") {
                      setActiveLayer(val)
                    }
                  }}
                >
                  <TabsList className="w-full">
                    <TabsTrigger value="abstract">摘要</TabsTrigger>
                    <TabsTrigger value="overview">概览</TabsTrigger>
                    <TabsTrigger value="full">全文</TabsTrigger>
                  </TabsList>

                  <TabsContent value="abstract" className="pt-3 space-y-3">
                    <div className="rounded-lg tonal-surface p-3.5 text-sm leading-relaxed text-foreground">
                      {entry.abstract}
                    </div>
                  </TabsContent>

                  <TabsContent value="overview" className="pt-3 space-y-2.5">
                    {loadingOverview ? (
                      <div className="space-y-2">
                        <Skeleton className="h-4 w-3/4" />
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-4 w-5/6" />
                      </div>
                    ) : (
                      <>
                        {overviewError && (
                          <div className="flex items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning-foreground">
                            <span className="truncate">
                              <span>概览加载失败，已显示摘要。</span>
                            </span>
                            <Button
                              size="xs"
                              variant="secondary"
                              onClick={() => void loadOverview(entry.id)}
                              className="shrink-0"
                            >
                              重试
                            </Button>
                          </div>
                        )}
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>{estimateTokenLabel(overviewRes?.estimatedTokens)}</span>
                          <span>
                            {overviewError
                              ? "摘要"
                              : overviewRes?.source === "openviking"
                                ? "引擎实时读取"
                                : "本地摘要缓存"}
                          </span>
                        </div>
                        <div className="rounded-lg tonal-surface p-3.5 text-xs leading-relaxed whitespace-pre-wrap break-words font-sans">
                          {overviewRes?.content || entry.abstract || "暂无摘要内容"}
                        </div>
                      </>
                    )}
                  </TabsContent>

                  <TabsContent value="full" className="pt-3 space-y-2.5">
                    {loadingFull ? (
                      <div className="space-y-2">
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-4 w-11/12" />
                        <Skeleton className="h-4 w-4/5" />
                        <Skeleton className="h-4 w-2/3" />
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>{estimateTokenLabel(fullRes?.estimatedTokens)}</span>
                          {fullRes?.truncated && (
                            <Badge variant="warning" className="text-[11px]">
                              内容较长，仅展示前 32 KiB 预览
                            </Badge>
                          )}
                        </div>
                        <pre className="rounded-lg tonal-surface p-3.5 text-xs leading-relaxed whitespace-pre-wrap break-words font-mono max-h-96 overflow-auto">
                          {fullRes?.content || overviewRes?.content || entry.abstract}
                        </pre>
                      </>
                    )}
                  </TabsContent>
                </Tabs>

                <Separator />

                {/* 溯源信息与路径 */}
                <div className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground shrink-0">记忆路径</span>
                    <div className="flex items-center gap-1 min-w-0">
                      <code className="truncate font-mono text-[11px] bg-muted px-1.5 py-0.5 rounded max-w-[280px]">
                        {entry.uri}
                      </code>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label="复制记忆路径"
                        onClick={() => void handleCopyUri()}
                      >
                        {copiedUri ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
                      </Button>
                    </div>
                  </div>

                  {relatedPaths.length > 0 && (
                    <div className="space-y-1">
                      <span className="text-muted-foreground">关联代码路径</span>
                      <div className="flex flex-wrap gap-1.5">
                        {relatedPaths.map((p) => (
                          <code key={p} className="bg-muted px-1.5 py-0.5 rounded font-mono text-[11px]">
                            {p}
                          </code>
                        ))}
                      </div>
                    </div>
                  )}

                  {entry.sourceRef && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">来源引用</span>
                      <span className="font-mono text-[11px] truncate max-w-[300px]">
                        {entry.sourceRef}
                      </span>
                    </div>
                  )}

                  {entry.sourceCommit && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">基线提交</span>
                      <code className="font-mono text-[11px]">{entry.sourceCommit.slice(0, 10)}</code>
                    </div>
                  )}

                  {(entry.pinned || entry.applicability) && (
                    <div className="rounded-lg tonal-surface p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-foreground">触发规则分类</span>
                          <MemoryApplicabilityBadge
                            applicability={entry.applicability}
                            pinned={entry.pinned}
                            showUnclassified
                          />
                        </div>
                        {!readOnly && entry.status !== "forgotten" && (
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => setEditingApplicability((v) => !v)}
                          >
                            {editingApplicability ? "收起" : "调整分类"}
                          </Button>
                        )}
                      </div>

                      {readOnly || !editingApplicability ? (
                        entry.applicability ? (
                          <div className="space-y-1.5 text-[11px]">
                            {(entry.applicability.taskTypes?.length ?? 0) > 0 && (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-muted-foreground shrink-0">任务场景：</span>
                                {entry.applicability.taskTypes!.map((tt) => (
                                  <Badge key={tt} variant="secondary" className="h-4 px-1.5 text-[10px] rounded-[5px]">
                                    {MEMORY_RULE_TASK_TYPE_LABELS[tt] ?? tt}
                                  </Badge>
                                ))}
                              </div>
                            )}
                            {(entry.applicability.platforms?.length ?? 0) > 0 && (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-muted-foreground shrink-0">适用端别：</span>
                                {entry.applicability.platforms!.map((pf) => (
                                  <Badge key={pf} variant="outline" className="h-4 px-1.5 text-[10px] rounded-[5px]">
                                    {MEMORY_RULE_PLATFORM_LABELS[pf] ?? pf}
                                  </Badge>
                                ))}
                              </div>
                            )}
                            {(entry.applicability.pathPrefixes?.length ?? 0) > 0 && (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-muted-foreground shrink-0">路径前缀：</span>
                                {entry.applicability.pathPrefixes!.map((p) => (
                                  <code key={p} className="bg-muted px-1.5 py-0.5 rounded font-mono text-[10px]">
                                    {p}
                                  </code>
                                ))}
                              </div>
                            )}
                            {(entry.applicability.keywords?.length ?? 0) > 0 && (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-muted-foreground shrink-0">触发关键词：</span>
                                <span className="text-foreground/85 break-words">
                                  {entry.applicability.keywords!.join("、")}
                                </span>
                              </div>
                            )}
                          </div>
                        ) : (
                          <p className="text-[11px] text-muted-foreground">
                            尚未设置触发条件，当前置顶规则按默认保守策略生效。
                          </p>
                        )
                      ) : (
                        <div className="space-y-2.5 pt-1">
                          <div className="flex flex-wrap gap-1.5">
                            {(
                              [
                                { value: "conditional", label: "按需触发" },
                                { value: "always", label: "全局生效" },
                                { value: "none", label: "清除分类" },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => setAppMode(opt.value)}
                                className={cn(
                                  "rounded-md px-2.5 py-1 text-[11px] transition-colors",
                                  appMode === opt.value
                                    ? "bg-primary/10 text-foreground font-medium"
                                    : "bg-background text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>

                          {appMode === "conditional" && (
                            <div className="space-y-2">
                              <div className="space-y-1">
                                <span className="text-[11px] text-muted-foreground">任务场景</span>
                                <div className="flex flex-wrap gap-1">
                                  {(Object.keys(MEMORY_RULE_TASK_TYPE_LABELS) as MemoryRuleTaskType[]).map((tt) => {
                                    const active = appTaskTypes.includes(tt)
                                    return (
                                      <button
                                        key={tt}
                                        type="button"
                                        onClick={() =>
                                          setAppTaskTypes((prev) =>
                                            active ? prev.filter((x) => x !== tt) : [...prev, tt],
                                          )
                                        }
                                        className={cn(
                                          "rounded px-2 py-0.5 text-[11px] transition-colors",
                                          active
                                            ? "bg-primary/10 text-foreground"
                                            : "bg-muted/60 text-muted-foreground hover:text-foreground",
                                        )}
                                      >
                                        {MEMORY_RULE_TASK_TYPE_LABELS[tt]}
                                      </button>
                                    )
                                  })}
                                </div>
                              </div>

                              <div className="space-y-1">
                                <span className="text-[11px] text-muted-foreground">适用端别</span>
                                <div className="flex flex-wrap gap-1">
                                  {(Object.keys(MEMORY_RULE_PLATFORM_LABELS) as MemoryRulePlatform[]).map((pf) => {
                                    const active = appPlatforms.includes(pf)
                                    return (
                                      <button
                                        key={pf}
                                        type="button"
                                        onClick={() =>
                                          setAppPlatforms((prev) =>
                                            active ? prev.filter((x) => x !== pf) : [...prev, pf],
                                          )
                                        }
                                        className={cn(
                                          "rounded px-2 py-0.5 text-[11px] transition-colors",
                                          active
                                            ? "bg-primary/10 text-foreground"
                                            : "bg-muted/60 text-muted-foreground hover:text-foreground",
                                        )}
                                      >
                                        {MEMORY_RULE_PLATFORM_LABELS[pf]}
                                      </button>
                                    )
                                  })}
                                </div>
                              </div>

                              <div className="space-y-1">
                                <Label htmlFor="mem-app-paths" className="text-[11px] text-muted-foreground">
                                  路径前缀（逗号分隔）
                                </Label>
                                <Input
                                  id="mem-app-paths"
                                  value={appPathPrefixesText}
                                  onChange={(e) => setAppPathPrefixesText(e.target.value)}
                                  placeholder="apps/console/src/, scripts/release_"
                                  className="h-7 font-mono text-[11px]"
                                />
                              </div>

                              <div className="space-y-1">
                                <Label htmlFor="mem-app-keywords" className="text-[11px] text-muted-foreground">
                                  触发关键词（逗号分隔）
                                </Label>
                                <Input
                                  id="mem-app-keywords"
                                  value={appKeywordsText}
                                  onChange={(e) => setAppKeywordsText(e.target.value)}
                                  placeholder="android, apk, 打包"
                                  className="h-7 text-[11px]"
                                />
                              </div>
                            </div>
                          )}

                          <div className="flex justify-end gap-1.5 pt-1">
                            <Button
                              size="xs"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => setEditingApplicability(false)}
                            >
                              取消
                            </Button>
                            <Button
                              size="xs"
                              disabled={busy}
                              onClick={() => void handleSaveApplicability()}
                            >
                              {busy && <Spinner data-icon="inline-start" />}
                              保存分类
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* 晋升到 L3 待审面板 */}
                {!native && promoteOpen && (
                  <div className="rounded-lg bg-info-soft/30 p-3 space-y-2.5">
                    <div className="text-xs font-medium text-foreground">申请晋升至高影响长期规范</div>
                    <Select
                      value={promoteType}
                      items={CONSTITUTION_TYPE_LABELS}
                      onValueChange={(val) => {
                        if (val) setPromoteType(val as ConstitutionTargetType)
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(
                          [
                            "project_constitution",
                            "bot_skill",
                            "bot_global_promotion",
                            "bot_soul",
                          ] as ConstitutionTargetType[]
                        ).map((t) => (
                          <SelectItem key={t} value={t}>
                            {CONSTITUTION_TYPE_LABELS[t]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      value={promoteRationale}
                      onChange={(e) => setPromoteRationale(e.target.value)}
                      placeholder="说明为何需要升级为长期规范（可选）"
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => setPromoteOpen(false)}
                      >
                        取消
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleSubmitPromotion()}
                      >
                        {busy && <Spinner data-icon="inline-start" />}
                        提交审批队列
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {editing ? (
            <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border/45 bg-background/95 px-5 py-3">
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => {
                  if (editDirty) {
                    setConfirmDiscardOpen(true)
                  } else {
                    setEditing(false)
                  }
                }}
              >
                取消
              </Button>
              <Button
                size="sm"
                disabled={readOnly || busy || !editTitle.trim() || !editContent.trim()}
                onClick={() => void handleSaveEdit()}
              >
                {busy && <Spinner data-icon="inline-start" />}
                保存更改
              </Button>
            </SheetFooter>
          ) : (
            !readOnly && entry.status !== "forgotten" && (
              <SheetFooter className="shrink-0 flex-row flex-wrap items-center justify-between gap-2 border-t border-border/45 bg-background/95 px-5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleTogglePin()}>
                    {entry.pinned ? (
                      <>
                        <PinOffIcon className="size-3.5" />
                        取消置顶
                      </>
                    ) : (
                      <>
                        <PinIcon className="size-3.5" />
                        设为置顶
                      </>
                    )}
                  </Button>
                  {!native && (<Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => setPromoteOpen((v) => !v)}
                  >
                    <SparklesIcon className="size-3.5" />
                    晋升规范
                    <ArrowUpRightIcon className="size-3" />
                  </Button>)}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void startEditing()}
                  >
                    <PencilIcon className="size-3.5" />
                    编辑/改域
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="text-destructive hover:text-destructive"
                    disabled={busy}
                    onClick={() => {
                      if (entry.pinned) {
                        setConfirmPinnedForgetOpen(true)
                      } else {
                        void executeForget(false)
                      }
                    }}
                  >
                    <Trash2Icon className="size-3.5" />
                    遗忘
                  </Button>
                </div>
              </SheetFooter>
            )
          )}
        </SheetContent>
      </Sheet>

      <ConfirmAlertDialog
        open={confirmDiscardOpen}
        onOpenChange={setConfirmDiscardOpen}
        title="放弃未保存的更改？"
        description="当前记忆有未保存的编辑内容，离开后将丢失这些修改。"
        cancelLabel="继续编辑"
        confirmLabel="放弃更改"
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false)
          setEditing(false)
          onOpenChange(false)
        }}
      />

      <ConfirmAlertDialog
        open={confirmPinnedForgetOpen}
        onOpenChange={setConfirmPinnedForgetOpen}
        title="确认遗忘置顶记忆？"
        description={native ? "遗忘后，这条置顶规则将不再生效。" : `「${entry.title}」当前处于置顶强制生效状态。移入回收站后将停止注入上下文（30 天内可随时恢复）。`}
        confirmLabel="确认遗忘"
        pending={busy}
        onConfirm={() => executeForget(true)}
      />
    </>
  )
}
