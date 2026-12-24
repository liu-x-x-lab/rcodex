export type TelemetryTarget = {
  kind: "taskbot" | "botgroup" | "session"
  id: string
  seq?: number
}
export const telemetryJumpEvent = "rcodex:telemetry-jump"

// 沙箱只能回传请求编号。目标只能来自本面板最近的受权 RPC 响应，不能由插件指定地址。
export function collectTelemetryTargets(response: unknown) {
  const targets = new Map<string, TelemetryTarget>()
  const items = (response as { items?: unknown })?.items
  if (!Array.isArray(items)) return targets
  for (const item of items.slice(0, 200)) {
    const target = item?.jumpTarget
    if (
      typeof item?.id !== "string" ||
      !target ||
      !["session", "botgroup", "taskbot"].includes(target.kind) ||
      typeof target.id !== "string" ||
      !/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,191}$/.test(target.id)
    )
      continue
    targets.set(item.id, {
      kind: target.kind,
      id: target.id,
      seq:
        Number.isSafeInteger(target.seq) && target.seq > 0
          ? target.seq
          : undefined,
    })
  }
  return targets
}
