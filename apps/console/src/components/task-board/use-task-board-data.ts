import * as React from "react"

import { toast } from "@/components/ui/toast"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import {
  gatewayApi,
  isAbortError,
  type BotGroupBoardTask,
  type TaskBoardMutateAction,
  type TaskBoardQueryResponse,
  type TaskBoardRange,
} from "@/lib/gateway-api"
import { formatTaskBoardError } from "@/lib/task-board-model"

const POLL_INTERVAL_MS = 10_000

function getActionSuccessLabel(action: TaskBoardMutateAction): string {
  switch (action) {
    case "mark_done":
      return "已标为完成"
    case "reopen":
      return "已重新打开"
    case "ignore":
      return "已忽略该条消息"
    case "restore":
      return "已恢复追踪"
  }
}

function getUndoAction(
  prevOverride: { status: "done" | "ignored"; at: string } | null | undefined,
  performed: TaskBoardMutateAction
): TaskBoardMutateAction {
  if (prevOverride?.status === "done") return "mark_done"
  if (prevOverride?.status === "ignored") return "ignore"
  if (performed === "ignore") return "restore"
  return "reopen"
}

/** 看板数据源与 1 键校准/撤销/合并状态闭环（同时驱动工作区任务看板与单群轻抽屉）。 */
export function useTaskBoardData({
  active,
  groupId,
  range,
  includeIgnored = false,
  limitPerColumn = 20,
  onBadgeSync,
}: {
  active: boolean
  groupId?: string
  range: TaskBoardRange
  includeIgnored?: boolean
  limitPerColumn?: number
  onBadgeSync?: () => void
}) {
  const [data, setData] = React.useState<TaskBoardQueryResponse | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [errorText, setErrorText] = React.useState<string | null>(null)
  const [busyTaskId, setBusyTaskId] = React.useState<string | null>(null)
  const fetchEpoch = useRequestEpoch()
  const inFlightRef = React.useRef(false)
  const refreshAfterWrite = React.useRef<(() => Promise<void>) | null>(null)
  const mountedRef = React.useRef(true)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadBoard = React.useCallback(
    async (silent = false, force = false) => {
      // 后台刷新让正在读取的快照先落地，写操作完成后则必须重新读取。
      if (!active || !mountedRef.current || (silent && !force && inFlightRef.current)) return
      inFlightRef.current = true
      const req = fetchEpoch.begin()
      if (!silent) {
        setLoading(true)
      }
      try {
        const resp = await gatewayApi.getTaskBoard({
          groupId: groupId || undefined,
          range,
          includeIgnored,
          limitPerColumn,
          signal: req.signal,
        })
        if (!req.isCurrent() || !mountedRef.current) return
        setData(resp)
        setErrorText(null)
      } catch (err) {
        if (isAbortError(err) || !req.isCurrent() || !mountedRef.current) return
        setErrorText(formatTaskBoardError(err))
      } finally {
        if (req.isCurrent() && mountedRef.current) {
          inFlightRef.current = false
          setLoading(false)
        }
      }
    },
    [active, fetchEpoch, groupId, range, includeIgnored, limitPerColumn]
  )

  React.useEffect(() => {
    if (!active) {
      fetchEpoch.cancel()
      inFlightRef.current = false
      setLoading(false)
      return
    }
    // 写入或撤销可能跨越筛选切换，只刷新当前仍打开的看板。
    refreshAfterWrite.current = () => loadBoard(true, true)
    void loadBoard(false)
    return () => {
      refreshAfterWrite.current = null
    }
  }, [active, fetchEpoch, loadBoard])

  React.useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadBoard(true)
      }
    }, POLL_INTERVAL_MS)
    const onFocus = () => {
      if (document.visibilityState === "visible") {
        void loadBoard(true)
      }
    }
    window.addEventListener("focus", onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener("focus", onFocus)
    }
  }, [active, loadBoard])

  const mutateTask = React.useCallback(
    async function applyMutation(
      task: BotGroupBoardTask,
      action: TaskBoardMutateAction,
      options?: { silentUndo?: boolean }
    ) {
      setBusyTaskId(task.id)
      const prevData = data
      // 乐观更新本地任务状态
      setData((cur) => {
        if (!cur) return cur
        const optimisticStatus =
          action === "mark_done"
            ? "done"
            : action === "ignore"
              ? "ignored"
              : task.autoStatus
        return {
          ...cur,
          tasks: cur.tasks.map((item) =>
            item.id === task.id ||
            (task.mergeGroupId && item.mergeGroupId === task.mergeGroupId)
              ? { ...item, effectiveStatus: optimisticStatus }
              : item
          ),
        }
      })

      try {
        const resp = await gatewayApi.mutateTaskBoardTask(task.groupId, task.id, {
          action,
          applyToMergeGroup: true,
        })
        await refreshAfterWrite.current?.()
        onBadgeSync?.()

        if (!options?.silentUndo) {
          const prevOverride = resp.previousOverrides?.[task.id]
          const undoAction = getUndoAction(prevOverride, action)
          toast.add({
            title: getActionSuccessLabel(action),
            type: "success",
            timeout: 6000,
            actionProps: {
              children: "撤销",
              onClick: () => {
                void applyMutation(resp.task, undoAction, { silentUndo: true })
              },
            },
          })
        }
      } catch (err) {
        if (prevData) setData(prevData)
        toast.add({
          title: formatTaskBoardError(err),
          type: "error",
        })
      } finally {
        if (mountedRef.current) setBusyTaskId(null)
      }
    },
    [data, onBadgeSync]
  )

  const mergeTasks = React.useCallback(
    async (targetGroupId: string, primaryTaskId: string, secondaryTaskId: string) => {
      try {
        await gatewayApi.createTaskBoardMerge(targetGroupId, {
          primaryTaskId,
          secondaryTaskId,
        })
        await refreshAfterWrite.current?.()
        onBadgeSync?.()
        toast.add({ title: "已合并推进", type: "success" })
      } catch (err) {
        toast.add({ title: formatTaskBoardError(err), type: "error" })
      }
    },
    [onBadgeSync]
  )

  const unmerge = React.useCallback(
    async (targetGroupId: string, mergeId: string, taskId?: string) => {
      try {
        await gatewayApi.deleteTaskBoardMerge(targetGroupId, mergeId, taskId)
        await refreshAfterWrite.current?.()
        onBadgeSync?.()
        toast.add({
          title: taskId ? "已拆出分支" : "已拆回独立需求",
          type: "success",
        })
      } catch (err) {
        toast.add({ title: formatTaskBoardError(err), type: "error" })
      }
    },
    [onBadgeSync]
  )

  return {
    data,
    loading,
    errorText,
    busyTaskId,
    refresh: loadBoard,
    mutateTask,
    mergeTasks,
    unmerge,
  }
}
