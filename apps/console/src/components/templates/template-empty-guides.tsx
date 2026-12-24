import * as React from "react"
import {
  CheckCircle2Icon,
  InfoIcon,
  PlusIcon,
  RefreshCwIcon,
  SparklesIcon,
  StoreIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"
import { SessionColdStartGuide } from "@/components/session-cold-start-guide"
import { OrgBlueprintCard, RoleTemplateCard } from "@/components/templates/template-cards"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { enqueueSkillInstallBatch, useSkillInstallQueue } from "@/lib/skill-install-queue"
import {
  isMissingSkillsBannerDismissed,
  markMissingSkillsBannerDismissed,
  skillMarketplaceApi,
  type SkillMarketplaceResolveItem,
} from "@/lib/skill-marketplace-api"
import {
  templatesApi,
  type BlueprintMissingSkillNotice,
  type OrgBlueprintSummary,
  type RoleTemplateSummary,
} from "@/lib/templates-api"

export function MissingSkillsNoticeBanner({
  items,
  targetScope,
  targetId,
  botId,
  memberBotIdsByHandle,
  onOpenSkills,
  onInstalled,
  onDismiss,
}: {
  items: BlueprintMissingSkillNotice[] | string[]
  targetScope?: "bot" | "group"
  targetId?: string
  botId?: string
  memberBotIdsByHandle?: Record<string, string>
  onOpenSkills?: () => void
  onInstalled?: () => void
  onDismiss: () => void
}) {
  const [resolvedById, setResolvedById] = React.useState<
    Map<string, SkillMarketplaceResolveItem>
  >(() => new Map())
  const [trackedIds, setTrackedIds] = React.useState<string[]>([])
  const [doneBanner, setDoneBanner] = React.useState(false)
  const [doneCount, setDoneCount] = React.useState(0)

  const queueSnapshot = useSkillInstallQueue()
  const taskMap = React.useMemo(
    () => new Map(queueSnapshot.tasks.map((t) => [t.marketId.toLowerCase(), t])),
    [queueSnapshot.tasks]
  )

  const normalizedEntries = React.useMemo(
    () =>
      items.map((item) => {
        if (typeof item === "string") {
          return {
            id: item,
            label: item,
            memberHandles: [] as string[],
          }
        }
        return {
          id: item.skillName,
          label:
            item.memberHandles.length > 0
              ? `${item.skillName}（${item.memberHandles.map((h) => `@${h}`).join("、")}）`
              : item.skillName,
          memberHandles: item.memberHandles,
        }
      }),
    [items]
  )

  const rawSkillIds = React.useMemo(
    () => normalizedEntries.map((entry) => entry.id),
    [normalizedEntries]
  )

  const dismissedPersisted = React.useMemo(() => {
    if (!targetScope || !targetId || rawSkillIds.length === 0) return false
    return isMissingSkillsBannerDismissed(targetScope, targetId, rawSkillIds)
  }, [targetScope, targetId, rawSkillIds])

  React.useEffect(() => {
    setTrackedIds([])
    setDoneBanner(false)
    setDoneCount(0)
    if (rawSkillIds.length === 0 || dismissedPersisted) {
      setResolvedById(new Map())
      return
    }
    const controller = new AbortController()
    void skillMarketplaceApi
      .resolveIds(rawSkillIds, controller.signal)
      .then((resp) => {
        if (controller.signal.aborted) return
        const next = new Map<string, SkillMarketplaceResolveItem>()
        for (const item of resp.items ?? []) {
          next.set(item.id.toLowerCase(), item)
        }
        setResolvedById(next)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [rawSkillIds, dismissedPersisted])

  const resolveBindBotIds = React.useCallback(
    (memberHandles: string[]): string[] => {
      if (botId) return [botId]
      const out: string[] = []
      for (const h of memberHandles) {
        const key = h.trim().toLowerCase()
        const matched = memberBotIdsByHandle?.[key]
        if (matched) out.push(matched)
      }
      return out
    },
    [botId, memberBotIdsByHandle]
  )

  const installableEntries = React.useMemo(
    () =>
      normalizedEntries.filter((entry) => {
        const resolved = resolvedById.get(entry.id.toLowerCase())
        return Boolean(resolved?.found && resolved.installable && !resolved.installed)
      }),
    [normalizedEntries, resolvedById]
  )

  const runningTrackedCount = trackedIds.filter((id) => {
    const status = taskMap.get(id.toLowerCase())?.status
    return status === "queued" || status === "installing"
  }).length
  const failedTrackedEntries = normalizedEntries.filter(
    (entry) => taskMap.get(entry.id.toLowerCase())?.status === "failed"
  )
  const completedTrackedCount = trackedIds.filter(
    (id) => taskMap.get(id.toLowerCase())?.status === "completed"
  ).length

  React.useEffect(() => {
    if (trackedIds.length === 0 || runningTrackedCount > 0) return
    if (failedTrackedEntries.length === 0 && completedTrackedCount > 0) {
      setDoneCount(completedTrackedCount)
      setDoneBanner(true)
      onInstalled?.()
      const timer = window.setTimeout(() => {
        setDoneBanner(false)
        setTrackedIds([])
        onDismiss()
      }, 2000)
      return () => window.clearTimeout(timer)
    }
    if (completedTrackedCount > 0) {
      onInstalled?.()
    }
  }, [
    trackedIds.length,
    runningTrackedCount,
    failedTrackedEntries.length,
    completedTrackedCount,
    onInstalled,
    onDismiss,
  ])

  const isBrowserOffline = typeof navigator !== "undefined" && navigator.onLine === false

  const handleInstallAll = (entriesToRun: typeof normalizedEntries) => {
    if (entriesToRun.length === 0 || isBrowserOffline) return
    setTrackedIds(entriesToRun.map((e) => e.id))
    enqueueSkillInstallBatch(
      entriesToRun.map((entry) => ({
        marketId: entry.id,
        name: resolvedById.get(entry.id.toLowerCase())?.name || entry.id,
        bindBotIds: resolveBindBotIds(entry.memberHandles),
        openPill: true,
      }))
    )
  }

  const handleDismiss = () => {
    if (targetScope && targetId && rawSkillIds.length > 0) {
      markMissingSkillsBannerDismissed(targetScope, targetId, rawSkillIds)
    }
    onDismiss()
  }

  if (items.length === 0 || dismissedPersisted) return null

  if (doneBanner) {
    return (
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-success-border bg-success-soft px-4 py-2 text-xs text-success-foreground">
        <div className="flex items-center gap-2">
          <CheckCircle2Icon className="size-3.5 shrink-0" />
          <span className="tabular-nums">已安装并绑定 {doneCount} 项技能</span>
        </div>
      </div>
    )
  }

  const visibleEntries =
    failedTrackedEntries.length > 0 && runningTrackedCount === 0 && trackedIds.length > 0
      ? failedTrackedEntries
      : normalizedEntries.filter(
          (entry) => taskMap.get(entry.id.toLowerCase())?.status !== "completed"
        )

  if (visibleEntries.length === 0) return null

  return (
    <div
      className={
        failedTrackedEntries.length > 0 && runningTrackedCount === 0
          ? "flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-destructive-border bg-destructive-soft px-4 py-2 text-xs text-destructive-foreground"
          : "flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/35 px-4 py-2 text-xs text-muted-foreground"
      }
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <InfoIcon
          className={
            failedTrackedEntries.length > 0 && runningTrackedCount === 0
              ? "size-3.5 shrink-0 text-destructive-foreground"
              : "size-3.5 shrink-0 text-info-foreground"
          }
        />
        <span className="tabular-nums">
          {failedTrackedEntries.length > 0 && runningTrackedCount === 0
            ? `有 ${failedTrackedEntries.length} 项推荐技能安装失败：`
            : `${visibleEntries.length} 项推荐技能待安装：`}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {visibleEntries.slice(0, 4).map((entry) => (
            <Badge
              key={entry.label}
              variant="outline"
              className="h-5 border-dashed bg-card px-1.5 font-mono text-[10px] font-normal text-foreground"
            >
              {entry.label}
            </Badge>
          ))}
          {visibleEntries.length > 4 && (
            <span className="text-[11px] tabular-nums">等 {visibleEntries.length} 项</span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {runningTrackedCount > 0 ? (
          <Button type="button" size="xs" variant="secondary" disabled>
            <Spinner data-icon="inline-start" />
            <span className="tabular-nums">
              正在安装 {Math.min(completedTrackedCount + 1, trackedIds.length)}/{trackedIds.length}…
            </span>
          </Button>
        ) : failedTrackedEntries.length > 0 && trackedIds.length > 0 ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={isBrowserOffline}
            onClick={() => handleInstallAll(failedTrackedEntries)}
          >
            重试失败项 ({failedTrackedEntries.length})
          </Button>
        ) : installableEntries.length > 0 ? (
          <Button
            type="button"
            size="xs"
            disabled={isBrowserOffline}
            onClick={() => handleInstallAll(installableEntries)}
          >
            {isBrowserOffline ? "离线暂不可装" : "一键安装并绑定"}
          </Button>
        ) : (
          onOpenSkills && (
            <Button type="button" size="xs" variant="ghost" onClick={onOpenSkills}>
              前往技能中心
            </Button>
          )
        )}
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="忽略推荐技能提示"
          onClick={handleDismiss}
        >
          <XIcon />
        </Button>
      </div>
    </div>
  )
}

export function BotGroupEmptyTemplateGuide({
  hasEnabledProvider,
  onOpenProviders,
  onSelectBlueprintId,
  onOpenTemplateLibrary,
  onOpenBlankCreate,
}: {
  hasEnabledProvider: boolean
  onOpenProviders?: () => void
  onSelectBlueprintId: (blueprintId: string) => void
  onOpenTemplateLibrary: () => void
  onOpenBlankCreate: () => void
}) {
  const [blueprints, setBlueprints] = React.useState<OrgBlueprintSummary[]>([])
  const [loading, setLoading] = React.useState(true)
  const [loadFailed, setLoadFailed] = React.useState(false)
  const [nonce, setNonce] = React.useState(0)

  React.useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadFailed(false)
    void templatesApi
      .listBlueprints({ source: "builtin" }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return
        setBlueprints((res?.blueprints ?? []).slice(0, 3))
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setLoadFailed(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [nonce])

  return (
    <div className="m-auto flex w-full max-w-4xl flex-col gap-5 px-5 py-8">
      <div className="flex flex-col items-center gap-2 text-center">
        <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <UsersIcon className="size-5" />
        </span>
        <h2 className="text-lg font-semibold text-foreground">快速组建协作团队</h2>
      </div>

      {!hasEnabledProvider && onOpenProviders && (
        <SessionColdStartGuide compact onGoProviders={onOpenProviders} />
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Skeleton className="h-[178px] rounded-xl" />
          <Skeleton className="h-[178px] rounded-xl" />
          <Skeleton className="h-[178px] rounded-xl" />
        </div>
      ) : loadFailed ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-border/70 bg-card py-8 text-xs text-muted-foreground">
          <span>推荐团队暂未就绪</span>
          <Button size="xs" variant="outline" onClick={() => setNonce((n) => n + 1)}>
            <RefreshCwIcon data-icon="inline-start" />
            重新加载
          </Button>
        </div>
      ) : blueprints.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {blueprints.map((bp) => (
            <OrgBlueprintCard
              key={bp.id}
              blueprint={bp}
              onApply={() => onSelectBlueprintId(bp.id)}
            />
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <Button type="button" size="sm" variant="outline" onClick={onOpenTemplateLibrary}>
          <StoreIcon data-icon="inline-start" />
          逛逛人才市场
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onOpenBlankCreate}>
          <PlusIcon data-icon="inline-start" />
          空白新建协作群
        </Button>
      </div>
    </div>
  )
}

export function TaskBotEmptyTemplateGuide({
  hasEnabledProvider,
  onOpenProviders,
  onSelectBlueprintId,
  onSelectRoleId,
  onOpenTemplateLibrary,
  onOpenManualCreate,
}: {
  hasEnabledProvider: boolean
  onOpenProviders?: () => void
  onSelectBlueprintId: (blueprintId: string) => void
  onSelectRoleId: (roleId: string) => void
  onOpenTemplateLibrary: () => void
  onOpenManualCreate: () => void
}) {
  const [blueprints, setBlueprints] = React.useState<OrgBlueprintSummary[]>([])
  const [roles, setRoles] = React.useState<RoleTemplateSummary[]>([])
  const [loading, setLoading] = React.useState(true)
  const [loadFailed, setLoadFailed] = React.useState(false)
  const [nonce, setNonce] = React.useState(0)

  React.useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadFailed(false)

    void Promise.all([
      templatesApi.listBlueprints({ source: "builtin" }, controller.signal),
      templatesApi.listRoles({ source: "builtin" }, controller.signal),
    ])
      .then(([bpRes, roleRes]) => {
        if (controller.signal.aborted) return
        setBlueprints((bpRes?.blueprints ?? []).slice(0, 2))
        setRoles((roleRes?.roles ?? []).slice(0, 6))
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setLoadFailed(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [nonce])

  return (
    <div className="m-auto flex w-full max-w-4xl flex-col gap-6 px-5 py-8">
      {!hasEnabledProvider && onOpenProviders && (
        <SessionColdStartGuide compact onGoProviders={onOpenProviders} />
      )}

      {loading ? (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Skeleton className="h-[178px] rounded-xl" />
            <Skeleton className="h-[178px] rounded-xl" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Skeleton className="h-32 rounded-xl" />
            <Skeleton className="h-32 rounded-xl" />
            <Skeleton className="h-32 rounded-xl" />
          </div>
        </div>
      ) : loadFailed ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-border/70 bg-card py-8 text-xs text-muted-foreground">
          <span>推荐方案加载失败</span>
          <Button size="xs" variant="outline" onClick={() => setNonce((n) => n + 1)}>
            <RefreshCwIcon data-icon="inline-start" />
            重试
          </Button>
        </div>
      ) : (
        <>
          {blueprints.length > 0 && (
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <UsersIcon className="size-4 text-primary" />
                  组建完整团队
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {blueprints.map((bp) => (
                  <OrgBlueprintCard
                    key={bp.id}
                    blueprint={bp}
                    onApply={() => onSelectBlueprintId(bp.id)}
                  />
                ))}
              </div>
            </section>
          )}

          {roles.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <SparklesIcon className="size-4 text-primary" />
                或从单个角色开始
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {roles.map((role) => (
                  <RoleTemplateCard
                    key={role.id}
                    role={role}
                    variant="standard"
                    onSelect={() => onSelectRoleId(role.id)}
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
        <Button type="button" size="sm" variant="outline" onClick={onOpenTemplateLibrary}>
          <StoreIcon data-icon="inline-start" />
          逛逛人才市场
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onOpenManualCreate}>
          <PlusIcon data-icon="inline-start" />
          AI / 手动新建
        </Button>
      </div>
    </div>
  )
}
