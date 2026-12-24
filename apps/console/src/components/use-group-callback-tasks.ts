import * as React from "react"
import { gatewayApi, type BotGroupBoardTask } from "@/lib/gateway-api"

const empty = new Map<number, BotGroupBoardTask>()

// 只读取当前群有界投影，连续看板更新合并请求，切群立即隔离旧映射。
export function useGroupCallbackTasks(
  groupId: string | undefined,
  revision: number
) {
  const [snapshot, setSnapshot] = React.useState<{
    groupId: string
    tasks: typeof empty
  }>()
  React.useEffect(() => {
    if (!groupId) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(async () => {
      try {
        const board = await gatewayApi.getTaskBoard({
          groupId,
          range: "7d",
          includeIgnored: true,
          limitPerColumn: 100,
          signal,
        })
        if (signal.aborted) return
        const tasks = new Map<number, BotGroupBoardTask>()
        for (const task of board.tasks) {
          if (task.groupId !== groupId || !task.dispatchedFrom?.sourceBotId)
            continue
          tasks.set(task.rootSeq, task)
          for (const step of task.steps) {
            if (step.seq && step.seq > task.rootSeq) tasks.set(step.seq, task)
          }
        }
        setSnapshot({ groupId, tasks })
      } catch {
        // 辅助投影离线时保留同群已有操作，下次看板更新重取。
      }
    }, 220)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [groupId, revision])
  return snapshot && snapshot.groupId === groupId ? snapshot.tasks : empty
}
