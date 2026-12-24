import { ServerIcon } from "lucide-react"
import { useRemoteNodes } from "@/components/remote-nodes-state"
import { useI18n } from "@/lib/i18n"
import { LOCAL_NODE_ID } from "@/lib/remote-node-selection"
import { useActiveRemoteNode } from "@/lib/remote-nodes-api"

export function ActiveRemoteNodeBanner() {
  const { t } = useI18n()
  const active = useActiveRemoteNode()
  const { nodes } = useRemoteNodes()
  if (active.id === LOCAL_NODE_ID) return null
  const node = nodes.find((entry) => entry.id === active.id)
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/50 px-3 py-1.5 text-xs" role="status">
      <ServerIcon className="size-3.5" />
      <span>{t("远程")}</span>
      <span aria-hidden="true">·</span>
      <strong className="truncate" data-i18n-ignore="true">{node?.name ?? active.name}</strong>
      {node && node.status !== "connected" && <span className="text-muted-foreground">{t("远程主机未连接")}</span>}
    </div>
  )
}
