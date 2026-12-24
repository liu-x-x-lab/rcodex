import * as React from "react"
import {
  GatewayApiError,
  gatewayApi,
  type BatchSwitchModelGroupsInput,
  type BatchSwitchModelGroupsResult,
  type ModelGroupMembersResult,
  type TaskBotModelGroup,
} from "./gateway-api.ts"
import {
  getActiveRemoteNode,
  subscribeRemoteNodeSelection,
} from "./remote-node-selection.ts"

export const MODEL_GROUP_TTL_MS = 15_000
export const MODEL_GROUP_POLL_MS = 30_000

export interface RemoteNodeSnapshot {
  id: string
  epoch: number
  signal?: AbortSignal
}

export interface ModelGroupSpecInput {
  provider: string
  providerConfigId: string
  model?: string | null
  reasoningEffort?: string | null
}

export interface ModelGroupSwitchResult {
  ok: boolean
  group?: TaskBotModelGroup
  updatedBotIds: string[]
  deferredRunningBotIds: string[]
  skippedOverrideBotIds: string[]
  materializedFailedBotIds: string[]
  stale?: boolean
  conflict?: boolean
  error?: string
  undoToken?: string
}

export interface ModelGroupUndoSnapshot {
  token: string
  groupId: string
  nodeEpoch: number
  previousSpec: ModelGroupSpecInput
  expectedRevision: number
  toastId?: string
}

export interface ModelGroupRemoveUndoSnapshot {
  token: string
  groupId: string
  botId: string
  nodeEpoch: number
  expectedRevision: number
  toastId?: string
}

export interface ToastControllerLike {
  close: (id?: string) => void
}

export interface ModelGroupStoreSnapshot {
  groups: TaskBotModelGroup[]
  groupsById: ReadonlyMap<string, TaskBotModelGroup>
  ownerByBotId: ReadonlyMap<string, TaskBotModelGroup>
  loaded: boolean
  loading: boolean
  error: string | null
  pendingByGroupId: Readonly<Record<string, boolean>>
  errorByGroupId: Readonly<Record<string, string>>
  conflictByGroupId: Readonly<Record<string, boolean>>
  /** 仅用于展示的乐观覆盖值（单组串行队列期间平滑显示用户最新意向） */
  optimisticSpecByGroupId: Readonly<Record<string, ModelGroupSpecInput>>
  wsConnected: boolean
  nodeEpoch: number
}

export interface ModelGroupPatchResponse {
  ok: boolean
  group: TaskBotModelGroup
  updatedBotIds: string[]
  deferredRunningBotIds: string[]
  skippedOverrideBotIds: string[]
  materializedFailedBotIds: string[]
}

export interface ModelGroupStoreDeps {
  listGroups?: (signal?: AbortSignal) => Promise<{ ok: boolean; groups: TaskBotModelGroup[] }>
  patchGroup?: (
    groupId: string,
    input: {
      name?: string
      description?: string
      provider?: string
      providerConfigId?: string
      model?: string | null
      reasoningEffort?: string | null
      expectedRevision?: number
    }
  ) => Promise<ModelGroupPatchResponse>
  createGroup?: typeof gatewayApi.createTaskBotModelGroup
  deleteGroup?: typeof gatewayApi.deleteTaskBotModelGroup
  updateMembers?: typeof gatewayApi.updateTaskBotModelGroupMembers
  batchSwitch?: (input: BatchSwitchModelGroupsInput) => Promise<BatchSwitchModelGroupsResult>
  getActiveRemoteNode?: () => RemoteNodeSnapshot
  subscribeRemoteNodeSelection?: (listener: () => void) => () => void
  toastController?: ToastControllerLike
  now?: () => number
  ttlMs?: number
  wsDebounceMs?: number
  onExternalBotsNeedRefresh?: () => void
}

interface QueuedSwitchIntent {
  kind: "switch"
  spec: ModelGroupSpecInput
  previousSpecForUndo: ModelGroupSpecInput
  resolve: (result: ModelGroupSwitchResult) => void
}

interface QueuedUndoIntent {
  kind: "undo"
  entry: ModelGroupUndoSnapshot
  resolve: (result: ModelGroupSwitchResult) => void
}

type QueuedGroupIntent = QueuedSwitchIntent | QueuedUndoIntent

interface GroupQueueState {
  running: boolean
  queued?: QueuedGroupIntent
}

function buildIndices(groups: TaskBotModelGroup[]) {
  const groupsById = new Map<string, TaskBotModelGroup>()
  const ownerByBotId = new Map<string, TaskBotModelGroup>()
  for (const group of groups) {
    groupsById.set(group.id, group)
    for (const botId of group.memberBotIds) {
      ownerByBotId.set(botId, group)
    }
  }
  return { groupsById, ownerByBotId }
}

function specEqual(a: ModelGroupSpecInput, b: ModelGroupSpecInput): boolean {
  return (
    a.provider === b.provider &&
    a.providerConfigId === b.providerConfigId &&
    (a.model ?? null) === (b.model ?? null) &&
    (a.reasoningEffort ?? null) === (b.reasoningEffort ?? null)
  )
}

function normalizeSpec(spec: ModelGroupSpecInput): ModelGroupSpecInput {
  return {
    provider: spec.provider,
    providerConfigId: spec.providerConfigId,
    model: spec.model ? spec.model : null,
    reasoningEffort: spec.reasoningEffort ? spec.reasoningEffort : null,
  }
}

function isConflictError(err: unknown): boolean {
  if (err instanceof GatewayApiError && err.status === 409) return true
  if (typeof err === "object" && err !== null && "status" in err) {
    return (err as { status?: number }).status === 409
  }
  return false
}

export function createTaskBotModelGroupStore(deps: ModelGroupStoreDeps = {}) {
  const listGroupsRemote =
    deps.listGroups ?? ((signal?: AbortSignal) => gatewayApi.listTaskBotModelGroups(signal))
  const patchGroupRemote =
    deps.patchGroup ??
    ((groupId: string, input: Parameters<typeof gatewayApi.updateTaskBotModelGroup>[1]) =>
      gatewayApi.updateTaskBotModelGroup(groupId, input))
  const createGroupRemote = deps.createGroup ?? gatewayApi.createTaskBotModelGroup
  const deleteGroupRemote = deps.deleteGroup ?? gatewayApi.deleteTaskBotModelGroup
  const updateMembersRemote = deps.updateMembers ?? gatewayApi.updateTaskBotModelGroupMembers
  const batchSwitchRemote = deps.batchSwitch ?? gatewayApi.batchSwitchTaskBotModelGroups
  const readActiveNode = deps.getActiveRemoteNode ?? getActiveRemoteNode
  const onNodeSelectionChange = deps.subscribeRemoteNodeSelection ?? subscribeRemoteNodeSelection
  const now = deps.now ?? (() => Date.now())
  const ttlMs = deps.ttlMs ?? MODEL_GROUP_TTL_MS
  const wsDebounceMs = deps.wsDebounceMs ?? 250
  let toastController: ToastControllerLike | undefined = deps.toastController
  let botsRefreshListener: (() => void) | undefined = deps.onExternalBotsNeedRefresh

  let loadedAt: number | null = null
  let mutationEpoch = 0
  let undoSeq = 0
  let wsDebounceTimer: ReturnType<typeof setTimeout> | null = null
  let wsDirtyPending = false
  let inFlightList: {
    promise: Promise<TaskBotModelGroup[]>
    nodeEpoch: number
    mutationEpoch: number
  } | null = null

  const queues = new Map<string, GroupQueueState>()
  const activeSwitchUndoByGroup = new Map<string, ModelGroupUndoSnapshot>()
  const activeRemoveUndoByKey = new Map<string, ModelGroupRemoveUndoSnapshot>()
  const listeners = new Set<() => void>()

  let snapshot: ModelGroupStoreSnapshot = {
    groups: [],
    groupsById: new Map(),
    ownerByBotId: new Map(),
    loaded: false,
    loading: false,
    error: null,
    pendingByGroupId: {},
    errorByGroupId: {},
    conflictByGroupId: {},
    optimisticSpecByGroupId: {},
    wsConnected: false,
    nodeEpoch: readActiveNode().epoch,
  }

  function emit() {
    for (const listener of listeners) listener()
  }

  function setSnapshot(partial: Partial<ModelGroupStoreSnapshot>) {
    const nextGroups = partial.groups ?? snapshot.groups
    const indices =
      partial.groups !== undefined
        ? buildIndices(nextGroups)
        : { groupsById: snapshot.groupsById, ownerByBotId: snapshot.ownerByBotId }
    snapshot = {
      ...snapshot,
      ...partial,
      groups: nextGroups,
      groupsById: indices.groupsById,
      ownerByBotId: indices.ownerByBotId,
    }
    emit()
  }

  function closeUndoToast(toastId?: string) {
    if (!toastId || !toastController) return
    try {
      toastController.close(toastId)
    } catch {
      // 忽略已关闭的 toast
    }
  }

  function clearGroupSwitchUndo(groupId: string) {
    const prev = activeSwitchUndoByGroup.get(groupId)
    if (!prev) return
    closeUndoToast(prev.toastId)
    activeSwitchUndoByGroup.delete(groupId)
  }

  function clearAllUndos() {
    for (const entry of activeSwitchUndoByGroup.values()) closeUndoToast(entry.toastId)
    activeSwitchUndoByGroup.clear()
    for (const entry of activeRemoveUndoByKey.values()) closeUndoToast(entry.toastId)
    activeRemoveUndoByKey.clear()
  }

  function upsertGroups(nextList: TaskBotModelGroup[]) {
    mutationEpoch += 1
    loadedAt = now()
    setSnapshot({ groups: nextList, loaded: true, loading: false, error: null })
  }

  function upsertSingleGroup(group: TaskBotModelGroup) {
    mutationEpoch += 1
    loadedAt = now()
    const idx = snapshot.groups.findIndex((item) => item.id === group.id)
    const nextGroups =
      idx >= 0
        ? snapshot.groups.map((item, i) => (i === idx ? group : item))
        : [...snapshot.groups, group]
    setSnapshot({ groups: nextGroups, loaded: true, loading: false, error: null })
  }

  function isStale(): boolean {
    return !snapshot.loaded || loadedAt === null || now() - loadedAt >= ttlMs
  }

  function fetchGroups(force = false): Promise<TaskBotModelGroup[]> {
    const activeNode = readActiveNode()
    if (!force && snapshot.loaded && !isStale() && activeNode.epoch === snapshot.nodeEpoch) {
      return Promise.resolve(snapshot.groups)
    }
    if (
      inFlightList &&
      inFlightList.nodeEpoch === activeNode.epoch &&
      inFlightList.mutationEpoch === mutationEpoch
    ) {
      return inFlightList.promise
    }

    const expectedEpoch = activeNode.epoch
    const expectedSignal = activeNode.signal
    const expectedMutation = mutationEpoch

    if (!snapshot.loading) {
      setSnapshot({ loading: true, error: null })
    }

    const entry = {
      nodeEpoch: expectedEpoch,
      mutationEpoch: expectedMutation,
      promise: Promise.resolve(snapshot.groups),
    }

    const req = listGroupsRemote(expectedSignal)
      .then((resp) => {
        const currentNode = readActiveNode()
        if (expectedSignal?.aborted || currentNode.epoch !== expectedEpoch) {
          return [] as TaskBotModelGroup[]
        }
        if (expectedMutation !== mutationEpoch) {
          return snapshot.groups
        }
        const nextGroups = Array.isArray(resp?.groups) ? resp.groups : []
        loadedAt = now()
        setSnapshot({
          groups: nextGroups,
          loaded: true,
          loading: false,
          error: null,
          nodeEpoch: currentNode.epoch,
        })
        return nextGroups
      })
      .catch((err) => {
        const currentNode = readActiveNode()
        if (expectedSignal?.aborted || currentNode.epoch !== expectedEpoch) {
          return [] as TaskBotModelGroup[]
        }
        if (expectedMutation === mutationEpoch) {
          setSnapshot({
            loading: false,
            error: err instanceof Error ? err.message : "模型分组加载失败",
          })
        }
        return snapshot.groups
      })
      .finally(() => {
        if (inFlightList === entry) {
          inFlightList = null
        }
      })

    entry.promise = req
    inFlightList = entry
    return req
  }

  function refreshIfStale(): Promise<TaskBotModelGroup[]> {
    return isStale() ? fetchGroups(true) : Promise.resolve(snapshot.groups)
  }

  function setGroupFlags(
    groupId: string,
    patch: {
      pending?: boolean
      error?: string | null
      conflict?: boolean
      optimisticSpec?: ModelGroupSpecInput | null
    }
  ) {
    const nextPending = { ...snapshot.pendingByGroupId }
    const nextError = { ...snapshot.errorByGroupId }
    const nextConflict = { ...snapshot.conflictByGroupId }
    const nextOpt = { ...snapshot.optimisticSpecByGroupId }

    if (patch.pending !== undefined) {
      if (patch.pending) nextPending[groupId] = true
      else delete nextPending[groupId]
    }
    if (patch.error !== undefined) {
      if (patch.error) nextError[groupId] = patch.error
      else delete nextError[groupId]
    }
    if (patch.conflict !== undefined) {
      if (patch.conflict) nextConflict[groupId] = true
      else delete nextConflict[groupId]
    }
    if (patch.optimisticSpec !== undefined) {
      if (patch.optimisticSpec) nextOpt[groupId] = patch.optimisticSpec
      else delete nextOpt[groupId]
    }

    setSnapshot({
      pendingByGroupId: nextPending,
      errorByGroupId: nextError,
      conflictByGroupId: nextConflict,
      optimisticSpecByGroupId: nextOpt,
    })
  }

  function hasActiveQueue(): boolean {
    for (const q of queues.values()) {
      if (q.running || q.queued) return true
    }
    return false
  }

  function flushWsDirty() {
    if (wsDebounceTimer) {
      clearTimeout(wsDebounceTimer)
      wsDebounceTimer = null
    }
    if (!wsDirtyPending) return
    if (hasActiveQueue()) return
    wsDirtyPending = false
    if (listeners.size > 0 || snapshot.loaded) {
      void fetchGroups(true)
    }
  }

  async function drainGroupQueue(groupId: string, nodeEpoch: number) {
    const queue = queues.get(groupId)
    if (!queue || queue.running) return
    queue.running = true

    while (queue.queued) {
      if (readActiveNode().epoch !== nodeEpoch) {
        const dropped = queue.queued
        queue.queued = undefined
        dropped.resolve({
          ok: false,
          stale: true,
          updatedBotIds: [],
          deferredRunningBotIds: [],
          skippedOverrideBotIds: [],
          materializedFailedBotIds: [],
          error: "节点已切换",
        })
        break
      }

      const intent = queue.queued
      queue.queued = undefined

      if (intent.kind === "undo") {
        setGroupFlags(groupId, { pending: true, error: null, conflict: false, optimisticSpec: intent.entry.previousSpec })
        try {
          const resp = await patchGroupRemote(groupId, {
            expectedRevision: intent.entry.expectedRevision,
            provider: intent.entry.previousSpec.provider,
            providerConfigId: intent.entry.previousSpec.providerConfigId,
            model: intent.entry.previousSpec.model ? intent.entry.previousSpec.model : null,
            reasoningEffort: intent.entry.previousSpec.reasoningEffort
              ? intent.entry.previousSpec.reasoningEffort
              : null,
          })
          if (readActiveNode().epoch !== intent.entry.nodeEpoch) {
            intent.resolve({
              ok: false,
              stale: true,
              updatedBotIds: [],
              deferredRunningBotIds: [],
              skippedOverrideBotIds: [],
              materializedFailedBotIds: [],
              error: "节点已切换",
            })
            break
          }
          upsertSingleGroup(resp.group)
          const hasNext = Boolean(queue.queued)
          if (!hasNext) {
            setGroupFlags(groupId, { pending: false, optimisticSpec: null, error: null, conflict: false })
          }
          botsRefreshListener?.()
          intent.resolve({
            ok: true,
            group: resp.group,
            updatedBotIds: resp.updatedBotIds,
            deferredRunningBotIds: resp.deferredRunningBotIds,
            skippedOverrideBotIds: resp.skippedOverrideBotIds,
            materializedFailedBotIds: resp.materializedFailedBotIds,
          })
        } catch (err) {
          if (readActiveNode().epoch !== intent.entry.nodeEpoch) {
            intent.resolve({
              ok: false,
              stale: true,
              updatedBotIds: [],
              deferredRunningBotIds: [],
              skippedOverrideBotIds: [],
              materializedFailedBotIds: [],
              error: "节点已切换",
            })
            break
          }
          const conflict = isConflictError(err)
          const message = conflict
            ? "分组期间已被其他操作修改，无法自动撤销"
            : err instanceof Error
              ? err.message
              : "撤销失败，请稍后重试"
          const dropped = queue.queued as QueuedGroupIntent | undefined
          queue.queued = undefined
          setGroupFlags(groupId, { pending: false, optimisticSpec: null, error: message, conflict })
          if (conflict) {
            void fetchGroups(true)
          }
          const failResult: ModelGroupSwitchResult = {
            ok: false,
            conflict,
            updatedBotIds: [],
            deferredRunningBotIds: [],
            skippedOverrideBotIds: [],
            materializedFailedBotIds: [],
            error: message,
          }
          intent.resolve(failResult)
          dropped?.resolve(failResult)
        }
        continue
      }

      const currentGroup = snapshot.groupsById.get(groupId)
      if (!currentGroup) {
        setGroupFlags(groupId, {
          pending: false,
          optimisticSpec: null,
          error: "分组已不存在，请刷新",
        })
        intent.resolve({
          ok: false,
          updatedBotIds: [],
          deferredRunningBotIds: [],
          skippedOverrideBotIds: [],
          materializedFailedBotIds: [],
          error: "分组已不存在，请刷新",
        })
        continue
      }

      const nextQueuedBefore = queue.queued as QueuedGroupIntent | undefined
      setGroupFlags(groupId, {
        pending: true,
        error: null,
        conflict: false,
        optimisticSpec: nextQueuedBefore?.kind === "switch" ? nextQueuedBefore.spec : intent.spec,
      })

      try {
        const resp = await patchGroupRemote(groupId, {
          expectedRevision: currentGroup.revision,
          provider: intent.spec.provider,
          providerConfigId: intent.spec.providerConfigId,
          // 显式 null 传参防止后端沿用旧 model / reasoningEffort
          model: intent.spec.model ? intent.spec.model : null,
          reasoningEffort: intent.spec.reasoningEffort ? intent.spec.reasoningEffort : null,
        })

        if (readActiveNode().epoch !== nodeEpoch) {
          intent.resolve({
            ok: false,
            stale: true,
            updatedBotIds: [],
            deferredRunningBotIds: [],
            skippedOverrideBotIds: [],
            materializedFailedBotIds: [],
            error: "节点已切换",
          })
          break
        }

        upsertSingleGroup(resp.group)
        const pendingNext = queue.queued as QueuedGroupIntent | undefined
        if (pendingNext && pendingNext.kind === "switch") {
          // 尚有待续发意向：把初始 previousSpecForUndo 延续给最后一条意向，中间态标 stale 不弹孤儿 Toast
          pendingNext.previousSpecForUndo = intent.previousSpecForUndo
          intent.resolve({
            ok: true,
            stale: true,
            group: resp.group,
            updatedBotIds: resp.updatedBotIds,
            deferredRunningBotIds: resp.deferredRunningBotIds,
            skippedOverrideBotIds: resp.skippedOverrideBotIds,
            materializedFailedBotIds: resp.materializedFailedBotIds,
          })
          continue
        }

        if (pendingNext && pendingNext.kind === "undo") {
          // 若紧接着排队的是撤销，把最新 revision 同步给撤销项
          pendingNext.entry.expectedRevision = resp.group.revision
        } else {
          setGroupFlags(groupId, { pending: false, optimisticSpec: null, error: null, conflict: false })
        }

        // 记录模块级撤销快照（同组新切换先关闭旧 Toast）
        clearGroupSwitchUndo(groupId)
        const token = `sw-${++undoSeq}`
        activeSwitchUndoByGroup.set(groupId, {
          token,
          groupId,
          nodeEpoch,
          previousSpec: normalizeSpec(intent.previousSpecForUndo),
          expectedRevision: resp.group.revision,
        })

        botsRefreshListener?.()

        intent.resolve({
          ok: true,
          group: resp.group,
          updatedBotIds: resp.updatedBotIds,
          deferredRunningBotIds: resp.deferredRunningBotIds,
          skippedOverrideBotIds: resp.skippedOverrideBotIds,
          materializedFailedBotIds: resp.materializedFailedBotIds,
          undoToken: token,
        })
      } catch (err) {
        if (readActiveNode().epoch !== nodeEpoch) {
          intent.resolve({
            ok: false,
            stale: true,
            updatedBotIds: [],
            deferredRunningBotIds: [],
            skippedOverrideBotIds: [],
            materializedFailedBotIds: [],
            error: "节点已切换",
          })
          break
        }

        // 遇 409 或错误时中止后续排队意向，回滚乐观态并按需刷新最新版本（严禁自动覆盖重试）
        const conflict = isConflictError(err)
        const message = conflict
          ? "分组配置已被其他操作更新，请刷新后重试"
          : err instanceof Error
            ? err.message
            : "切换失败，请稍后重试"

        const dropped = queue.queued as QueuedGroupIntent | undefined
        queue.queued = undefined
        setGroupFlags(groupId, {
          pending: false,
          optimisticSpec: null,
          error: message,
          conflict,
        })

        if (conflict) {
          void fetchGroups(true)
        }

        const failResult: ModelGroupSwitchResult = {
          ok: false,
          conflict,
          updatedBotIds: [],
          deferredRunningBotIds: [],
          skippedOverrideBotIds: [],
          materializedFailedBotIds: [],
          error: message,
        }
        intent.resolve(failResult)
        dropped?.resolve(failResult)
      }
    }

    queue.running = false
    if (!queue.queued) {
      queues.delete(groupId)
    }
    if (!hasActiveQueue() && wsDirtyPending) {
      flushWsDirty()
    }
  }

  /**
   * 单组串行 + latest-intent coalescing 模型切换：
   * 快速连点 Low -> Med -> High 时，当前请求未返前仅保留最后一次意向，
   * 待返回最新 revision 后自动续发最后意向。
   */
  function enqueueModelSwitch(
    groupId: string,
    rawSpec: ModelGroupSpecInput,
    options?: { previousSpec?: ModelGroupSpecInput }
  ): Promise<ModelGroupSwitchResult> {
    const activeNode = readActiveNode()
    const currentGroup = snapshot.groupsById.get(groupId)
    const spec = normalizeSpec(rawSpec)
    if (!currentGroup) {
      return Promise.resolve({
        ok: false,
        updatedBotIds: [],
        deferredRunningBotIds: [],
        skippedOverrideBotIds: [],
        materializedFailedBotIds: [],
        error: "分组不存在，请刷新",
      })
    }

    const basePrevious = normalizeSpec(
      options?.previousSpec ?? {
        provider: currentGroup.provider,
        providerConfigId: currentGroup.providerConfigId,
        model: currentGroup.model ?? null,
        reasoningEffort: currentGroup.reasoningEffort ?? null,
      }
    )

    let queue = queues.get(groupId)
    if (!queue) {
      queue = { running: false }
      queues.set(groupId, queue)
    }

    // 同组新切换立即关闭旧撤销 Toast，防旧提示误点
    clearGroupSwitchUndo(groupId)

    return new Promise<ModelGroupSwitchResult>((resolve) => {
      if (queue!.queued) {
        // 中间意向被最新意向合并覆盖，保留最初的 previousSpecForUndo
        const preservedPrev =
          queue!.queued.kind === "switch" ? queue!.queued.previousSpecForUndo : basePrevious
        const superseded = queue!.queued
        queue!.queued = {
          kind: "switch",
          spec,
          previousSpecForUndo: preservedPrev,
          resolve,
        }
        setGroupFlags(groupId, { optimisticSpec: spec, error: null, conflict: false })
        superseded.resolve({
          ok: true,
          stale: true,
          updatedBotIds: [],
          deferredRunningBotIds: [],
          skippedOverrideBotIds: [],
          materializedFailedBotIds: [],
        })
      } else {
        queue!.queued = {
          kind: "switch",
          spec,
          previousSpecForUndo: basePrevious,
          resolve,
        }
        setGroupFlags(groupId, { optimisticSpec: spec, pending: true, error: null, conflict: false })
      }

      if (!queue!.running) {
        void drainGroupQueue(groupId, activeNode.epoch)
      }
    })
  }

  function attachUndoToastId(groupId: string, undoToken: string, toastId: string) {
    const entry = activeSwitchUndoByGroup.get(groupId)
    if (entry && entry.token === undoToken) {
      entry.toastId = toastId
    }
  }

  async function undoLastSwitch(
    groupId: string,
    undoToken: string
  ): Promise<ModelGroupSwitchResult> {
    const entry = activeSwitchUndoByGroup.get(groupId)
    if (!entry || entry.token !== undoToken) {
      return {
        ok: false,
        stale: true,
        updatedBotIds: [],
        deferredRunningBotIds: [],
        skippedOverrideBotIds: [],
        materializedFailedBotIds: [],
        error: "撤销已失效",
      }
    }
    const activeNode = readActiveNode()
    if (activeNode.epoch !== entry.nodeEpoch) {
      clearGroupSwitchUndo(groupId)
      return {
        ok: false,
        stale: true,
        updatedBotIds: [],
        deferredRunningBotIds: [],
        skippedOverrideBotIds: [],
        materializedFailedBotIds: [],
        error: "节点已切换，撤销已失效",
      }
    }
    closeUndoToast(entry.toastId)
    activeSwitchUndoByGroup.delete(groupId)

    // 纳入同组串行队列互斥，防撤销飞行中连点档位自踩 409
    let queue = queues.get(groupId)
    if (!queue) {
      queue = { running: false }
      queues.set(groupId, queue)
    }

    return new Promise<ModelGroupSwitchResult>((resolve) => {
      const prevQueued = queue!.queued
      queue!.queued = {
        kind: "undo",
        entry,
        resolve,
      }
      prevQueued?.resolve({
        ok: false,
        stale: true,
        updatedBotIds: [],
        deferredRunningBotIds: [],
        skippedOverrideBotIds: [],
        materializedFailedBotIds: [],
      })
      setGroupFlags(groupId, {
        pending: true,
        error: null,
        conflict: false,
        optimisticSpec: entry.previousSpec,
      })
      if (!queue!.running) {
        void drainGroupQueue(groupId, entry.nodeEpoch)
      }
    })
  }

  function registerRemoveUndo(input: {
    groupId: string
    botId: string
    expectedRevision: number
    toastId?: string
  }): string {
    const key = `${input.groupId}:${input.botId}`
    const prev = activeRemoveUndoByKey.get(key)
    if (prev) closeUndoToast(prev.toastId)
    const token = `rm-${++undoSeq}`
    activeRemoveUndoByKey.set(key, {
      token,
      groupId: input.groupId,
      botId: input.botId,
      nodeEpoch: readActiveNode().epoch,
      expectedRevision: input.expectedRevision,
      toastId: input.toastId,
    })
    return token
  }

  function attachRemoveUndoToastId(groupId: string, botId: string, token: string, toastId: string) {
    const entry = activeRemoveUndoByKey.get(`${groupId}:${botId}`)
    if (entry && entry.token === token) entry.toastId = toastId
  }

  /**
   * 移出成员撤销：严格使用增量 addBotIds 且强制 transferFromOtherGroups: false，
   * 严禁从第三方分组强抢回。
   */
  async function undoRemoveMember(
    groupId: string,
    botId: string,
    token: string
  ): Promise<{ ok: boolean; conflict?: boolean; stale?: boolean; error?: string }> {
    const key = `${groupId}:${botId}`
    const entry = activeRemoveUndoByKey.get(key)
    if (!entry || entry.token !== token) {
      return { ok: false, stale: true, error: "撤销已失效" }
    }
    const activeNode = readActiveNode()
    if (activeNode.epoch !== entry.nodeEpoch) {
      activeRemoveUndoByKey.delete(key)
      closeUndoToast(entry.toastId)
      return { ok: false, stale: true, error: "节点已切换，撤销已失效" }
    }
    closeUndoToast(entry.toastId)
    activeRemoveUndoByKey.delete(key)
    try {
      const result = await updateMembersRemote(groupId, {
        addBotIds: [botId],
        allowTransfer: false,
        transferFromOtherGroups: false,
        expectedRevision: entry.expectedRevision,
      })
      if (readActiveNode().epoch !== entry.nodeEpoch) {
        return { ok: false, stale: true, error: "节点已切换" }
      }
      if (Array.isArray(result.groups)) upsertGroups(result.groups)
      else upsertSingleGroup(result.group)
      botsRefreshListener?.()
      return { ok: true }
    } catch (err) {
      const conflict = isConflictError(err)
      if (conflict) void fetchGroups(true)
      return {
        ok: false,
        conflict,
        error: conflict
          ? "成员归属或分组已变化，请刷新后重试"
          : err instanceof Error
            ? err.message
            : "撤销移出失败",
      }
    }
  }

  async function updateGroupMeta(
    groupId: string,
    input: { name: string; description: string; expectedRevision: number }
  ): Promise<ModelGroupPatchResponse> {
    const resp = await patchGroupRemote(groupId, {
      name: input.name.trim(),
      description: input.description.trim(),
      expectedRevision: input.expectedRevision,
    })
    upsertSingleGroup(resp.group)
    setGroupFlags(groupId, { error: null, conflict: false })
    botsRefreshListener?.()
    return resp
  }

  async function createGroup(
    input: Parameters<typeof gatewayApi.createTaskBotModelGroup>[0]
  ): Promise<ModelGroupMembersResult & { transferredMembers: string[] }> {
    const result = await createGroupRemote(input)
    if (Array.isArray(result.groups)) upsertGroups(result.groups)
    else upsertSingleGroup(result.group)
    botsRefreshListener?.()
    return result
  }

  async function updateMembers(
    groupId: string,
    input: Parameters<typeof gatewayApi.updateTaskBotModelGroupMembers>[1]
  ): Promise<ModelGroupMembersResult & { addedBotIds: string[]; removedBotIds: string[] }> {
    const result = await updateMembersRemote(groupId, input)
    if (Array.isArray(result.groups)) upsertGroups(result.groups)
    else upsertSingleGroup(result.group)
    botsRefreshListener?.()
    return result
  }

  async function deleteGroup(groupId: string): Promise<{ ok: boolean; detachedBotIds: string[] }> {
    const result = await deleteGroupRemote(groupId)
    clearGroupSwitchUndo(groupId)
    mutationEpoch += 1
    loadedAt = now()
    setSnapshot({
      groups: snapshot.groups.filter((g) => g.id !== groupId),
      loaded: true,
      loading: false,
    })
    botsRefreshListener?.()
    return result
  }

  async function batchSwitch(
    input: BatchSwitchModelGroupsInput
  ): Promise<BatchSwitchModelGroupsResult> {
    const result = await batchSwitchRemote(input)
    if (Array.isArray(result.groups)) {
      upsertGroups(result.groups)
    }
    for (const item of input.items) {
      clearGroupSwitchUndo(item.groupId)
    }
    botsRefreshListener?.()
    return result
  }

  function markDirtyFromWs() {
    mutationEpoch += 1
    inFlightList = null
    loadedAt = null
    wsDirtyPending = true
    if (wsDebounceTimer) clearTimeout(wsDebounceTimer)
    wsDebounceTimer = setTimeout(() => {
      flushWsDirty()
    }, wsDebounceMs)
  }

  function setRealtimeConnected(connected: boolean) {
    if (snapshot.wsConnected === connected) return
    setSnapshot({ wsConnected: connected })
  }

  function setToastController(ctrl: ToastControllerLike) {
    toastController = ctrl
  }

  function setBotsRefreshListener(fn: (() => void) | undefined) {
    botsRefreshListener = fn
  }

  function clearGroupError(groupId: string) {
    setGroupFlags(groupId, { error: null, conflict: false })
  }

  const unsubscribeNode = onNodeSelectionChange(() => {
    const nextNode = readActiveNode()
    mutationEpoch += 1
    inFlightList = null
    loadedAt = null
    clearAllUndos()
    queues.clear()
    setSnapshot({
      groups: [],
      loaded: false,
      loading: false,
      error: null,
      pendingByGroupId: {},
      errorByGroupId: {},
      conflictByGroupId: {},
      optimisticSpecByGroupId: {},
      nodeEpoch: nextNode.epoch,
    })
    if (listeners.size > 0) {
      void fetchGroups(true)
    }
  })

  function dispose() {
    if (wsDebounceTimer) {
      clearTimeout(wsDebounceTimer)
      wsDebounceTimer = null
    }
    wsDirtyPending = false
    unsubscribeNode()
    clearAllUndos()
    queues.clear()
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    fetchGroups,
    refreshIfStale,
    enqueueModelSwitch,
    attachUndoToastId,
    undoLastSwitch,
    registerRemoveUndo,
    attachRemoveUndoToastId,
    undoRemoveMember,
    updateGroupMeta,
    createGroup,
    updateMembers,
    deleteGroup,
    batchSwitch,
    markDirtyFromWs,
    setRealtimeConnected,
    setToastController,
    setBotsRefreshListener,
    clearGroupError,
    upsertSingleGroup,
    upsertGroups,
    dispose,
    specEqual,
  }
}

export const defaultModelGroupStore = createTaskBotModelGroupStore()

export function notifyModelGroupChangeFromWs(): void {
  defaultModelGroupStore.markDirtyFromWs()
}

export function setModelGroupRealtimeConnected(connected: boolean): void {
  defaultModelGroupStore.setRealtimeConnected(connected)
}

export function useModelGroupStore(active: boolean) {
  const snapshot = React.useSyncExternalStore(
    defaultModelGroupStore.subscribe,
    defaultModelGroupStore.getSnapshot,
    defaultModelGroupStore.getSnapshot
  )

  React.useEffect(() => {
    if (!active) return
    void defaultModelGroupStore.refreshIfStale()
  }, [active, snapshot.nodeEpoch])

  // WS 断线且调度界面可见期间每 30 秒兜底刷新
  React.useEffect(() => {
    if (!active || snapshot.wsConnected) return
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return
      void defaultModelGroupStore.fetchGroups(true)
    }, MODEL_GROUP_POLL_MS)
    return () => window.clearInterval(timer)
  }, [active, snapshot.wsConnected])

  return snapshot
}
