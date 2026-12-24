import * as React from "react"
import { toast } from "@/components/ui/toast"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import { isAbortError, type BotGroupMessage } from "@/lib/gateway-api"
import { computeCenteredScrollTop, isJumpAligned } from "@/lib/botgroup-message-jump"

export interface MessageJumpTarget {
  id: number
  groupId: string
  seq: number
}

interface JumpOptions {
  target: MessageJumpTarget | null
  active: boolean
  selectedGroupId: string
  loadedGroupId: string
  loadingFeed: boolean
  viewportRef: React.RefObject<HTMLDivElement | null>
  messagesRef: React.RefObject<BotGroupMessage[]>
  loadAround: (groupId: string, seq: number, signal: AbortSignal) => Promise<{
    messages: BotGroupMessage[]
    hasMore?: boolean
    targetFound?: boolean
  }>
  mergePage: (messages: BotGroupMessage[], hasMore?: boolean) => void
  mount: (key: string) => boolean
  alignViewportScrollTop: (top: number) => void
  clearPinnedKey: () => void
  suspendAutoScrollForJump: (ms: number) => void
  finish: (id: number) => void
}

export function useBotGroupMessageJump(options: JumpOptions) {
  const { active, target, selectedGroupId, loadedGroupId, loadingFeed } = options
  const epoch = useRequestEpoch()
  const [highlight, setHighlight] = React.useState<MessageJumpTarget | null>(null)
  // 测高和补页会替换虚拟窗口回调，不应因此重启网络请求。
  const latest = React.useRef(options)
  React.useLayoutEffect(() => { latest.current = options })

  React.useEffect(() => {
    if (!highlight) return
    const timer = window.setTimeout(() => setHighlight(null), 1800)
    return () => window.clearTimeout(timer)
  }, [highlight])

  React.useLayoutEffect(() => {
    if (!active || target) setHighlight(null)
    else setHighlight(prev => prev?.groupId === selectedGroupId ? prev : null)
  }, [active, selectedGroupId, target])

  React.useLayoutEffect(() => {
    if (!target) return
    const { id, groupId, seq } = target
    if (!active || selectedGroupId !== groupId) {
      latest.current.finish(id)
      return
    }
    if (loadedGroupId !== groupId || loadingFeed) return

    const request = epoch.begin()
    const current = () => request.isCurrent() && latest.current.target?.id === id &&
      latest.current.selectedGroupId === groupId
    let frame = 0
    let attempts = 0
    let alignedAt: number | undefined
    let stableFrames = 0
    let listening: HTMLElement | null = null
    const finish = () => {
      if (!current()) return
      epoch.cancel()
      latest.current.finish(id)
    }
    const fail = (title: string) => {
      if (!current()) return
      toast.add({ title, type: "info" })
      finish()
    }
    const listen = (viewport: HTMLElement | null) => {
      if (!viewport || viewport === listening) return
      listening = viewport
      for (const event of ["wheel", "touchstart", "pointerdown"]) {
        viewport.addEventListener(event, finish, { passive: true, signal: request.signal })
      }
    }
    const locate = (time: number) => {
      if (!current()) return
      const api = latest.current
      const viewport = api.viewportRef.current
      listen(viewport)
      if (alignedAt !== undefined && time - alignedAt >= 320) return finish()
      const el = viewport?.clientHeight
        ? viewport.querySelector<HTMLElement>(`[data-bg-msg-seq="${seq}"]`)
        : null
      if (!viewport || !el) {
        if (alignedAt === undefined && ++attempts >= 24) return fail("未找到对应聊天消息")
        if (viewport?.clientHeight && api.messagesRef.current.some((msg) => msg.seq === seq)) {
          api.mount(String(seq))
        }
        stableFrames = 0
      } else {
        const rect = el.getBoundingClientRect()
        const top = computeCenteredScrollTop({
          viewportTop: viewport.getBoundingClientRect().top,
          viewportHeight: viewport.clientHeight,
          viewportScrollHeight: viewport.scrollHeight,
          viewportScrollTop: viewport.scrollTop,
          targetTop: rect.top,
          targetHeight: rect.height,
        })
        if (alignedAt === undefined || !isJumpAligned(viewport.scrollTop, top)) {
          api.alignViewportScrollTop(top)
          stableFrames = 0
          if (alignedAt === undefined) {
            alignedAt = time
            setHighlight(target)
          }
        } else if (++stableFrames >= 3) {
          return finish()
        }
      }
      frame = window.requestAnimationFrame(locate)
    }

    const start = async () => {
      const api = latest.current
      api.suspendAutoScrollForJump(900)
      listen(api.viewportRef.current)
      if (!api.messagesRef.current.some((msg) => msg.seq === seq)) {
        toast.add({ title: "正在定位原消息…", type: "info" })
        const page = await api.loadAround(groupId, seq, request.signal)
        if (!current()) return
        if (page.targetFound === false) return fail("原消息已不存在")
        if (!page.messages?.length) return fail("未找到对应聊天消息")
        latest.current.mergePage(page.messages, page.hasMore)
      }
      frame = window.requestAnimationFrame(locate)
    }
    void start().catch((err) => {
      if (isAbortError(err)) finish()
      else fail("未找到对应聊天消息")
    })
    return () => {
      epoch.cancel()
      window.cancelAnimationFrame(frame)
      latest.current.clearPinnedKey()
    }
  }, [active, target, selectedGroupId, loadedGroupId, loadingFeed, epoch])

  return highlight?.groupId === selectedGroupId ? highlight.seq : null
}
