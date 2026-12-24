import * as React from "react"
import { ActivityIcon } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { GatewayApiError, requestJson } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { localAppScope } from "@/lib/local-app-open-state"
import { getActiveRemoteNode, subscribeRemoteNodeSelection } from "@/lib/remote-node-selection"

const endpoint = "/console-api/system/local-telemetry"

export function LocalTelemetrySetting({ refreshSignal }: { refreshSignal: number }) {
  const { t } = useI18n()
  const node = React.useSyncExternalStore(subscribeRemoteNodeSelection, getActiveRemoteNode)
  const [enabled, setEnabled] = React.useState<boolean>()
  const [hint, setHint] = React.useState("")
  const [saving, setSaving] = React.useState(false)
  const revision = React.useRef(0)
  React.useEffect(() => {
    const current = localAppScope()
    const version = ++revision.current
    setEnabled(undefined)
    setHint("")
    const localOnly = t("仅可直连本机 Gateway 设置")
    if (!current()) { setHint(localOnly); return }
    void requestJson<{ enabled: boolean }>(endpoint, { signal: node.signal, redirect: "error" }).then(result => {
      if (current() && revision.current === version) setEnabled(result.enabled)
    }, error => {
      if (current() && revision.current === version)
        setHint(error instanceof GatewayApiError && error.status === 403 ? localOnly : t("无法读取本机用量设置"))
    })
  }, [node, refreshSignal, t])

  async function change(value: boolean) {
    const current = localAppScope()
    if (!current() || saving || enabled === undefined) return
    setSaving(true)
    try {
      const result = await requestJson<{ enabled: boolean }>(endpoint, {
        method: "PUT", body: JSON.stringify({ enabled: value }), signal: node.signal, redirect: "error", timeoutMs: 10000,
      })
      if (current()) { revision.current++; setEnabled(result.enabled); setHint("") }
    } catch {
      if (current()) toast.add({ title: t("保存安全设置失败"), type: "error" })
    } finally { setSaving(false) }
  }

  return (
    <div className="flex items-start justify-between gap-4 rounded-xl bg-muted/35 p-5">
      <div className="flex min-w-0 gap-3">
        <ActivityIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div>
          <h3 className="text-sm font-semibold">{t("采集本机 CLI 用量")}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{t("Token Pulse 将显示本机 Codex、Claude Code 和 Antigravity 的模型与用量，不保存对话内容。")}</p>
          {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
        </div>
      </div>
      <Switch checked={enabled ?? false} disabled={enabled === undefined || saving} onCheckedChange={change} aria-label={t("采集本机 CLI 用量")} />
    </div>
  )
}
