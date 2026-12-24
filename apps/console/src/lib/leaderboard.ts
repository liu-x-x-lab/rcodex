export function readUsageTab(search: string) {
  const tab = new URLSearchParams(search).get("tab")
  return tab === "badges" || tab === "leaderboard" ? tab : "personal"
}
export type UsageTab = ReturnType<typeof readUsageTab>
export function pageCount(count: number) {
  return Math.max(1, Math.ceil(Math.min(count, 100) / 20))
}
export function cachePercent(rate: number | null) {
  return rate == null ? "--" : Math.round(rate * 100) + "%"
}
export function togglePin(ids: string[], id: string) {
  if (ids.includes(id)) return ids.filter((item) => item !== id)
  return ids.length < 3 ? [...ids, id] : null
}
export function validNickname(value: string) {
  const normalized = value.normalize("NFKC")
  const n = Array.from(normalized.trim()).length
  return (
    n >= 2 &&
    n <= 24 &&
    !/[\p{C}\p{Zl}\p{Zp}]|https?:|:\/\/|www\.|[.。][a-z]{2,}|博彩|招嫖|加微信|代开发票/iu.test(
      normalized
    )
  )
}
export function secondsLeft(until: number, now: number) {
  return Math.max(0, Math.ceil((until - now) / 1000))
}

export const numeral = ["", "I", "II", "III", "IV", "V"]
export function remainingTime(ms: number) {
  const minutes = Math.ceil(Math.max(0, ms) / 60000)
  return (
    Math.floor(minutes / 60) +
    "h " +
    String(minutes % 60).padStart(2, "0") +
    "m"
  )
}

type Visibility = {
  lockedByEnv: boolean
  telemetryEnabled: boolean
  me: { publicOptIn: boolean } | null
}

export function leaderboardVisibility(board: Visibility) {
  if (board.lockedByEnv) return "locked"
  if (!board.telemetryEnabled) return "disabled"
  return board.me?.publicOptIn ? "public" : "private"
}

export function canSuggestJoin(board?: Visibility) {
  return (
    !!board &&
    board.lockedByEnv === false &&
    typeof board.telemetryEnabled === "boolean" &&
    !board.me?.publicOptIn
  )
}
