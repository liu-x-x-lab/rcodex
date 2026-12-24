import * as React from "react"
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  PackageCheckIcon,
  RefreshCwIcon,
} from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion"
import { Progress } from "@/components/ui/progress"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import type { TaskBot } from "@/lib/gateway-api"
import { notifySkillCenterChanged } from "@/lib/skill-center-api"
import { trackPackInstallJob, useTrackedPackJob } from "@/lib/skill-install-queue"
import {
  formatSkillMarketplaceError,
  skillMarketplaceApi,
  type SkillMarketplacePackJob,
  type SkillMarketplaceStarterPackView,
} from "@/lib/skill-marketplace-api"
import { cn } from "@/lib/utils"

interface StarterPackInstallDialogProps {
  pack: SkillMarketplaceStarterPackView | null
  bots: TaskBot[]
  onOpenChange: (open: boolean) => void
  onCompleted?: () => void
}

export function StarterPackInstallDialog({
  pack,
  bots,
  onOpenChange,
  onCompleted,
}: StarterPackInstallDialogProps) {
  const [selectedSkillIds, setSelectedSkillIds] = React.useState<string[]>([])
  const [bindOpen, setBindOpen] = React.useState(false)
  const [selectedBotIds, setSelectedBotIds] = React.useState<string[]>([])
  const [submitting, setSubmitting] = React.useState(false)
  const [submitError, setSubmitError] = React.useState("")
  const activeJob = useTrackedPackJob(pack?.id)

  const packSkills = React.useMemo(() => {
    if (!pack) return []
    if (Array.isArray(pack.skills) && pack.skills.length > 0) {
      return pack.skills
    }
    return pack.skillIds.map((id) => ({
      id,
      name: id,
      installed: false,
      summary: "",
    }))
  }, [pack])

  React.useEffect(() => {
    if (!pack) {
      setSelectedSkillIds([])
      setBindOpen(false)
      setSelectedBotIds([])
      setSubmitError("")
      return
    }
    const pending = packSkills.filter((s) => !s.installed).map((s) => s.id)
    setSelectedSkillIds(pending)
    setBindOpen(false)
    setSelectedBotIds([])
    setSubmitError("")
  }, [pack, packSkills])

  const prevJobStatusRef = React.useRef<string>("")
  React.useEffect(() => {
    const nextStatus = activeJob?.status ?? ""
    if (
      prevJobStatusRef.current === "running" &&
      nextStatus &&
      nextStatus !== "running"
    ) {
      onCompleted?.()
    }
    prevJobStatusRef.current = nextStatus
  }, [activeJob?.status, onCompleted])

  const toggleSkillId = (skillId: string, installed: boolean) => {
    if (installed || submitting || activeJob?.status === "running") return
    setSelectedSkillIds((prev) =>
      prev.includes(skillId) ? prev.filter((id) => id !== skillId) : [...prev, skillId]
    )
  }

  const toggleBotId = (botId: string) => {
    setSelectedBotIds((prev) =>
      prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId]
    )
  }

  const startInstall = async (overrideSkillIds?: string[]) => {
    if (!pack || submitting) return
    const targetIds = overrideSkillIds ?? selectedSkillIds
    if (targetIds.length === 0) return
    setSubmitting(true)
    setSubmitError("")
    try {
      const resp = await skillMarketplaceApi.installPack(pack.id, {
        skillIds: targetIds,
        ...(selectedBotIds.length > 0 ? { bindBotIds: selectedBotIds } : {}),
      })
      trackPackInstallJob(pack.id, pack.name, resp.job)
      if (resp.job.status !== "running") {
        notifySkillCenterChanged()
        onCompleted?.()
      }
    } catch (err) {
      setSubmitError(formatSkillMarketplaceError(err))
    } finally {
      setSubmitting(false)
    }
  }

  const jobItemMap = React.useMemo(() => {
    const map = new Map<string, SkillMarketplacePackJob["items"][number]>()
    for (const item of activeJob?.items ?? []) {
      map.set(item.skillId, item)
    }
    return map
  }, [activeJob])

  const failedItemIds = React.useMemo(
    () =>
      (activeJob?.items ?? [])
        .filter((item) => item.status === "failed")
        .map((item) => item.skillId),
    [activeJob]
  )

  const progressValue =
    activeJob && activeJob.total > 0
      ? Math.round((activeJob.completed / activeJob.total) * 100)
      : 0

  return (
    <Sheet open={Boolean(pack)} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="tonal-form bg-background flex h-full w-full flex-col gap-0 p-0 sm:max-w-[500px]"
      >
        {pack && (
          <>
            <SheetHeader className="shrink-0 gap-1.5 border-b border-border/70 px-5 pt-4 pb-3.5 pr-12">
              <div className="flex items-center gap-2">
                <span className="grid size-7 place-items-center rounded-lg bg-primary/10 text-primary">
                  <PackageCheckIcon className="size-4" />
                </span>
                <SheetTitle className="text-base font-semibold text-foreground">
                  {pack.name}
                </SheetTitle>
                <Badge variant="secondary" className="h-5 px-1.5 text-[11px] tabular-nums">
                  {packSkills.length} 项
                </Badge>
              </div>
              {pack.summary && (
                <p className="text-xs text-muted-foreground">{pack.summary}</p>
              )}
            </SheetHeader>

            <ScrollArea className="min-h-0 flex-1">
              <div className="flex flex-col gap-3 px-5 py-4">
                {submitError && (
                  <Alert variant="destructive">
                    <AlertCircleIcon />
                    <AlertDescription className="text-xs">{submitError}</AlertDescription>
                  </Alert>
                )}

                {activeJob && (
                  <div className="flex flex-col gap-2 rounded-xl bg-muted/30 p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">
                        {activeJob.status === "running"
                          ? "正在批量安装…"
                          : activeJob.status === "completed"
                            ? "批量安装已完成"
                            : "部分技能安装失败"}
                      </span>
                      <span className="text-muted-foreground tabular-nums">
                        {activeJob.completed}/{activeJob.total}
                      </span>
                    </div>
                    <Progress value={progressValue} />
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  {packSkills.map((item) => {
                    const jobState = jobItemMap.get(item.id)
                    const checked =
                      item.installed || selectedSkillIds.includes(item.id)
                    return (
                      <div
                        key={item.id}
                        className={cn(
                          "flex flex-col gap-1 rounded-xl px-3 py-2.5 text-xs transition-colors",
                          item.installed
                            ? "bg-muted"
                            : checked
                              ? "ring-1 ring-primary/40 bg-card"
                              : "bg-card"
                        )}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <label
                            className={cn(
                              "flex min-w-0 flex-1 items-start gap-2.5",
                              !item.installed && !activeJob && "cursor-pointer"
                            )}
                          >
                            <Checkbox
                              checked={checked}
                              disabled={item.installed || Boolean(activeJob)}
                              onCheckedChange={() =>
                                toggleSkillId(item.id, item.installed)
                              }
                              className="mt-0.5"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate font-medium text-foreground">
                                  {item.name}
                                </span>
                                {item.installed && (
                                  <Badge
                                    variant="secondary"
                                    className="h-4 px-1.5 text-[10px] font-normal"
                                  >
                                    已安装
                                  </Badge>
                                )}
                              </div>
                              {item.summary && (
                                <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                                  {item.summary}
                                </p>
                              )}
                            </div>
                          </label>

                          {jobState && (
                            <div className="shrink-0 pt-0.5">
                              {jobState.status === "installing" ? (
                                <Spinner className="size-3.5 text-primary" />
                              ) : jobState.status === "installed" ||
                                jobState.status === "already_installed" ? (
                                <CheckCircle2Icon className="size-3.5 text-success-foreground" />
                              ) : jobState.status === "failed" ? (
                                <AlertCircleIcon className="size-3.5 text-destructive-foreground" />
                              ) : (
                                <span className="text-[11px] text-muted-foreground">
                                  排队中
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {jobState?.error && (
                          <p className="pl-6 text-[11px] text-destructive-foreground">
                            {formatSkillMarketplaceError(jobState.error)}
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>

                {!activeJob && bots.length > 0 && (
                  <Accordion value={bindOpen ? ["details"] : []} onValueChange={(value) => setBindOpen(value.length > 0)}>
                    <AccordionItem value="details" className="tonal-surface rounded-xl px-3">
                      <AccordionTrigger>
                        <span>
                          安装后同时绑定给智能体
                          {selectedBotIds.length > 0 ? `（${selectedBotIds.length}）` : ""}
                        </span>
                      </AccordionTrigger>
                      <AccordionContent className="mt-2 flex max-h-36 flex-col gap-1 overflow-y-auto rounded-lg bg-card p-2">
                        {bots.map((bot) => {
                          const checked = selectedBotIds.includes(bot.id)
                          return (
                            <label
                              key={bot.id}
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs hover:bg-muted/40"
                            >
                              <Checkbox
                                checked={checked}
                                onCheckedChange={() => toggleBotId(bot.id)}
                              />
                              <span className="truncate">{bot.name}</span>
                            </label>
                          )
                        })}
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                )}
              </div>
            </ScrollArea>

            <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border/70 px-5 py-3">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => onOpenChange(false)}
              >
                {activeJob?.status === "running" ? "后台继续安装" : "关闭"}
              </Button>

              {activeJob?.status === "running" ? (
                <Button type="button" size="sm" disabled>
                  <Spinner data-icon="inline-start" />
                  安装中 {activeJob.completed}/{activeJob.total}
                </Button>
              ) : failedItemIds.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={submitting}
                  onClick={() => void startInstall(failedItemIds)}
                >
                  <RefreshCwIcon data-icon="inline-start" className="size-3.5" />
                  {`重试失败项 (${failedItemIds.length})`}
                </Button>
              ) : activeJob?.status === "completed" ? (
                <Button type="button" size="sm" onClick={() => onOpenChange(false)}>
                  完成
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={selectedSkillIds.length === 0 || submitting}
                  onClick={() => void startInstall()}
                >
                  {submitting && <Spinner data-icon="inline-start" />}
                  {`开始安装 (${selectedSkillIds.length})`}
                </Button>
              )}
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
