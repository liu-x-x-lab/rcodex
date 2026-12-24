import * as React from "react"
import { AlertCircleIcon, PlusIcon, SearchIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "@/components/ui/toast"
import type { BotGroup, TaskBot } from "@/lib/gateway-api"
import { memoryV2Api } from "@/lib/memory-api"
import { platformApi } from "@/lib/platform-api"
import {
  ALL_SKILL_TARGET_RUNTIMES,
  normalizeSkillRuntimes,
  serializeSelectedSkillRuntimes,
  SKILL_BINDING_MAX_ITEMS,
  SKILL_RUNTIME_OPTIONS,
  skillCenterApi,
  summarizeScopedSkillBindings,
  type SkillBindings,
  type SkillCenterSkillView,
  type SkillTargetRuntime,
} from "@/lib/skill-center-api"
import { cn } from "@/lib/utils"

interface KnownProjectOption {
  projectId: string
  name: string
  canonicalRepoRoot?: string
}

interface SkillBindingsDrawerProps {
  skill: SkillCenterSkillView | null
  bots: TaskBot[]
  groups: BotGroup[]
  onOpenChange: (open: boolean) => void
  onSaved: (item: SkillCenterSkillView) => void
}

type BindingDimensionTab = "projects" | "workspaces" | "bots" | "groups"

export function SkillBindingsDrawer({
  skill,
  bots,
  groups,
  onOpenChange,
  onSaved,
}: SkillBindingsDrawerProps) {
  const [scope, setScope] = React.useState<"global" | "scoped">("global")
  const [projectIds, setProjectIds] = React.useState<string[]>([])
  const [workspacePaths, setWorkspacePaths] = React.useState<string[]>([])
  const [botIds, setBotIds] = React.useState<string[]>([])
  const [groupIds, setGroupIds] = React.useState<string[]>([])
  const [runtimes, setRuntimes] = React.useState<SkillTargetRuntime[]>([
    ...ALL_SKILL_TARGET_RUNTIMES,
  ])
  const [targetTab, setTargetTab] = React.useState<BindingDimensionTab>("projects")
  const [search, setSearch] = React.useState("")
  const [manualProjectInput, setManualProjectInput] = React.useState("")
  const [workspaceInput, setWorkspaceInput] = React.useState("")
  const [workspaceError, setWorkspaceError] = React.useState("")
  const [knownProjects, setKnownProjects] = React.useState<KnownProjectOption[]>([])
  const [loadingProjects, setLoadingProjects] = React.useState(false)
  const [runtimeHint, setRuntimeHint] = React.useState("")
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => {
    if (!skill) return
    setScope(skill.bindings?.scope === "scoped" ? "scoped" : "global")
    setProjectIds([...(skill.bindings?.projectIds ?? [])])
    setWorkspacePaths([...(skill.bindings?.workspacePaths ?? [])])
    setBotIds([...(skill.bindings?.botIds ?? [])])
    setGroupIds([...(skill.bindings?.groupIds ?? [])])
    setRuntimes(normalizeSkillRuntimes(skill.bindings?.runtimes))
    setTargetTab("projects")
    setSearch("")
    setManualProjectInput("")
    setWorkspaceInput("")
    setWorkspaceError("")
    setRuntimeHint("")
  }, [skill])

  React.useEffect(() => {
    if (!skill) return
    const controller = new AbortController()
    setLoadingProjects(true)
    void Promise.all([
      memoryV2Api.getStatus(controller.signal).catch(() => null),
      platformApi.listMemoryProjects(controller.signal).catch(() => null),
    ])
      .then(([v2Status, legacyProjects]) => {
        if (controller.signal.aborted) return
        const byId = new Map<string, KnownProjectOption>()
        for (const p of v2Status?.facets?.projects ?? []) {
          if (!p.projectId) continue
          byId.set(p.projectId, {
            projectId: p.projectId,
            name: p.name || p.projectId,
            canonicalRepoRoot: p.canonicalRepoRoot,
          })
        }
        for (const p of legacyProjects?.projects ?? []) {
          if (!p.id || byId.has(p.id)) continue
          byId.set(p.id, {
            projectId: p.id,
            name: p.name || p.id,
            canonicalRepoRoot: p.workspacePaths?.[0],
          })
        }
        setKnownProjects(Array.from(byId.values()))
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingProjects(false)
        }
      })
    return () => controller.abort()
  }, [skill])

  const normalizedQuery = search.trim().toLowerCase()
  const knownProjectIdsSet = React.useMemo(
    () => new Set(knownProjects.map((p) => p.projectId)),
    [knownProjects],
  )
  const customSelectedProjectIds = React.useMemo(
    () => projectIds.filter((id) => !knownProjectIdsSet.has(id)),
    [projectIds, knownProjectIdsSet],
  )

  const filteredProjects = normalizedQuery
    ? knownProjects.filter(
        (p) =>
          p.name.toLowerCase().includes(normalizedQuery) ||
          p.projectId.toLowerCase().includes(normalizedQuery) ||
          (p.canonicalRepoRoot || "").toLowerCase().includes(normalizedQuery),
      )
    : knownProjects

  const filteredBots = normalizedQuery
    ? bots.filter(
        (b) =>
          (b.name || "").toLowerCase().includes(normalizedQuery) ||
          (b.description || "").toLowerCase().includes(normalizedQuery) ||
          b.id.toLowerCase().includes(normalizedQuery),
      )
    : bots

  const filteredGroups = normalizedQuery
    ? groups.filter(
        (g) =>
          (g.name || "").toLowerCase().includes(normalizedQuery) ||
          g.id.toLowerCase().includes(normalizedQuery),
      )
    : groups

  const toggleBoundedId = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    id: string,
    checked: boolean,
  ) => {
    setter((prev) => {
      if (!checked) return prev.filter((item) => item !== id)
      if (prev.includes(id)) return prev
      if (prev.length >= SKILL_BINDING_MAX_ITEMS) {
        toast.add({ title: `单维度最多绑定 ${SKILL_BINDING_MAX_ITEMS} 项`, type: "warning" })
        return prev
      }
      return [...prev, id]
    })
  }

  const toggleRuntime = (id: SkillTargetRuntime, checked: boolean) => {
    setRuntimes((prev) => {
      if (checked) {
        setRuntimeHint("")
        return prev.includes(id) ? prev : [...prev, id]
      }
      const next = prev.filter((item) => item !== id)
      if (next.length === 0) {
        setRuntimeHint("至少保留一个生效引擎")
        return prev
      }
      setRuntimeHint("")
      return next
    })
  }

  const handleAddManualProject = () => {
    const trimmed = manualProjectInput.trim()
    if (!trimmed) return
    if (projectIds.includes(trimmed)) {
      setManualProjectInput("")
      return
    }
    if (projectIds.length >= SKILL_BINDING_MAX_ITEMS) {
      toast.add({ title: `项目最多绑定 ${SKILL_BINDING_MAX_ITEMS} 项`, type: "warning" })
      return
    }
    setProjectIds((prev) => [...prev, trimmed])
    setManualProjectInput("")
  }

  const handleAddWorkspacePath = () => {
    const trimmed = workspaceInput.trim()
    if (!trimmed) {
      setWorkspaceError("请输入工作区绝对路径")
      return
    }
    if (!trimmed.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(trimmed)) {
      setWorkspaceError("请输入以 / 或盘符开头的绝对路径")
      return
    }
    if (workspacePaths.includes(trimmed)) {
      setWorkspaceInput("")
      setWorkspaceError("")
      return
    }
    if (workspacePaths.length >= SKILL_BINDING_MAX_ITEMS) {
      setWorkspaceError(`工作区目录最多绑定 ${SKILL_BINDING_MAX_ITEMS} 项`)
      return
    }
    setWorkspacePaths((prev) => [...prev, trimmed])
    setWorkspaceInput("")
    setWorkspaceError("")
  }

  const bindingsSummary = summarizeScopedSkillBindings({
    scope,
    projectIds,
    workspacePaths,
    botIds,
    groupIds,
  })
  const saveBlockedByEmptyScope = scope === "scoped" && bindingsSummary.isEmptyScoped
  const allRuntimesSelected = runtimes.length >= ALL_SKILL_TARGET_RUNTIMES.length

  const handleSave = async () => {
    if (!skill || saving || saveBlockedByEmptyScope) return
    setSaving(true)
    const serializedRuntimes = serializeSelectedSkillRuntimes(runtimes)
    const bindings: SkillBindings = {
      scope,
      ...(serializedRuntimes ? { runtimes: serializedRuntimes } : {}),
      ...(scope === "scoped" && projectIds.length > 0 ? { projectIds } : {}),
      ...(scope === "scoped" && workspacePaths.length > 0 ? { workspacePaths } : {}),
      ...(scope === "scoped" && botIds.length > 0 ? { botIds } : {}),
      ...(scope === "scoped" && groupIds.length > 0 ? { groupIds } : {}),
    }
    try {
      const resp = await skillCenterApi.updateSkill(skill.id, { bindings })
      toast.add({ title: "已保存技能分配", type: "success" })
      onOpenChange(false)
      onSaved(resp.item)
    } catch (err) {
      toast.add({
        title: "保存分配失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open={Boolean(skill)}
      onOpenChange={(next) => {
        if (!saving && !next) onOpenChange(false)
      }}
    >
      <SheetContent
        side="right"
        showCloseButton={!saving}
        className="tonal-form bg-background flex w-full flex-col gap-0 p-0 sm:max-w-[440px]"
      >
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle className="truncate text-sm font-semibold">
            {skill ? `分配「${skill.name || skill.id}」` : "分配技能"}
          </SheetTitle>
        </SheetHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <Tabs
            value={scope}
            onValueChange={(next) => {
              if (next === "global" || next === "scoped") setScope(next)
            }}
          >
            <TabsList className="w-full" aria-label="生效范围">
              <TabsTrigger value="global" className="flex-1 text-xs">
                全局生效
              </TabsTrigger>
              <TabsTrigger value="scoped" className="flex-1 text-xs">
                指定范围
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">生效引擎</span>
              {!allRuntimesSelected && (
                <button
                  type="button"
                  onClick={() => {
                    setRuntimes([...ALL_SKILL_TARGET_RUNTIMES])
                    setRuntimeHint("")
                  }}
                  className="text-[11px] font-medium text-primary hover:underline"
                >
                  全选
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {SKILL_RUNTIME_OPTIONS.map((rt) => (
                <Label
                  key={rt.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg bg-card px-2.5 py-1.5 text-xs font-normal"
                >
                  <Checkbox
                    checked={runtimes.includes(rt.id)}
                    onCheckedChange={(checked) => toggleRuntime(rt.id, Boolean(checked))}
                  />
                  <span className="truncate">{rt.label}</span>
                </Label>
              ))}
            </div>
            {runtimeHint && (
              <div className="text-[11px] text-warning-foreground">{runtimeHint}</div>
            )}
          </div>

          {scope === "scoped" && (
            <div className="space-y-3">
              <Tabs
                value={targetTab}
                onValueChange={(v) => {
                  if (v === "projects" || v === "workspaces" || v === "bots" || v === "groups") {
                    setTargetTab(v)
                    setSearch("")
                  }
                }}
              >
                <TabsList className="grid w-full grid-cols-4">
                  <TabsTrigger value="projects" className="px-1.5 text-[11px]">
                    {`项目 (${projectIds.length})`}
                  </TabsTrigger>
                  <TabsTrigger value="workspaces" className="px-1.5 text-[11px]">
                    {`目录 (${workspacePaths.length})`}
                  </TabsTrigger>
                  <TabsTrigger value="bots" className="px-1.5 text-[11px]">
                    {`智能体 (${botIds.length})`}
                  </TabsTrigger>
                  <TabsTrigger value="groups" className="px-1.5 text-[11px]">
                    {`协作群 (${groupIds.length})`}
                  </TabsTrigger>
                </TabsList>
              </Tabs>

              {targetTab !== "workspaces" && (
                <div className="relative">
                  <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={
                      targetTab === "projects"
                        ? "搜索项目…"
                        : targetTab === "bots"
                          ? "搜索智能体…"
                          : "搜索协作群…"
                    }
                    className="h-8 pl-8 text-xs"
                  />
                </div>
              )}

              {targetTab === "projects" && (
                <div className="space-y-2">
                  {customSelectedProjectIds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {customSelectedProjectIds.map((pid) => (
                        <span
                          key={pid}
                          className="inline-flex items-center gap-1 rounded-md bg-primary/8 px-2 py-0.5 font-mono text-[11px] text-foreground"
                        >
                          <span className="max-w-48 truncate" title={pid}>
                            {pid}
                          </span>
                          <button
                            type="button"
                            aria-label={`移除项目 ${pid}`}
                            onClick={() => toggleBoundedId(setProjectIds, pid, false)}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <XIcon className="size-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  {loadingProjects && knownProjects.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 py-5 text-xs text-muted-foreground">
                      <Spinner />
                      正在加载项目列表…
                    </div>
                  ) : filteredProjects.length === 0 ? (
                    <div className="py-4 text-center text-xs text-muted-foreground">
                      暂无匹配项目
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {filteredProjects.map((project) => {
                        const checked = projectIds.includes(project.projectId)
                        return (
                          <Label
                            key={project.projectId}
                            className="flex cursor-pointer items-center gap-2.5 rounded-lg bg-card px-3 py-2 text-xs font-normal"
                          >
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(val) =>
                                toggleBoundedId(setProjectIds, project.projectId, Boolean(val))
                              }
                            />
                            <div className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate font-medium text-foreground">
                                {project.name}
                              </span>
                              {project.canonicalRepoRoot && (
                                <span
                                  title={project.canonicalRepoRoot}
                                  className="truncate font-mono text-[11px] text-muted-foreground"
                                >
                                  {project.canonicalRepoRoot}
                                </span>
                              )}
                            </div>
                          </Label>
                        )
                      })}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 pt-1">
                    <Input
                      value={manualProjectInput}
                      onChange={(e) => setManualProjectInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault()
                          handleAddManualProject()
                        }
                      }}
                      placeholder="输入项目 ID 后回车添加"
                      className="h-8 flex-1 font-mono text-xs"
                    />
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      disabled={!manualProjectInput.trim()}
                      onClick={handleAddManualProject}
                    >
                      <PlusIcon className="size-3.5" />
                      添加
                    </Button>
                  </div>
                </div>
              )}

              {targetTab === "workspaces" && (
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <Input
                        value={workspaceInput}
                        onChange={(e) => {
                          setWorkspaceInput(e.target.value)
                          if (workspaceError) setWorkspaceError("")
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault()
                            handleAddWorkspacePath()
                          }
                        }}
                        placeholder="输入工作区绝对路径，如 /data/my-repo"
                        className="h-8 flex-1 font-mono text-xs"
                      />
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        onClick={handleAddWorkspacePath}
                      >
                        <PlusIcon className="size-3.5" />
                        添加
                      </Button>
                    </div>
                    {workspaceError && (
                      <div className="text-[11px] text-destructive">{workspaceError}</div>
                    )}
                  </div>

                  {workspacePaths.length === 0 ? (
                    <div className="py-5 text-center text-xs text-muted-foreground">
                      未添加工作区路径
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {workspacePaths.map((dirPath) => (
                        <div
                          key={dirPath}
                          className="flex items-center justify-between gap-2 rounded-lg bg-card px-3 py-2 text-xs"
                        >
                          <span
                            title={dirPath}
                            className="min-w-0 flex-1 truncate font-mono text-foreground"
                          >
                            {dirPath}
                          </span>
                          <button
                            type="button"
                            aria-label={`移除工作区 ${dirPath}`}
                            onClick={() => toggleBoundedId(setWorkspacePaths, dirPath, false)}
                            className="shrink-0 text-muted-foreground hover:text-destructive"
                          >
                            <XIcon className="size-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {targetTab === "bots" && (
                <div className="space-y-1.5">
                  {filteredBots.length === 0 ? (
                    <div className="py-6 text-center text-xs text-muted-foreground">
                      暂无匹配智能体
                    </div>
                  ) : (
                    filteredBots.map((bot) => {
                      const checked = botIds.includes(bot.id)
                      return (
                        <Label
                          key={bot.id}
                          className="flex cursor-pointer items-center gap-2.5 rounded-lg bg-card px-3 py-2 text-xs font-normal"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(val) =>
                              toggleBoundedId(setBotIds, bot.id, Boolean(val))
                            }
                          />
                          <div className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate font-medium text-foreground">{bot.name}</span>
                            {bot.description && (
                              <span className="truncate text-[11px] text-muted-foreground">
                                {bot.description}
                              </span>
                            )}
                          </div>
                        </Label>
                      )
                    })
                  )}
                </div>
              )}

              {targetTab === "groups" && (
                <div className="space-y-1.5">
                  {filteredGroups.length === 0 ? (
                    <div className="py-6 text-center text-xs text-muted-foreground">
                      暂无匹配协作群
                    </div>
                  ) : (
                    filteredGroups.map((group) => {
                      const checked = groupIds.includes(group.id)
                      return (
                        <Label
                          key={group.id}
                          className="flex cursor-pointer items-center gap-2.5 rounded-lg bg-card px-3 py-2 text-xs font-normal"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(val) =>
                              toggleBoundedId(setGroupIds, group.id, Boolean(val))
                            }
                          />
                          <span className="truncate font-medium text-foreground">{group.name}</span>
                        </Label>
                      )
                    })
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="border-t">
          {scope === "scoped" && (
            <div
              className={cn(
                "flex items-center gap-1.5 border-b border-border/60 px-5 py-2 text-xs",
                bindingsSummary.isEmptyScoped
                  ? "bg-warning-soft text-warning-foreground"
                  : "bg-muted/35 text-muted-foreground",
              )}
            >
              {bindingsSummary.isEmptyScoped && (
                <AlertCircleIcon className="size-3.5 shrink-0" />
              )}
              <span className="truncate">{bindingsSummary.conditionSummary}</span>
            </div>
          )}

          <SheetFooter className="flex-row justify-end gap-2 px-5 py-3.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saving || saveBlockedByEmptyScope}
              onClick={() => void handleSave()}
            >
              {saving && <Spinner data-icon="inline-start" />}
              保存
            </Button>
          </SheetFooter>
        </div>
      </SheetContent>
    </Sheet>
  )
}
