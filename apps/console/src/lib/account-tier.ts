export type AccountTier = { level: "free" | "plus" | "team" | "pro" | "ultra"; label: string }

export function resolveAccountTier(plan?: string | null): AccountTier | null {
  const raw = plan?.trim()
  if (!raw) return null
  // 完整词匹配，避免 Google 命中 Go，profile 命中 Pro。
  const words = new Set(raw.toLowerCase().split(/[^a-z0-9+]+/))
  const has = (keys: string) => keys.split(" ").some((key) => words.has(key))
  const premium = has("200 pro200")
  if (premium || has("ultra 20x pro+")) return { level: "ultra", label: premium ? "PRO 200" : "ULTRA" }
  if (has("pro max pro100")) return { level: "pro", label: has("max") ? "Max" : "Pro" }
  if (has("team business enterprise edu org")) return { level: "team", label: has("enterprise") ? "Enterprise" : "Team" }
  if (has("plus standard go")) return { level: "plus", label: "Plus" }
  return { level: "free", label: has("free trial basic hobby") ? "Free" : raw }
}
