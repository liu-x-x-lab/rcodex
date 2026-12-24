import * as React from "react"
import {
  CpuIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  platformApi,
  type BoardDeviceItem,
  type BoardPairingResponse,
} from "@/lib/platform-api"

/**
 * ESP32 桌面小看板配对与设备管理区块（嵌入「连接与终端」页面）。
 */
export function SystemBoardsPanel({ refreshSignal = 0 }: { refreshSignal?: number }) {
  const [devices, setDevices] = React.useState<BoardDeviceItem[]>([])
  const [boardId, setBoardId] = React.useState("")
  const [boardName, setBoardName] = React.useState("")
  const [pairing, setPairing] = React.useState<BoardPairingResponse | null>(null)
  const [savingBoard, setSavingBoard] = React.useState(false)
  const [loading, setLoading] = React.useState(true)

  const loadBoards = React.useCallback(async () => {
    setLoading(true)
    try {
      const boardsResp = await platformApi.listBoards().catch(() => ({ devices: [] }))
      setDevices(Array.isArray(boardsResp.devices) ? boardsResp.devices : [])
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void loadBoards()
  }, [loadBoards, refreshSignal])

  async function handlePairBoard(e: React.FormEvent) {
    e.preventDefault()
    if (!boardId.trim() || savingBoard) return
    setSavingBoard(true)
    try {
      const res = await platformApi.createBoardPairing({
        boardId: boardId.trim(),
        name: boardName.trim() || undefined,
      })
      setPairing(res)
      setBoardId("")
      setBoardName("")
      toast.add({ title: "小看板配对凭据已生成", type: "success" })
      await loadBoards()
    } catch (err) {
      toast.add({
        title: "生成配对失败",
        description: err instanceof Error ? err.message : "请检查 Board ID 格式",
        type: "error",
      })
    } finally {
      setSavingBoard(false)
    }
  }

  const [pendingRevokeBoardId, setPendingRevokeBoardId] = React.useState<string | null>(null)
  const [revokingBoard, setRevokingBoard] = React.useState(false)

  function handleRevokeBoard(id: string) {
    if (revokingBoard) return
    setPendingRevokeBoardId(id)
  }

  async function confirmRevokeBoard() {
    const id = pendingRevokeBoardId
    if (!id || revokingBoard) return
    setRevokingBoard(true)
    try {
      await platformApi.revokeBoard(id)
      setPendingRevokeBoardId(null)
      toast.add({ title: "已撤销小看板绑定", type: "info" })
      await loadBoards()
    } catch (err) {
      toast.add({
        title: "撤销失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setRevokingBoard(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl bg-muted/35 p-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CpuIcon className="size-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold">ESP32 桌面小看板（{devices.length}）</h3>
        </div>
      </div>

      {loading && devices.length === 0 ? (
        <Skeleton className="h-12 w-full rounded-lg" />
      ) : devices.length > 0 ? (
        <div className="flex flex-col gap-2">
          {devices.map((dev) => (
            <div
              key={dev.boardId}
              className="flex items-center justify-between gap-3 rounded-lg bg-background/80 px-3.5 py-2.5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-medium">
                  <span>{dev.name || dev.boardId}</span>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {dev.boardId}
                  </Badge>
                </div>
                {dev.boardUrl && (
                  <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                    {dev.boardUrl}
                  </div>
                )}
              </div>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                onClick={() => handleRevokeBoard(dev.boardId)}
                className="text-muted-foreground hover:text-destructive"
                aria-label="撤销绑定"
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">暂未绑定 ESP32 桌面小看板。</p>
      )}

      <form onSubmit={handlePairBoard} className="grid gap-2.5 sm:grid-cols-[1fr_1fr_auto]">
        <Input
          value={boardId}
          onChange={(e) => setBoardId(e.target.value)}
          placeholder="设备 Board ID（如 esp32-desk-01）"
          className="h-8 font-mono text-xs"
        />
        <Input
          value={boardName}
          onChange={(e) => setBoardName(e.target.value)}
          placeholder="设备名称（可选，如 书桌看板）"
          className="h-8 text-xs"
        />
        <Button type="submit" size="sm" disabled={savingBoard || !boardId.trim()}>
          {savingBoard ? <Spinner className="size-3.5" /> : <PlusIcon className="size-3.5" />}
          绑定新看板
        </Button>
      </form>

      {pairing && (
        <div className="rounded-lg bg-primary/10 px-3.5 py-2.5 text-xs">
          <div className="font-medium">
            设备 {pairing.name || pairing.boardId} 配对已就绪
          </div>
          {(pairing.pairingCode || pairing.token) && (
            <div className="mt-1 font-mono text-[11px] break-all text-foreground/85">
              {pairing.pairingCode ? `配对码：${pairing.pairingCode}` : ""}
              {pairing.token ? `Token：${pairing.token}` : ""}
            </div>
          )}
        </div>
      )}

      <ConfirmAlertDialog
        open={Boolean(pendingRevokeBoardId)}
        onOpenChange={(open) => !open && setPendingRevokeBoardId(null)}
        title="撤销小看板绑定"
        description={
          pendingRevokeBoardId
            ? `确定撤销小看板「${pendingRevokeBoardId}」的绑定吗？撤销后该设备需重新配对才能连接 Gateway。`
            : ""
        }
        confirmLabel="确认撤销"
        pending={revokingBoard}
        onConfirm={confirmRevokeBoard}
      />
    </div>
  )
}
