import * as React from "react"
import {
  computerUseApi,
  computerUseErrorMessage,
  parseComputerUseInitialUrl,
  type ComputerUseApi,
  type CreateComputerUseRequest,
} from "../lib/computer-use-api.ts"

export type LaunchComputerUseInput = Pick<
  CreateComputerUseRequest,
  "mode" | "initialUrl" | "incognito" | "prompt" | "providerId" | "model"
>

/** 创建与启动共用同步锁；切会话/主机后，迟到结果不能污染当前入口。 */
export function useComputerUseLaunch({
  gatewaySessionId,
  taskBotId,
  threadId,
  existingSessionId,
  api = computerUseApi,
}: {
  gatewaySessionId?: string
  taskBotId?: string
  threadId?: string
  existingSessionId?: string
  api?: ComputerUseApi
}) {
  const [localId, setLocalId] = React.useState<string | null>(null)
  const [dismissedId, setDismissedId] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState("")
  const busy = React.useRef(false)
  const lifecycle = React.useRef<AbortController | null>(null)
  React.useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    setLocalId(null)
    setDismissedId(null)
    setError("")
    return () => controller.abort()
  }, [gatewaySessionId, taskBotId, threadId, api])

  const launch = async (input: LaunchComputerUseInput = {}) => {
    const controller = lifecycle.current
    if (!controller || controller.signal.aborted || busy.current) return
    if (!gatewaySessionId && !taskBotId) return
    const urlCheck = parseComputerUseInitialUrl(input.initialUrl)
    if (!urlCheck.valid) {
      setError("请输入有效的网址，例如 github.com")
      return
    }
    const mode =
      input.mode ?? (input.providerId && input.model ? "loop" : "manual")
    const prompt = input.prompt?.trim() ?? ""
    if (prompt.length > 16000) return
    if (mode === "loop" && (!prompt || !input.providerId || !input.model)) {
      return
    }
    busy.current = true
    setPending(true)
    setError("")
    let createdId: string | undefined
    try {
      const ownerPayload = gatewaySessionId
        ? { gatewaySessionId }
        : { taskBotId: taskBotId!, ...(threadId ? { threadId } : {}) }
      const requestPayload: CreateComputerUseRequest = {
        ...ownerPayload,
        ...(input.mode ? { mode: input.mode } : mode === "manual" ? { mode } : {}),
        ...(urlCheck.initialUrl ? { initialUrl: urlCheck.initialUrl } : {}),
        ...(input.incognito ? { incognito: true } : {}),
        ...(prompt ? { prompt } : {}),
        ...(input.providerId ? { providerId: input.providerId } : {}),
        ...(input.model ? { model: input.model } : {}),
        networkPolicy: { allowedHosts: [] },
        persistentBrowserSpaceId: null,
      }
      const task = await api.create(requestPayload, controller.signal)
      if (controller.signal.aborted) return
      createdId = task.sessionId
      await api.start(createdId, controller.signal)
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(
          computerUseErrorMessage(
            cause,
            createdId
              ? "任务未能启动，请重试开始任务"
              : "创建浏览器任务失败，请重试"
          )
        )
      }
    } finally {
      if (!controller.signal.aborted) {
        // 已创建但启动失败时保留 ID，后续只重试启动，避免再次占用 VM。
        if (createdId) {
          setDismissedId(null)
          setLocalId(createdId)
        }
        busy.current = false
        setPending(false)
      }
    }
  }
  const activeExistingId =
    existingSessionId && existingSessionId !== dismissedId
      ? existingSessionId
      : undefined
  return {
    sessionId: localId ?? activeExistingId,
    pending,
    error,
    launch,
    isPending: () => busy.current,
    attachSession: (id: string) => {
      setDismissedId(null)
      setLocalId(id)
      setError("")
    },
    reset: () => {
      if (busy.current) return
      setDismissedId(existingSessionId ?? null)
      setLocalId("")
      setError("")
    },
  }
}
