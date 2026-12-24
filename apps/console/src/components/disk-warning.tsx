import * as React from "react"
import { ChevronRightIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { gatewayApi, type StorageDisk } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { formatDiskBytes } from "@/lib/managed-workspace-root"

const DiskContext = React.createContext<StorageDisk | undefined>(undefined)

export function DiskStatusProvider({ children }: React.PropsWithChildren) {
  const [disk, setDisk] = React.useState<StorageDisk>()
  React.useEffect(() => {
    let expired = false
    let timer: number
    async function load() {
      try {
        if (!document.hidden) {
          const response = await gatewayApi.getStorageDisk()
          if (!expired) setDisk(response.disk)
        }
      } catch {
        // 旧节点可能没有磁盘接口，失败时不清除已有预警。
      } finally {
        if (!expired) timer = window.setTimeout(load, 300_000)
      }
    }
    void load()
    return () => {
      expired = true
      window.clearTimeout(timer)
    }
  }, [])
  return <DiskContext.Provider value={disk}>{children}</DiskContext.Provider>
}

export function DiskWarning({
  global = false,
  snapshot,
}: {
  global?: boolean
  snapshot?: StorageDisk
}) {
  const { t } = useI18n()
  const [dismissed, setDismissed] = React.useState(false)
  const live = React.useContext(DiskContext)
  const disk =
    snapshot && (!live || snapshot.checkedAt > live.checkedAt) ? snapshot : live
  if (!disk) return null
  const critical = disk.freeBytes < 500 * 1024 * 1024
  if (!disk.lowSpace && !critical) return null
  if (global && dismissed && !critical) return null
  return (
    <div
      role="status"
      className={`flex shrink-0 items-center gap-1 px-4 py-1 text-xs tabular-nums ${critical ? "bg-destructive-soft text-destructive-foreground" : "bg-warning-soft text-warning-foreground"}`}
    >
      <span className="min-w-0 flex-1">
        {t("数据盘剩余空间不足")}（{t("剩余")} {formatDiskBytes(disk.freeBytes)}
        ）
      </span>
      {global && (
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              window.location.hash = "system/storage"
            }}
          >
            前往清理 <ChevronRightIcon />
          </Button>
          {!critical && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("关闭")}
              onClick={() => setDismissed(true)}
            >
              <XIcon />
            </Button>
          )}
        </>
      )}
    </div>
  )
}
