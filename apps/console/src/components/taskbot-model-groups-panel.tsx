import * as React from "react"
import {
  ArrowLeftRightIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderKanbanIcon,
  PlusIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { BotAvatar } from "@/components/bot-avatar"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { RightSideDrawerShell } from "@/components/right-side-drawer-shell"
import {
  MemberError,
  MemberFooter,
  ModelGroupMemberPicker,
} from "@/components/model-group-member-picker"
import { ModelGroupDeckCard } from "@/components/model-group-deck-card"
import { ModelGroupBatchSwitchDialog } from "@/components/model-group-batch-switch-dialog"
import { TaskBotModelGroupDialogs } from "@/components/taskbot-model-group-dialogs"
import type { DualPickerSelection } from "@/components/provider-model-dual-picker"
import type { ModelCatalogProvider } from "@/components/model-picker-popover"
import { useI18n } from "@/lib/i18n"
import { GatewayApiError, type ModelGroupMembersResult, type TaskBot } from "@/lib/gateway-api"
import {
  defaultModelGroupStore,
  useModelGroupStore,
  type ModelGroupSpecInput,
} from "@/lib/taskbot-model-group-store"
import {
  showMemberRemovedUndoToast,
  switchModelGroupWithUndoToast,
} from "@/lib/taskbot-model-group-actions"
import {
  collectExpectedSourceRevisions,
  filterModelGroupsByQuery,
  groupBotsByModelGroup,
  memberSelection,
  modelDraftReady,
  sortModelGroupsForDeck,
  toModelDraft,
  type ModelGroupView,
  type ModelSpecDraft,
} from "@/components/taskbot-model-group-types"

const EMPTY_BOTS: TaskBot[] = []

export interface TaskBotModelGroupPanelActions {
  refresh: () => void
  openCreate: () => void
  openBatchSwitch: () => void
}

export function TaskBotModelGroupsPanel({
  active,
  bots,
  catalog,
  loadingBots,
  onRefreshBots,
  onActionsReady,
}: {
  active: boolean
  bots: TaskBot[]
  catalog: ModelCatalogProvider[]
  loadingBots: boolean
  onRefreshBots: (options?: { silent?: boolean }) => Promise<void>
  onActionsReady?: (actions: TaskBotModelGroupPanelActions | null) => void
}) {
  const { t } = useI18n()
  const store = useModelGroupStore(active)
  const groups = store.groups

  const [query, setQuery] = React.useState("")
  const [expandedGroupIds, setExpandedGroupIds] = React.useState<Set<string>>(() => new Set())
  const [ungroupedOpen, setUngroupedOpen] = React.useState(false)
  const [selectedUngroupedIds, setSelectedUngroupedIds] = React.useState<string[]>([])

  // 弹窗与抽屉状态
  const [createOpen, setCreateOpen] = React.useState(false)
  const [createName, setCreateName] = React.useState("")
  const [createDescription, setCreateDescription] = React.useState("")
  const [createModel, setCreateModel] = React.useState<ModelSpecDraft>({ provider: "", model: "" })
  const [createMembers, setCreateMembers] = React.useState<string[]>([])
  const [saving, setSaving] = React.useState(false)
  const [dialogError, setDialogError] = React.useState<string | null>(null)

  const [addOpen, setAddOpen] = React.useState(false)
  const [targetGroupId, setTargetGroupId] = React.useState("")
  const [addSelection, setAddSelection] = React.useState<string[]>([])

  const [deleteTarget, setDeleteTarget] = React.useState<ModelGroupView | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  const [editMetaTarget, setEditMetaTarget] = React.useState<ModelGroupView | null>(null)
  const [editMetaName, setEditMetaName] = React.useState("")
  const [editMetaDesc, setEditMetaDesc] = React.useState("")
  const [editMetaError, setEditMetaError] = React.useState<string | null>(null)
  const [savingMeta, setSavingMeta] = React.useState(false)

  const [batchOpen, setBatchOpen] = React.useState(false)
  const [batchSourceId, setBatchSourceId] = React.useState<string | undefined>(undefined)

  // O(B) 一次性预分组，避免每张卡片重复 filter 全量 bots
  const { botsByGroupId, ungroupedBots, ownerByBotId } = React.useMemo(
    () => groupBotsByModelGroup(bots, groups),
    [bots, groups]
  )

  // 写入回执先于 bots 列表抵达时，成员归属以共享分组快照为准
  const candidates = React.useMemo(
    () =>
      bots.map((bot) => {
        const owner = ownerByBotId.get(bot.id)
        return owner
          ? { ...bot, modelGroupId: owner.id, modelGroupName: owner.name }
          : bot
      }),
    [bots, ownerByBotId]
  )

  // 异常 Provider 统计（置顶应急迁移横幅）
  const unhealthySummary = React.useMemo(() => {
    const unhealthy = groups.filter((g) => g.providerHealth !== "ready")
    if (unhealthy.length === 0) return null
    const first = unhealthy[0]!
    const sameProviderGroups = unhealthy.filter(
      (g) => (g.providerConfigId || g.provider) === (first.providerConfigId || first.provider)
    )
    return {
      providerConfigId: first.providerConfigId || first.provider,
      providerName: first.providerDisplayName || first.provider,
      groupCount: sameProviderGroups.length,
      agentCount: sameProviderGroups.reduce((sum, g) => sum + g.memberCount, 0),
    }
  }, [groups])

  const orderedGroups = React.useMemo(() => {
    const filtered = filterModelGroupsByQuery(groups, query)
    return sortModelGroupsForDeck(filtered)
  }, [groups, query])

  const targetGroup = groups.find((g) => g.id === targetGroupId)

  const resetCreate = React.useCallback(() => {
    setCreateName("")
    setCreateDescription("")
    setCreateModel({ provider: "", model: "" })
    setCreateMembers([])
  }, [])

  const openCreate = React.useCallback(() => {
    setDialogError(null)
    setCreateOpen(true)
  }, [])

  const openBatchSwitch = React.useCallback((sourceProviderId?: string) => {
    setBatchSourceId(sourceProviderId)
    setBatchOpen(true)
  }, [])

  React.useEffect(() => {
    onActionsReady?.({
      refresh: () => void defaultModelGroupStore.fetchGroups(true),
      openCreate,
      openBatchSwitch: () => openBatchSwitch(),
    })
    return () => onActionsReady?.(null)
  }, [onActionsReady, openCreate, openBatchSwitch])

  // 切换卡片展开态（稳定引用，配合 React.memo）
  const handleToggleExpand = React.useCallback((groupId: string) => {
    setExpandedGroupIds((prev) => {
      const next = new Set(prev)
      if (next.has(groupId)) next.delete(groupId)
      else next.add(groupId)
      return next
    })
  }, [])

  const handleSwitchModel = React.useCallback(
    (group: ModelGroupView, next: DualPickerSelection, label?: string) => {
      void switchModelGroupWithUndoToast({
        group,
        nextSpec: next,
        targetLabel: label,
        t,
      })
    },
    [t]
  )

  const handleSwitchEffort = React.useCallback(
    (group: ModelGroupView, effort: string, modelLabel: string) => {
      // 读取最新乐观态（若存在），防快速连点「切模型 -> 切档」时覆盖回旧模型
      const optSpec = defaultModelGroupStore.getSnapshot().optimisticSpecByGroupId[group.id]
      const base = optSpec ?? {
        provider: group.provider,
        providerConfigId: group.providerConfigId,
        model: group.model ?? null,
      }
      void switchModelGroupWithUndoToast({
        group,
        nextSpec: {
          provider: base.provider,
          providerConfigId: base.providerConfigId,
          model: base.model ?? null,
          reasoningEffort: effort,
        },
        targetLabel: modelLabel,
        t,
      })
    },
    [t]
  )

  const handleRevertSpec = React.useCallback(
    (group: ModelGroupView, spec: ModelGroupSpecInput, label: string) => {
      void switchModelGroupWithUndoToast({
        group,
        nextSpec: spec,
        targetLabel: label,
        t,
      })
    },
    [t]
  )

  const handleOpenAddMembers = React.useCallback((group: ModelGroupView) => {
    setTargetGroupId(group.id)
    setAddSelection([])
    setDialogError(null)
    setAddOpen(true)
  }, [])

  const handleRemoveMember = React.useCallback(
    async (group: ModelGroupView, bot: TaskBot) => {
      try {
        const result = await defaultModelGroupStore.updateMembers(group.id, {
          removeBotIds: [bot.id],
          expectedRevision: group.revision,
        })
        showMemberRemovedUndoToast({
          groupId: group.id,
          groupName: group.name,
          botId: bot.id,
          botName: bot.name,
          expectedRevision: result.group.revision,
          t,
        })
      } catch (err) {
        toast.add({
          title: t("移出成员失败"),
          description: err instanceof Error ? err.message : t("请稍后重试"),
          type: "error",
        })
      }
    },
    [t]
  )

  const handleEditMeta = React.useCallback((group: ModelGroupView) => {
    setEditMetaTarget(group)
    setEditMetaName(group.name)
    setEditMetaDesc(group.description || "")
    setEditMetaError(null)
  }, [])

  const handleDuplicateGroup = React.useCallback((group: ModelGroupView) => {
    setCreateName(`${group.name} 2`)
    setCreateDescription(group.description || "")
    setCreateModel(toModelDraft(group))
    setCreateMembers([])
    setDialogError(null)
    setCreateOpen(true)
  }, [])

  const handleDeleteRequest = React.useCallback((group: ModelGroupView) => {
    setDialogError(null)
    setDeleteTarget(group)
  }, [])

  const handleRefreshConflict = React.useCallback((groupId: string) => {
    defaultModelGroupStore.clearGroupError(groupId)
    void defaultModelGroupStore.fetchGroups(true)
  }, [])

  async function refreshPicker() {
    if (saving) return
    setSaving(true)
    try {
      await Promise.all([
        defaultModelGroupStore.fetchGroups(true),
        onRefreshBots({ silent: true }),
      ])
      setDialogError(null)
    } catch {
      setDialogError(t("刷新失败，请重试"))
    } finally {
      setSaving(false)
    }
  }

  function formatMutationError(err: unknown): string {
    if (err instanceof GatewayApiError) {
      if (err.status === 404) return t("分组或智能体已删除，请刷新后重试")
      if (err.status === 409 && !err.code.includes("name")) {
        return t("分组或成员归属已变化，请刷新后重试")
      }
    }
    return err instanceof Error ? err.message : t("操作失败，请稍后重试")
  }

  async function runCreateOrAdd(
    action: () => Promise<ModelGroupMembersResult>,
    successTitle: string
  ) {
    setSaving(true)
    setDialogError(null)
    try {
      const result = await action()
      const moved = result.transferredBotIds?.length ?? 0
      const failed = result.materializedFailedBotIds?.length ?? 0
      toast.add({
        title: successTitle,
        description:
          failed > 0
            ? t(`${failed} 个成员同步失败，请稍后刷新核对`)
            : moved > 0
              ? `${t("跨组迁入")} · ${moved}`
              : undefined,
        type: failed > 0 ? "warning" : "success",
      })
      return true
    } catch (err) {
      if (err instanceof GatewayApiError && err.status === 409) {
        void defaultModelGroupStore.fetchGroups(true)
      }
      setDialogError(formatMutationError(err))
      return false
    } finally {
      setSaving(false)
    }
  }

  async function handleCreate() {
    if (!createName.trim() || !modelDraftReady(createModel) || saving) return
    const { allowTransfer, missing } = memberSelection(candidates, createMembers)
    if (missing) return
    const expectedSourceRevisions = allowTransfer
      ? collectExpectedSourceRevisions(candidates, createMembers, groups)
      : undefined
    const ok = await runCreateOrAdd(
      () =>
        defaultModelGroupStore.createGroup({
          name: createName.trim(),
          description: createDescription.trim(),
          provider: createModel.provider,
          providerConfigId: createModel.providerConfigId!,
          model: createModel.model ? createModel.model : null,
          reasoningEffort: createModel.reasoningEffort ? createModel.reasoningEffort : null,
          memberBotIds: createMembers,
          allowTransfer,
          transferFromOtherGroups: allowTransfer,
          ...(expectedSourceRevisions && Object.keys(expectedSourceRevisions).length > 0
            ? { expectedSourceRevisions }
            : {}),
        }),
      t("模型分组已创建")
    )
    if (ok) {
      setCreateOpen(false)
      resetCreate()
    }
  }

  async function handleAddMembersSubmit() {
    if (!targetGroup || addSelection.length === 0 || saving) return
    const { allowTransfer, selected, missing } = memberSelection(
      candidates,
      addSelection,
      targetGroup
    )
    if (missing) return
    const expectedSourceRevisions = allowTransfer
      ? collectExpectedSourceRevisions(candidates, addSelection, groups, targetGroup.id)
      : undefined
    const ok = await runCreateOrAdd(
      () =>
        defaultModelGroupStore.updateMembers(targetGroup.id, {
          addBotIds: addSelection,
          allowTransfer,
          transferFromOtherGroups: allowTransfer,
          expectedRevision: targetGroup.revision,
          ...(expectedSourceRevisions && Object.keys(expectedSourceRevisions).length > 0
            ? { expectedSourceRevisions }
            : {}),
        }),
      `${t("已添加成员")} · ${selected.length}`
    )
    if (ok) {
      setAddOpen(false)
      setAddSelection([])
    }
  }

  async function handleSaveMeta() {
    if (!editMetaTarget || !editMetaName.trim() || savingMeta) return
    setSavingMeta(true)
    setEditMetaError(null)
    try {
      await defaultModelGroupStore.updateGroupMeta(editMetaTarget.id, {
        name: editMetaName.trim(),
        description: editMetaDesc.trim(),
        expectedRevision: editMetaTarget.revision,
      })
      toast.add({ title: t("分组信息已保存"), type: "success" })
      setEditMetaTarget(null)
    } catch (err) {
      if (err instanceof GatewayApiError && err.status === 409) {
        void defaultModelGroupStore.fetchGroups(true)
        setEditMetaError(t("分组信息已被其他操作更新，请刷新后重试"))
      } else {
        setEditMetaError(err instanceof Error ? err.message : t("保存失败，请稍后重试"))
      }
    } finally {
      setSavingMeta(false)
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    setDialogError(null)
    try {
      await defaultModelGroupStore.deleteGroup(deleteTarget.id)
      setDeleteTarget(null)
      toast.add({
        title: t("模型分组已删除"),
        description: t("删除后，组内智能体不会被删除，将保留当前模型并转为独立配置。"),
        type: "info",
      })
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : t("删除分组失败"))
    } finally {
      setDeleting(false)
    }
  }

  async function handleJoinUngroupedBots(group: ModelGroupView, botIds: string[]) {
    if (botIds.length === 0) return
    try {
      await defaultModelGroupStore.updateMembers(group.id, {
        addBotIds: botIds,
        allowTransfer: false,
        transferFromOtherGroups: false,
        expectedRevision: group.revision,
      })
      setSelectedUngroupedIds((prev) => prev.filter((id) => !botIds.includes(id)))
      toast.add({
        title: t(`已将 ${botIds.length} 个智能体加入「${group.name}」`),
        type: "success",
      })
    } catch (err) {
      if (err instanceof GatewayApiError && err.status === 409) {
        void defaultModelGroupStore.fetchGroups(true)
      }
      toast.add({
        title: t("加入分组失败"),
        description: err instanceof Error ? err.message : t("请稍后重试"),
        type: "error",
      })
    }
  }

  const toggleUngroupedSelect = (botId: string) => {
    setSelectedUngroupedIds((prev) =>
      prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId]
    )
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-row overflow-hidden bg-background">
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 px-3 py-4 sm:px-6 sm:py-5">
          {store.error && (
            <Alert variant="destructive" role="alert">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>{store.error}</span>
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => void defaultModelGroupStore.fetchGroups(true)}
                >
                  {t("重试")}
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {/* 异常 Provider 一键迁移软底横幅 */}
          {unhealthySummary && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] bg-warning-soft px-3.5 py-2.5 text-xs text-warning-foreground"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <TriangleAlertIcon className="size-4 shrink-0" />
                <span className="wrap-anywhere">
                  {t(
                    `「${unhealthySummary.providerName}」当前不可用，影响 ${unhealthySummary.groupCount} 个分组（${unhealthySummary.agentCount} 个智能体）`
                  )}
                </span>
              </div>
              <Button
                size="xs"
                variant="secondary"
                className="shrink-0"
                onClick={() => openBatchSwitch(unhealthySummary.providerConfigId)}
              >
                <ArrowLeftRightIcon data-icon="inline-start" />
                {t("一键迁移")}
              </Button>
            </div>
          )}

          {/* 顶部工具栏（仅 >8 组展示轻过滤输入框） */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground tabular-nums">
              <span>{t("全部分组")}</span>
              <span>{groups.length}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {groups.length > 8 && (
                <InputGroup className="h-8 w-52 border-0 bg-muted/70 focus-within:bg-card">
                  <InputGroupAddon align="inline-start">
                    <SearchIcon className="size-3.5" />
                  </InputGroupAddon>
                  <InputGroupInput
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t("筛选分组或模型…")}
                    className="text-xs"
                  />
                </InputGroup>
              )}
              {groups.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="sm:hidden"
                  onClick={() => openBatchSwitch()}
                >
                  <ArrowLeftRightIcon data-icon="inline-start" />
                  {t("按 Provider 换源")}
                </Button>
              )}
            </div>
          </div>

          {/* 主列表：单列平铺控制通道卡 */}
          {store.loading && (loadingBots || groups.length === 0) ? (
            <div className="flex flex-col gap-2.5">
              <Skeleton className="h-20 w-full rounded-[14px]" />
              <Skeleton className="h-20 w-full rounded-[14px]" />
              <Skeleton className="h-20 w-full rounded-[14px]" />
            </div>
          ) : groups.length === 0 ? (
            <Empty className="border-0 py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FolderKanbanIcon />
                </EmptyMedia>
                <EmptyTitle>{t("创建第一个模型分组")}</EmptyTitle>
              </EmptyHeader>
              <Button onClick={openCreate}>
                <PlusIcon data-icon="inline-start" />
                {t("新建分组")}
              </Button>
            </Empty>
          ) : orderedGroups.length === 0 ? (
            <Empty className="border-0 py-12">
              <EmptyHeader>
                <EmptyTitle className="text-sm font-normal text-muted-foreground">
                  {t("没有匹配的模型分组")}
                </EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="flex flex-col gap-2.5">
              {orderedGroups.map((group) => (
                <ModelGroupDeckCard
                  key={group.id}
                  group={group}
                  members={botsByGroupId.get(group.id) ?? EMPTY_BOTS}
                  catalog={catalog}
                  pending={Boolean(store.pendingByGroupId[group.id])}
                  error={store.errorByGroupId[group.id]}
                  conflict={Boolean(store.conflictByGroupId[group.id])}
                  optimisticSpec={store.optimisticSpecByGroupId[group.id]}
                  expanded={expandedGroupIds.has(group.id)}
                  onToggleExpand={handleToggleExpand}
                  onSwitchModel={handleSwitchModel}
                  onSwitchEffort={handleSwitchEffort}
                  onRevertSpec={handleRevertSpec}
                  onAddMembers={handleOpenAddMembers}
                  onRemoveMember={handleRemoveMember}
                  onEditMeta={handleEditMeta}
                  onDuplicateGroup={handleDuplicateGroup}
                  onDeleteGroup={handleDeleteRequest}
                  onRefreshConflict={handleRefreshConflict}
                />
              ))}
            </div>
          )}

          {/* 底部折叠：独立智能体（未分组），支持单人加入与多选打包 */}
          {ungroupedBots.length > 0 && (
            <section className="mt-2 overflow-hidden rounded-[14px] bg-card shadow-2xs">
              <button
                type="button"
                aria-expanded={ungroupedOpen}
                onClick={() => setUngroupedOpen((prev) => !prev)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50"
              >
                <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground tabular-nums">
                  {ungroupedOpen ? (
                    <ChevronDownIcon className="size-4" />
                  ) : (
                    <ChevronRightIcon className="size-4" />
                  )}
                  {t("独立智能体")} · {ungroupedBots.length}
                </span>
                <span className="text-[11.5px] text-muted-foreground">
                  {ungroupedOpen ? t("收起") : t("展开归组")}
                </span>
              </button>

              {ungroupedOpen && (
                <div className="flex flex-col gap-1 border-t border-border/50 px-3 py-2.5">
                  {selectedUngroupedIds.length > 0 && (
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-info-soft px-3 py-2 text-xs text-info-foreground">
                      <span className="flex items-center gap-2 tabular-nums">
                        <span>{t("已选")} {selectedUngroupedIds.length}</span>
                        <button
                          type="button"
                          onClick={() => setSelectedUngroupedIds([])}
                          className="text-[11.5px] underline-offset-2 hover:underline"
                        >
                          {t("清空")}
                        </button>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => {
                            resetCreate()
                            setCreateMembers([...selectedUngroupedIds])
                            setDialogError(null)
                            setCreateOpen(true)
                          }}
                        >
                          {t("打包新建分组")}
                        </Button>
                        {groups.length > 0 && (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button size="xs" variant="secondary">
                                  {t("加入分组")}
                                  <ChevronDownIcon data-icon="inline-end" />
                                </Button>
                              }
                            />
                            <DropdownMenuContent align="end">
                              <DropdownMenuGroup>
                                {groups.map((g) => (
                                  <DropdownMenuItem
                                    key={g.id}
                                    onClick={() =>
                                      void handleJoinUngroupedBots(g, selectedUngroupedIds)
                                    }
                                  >
                                    <span data-i18n-ignore="true">{g.name}</span>
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuGroup>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    </div>
                  )}

                  {ungroupedBots.map((bot) => {
                    const checked = selectedUngroupedIds.includes(bot.id)
                    return (
                      <div
                        key={bot.id}
                        className="flex items-center gap-2.5 rounded-[10px] px-2 py-2 transition-colors hover:bg-muted/50"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggleUngroupedSelect(bot.id)}
                          aria-label={bot.name}
                        />
                        <BotAvatar avatar={bot.avatar} seed={bot.id} size="xs" />
                        <div className="flex min-w-0 flex-1 flex-col leading-tight">
                          <span
                            data-i18n-ignore="true"
                            className="truncate text-xs font-medium text-foreground"
                          >
                            {bot.name}
                          </span>
                          <span
                            data-i18n-ignore="true"
                            className="truncate text-[11px] text-muted-foreground"
                          >
                            {[bot.provider, bot.model || t("默认模型")].filter(Boolean).join(" · ")}
                          </span>
                        </div>
                        {groups.length > 0 && (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button size="xs" variant="ghost">
                                  {t("加入分组")}
                                  <ChevronDownIcon data-icon="inline-end" />
                                </Button>
                              }
                            />
                            <DropdownMenuContent align="end">
                              <DropdownMenuGroup>
                                {groups.map((g) => (
                                  <DropdownMenuItem
                                    key={g.id}
                                    onClick={() => void handleJoinUngroupedBots(g, [bot.id])}
                                  >
                                    <span data-i18n-ignore="true">{g.name}</span>
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuGroup>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </ScrollArea>

      {/* 添加成员右侧抽屉（允许直接跨组调入） */}
      <RightSideDrawerShell
        open={addOpen}
        ariaLabel={t("添加智能体")}
        title={t("添加智能体")}
        backAriaLabel={t("返回")}
        closeAriaLabel={t("关闭")}
        headerExtra={
          <span data-i18n-ignore="true" className="truncate text-xs text-muted-foreground">
            {targetGroup?.name}
          </span>
        }
        widthClassName="md:w-[460px] xl:w-[480px]"
        innerWidthClassName="xl:w-[480px] xl:max-w-full"
        closeOnEscape={!saving}
        onRequestClose={() => {
          if (saving) return
          setDialogError(null)
          setAddOpen(false)
        }}
      >
        {addOpen && (
          <>
            <MemberError
              message={targetGroup ? dialogError : t("目标分组已删除")}
              onRefresh={refreshPicker}
              saving={saving}
            />
            <ModelGroupMemberPicker
              mode="add"
              bots={candidates}
              catalog={catalog}
              target={targetGroup}
              ids={addSelection}
              setIds={setAddSelection}
              saving={saving}
            />
            <MemberFooter
              bots={candidates}
              ids={addSelection}
              target={targetGroup}
              saving={saving}
              disabled={!targetGroup}
              onCancel={() => {
                if (saving) return
                setDialogError(null)
                setAddOpen(false)
              }}
              onSubmit={() => void handleAddMembersSubmit()}
            />
          </>
        )}
      </RightSideDrawerShell>

      {/* 编辑名称与说明轻弹窗 */}
      <Dialog
        open={Boolean(editMetaTarget)}
        onOpenChange={(open) => {
          if (!open && !savingMeta) setEditMetaTarget(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("编辑名称与说明")}</DialogTitle>
          </DialogHeader>
          {editMetaError && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{editMetaError}</AlertDescription>
            </Alert>
          )}
          <FieldGroup className="tonal-form gap-4">
            <Field>
              <FieldLabel htmlFor="edit-model-group-name">{t("分组名称")}</FieldLabel>
              <Input
                id="edit-model-group-name"
                value={editMetaName}
                maxLength={40}
                disabled={savingMeta}
                onChange={(e) => setEditMetaName(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="edit-model-group-desc">{t("说明（可选）")}</FieldLabel>
              <Input
                id="edit-model-group-desc"
                value={editMetaDesc}
                maxLength={200}
                placeholder={t("用途或职责范围")}
                disabled={savingMeta}
                onChange={(e) => setEditMetaDesc(e.target.value)}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={savingMeta}
              onClick={() => setEditMetaTarget(null)}
            >
              {t("取消")}
            </Button>
            <Button
              disabled={savingMeta || !editMetaName.trim()}
              onClick={() => void handleSaveMeta()}
            >
              {savingMeta && <Spinner data-icon="inline-start" />}
              {t("保存")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 按 Provider 批量原子换源弹窗 */}
      <ModelGroupBatchSwitchDialog
        open={batchOpen}
        onOpenChange={setBatchOpen}
        groups={groups}
        catalog={catalog}
        initialSourceProviderConfigId={batchSourceId}
      />

      {/* 新建与删除弹窗 */}
      <TaskBotModelGroupDialogs
        catalog={catalog}
        bots={candidates}
        onRefresh={refreshPicker}
        createOpen={createOpen}
        setCreateOpen={setCreateOpen}
        createName={createName}
        setCreateName={setCreateName}
        createDescription={createDescription}
        setCreateDescription={setCreateDescription}
        createModel={createModel}
        setCreateModel={setCreateModel}
        createMembers={createMembers}
        setCreateMembers={setCreateMembers}
        saving={saving}
        deleteOpen={Boolean(deleteTarget)}
        setDeleteOpen={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        deleting={deleting}
        dialogError={dialogError}
        clearDialogError={() => setDialogError(null)}
        onCreate={() => void handleCreate()}
        onDelete={() => void handleConfirmDelete()}
        resetCreate={resetCreate}
      />
    </div>
  )
}
