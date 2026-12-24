import type { BotGroup } from "./gateway-api.ts"

/**
 * 构建仅反映群配置本身（id + updatedAt）的稳定同步键，
 * 彻底隔离执行期 `stats`（latestSeq / activeCount / pendingAsk / lastMessagePreview）高频刷新。
 */
export function getBotGroupDraftSyncKey(
  group: Pick<BotGroup, "id" | "updatedAt"> | null | undefined
): string {
  if (!group?.id) return ""
  return `${group.id}:${group.updatedAt ?? ""}`
}

/**
 * 判定编辑态抽屉草稿是否需要与服务端配置重同步：
 * - 非编辑态或无目标群不触发同步；
 * - 切群（groupId 变化）必须重同步；
 * - 同一群下仅允许在「草稿未脏」且配置版本键变化时同步，绝不因执行态 stats 更新冲刷用户正在添加的成员或未保存编辑。
 */
export function shouldSyncEditDrawerDraft(input: {
  mode: "create" | "edit" | null
  groupId: string
  groupSyncKey: string
  lastSyncedGroupId: string
  lastSyncedKey: string
  isDirty: boolean
}): boolean {
  if (input.mode !== "edit" || !input.groupId || !input.groupSyncKey) {
    return false
  }
  const groupChanged = input.lastSyncedGroupId !== input.groupId
  if (groupChanged) return true
  if (input.isDirty) return false
  return input.lastSyncedKey !== input.groupSyncKey
}
