import {
  getAccountProfileSnapshot,
  resolveAccountAvatarMediaUrl,
} from "./account-profile-state.ts"
import { getActiveRemoteNode } from "./remote-node-selection.ts"
import { requestBlob, type AccountProfile } from "./gateway-api.ts"
import { leaderboardApi } from "./leaderboard-api.ts"
import { avatarThumbnail } from "./leaderboard-settings.ts"

// 名片变动只发失效信号，避免在视图或节点间保留公开资料副本。
const listeners = new Set<() => void>()
export function onLeaderboardChange(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function notifyLeaderboardChange() {
  for (const listener of listeners) listener()
}

export async function syncCustomAvatar(profile: AccountProfile, source?: Blob) {
  if (profile.avatarMode !== "custom") return
  const signal = getActiveRemoteNode().signal
  const current = () => {
    const latest = getAccountProfileSnapshot().profile
    return (
      !signal.aborted &&
      latest?.username === profile.username &&
      latest.avatarMode === "custom" &&
      latest.avatarVersion === profile.avatarVersion
    )
  }
  // 拒绝在登录切换、节点切换或另一张头像已保存后继续旧上传。
  if (!current()) return
  const status = await leaderboardApi.report(signal)
  if (!current() || !status.enabled || status.lockedByEnv) return
  const board = await leaderboardApi.board("today", 1, signal)
  if (!current() || !board.telemetryEnabled || !board.me?.publicOptIn) return
  const path = resolveAccountAvatarMediaUrl(profile)
  if (!path.startsWith("/account/avatar/")) throw new Error("invalid_avatar")
  const thumb = await avatarThumbnail(
    source ?? (await requestBlob(path, "image/*", signal))
  )
  if (!current()) return
  // 重新公开时网关可能已复用既有缩略图，内容相同则跳过上传。
  if (board.me.avatarHash && globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      await thumb.arrayBuffer()
    )
    const hash = Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0")
    ).join("")
    if (!current() || hash === board.me.avatarHash) return
  }
  await leaderboardApi.avatar(thumb)
  if (current()) notifyLeaderboardChange()
}
