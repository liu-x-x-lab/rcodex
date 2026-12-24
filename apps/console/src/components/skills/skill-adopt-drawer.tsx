import * as React from "react"
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  FolderSearchIcon,
  Link2Icon,
  RefreshCwIcon,
  SearchIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  skillCenterApi,
  validateLocalSkillNewId,
  type LocalSkillCandidate,
  type LocalSkillCandidateSource,
} from "@/lib/skill-center-api"
import { cn } from "@/lib/utils"

interface SkillAdoptDrawerProps {
  open: boolean
  existingSkillIds: string[]
  onOpenChange: (open: boolean) => void
  onAdopted?: () => void
}

const CANDIDATE_SOURCE_LABELS: Record<LocalSkillCandidateSource, string> = {
  agents: "通用",
  codex: "Codex",
  claude: "Claude",
  gemini: "Gemini",
  "pi-agent": "Pi",
}

const CANDIDATE_DIR_SHORT_LABELS: Record<LocalSkillCandidateSource, string> = {
  agents: "~/.agents/skills",
  codex: "~/.codex/skills",
  claude: "~/.claude/skills",
  gemini: "~/.gemini/config/skills",
  "pi-agent": "~/.pi/agent/skills",
}

function buildInitialOverrideId(suggestedId: string, usedIds: ReadonlySet<string>): string {
  const base = `${suggestedId}-local`.slice(0, 64)
  if (!usedIds.has(base)) return base
  for (let i = 2; i <= 20; i += 1) {
    const suffix = `-${i}`
    const next = `${base.slice(0, 64 - suffix.length)}${suffix}`
    if (!usedIds.has(next)) return next
  }
  return base
}

export function SkillAdoptDrawer({
  open,
  existingSkillIds,
  onOpenChange,
  onAdopted,
}: SkillAdoptDrawerProps) {
  const [candidates, setCandidates] = React.useState<LocalSkillCandidate[]>([])
  const [loading, setLoading] = React.useState(false)
  const [loadError, setLoadError] = React.useState("")
  const [mode, setMode] = React.useState<"move" | "copy">("move")
  const [query, setQuery] = React.useState("")
  const [sourceFilter, setSourceFilter] = React.useState<"all" | LocalSkillCandidateSource>("all")

  const [selectedPaths, setSelectedPaths] = React.useState<Set<string>>(new Set())
  const [renameInputs, setRenameInputs] = React.useState<Record<string, string>>({})
  const [adoptingPaths, setAdoptingPaths] = React.useState<Record<string, boolean>>({})
  const [adoptedPaths, setAdoptedPaths] = React.useState<Record<string, boolean>>({})
  const [rowErrors, setRowErrors] = React.useState<Record<string, string>>({})
  const [adoptedExtraIds, setAdoptedExtraIds] = React.useState<Set<string>>(new Set())
  const [batchProgress, setBatchProgress] = React.useState<{ current: number; total: number } | null>(
    null,
  )

  const knownGatewayIds = React.useMemo(() => {
    const set = new Set<string>(existingSkillIds.map((id) => id.trim().toLowerCase()).filter(Boolean))
    for (const id of adoptedExtraIds) {
      set.add(id.trim().toLowerCase())
    }
    return set
  }, [existingSkillIds, adoptedExtraIds])

  const loadCandidates = React.useCallback(
    async (forceRefresh = false) => {
      setLoading(true)
      setLoadError("")
      try {
        const resp = await skillCenterApi.listLocalCandidates(forceRefresh)
        const list = Array.isArray(resp.items) ? resp.items : []
        setCandidates(list)
        setRenameInputs((prev) => {
          const next = { ...prev }
          for (const item of list) {
            if (item.conflictsWithGatewayId && next[item.sourcePath] === undefined) {
              next[item.sourcePath] = buildInitialOverrideId(item.suggestedId, knownGatewayIds)
            }
          }
          return next
        })
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "扫描本机技能目录失败")
      } finally {
        setLoading(false)
      }
    },
    [knownGatewayIds],
  )

  React.useEffect(() => {
    if (!open) return
    setQuery("")
    setSourceFilter("all")
    setSelectedPaths(new Set())
    setAdoptingPaths({})
    setAdoptedPaths({})
    setRowErrors({})
    setAdoptedExtraIds(new Set())
    setBatchProgress(null)
    setMode("move")
    void loadCandidates(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const presentSources = React.useMemo(() => {
    const seen = new Set<LocalSkillCandidateSource>()
    for (const item of candidates) {
      seen.add(item.source)
    }
    return (["agents", "codex", "claude", "gemini", "pi-agent"] as const).filter((s) => seen.has(s))
  }, [candidates])

  const normalizedQuery = query.trim().toLowerCase()
  const filteredCandidates = React.useMemo(() => {
    return candidates.filter((item) => {
      if (sourceFilter !== "all" && item.source !== sourceFilter) return false
      if (!normalizedQuery) return true
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.id.toLowerCase().includes(normalizedQuery) ||
        item.description.toLowerCase().includes(normalizedQuery) ||
        item.sourcePath.toLowerCase().includes(normalizedQuery)
      )
    })
  }, [candidates, normalizedQuery, sourceFilter])

  const resolveCandidateTargetId = (item: LocalSkillCandidate): string => {
    if (item.conflictsWithGatewayId) {
      return (renameInputs[item.sourcePath] ?? `${item.suggestedId}-local`).trim()
    }
    return item.suggestedId.trim()
  }

  const getCandidateValidationError = (item: LocalSkillCandidate): string => {
    if (!item.conflictsWithGatewayId) return ""
    return validateLocalSkillNewId(resolveCandidateTargetId(item), knownGatewayIds)
  }

  const adoptableVisible = filteredCandidates.filter(
    (item) => !adoptedPaths[item.sourcePath] && getCandidateValidationError(item) === "",
  )

  const toggleSelect = (item: LocalSkillCandidate, checked: boolean) => {
    if (adoptedPaths[item.sourcePath] || batchProgress) return
    if (checked && getCandidateValidationError(item) !== "") return
    setSelectedPaths((prev) => {
      const next = new Set(prev)
      if (checked) next.add(item.sourcePath)
      else next.delete(item.sourcePath)
      return next
    })
  }

  const allVisibleSelected =
    adoptableVisible.length > 0 && adoptableVisible.every((item) => selectedPaths.has(item.sourcePath))

  const toggleSelectAll = () => {
    if (batchProgress) return
    if (allVisibleSelected) {
      setSelectedPaths((prev) => {
        const next = new Set(prev)
        for (const item of adoptableVisible) {
          next.delete(item.sourcePath)
        }
        return next
      })
      return
    }
    setSelectedPaths((prev) => {
      const next = new Set(prev)
      for (const item of adoptableVisible) {
        next.add(item.sourcePath)
      }
      return next
    })
  }

  const adoptSingle = async (item: LocalSkillCandidate, silentToast = false): Promise<boolean> => {
    const targetId = resolveCandidateTargetId(item)
    const idError = item.conflictsWithGatewayId
      ? validateLocalSkillNewId(targetId, knownGatewayIds)
      : ""
    if (idError) {
      setRowErrors((prev) => ({ ...prev, [item.sourcePath]: idError }))
      return false
    }

    setAdoptingPaths((prev) => ({ ...prev, [item.sourcePath]: true }))
    setRowErrors((prev) => {
      const next = { ...prev }
      delete next[item.sourcePath]
      return next
    })

    try {
      const resp = await skillCenterApi.adoptLocalSkill({
        sourcePath: item.sourcePath,
        id: targetId,
        mode,
      })
      setAdoptedPaths((prev) => ({ ...prev, [item.sourcePath]: true }))
      setAdoptedExtraIds((prev) => {
        const next = new Set(prev)
        next.add(resp.item.id.toLowerCase())
        return next
      })
      setSelectedPaths((prev) => {
        if (!prev.has(item.sourcePath)) return prev
        const next = new Set(prev)
        next.delete(item.sourcePath)
        return next
      })
      if (!silentToast) {
        toast.add({ title: `已纳管「${resp.item.name || resp.item.id}」`, type: "success" })
      }
      onAdopted?.()
      return true
    } catch (err) {
      const message = err instanceof Error ? err.message : "纳管失败，请重试"
      setRowErrors((prev) => ({ ...prev, [item.sourcePath]: message }))
      return false
    } finally {
      setAdoptingPaths((prev) => {
        const next = { ...prev }
        delete next[item.sourcePath]
        return next
      })
    }
  }

  const handleBatchAdopt = async () => {
    if (batchProgress || selectedPaths.size === 0) return
    const queue = candidates.filter(
      (item) => selectedPaths.has(item.sourcePath) && !adoptedPaths[item.sourcePath],
    )
    if (queue.length === 0) return

    let succeeded = 0
    let failed = 0
    setBatchProgress({ current: 0, total: queue.length })
    try {
      for (let i = 0; i < queue.length; i += 1) {
        setBatchProgress({ current: i + 1, total: queue.length })
        const ok = await adoptSingle(queue[i]!, true)
        if (ok) succeeded += 1
        else failed += 1
      }
    } finally {
      setBatchProgress(null)
    }

    if (failed === 0) {
      toast.add({ title: `已纳管 ${succeeded} 项技能`, type: "success" })
    } else {
      toast.add({
        title: `已纳管 ${succeeded} 项，${failed} 项失败`,
        type: succeeded > 0 ? "warning" : "error",
      })
    }
  }

  const isBusy = batchProgress !== null

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!isBusy && !next) onOpenChange(false)
      }}
    >
      <SheetContent
        side="right"
        showCloseButton={!isBusy}
        className="tonal-form bg-background flex w-full flex-col gap-0 p-0 sm:max-w-[520px]"
      >
        <SheetHeader className="flex-row items-center justify-between gap-2 border-b border-border px-5 py-3.5 pr-11">
          <SheetTitle className="text-sm font-semibold">发现本机技能</SheetTitle>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={loading || isBusy}
            onClick={() => void loadCandidates(true)}
          >
            <RefreshCwIcon className={cn("size-3.5", loading && "animate-spin")} />
            重新扫描
          </Button>
        </SheetHeader>

        <div className="space-y-3 border-b border-border/45 bg-muted/60 px-5 py-3">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="纳管方式">
            <button
              type="button"
              role="radio"
              aria-checked={mode === "move"}
              disabled={isBusy}
              onClick={() => setMode("move")}
              className={cn(
                "flex flex-col items-start rounded-xl px-3 py-2 text-left transition-colors",
                mode === "move"
                  ? "ring-1 ring-primary/50 bg-card text-foreground"
                  : "bg-card text-muted-foreground hover:bg-muted/40",
              )}
            >
              <span className="text-xs font-semibold text-foreground">移动纳管</span>
              <span className="mt-0.5 text-[11px] text-muted-foreground">
                移入技能中心并移除原目录
              </span>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={mode === "copy"}
              disabled={isBusy}
              onClick={() => setMode("copy")}
              className={cn(
                "flex flex-col items-start rounded-xl px-3 py-2 text-left transition-colors",
                mode === "copy"
                  ? "ring-1 ring-primary/50 bg-card text-foreground"
                  : "bg-card text-muted-foreground hover:bg-muted/40",
              )}
            >
              <span className="text-xs font-semibold text-foreground">复制保留</span>
              <span className="mt-0.5 text-[11px] text-muted-foreground">保留原目录副本</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-44 flex-1">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索本机技能名称或路径…"
                className="h-8 pl-8 text-xs"
              />
            </div>

            {presentSources.length > 0 && (
              <div className="flex flex-wrap gap-1" role="group" aria-label="本机来源筛选">
                <button
                  type="button"
                  onClick={() => setSourceFilter("all")}
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                    sourceFilter === "all"
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  全部
                </button>
                {presentSources.map((src) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setSourceFilter(src)}
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                      sourceFilter === src
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    {CANDIDATE_SOURCE_LABELS[src]}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-2.5 px-5 py-3.5">
            {loading && candidates.length === 0 ? (
              <div className="space-y-2.5">
                {[0, 1, 2].map((idx) => (
                  <Skeleton key={idx} className="h-24 rounded-xl" />
                ))}
              </div>
            ) : loadError ? (
              <div className="flex flex-col items-center gap-2.5 rounded-xl bg-destructive/5 px-4 py-8 text-center">
                <span className="text-xs text-destructive">{loadError}</span>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={() => void loadCandidates(true)}
                >
                  重试
                </Button>
              </div>
            ) : candidates.length === 0 ? (
              <Empty className="border-0 tonal-surface py-10">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FolderSearchIcon />
                  </EmptyMedia>
                  <EmptyTitle className="text-sm">未发现待纳管的本机技能</EmptyTitle>
                </EmptyHeader>
                <EmptyContent>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => void loadCandidates(true)}
                  >
                    重新扫描
                  </Button>
                </EmptyContent>
              </Empty>
            ) : filteredCandidates.length === 0 ? (
              <Empty className="tonal-surface border-0 flex flex-col items-center gap-2.5 rounded-xl px-4 py-8 text-center">
                <span className="text-xs text-muted-foreground">没有匹配的本机技能</span>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={() => {
                    setQuery("")
                    setSourceFilter("all")
                  }}
                >
                  重置筛选
                </Button>
              </Empty>
            ) : (
              filteredCandidates.map((item) => {
                const isAdopted = Boolean(adoptedPaths[item.sourcePath])
                const isAdopting = Boolean(adoptingPaths[item.sourcePath])
                const rowError = rowErrors[item.sourcePath]
                const renameValue =
                  renameInputs[item.sourcePath] ?? `${item.suggestedId}-local`
                const conflictValidationError =
                  item.conflictsWithGatewayId && !isAdopted
                    ? validateLocalSkillNewId(renameValue, knownGatewayIds)
                    : ""
                const checked = selectedPaths.has(item.sourcePath)
                const canCheck = !isAdopted && !isBusy && !isAdopting && !conflictValidationError

                return (
                  <div
                    key={item.sourcePath}
                    className={cn(
                      "rounded-xl p-3 transition-colors",
                      isAdopted
                        ? "border-success/35 bg-success-soft/45"
                        : rowError
                          ? "border-destructive/45 bg-destructive/5"
                          : "bg-card",
                    )}
                  >
                    <div className="flex items-start gap-2.5">
                      <Checkbox
                        aria-label={`选择 ${item.name || item.id}`}
                        className="mt-0.5"
                        checked={checked}
                        disabled={!canCheck}
                        onCheckedChange={(val) => toggleSelect(item, Boolean(val))}
                      />

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-foreground">
                              {item.name || item.id}
                            </span>
                            <Badge
                              variant="outline"
                              title={item.sourcePath}
                              className="h-4.5 px-1.5 font-mono text-[10px] font-normal text-muted-foreground"
                            >
                              {CANDIDATE_DIR_SHORT_LABELS[item.source] || item.sourceDir}
                            </Badge>
                            {item.isSymlink && (
                              <Badge
                                variant="secondary"
                                className="h-4.5 gap-0.5 px-1.5 text-[10px] font-normal"
                              >
                                <Link2Icon className="size-2.5" />
                                软链
                              </Badge>
                            )}
                            {item.duplicatePaths && item.duplicatePaths.length > 0 && (
                              <Badge
                                variant="secondary"
                                title={item.duplicatePaths.join("\n")}
                                className="h-4.5 px-1.5 text-[10px] font-normal"
                              >
                                {`另有 ${item.duplicatePaths.length} 处同名`}
                              </Badge>
                            )}
                          </div>

                          <div className="shrink-0">
                            {isAdopted ? (
                              <Badge
                                variant="secondary"
                                className="h-5 gap-1 bg-success-soft px-2 text-[11px] text-success-foreground"
                              >
                                <CheckCircle2Icon className="size-3" />
                                已纳管
                              </Badge>
                            ) : !item.conflictsWithGatewayId ? (
                              <Button
                                type="button"
                                size="xs"
                                variant={rowError ? "ghost" : "secondary"}
                                disabled={isAdopting || isBusy}
                                onClick={() => void adoptSingle(item)}
                              >
                                {isAdopting && <Spinner data-icon="inline-start" />}
                                {rowError ? "重试" : "纳管"}
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        {item.description && (
                          <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                            {item.description}
                          </p>
                        )}

                        <div
                          title={item.sourcePath}
                          className="min-w-0 truncate font-mono text-[10px] text-muted-foreground/80"
                        >
                          {item.sourcePath}
                        </div>

                        {item.conflictsWithGatewayId && !isAdopted && (
                          <div className="mt-2 space-y-1.5 rounded-lg bg-warning-soft p-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-warning-foreground">
                                <AlertTriangleIcon className="size-3" />
                                ID 已存在
                              </span>
                              <Input
                                aria-label={`为 ${item.name || item.id} 指定新 ID`}
                                value={renameValue}
                                disabled={isAdopting || isBusy}
                                onChange={(e) => {
                                  const nextVal = e.target.value
                                  setRenameInputs((prev) => ({ ...prev, [item.sourcePath]: nextVal }))
                                  setRowErrors((prev) => {
                                    if (!prev[item.sourcePath]) return prev
                                    const next = { ...prev }
                                    delete next[item.sourcePath]
                                    return next
                                  })
                                }}
                                placeholder={`${item.suggestedId}-local`}
                                className="h-7 min-w-0 flex-1 font-mono text-[11px]"
                              />
                              <Button
                                type="button"
                                size="xs"
                                disabled={isAdopting || isBusy || Boolean(conflictValidationError)}
                                onClick={() => void adoptSingle(item)}
                              >
                                {isAdopting && <Spinner data-icon="inline-start" />}
                                {rowError ? "重试" : "改名纳管"}
                              </Button>
                            </div>
                            {conflictValidationError && (
                              <div className="text-[11px] text-warning-foreground">
                                {conflictValidationError}
                              </div>
                            )}
                          </div>
                        )}

                        {rowError && (
                          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-destructive">
                            <span className="min-w-0 flex-1 truncate" title={rowError}>
                              {rowError}
                            </span>
                            {item.conflictsWithGatewayId && (
                              <button
                                type="button"
                                disabled={isAdopting || isBusy}
                                onClick={() => void adoptSingle(item)}
                                className="shrink-0 font-medium underline"
                              >
                                重试
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </ScrollArea>

        <SheetFooter className="flex-row items-center justify-between gap-2 border-t border-border px-5 py-3.5">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>{`已选 ${selectedPaths.size} 项`}</span>
            {adoptableVisible.length > 0 && (
              <button
                type="button"
                disabled={isBusy}
                onClick={toggleSelectAll}
                className="font-medium text-primary hover:underline disabled:opacity-50"
              >
                {allVisibleSelected ? "取消全选" : "全选可纳管项"}
              </button>
            )}
          </div>

          <Button
            type="button"
            size="sm"
            disabled={selectedPaths.size === 0 || isBusy}
            onClick={() => void handleBatchAdopt()}
          >
            {isBusy && <Spinner data-icon="inline-start" />}
            {batchProgress
              ? `正在纳管 ${batchProgress.current}/${batchProgress.total}…`
              : `纳管已选 (${selectedPaths.size})`}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
