import { TaskBotProcessBook } from "@/lib/taskbot-process"
import * as React from "react"
import { toast } from "@/components/ui/toast"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import { useTailMessageScroller } from "@/hooks/use-tail-message-scroller"
import {
  gatewayApi,
  isAbortError,
  type TaskBotChatMessage,
  type TaskBotChatResponse,
  type TaskBotGroupDispatchProposal,
} from "@/lib/gateway-api"
import {
  TASKBOT_CHAT_PAGE_LIMIT,
  mergeTaskBotTailMessages,
  prependTaskBotHistory,
  sameTaskBotChatMeta,
} from "@/lib/taskbot-chat-window"

/** 尾页轮询和上翻历史独立调度，只有尾页可以更新实时过程。 */
export function useTaskBotChatWindow(
  selectedBotId: string,
  active: boolean,
  inChat: boolean
) {
  const processes = React.useMemo(
    () =>
      new TaskBotProcessBook((turn, after, signal) =>
        gatewayApi.getTaskBotProcess(selectedBotId, turn, after, signal)
      ),
    [selectedBotId]
  )
  React.useEffect(() => () => processes.reset(), [processes])
  const activeBotIdRef = React.useRef(selectedBotId)
  React.useLayoutEffect(() => {
    activeBotIdRef.current = selectedBotId
    return () => {
      activeBotIdRef.current = ""
    }
  }, [selectedBotId])
  const [chatSnapshot, setChatData] =
    React.useState<TaskBotChatResponse | null>(null)
  const [loadingChat, setLoadingChat] = React.useState(false)
  const chatEpoch = useRequestEpoch()
  const olderChatEpoch = useRequestEpoch()
  const [chatMessages, setChatMessages] = React.useState<TaskBotChatMessage[]>(
    []
  )
  const [chatLoadedBotId, setChatLoadedBotId] = React.useState("")
  const [hasMoreMessages, setHasMoreMessages] = React.useState(false)
  const [nextBeforeMessageId, setNextBeforeMessageId] = React.useState<
    string | undefined
  >(undefined)
  const [loadingOlderMessages, setLoadingOlderMessages] = React.useState(false)
  const [loadedOlderMessages, setLoadedOlderMessages] = React.useState(false)
  const [olderLoadError, setOlderLoadError] = React.useState(false)
  const chatData = chatLoadedBotId === selectedBotId ? chatSnapshot : null
  const loadedBotRef = React.useRef("")
  const olderInFlight = React.useRef(false)
  const tailInFlight = React.useRef(false)

  const loadChat = React.useCallback(
    async (botId: string, silent = false) => {
      // 切换智能体后，旧发送或审批回调不得抢占新会话的请求序号。
      if (activeBotIdRef.current !== botId) return
      const req = chatEpoch.begin()
      tailInFlight.current = true
      if (!silent) setLoadingChat(true)
      try {
        const resp = await gatewayApi.getTaskBotChat(botId, {
          limit: TASKBOT_CHAT_PAGE_LIMIT,
          signal: req.signal,
        })
        if (!req.isCurrent() || activeBotIdRef.current !== botId) return
        const turn = resp.liveActivity?.processTurnId
        if (turn) void processes.turn(turn).refresh()
        const incoming = resp.thread?.messages ?? []
        if (!silent || loadedBotRef.current !== botId) {
          loadedBotRef.current = botId
          setChatData(resp)
          setChatLoadedBotId(botId)
          setChatMessages(
            mergeTaskBotTailMessages([], incoming, resp.messagePage?.totalCount)
          )
          setHasMoreMessages(Boolean(resp.messagePage?.hasMore))
          setNextBeforeMessageId(resp.messagePage?.nextBeforeMessageId)
          setLoadedOlderMessages(false)
          setOlderLoadError(false)
        } else {
          // 静默轮询若元信息与消息均无变化则复用旧状态引用，避免每 4 秒无意义整页重渲染。
          setChatData((prev) =>
            prev && sameTaskBotChatMeta(prev, resp) ? prev : resp
          )
          setChatLoadedBotId((prev) => (prev === botId ? prev : botId))
          setChatMessages((prev) =>
            mergeTaskBotTailMessages(
              prev,
              incoming,
              resp.messagePage?.totalCount
            )
          )
          if (resp.messagePage?.totalCount === 0) {
            // 已清空的对话不能被未返回的历史页重新填回。
            olderChatEpoch.cancel()
            olderInFlight.current = false
            setLoadingOlderMessages(false)
            setOlderLoadError(false)
            setHasMoreMessages(false)
            setNextBeforeMessageId(undefined)
            setLoadedOlderMessages(false)
          }
        }
      } catch (err) {
        if (isAbortError(err) || !req.isCurrent()) return
        if (!silent) {
          toast.add({
            title: "加载对话失败",
            description: err instanceof Error ? err.message : "请稍后重试",
            type: "error",
          })
        }
      } finally {
        if (req.isCurrent()) {
          tailInFlight.current = false
          setLoadingChat(false)
        }
      }
    },
    [chatEpoch, olderChatEpoch, processes]
  )

  React.useEffect(() => {
    olderChatEpoch.cancel()
    olderInFlight.current = false
    loadedBotRef.current = ""
    tailInFlight.current = false
    setChatMessages([])
    setChatData(null)
    setChatLoadedBotId("")
    setHasMoreMessages(false)
    setNextBeforeMessageId(undefined)
    setLoadingOlderMessages(false)
    setLoadedOlderMessages(false)
    setOlderLoadError(false)
    if (selectedBotId) void loadChat(selectedBotId)
    else chatEpoch.cancel()
  }, [selectedBotId, loadChat, chatEpoch, olderChatEpoch])

  // 仅当页面激活且标签页前台可见时轮询对话状态，切走或切后台时暂停并在回前台时补刷一次
  React.useEffect(() => {
    if (!active || !selectedBotId) return
    let timer: number | null = null
    const clearTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer)
        timer = null
      }
    }
    const ensurePolling = () => {
      if (document.hidden || timer !== null) return
      timer = window.setInterval(() => {
        if (document.hidden) {
          clearTimer()
          return
        }
        if (!tailInFlight.current) loadChat(selectedBotId, true)
      }, 4000)
    }
    const handleVisibilityChange = () => {
      if (document.hidden) {
        clearTimer()
        return
      }
      loadChat(selectedBotId, true)
      ensurePolling()
    }
    ensurePolling()
    document.addEventListener("visibilitychange", handleVisibilityChange)
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      clearTimer()
    }
  }, [active, selectedBotId, loadChat])

  const messages = chatLoadedBotId === selectedBotId ? chatMessages : []
  const capturePrependAnchorRef = React.useRef<() => void>(() => {})

  const handleLoadOlderMessages = React.useCallback(async () => {
    if (
      !selectedBotId ||
      !hasMoreMessages ||
      !nextBeforeMessageId ||
      loadingOlderMessages
    )
      return
    if (olderInFlight.current || loadedBotRef.current !== selectedBotId) return
    olderInFlight.current = true
    const req = olderChatEpoch.begin()
    setLoadingOlderMessages(true)
    setOlderLoadError(false)
    try {
      const resp = await gatewayApi.getTaskBotChat(selectedBotId, {
        limit: TASKBOT_CHAT_PAGE_LIMIT,
        beforeMessageId: nextBeforeMessageId,
        signal: req.signal,
      })
      if (!req.isCurrent() || activeBotIdRef.current !== selectedBotId) return
      const older = resp.thread?.messages ?? []
      if (older.length > 0) {
        capturePrependAnchorRef.current()
        setChatMessages((prev) => prependTaskBotHistory(prev, older))
      }
      const next = resp.messagePage?.nextBeforeMessageId
      setHasMoreMessages(
        Boolean(
          resp.messagePage?.hasMore &&
          next &&
          next !== nextBeforeMessageId &&
          older.length
        )
      )
      setNextBeforeMessageId(next)
      setLoadedOlderMessages(true)
    } catch (err) {
      if (isAbortError(err) || !req.isCurrent()) return
      setOlderLoadError(true)
      toast.add({
        title: "加载更早消息失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      if (req.isCurrent()) {
        olderInFlight.current = false
        setLoadingOlderMessages(false)
      }
    }
  }, [
    selectedBotId,
    hasMoreMessages,
    nextBeforeMessageId,
    loadingOlderMessages,
    olderChatEpoch,
  ])

  const lastMessage =
    messages.length > 0 ? messages[messages.length - 1] : undefined
  const chatTailSignature = React.useMemo(
    () =>
      JSON.stringify([
        lastMessage?.id,
        lastMessage?.content.length,
        chatData?.liveActivity,
      ]),
    [lastMessage, chatData?.liveActivity]
  )

  const {
    viewportRef: chatViewportRef,
    olderSentinelRef: chatOlderSentinelRef,
    capturePrependAnchor,
    requestScrollToBottom,
  } = useTailMessageScroller({
    scopeKey: inChat ? selectedBotId : "",
    active: active && inChat,
    itemCount: messages.length,
    firstItemKey: messages[0]?.id ?? "",
    lastItemKey: lastMessage?.id ?? "",
    tailSignature: chatTailSignature,
    loadingInitial: loadingChat || chatLoadedBotId !== selectedBotId,
    hasMore: hasMoreMessages,
    loadingOlder: loadingOlderMessages,
    olderError: olderLoadError,
    onLoadOlder: () => {
      void handleLoadOlderMessages()
    },
  })

  React.useEffect(() => {
    capturePrependAnchorRef.current = capturePrependAnchor
  }, [capturePrependAnchor])

  const patchChatThread = React.useCallback(
    (botId: string, thread: NonNullable<TaskBotChatResponse["thread"]>) => {
      if (activeBotIdRef.current !== botId) return
      setChatData((prev) =>
        prev
          ? {
              ...prev,
              thread: {
                ...prev.thread,
                ...thread,
                messages: prev.thread?.messages ?? thread.messages,
              },
            }
          : prev
      )
    },
    []
  )

  const patchGroupDispatchProposal = React.useCallback(
    (botId: string, messageId: string, updated: TaskBotGroupDispatchProposal) => {
      if (activeBotIdRef.current !== botId) return
      setChatMessages((prev) =>
        prev.map((msg) => {
          if (msg.id !== messageId || !Array.isArray(msg.groupDispatches)) return msg
          let changed = false
          const nextDispatches = msg.groupDispatches.map((item) => {
            if (item.id !== updated.id) return item
            changed = true
            return updated
          })
          return changed ? { ...msg, groupDispatches: nextDispatches } : msg
        })
      )
    },
    []
  )

  return {
    processes,
    chatData,
    chatLoadedBotId,
    messages,
    loadingChat,
    loadChat,
    patchChatThread,
    patchGroupDispatchProposal,
    hasMoreMessages,
    loadingOlderMessages,
    loadedOlderMessages,
    olderLoadError,
    handleLoadOlderMessages,
    chatViewportRef,
    chatOlderSentinelRef,
    requestScrollToBottom,
  }
}
