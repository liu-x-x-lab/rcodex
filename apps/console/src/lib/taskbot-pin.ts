import type { TaskBot } from "./gateway-api"

export type BotPin = Pick<TaskBot, "pinned" | "pinnedAt">

export function isBotPinned(bot: BotPin) {
  return bot.pinned === true || Boolean(bot.pinnedAt?.trim())
}

const timestamp = (value?: string) => Math.max(0, Date.parse(value ?? "") || 0)

export function resolveTaskBotPrivateChatAt(bot: Pick<TaskBot, "lastMessageAt">) {
  return timestamp(bot.lastMessageAt) ? bot.lastMessageAt : undefined
}

export function sortPinnedBots(bots: TaskBot[], optimistic: ReadonlyMap<string, BotPin>) {
  return bots.map(bot => optimistic.has(bot.id) ? { ...bot, ...optimistic.get(bot.id) } : bot)
    .sort((a, b) => {
      const left = isBotPinned(a)
      if (left !== isBotPinned(b)) return left ? -1 : 1
      if (left) {
        const diff = (Date.parse(b.pinnedAt ?? "") || 0) - (Date.parse(a.pinnedAt ?? "") || 0)
        if (diff) return diff
      }
      return timestamp(b.lastMessageAt) - timestamp(a.lastMessageAt) || timestamp(b.createdAt) - timestamp(a.createdAt)
    })
}

// 在排序和筛选之后拆分，平铺与分组共用同一置顶区。
export function splitSidebarBots(bots: TaskBot[]) {
  const firstRegular = bots.findIndex(bot => !isBotPinned(bot))
  const boundary = firstRegular < 0 ? bots.length : firstRegular
  return {
    pinnedBots: bots.slice(0, boundary),
    regularBots: bots.slice(boundary),
  }
}
