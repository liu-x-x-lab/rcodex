import * as React from "react"
import { toast } from "@/components/ui/toast"
import { GatewayApiError, gatewayApi, type TaskBot } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { isBotPinned, type BotPin } from "@/lib/taskbot-pin"

export function useTaskBotPins(
  authEpoch: React.RefObject<number>,
  setBots: React.Dispatch<React.SetStateAction<TaskBot[]>>,
  refresh: (options: { silent: boolean }) => Promise<void>
) {
  const { t } = useI18n()
  const pending = React.useRef(new Map<string, BotPin>())
  const [optimistic, setOptimistic] = React.useState(new Map<string, BotPin>())
  const reset = React.useCallback(() => {
    pending.current.clear()
    setOptimistic(new Map())
  }, [])

  async function toggle(bot: TaskBot) {
    const { id } = bot
    if (pending.current.has(id)) return
    const epoch = authEpoch.current
    const pinned = !isBotPinned(bot)
    pending.current.set(id, { pinned, pinnedAt: pinned ? new Date().toISOString() : undefined })
    setOptimistic(new Map(pending.current))
    try {
      const result = await (pinned ? gatewayApi.pinTaskBot(id) : gatewayApi.unpinTaskBot(id))
      if (epoch !== authEpoch.current) return
      if (!result.ok || result.bot.id !== id || isBotPinned(result.bot) !== pinned) throw new Error()
      // 仅合并确认的置顶字段，保留请求期间到达的新消息、标签和运行状态。
      setBots(prev => prev.map(item => item.id === id
        ? { ...item, pinned, pinnedAt: result.bot.pinnedAt } : item))
      toast.add({ title: pinned ? t("已置顶智能体") : t("已取消智能体置顶"), type: "success" })
    } catch (err) {
      if (epoch !== authEpoch.current) return
      toast.add({ title: err instanceof GatewayApiError && err.status === 404
        ? t("智能体不存在") : t("更新置顶状态失败"), type: "error" })
    } finally {
      if (epoch === authEpoch.current) {
        pending.current.delete(id)
        setOptimistic(new Map(pending.current))
        // 使写入前的列表请求失效，重新对账跨端操作。
        void refresh({ silent: true })
      }
    }
  }
  return { optimistic, toggle, reset }
}
