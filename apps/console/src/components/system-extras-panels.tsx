import { Alert, AlertDescription } from "@/components/ui/alert"
import { updateHost, updateMessage } from "@/lib/update-diagnostic"
import * as React from "react"
import {
  CpuIcon,
  DownloadIcon,
  ExternalLinkIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCwIcon,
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
import {
  applyRuntimeUpdateStatus,
  deriveGatewayUpdatePresentation,
  refreshGatewayUpdateState,
  shouldPollGatewayUpdate,
  useGatewayUpdateState,
} from "@/lib/gateway-update-state"
import { cn } from "@/lib/utils"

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

/**
 * Gateway 在线版本检查、后台下载与重启升级卡片。
 */
export function GatewayUpdateCard({ fallbackVersion }: { fallbackVersion?: string }) {
  const { diagnostics, runtimeStatus, loading, loaded, checkError } = useGatewayUpdateState()
  const sourceHost = updateHost(diagnostics?.gatewayUpdate?.sourceUrl || diagnostics?.updateSourceUrl)
  const [acting, setActing] = React.useState(false)
  const [restartConfirmOpen, setRestartConfirmOpen] = React.useState(false)

  const presentation = React.useMemo(
    () =>
      deriveGatewayUpdatePresentation({
        diagnostics,
        runtimeStatus,
        fallbackVersion,
        checkError,
      }),
    [diagnostics, runtimeStatus, fallbackVersion, checkError]
  )

  React.useEffect(() => {
    if (!loaded) {
      void refreshGatewayUpdateState({ silent: true })
    }
  }, [loaded])

  // 下载安装或重启升级进行中时短轮询至终态，重启阶段容忍服务短暂不可达
  React.useEffect(() => {
    if (!shouldPollGatewayUpdate(runtimeStatus)) return
    let active = true
    let timerId: number | undefined
    let restartErrors = 0
    const prevPhase = runtimeStatus?.phase

    const poll = async () => {
      try {
        const resp = await platformApi.getGatewayUpdateStatus()
        if (!active) return
        const next = resp.status ?? null
        applyRuntimeUpdateStatus(next)

        if (next && !shouldPollGatewayUpdate(next)) {
          await refreshGatewayUpdateState({ silent: true })
          if (!active) return
          if (prevPhase === "installing" && next.phase === "ready") {
            toast.add({ title: "新版本已下载就绪，点击重启即可生效。", type: "success" })
          } else if (prevPhase === "restarting" && next.phase === "idle") {
            toast.add({
              title: next.currentVersion
                ? `Gateway 已更新至 v${next.currentVersion}`
                : "Gateway 已重启完成",
              type: "success",
            })
          } else if (next.phase === "failed") {
            toast.add({
              title: prevPhase === "restarting" ? "重启升级失败" : "下载更新失败",
              description: updateMessage(next.errorMessage) || "请稍后重试",
              type: "error",
            })
          }
          return
        }
      } catch {
        if (!active) return
        if (prevPhase === "restarting") {
          restartErrors += 1
          if (restartErrors >= 40) {
            toast.add({ title: "等待 Gateway 重启超时，请刷新页面确认状态", type: "warning" })
            return
          }
        }
      }
      if (active) {
        timerId = window.setTimeout(() => {
          void poll()
        }, 1500)
      }
    }

    timerId = window.setTimeout(() => {
      void poll()
    }, 1500)

    return () => {
      active = false
      if (timerId !== undefined) window.clearTimeout(timerId)
    }
  }, [runtimeStatus])

  async function handleCheckUpdates() {
    if (loading || presentation.busy) return
    const nextSnapshot = await refreshGatewayUpdateState({ silent: false })
    const next = deriveGatewayUpdatePresentation({
      diagnostics: nextSnapshot.diagnostics,
      runtimeStatus: nextSnapshot.runtimeStatus,
      fallbackVersion,
      checkError: nextSnapshot.checkError,
    })

    if (nextSnapshot.checkError) return
    if (next.phase === "installing" || next.phase === "restarting") {
      toast.add({ title: next.statusText, type: "info" })
      return
    }
    if (next.hasUpdateIndicator) {
      toast.add({
        title: next.targetVersion ? `发现新版本 v${next.targetVersion}` : "发现可用更新",
        type: "info",
      })
      return
    }
    toast.add({ title: "当前已是最新版本", type: "success" })
  }

  async function handleDownload() {
    if (acting || presentation.busy) return
    setActing(true)
    try {
      const resp = await platformApi.downloadGatewayUpdate()
      const next = resp.status ?? runtimeStatus
      applyRuntimeUpdateStatus(next)
      if (next?.supported === false) {
        toast.add({
          title: "无法启动下载",
          description: next.unsupportedReason || "当前部署方式不支持在线自升级，请使用 npm 升级。",
          type: "error",
        })
      } else {
        toast.add({ title: "已开始后台下载 Gateway 更新", type: "info" })
      }
    } catch (err) {
      toast.add({
        title: "无法启动下载",
        description: err instanceof Error ? updateMessage(err.message) : "请稍后重试",
        type: "error",
      })
    } finally {
      setActing(false)
    }
  }

  async function handleRestart() {
    if (acting || presentation.busy) return
    setActing(true)
    try {
      const resp = await platformApi.restartGatewayUpdate()
      setRestartConfirmOpen(false)
      applyRuntimeUpdateStatus(resp.status ?? runtimeStatus)
      toast.add({ title: "Gateway 正在重启升级…", type: "success" })
    } catch (err) {
      toast.add({
        title: "重启升级失败",
        description: err instanceof Error ? updateMessage(err.message) : "请稍后重试",
        type: "error",
      })
    } finally {
      setActing(false)
    }
  }

  const showReleaseDetails =
    presentation.hasUpdateIndicator &&
    (presentation.releaseHighlights.length > 0 || Boolean(presentation.upgradeDocUrl))

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-muted/35 p-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2 text-sm font-medium">
            <span>Gateway 在线更新</span>
            {presentation.hasUpdateIndicator && presentation.targetVersion && (
              <Badge variant="secondary" className="text-[11px] text-primary">
                新版本 v{presentation.targetVersion}
              </Badge>
            )}
          </div>
          <span
            className={cn(
              "text-xs",
              presentation.isError ? "text-destructive" : "text-muted-foreground"
            )}
          >
            {checkError && presentation.statusText === checkError ? null : presentation.statusText}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={loading || presentation.busy}
            onClick={() => void handleCheckUpdates()}
          >
            {loading ? <Spinner className="size-3.5" /> : <RefreshCwIcon className="size-3.5" />}
            {checkError ? "重试" : "检查更新"}
          </Button>
          {presentation.busy ? (
            <Button type="button" size="sm" variant="secondary" disabled>
              <Spinner className="size-3.5" />
              {presentation.actionLabel}
            </Button>
          ) : presentation.action === "download" ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={acting}
              onClick={() => void handleDownload()}
            >
              <DownloadIcon className="size-3.5" />
              {presentation.actionLabel}
            </Button>
          ) : presentation.action === "restart" ? (
            <Button
              type="button"
              size="sm"
              disabled={acting}
              onClick={() => setRestartConfirmOpen(true)}
            >
              <RotateCwIcon className="size-3.5" />
              {presentation.actionLabel}
            </Button>
          ) : null}
        </div>
      </div>

      {checkError && (
        <Alert variant="destructive">
          <AlertDescription>
            {checkError}
            {sourceHost && <span className="break-all font-mono text-xs">{sourceHost}</span>}
          </AlertDescription>
        </Alert>
      )}
      {showReleaseDetails && (
        <div className="flex flex-col gap-2 border-t border-border/50 pt-3 text-xs">
          {presentation.releaseHighlights.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="font-medium text-foreground/85">更新亮点</span>
              <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                {presentation.releaseHighlights.map((item, idx) => (
                  <li key={`${idx}-${item}`}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {presentation.upgradeDocUrl && (
            <a
              href={presentation.upgradeDocUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-fit items-center gap-1 font-medium text-primary hover:underline"
            >
              查看升级文档
              <ExternalLinkIcon className="size-3" />
            </a>
          )}
        </div>
      )}

      <ConfirmAlertDialog
        open={restartConfirmOpen}
        onOpenChange={setRestartConfirmOpen}
        title="立即重启并应用 Gateway 更新"
        description="确定立即重启 Gateway 应用新版本吗？重启期间正在连接的客户端会短暂断开并自动重连。"
        confirmLabel="立即重启"
        destructive={false}
        pending={acting}
        onConfirm={handleRestart}
      />
    </div>
  )
}
