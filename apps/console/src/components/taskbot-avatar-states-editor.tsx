import * as React from "react"
import { Trash2Icon, UploadIcon } from "lucide-react"
import {
  AnimatedStateAvatarSurface,
  AVATAR_STATE_META,
  AVATAR_STATE_ORDER,
} from "@/components/taskbot-companion-card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"
import {
  gatewayApi,
  seedAvatarBlobUrl,
  type TaskBot,
  type TaskBotAvatarStateKey,
} from "@/lib/gateway-api"

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ""))
    reader.onerror = () => reject(new Error("读取本地文件失败"))
    reader.readAsDataURL(file)
  })
}

async function captureVideoPoster(file: File): Promise<string | undefined> {
  const objectUrl = URL.createObjectURL(file)
  try {
    return await new Promise((resolve) => {
      const video = document.createElement("video")
      let settled = false
      const done = (val?: string) => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        video.pause()
        video.removeAttribute("src")
        video.load()
        resolve(val)
      }
      const timer = window.setTimeout(() => done(undefined), 4000)
      video.muted = true
      video.playsInline = true
      video.preload = "auto"
      video.onerror = () => done(undefined)
      video.onloadeddata = () => {
        try {
          const vw = video.videoWidth
          const vh = video.videoHeight
          if (!vw || !vh) return done(undefined)
          const canvas = document.createElement("canvas")
          canvas.width = 256
          canvas.height = 256
          const ctx = canvas.getContext("2d")
          if (!ctx) return done(undefined)
          const side = Math.min(vw, vh)
          ctx.drawImage(video, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, 256, 256)
          const webp = canvas.toDataURL("image/webp", 0.82)
          done(webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.84))
        } catch {
          done(undefined)
        }
      }
      video.src = objectUrl
    })
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export function TaskBotAvatarStatesEditor({
  bot,
  onUpdated,
}: {
  bot: TaskBot
  onUpdated: () => Promise<void>
}) {
  const [previewState, setPreviewState] = React.useState<TaskBotAvatarStateKey>("idle")
  const [uploadingState, setUploadingState] = React.useState<TaskBotAvatarStateKey | "">("")
  const uploadTargetRef = React.useRef<TaskBotAvatarStateKey>("idle")
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)

  React.useEffect(() => {
    setPreviewState("idle")
  }, [bot.id])

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    const stateKey = uploadTargetRef.current
    if (!file || uploadingState) return
    setUploadingState(stateKey)
    try {
      const isVideo =
        file.type === "video/mp4" ||
        file.type === "video/webm" ||
        /\.(mp4|webm)$/i.test(file.name)
      const [dataBase64, posterBase64] = await Promise.all([
        fileToDataUrl(file),
        isVideo ? captureVideoPoster(file) : Promise.resolve(undefined),
      ])
      const uploaded = await gatewayApi.uploadAvatarMedia({
        dataBase64,
        ...(posterBase64 ? { posterBase64 } : {}),
      })
      seedAvatarBlobUrl(uploaded.mediaUrl, file)
      await gatewayApi.updateTaskBot(bot.id, {
        avatar: {
          ...bot.avatar,
          states: {
            [stateKey]: {
              mediaUrl: uploaded.mediaUrl,
              mediaKind: uploaded.mediaKind,
              ...(uploaded.posterUrl ? { posterUrl: uploaded.posterUrl } : {}),
            },
          },
        },
      })
      setPreviewState(stateKey)
      await onUpdated()
      toast.add({
        title: `已更新「${AVATAR_STATE_META[stateKey].shortLabel}」状态头像`,
        type: "success",
      })
    } catch (err) {
      toast.add({
        title: "上传状态头像失败",
        description: err instanceof Error ? err.message : "请检查文件格式与大小",
        type: "error",
      })
    } finally {
      setUploadingState("")
    }
  }

  async function handleClearState(stateKey: TaskBotAvatarStateKey) {
    try {
      await gatewayApi.updateTaskBot(bot.id, {
        avatar: {
          ...bot.avatar,
          states: { [stateKey]: null },
        },
      })
      await onUpdated()
      toast.add({
        title: `已清除「${AVATAR_STATE_META[stateKey].shortLabel}」状态头像`,
        type: "info",
      })
    } catch (err) {
      toast.add({
        title: "清除失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    }
  }

  const configuredCount = AVATAR_STATE_ORDER.filter((key) =>
    Boolean(bot.avatar?.states?.[key]?.mediaUrl)
  ).length
  const previewMeta = AVATAR_STATE_META[previewState]

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border/60 bg-muted/25 p-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm"
        hidden
        onChange={handleFileSelected}
      />

      <div className="flex flex-wrap items-center gap-4">
        <div className="flex w-[124px] shrink-0 flex-col items-center gap-1.5">
          <AnimatedStateAvatarSurface bot={bot} state={previewState} sizeClass="size-[112px]" />
          <div className="inline-flex items-center gap-1.5 text-xs font-medium">
            <span
              className={cn(
                "size-1.5 rounded-full",
                previewMeta.dotClass,
                previewMeta.pulse && "animate-pulse"
              )}
            />
            <span>{previewMeta.label}</span>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">状态动作头像集</span>
            <Badge variant="secondary" className="text-[11px] tabular-nums">
              已配置 {configuredCount}/{AVATAR_STATE_ORDER.length}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            智能体在待机、预热、干活、巡检、休息等状态下会自动切换对应头像。支持为各状态单独上传图片、GIF 或 MP4/WebM 循环小视频，未配置的状态会自动跟随主头像。
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 sm:grid-cols-3">
        {AVATAR_STATE_ORDER.map((stateKey) => {
          const meta = AVATAR_STATE_META[stateKey]
          const configured = bot.avatar?.states?.[stateKey]
          const selected = previewState === stateKey
          const itemRunning = uploadingState === stateKey

          return (
            <div
              key={stateKey}
              role="button"
              tabIndex={0}
              onClick={() => setPreviewState(stateKey)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  setPreviewState(stateKey)
                }
              }}
              className={cn(
                "flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
                selected
                  ? "border-primary/60 bg-background shadow-xs"
                  : "border-border/60 bg-background/60 hover:bg-background"
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    configured?.mediaUrl ? meta.dotClass : "bg-muted-foreground/30",
                    itemRunning && "animate-pulse"
                  )}
                />
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium">{meta.shortLabel}</div>
                  <div className="truncate text-[10px] text-muted-foreground">
                    {itemRunning
                      ? "上传中…"
                      : configured?.mediaUrl
                        ? configured.mediaKind === "video"
                          ? "视频"
                          : "已配置"
                        : "跟随默认"}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  disabled={Boolean(uploadingState)}
                  title={`上传「${meta.shortLabel}」头像或小视频`}
                  aria-label={`上传${meta.shortLabel}头像`}
                  onClick={(e) => {
                    e.stopPropagation()
                    uploadTargetRef.current = stateKey
                    fileInputRef.current?.click()
                  }}
                >
                  <UploadIcon className="size-3" />
                </Button>
                {configured?.mediaUrl && (
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    title={`清除「${meta.shortLabel}」状态头像`}
                    aria-label={`清除${meta.shortLabel}头像`}
                    onClick={(e) => {
                      e.stopPropagation()
                      void handleClearState(stateKey)
                    }}
                  >
                    <Trash2Icon className="size-3" />
                  </Button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
