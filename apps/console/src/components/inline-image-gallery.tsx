import * as React from "react"
import { ChevronLeft, ChevronRight, ImageOffIcon } from "lucide-react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { useI18n } from "@/lib/i18n"
import { fileName } from "@/lib/inline-media"
import {
  loadPicture,
  type Owner,
  type Picture,
} from "@/lib/inline-image-loader"
import {
  GatewayApiError,
  getConsoleAuthRevision,
  subscribeAuthRevision,
} from "@/lib/gateway-api"
import {
  getActiveRemoteNode,
  subscribeRemoteNodeSelection,
} from "@/lib/remote-node-selection"
import { cn } from "@/lib/utils"

type Props = {
  owner: Owner
  items: string[]
  openFile?: (url: string, label: string) => void
}
type Loaded = Picture & { url: string }
export function InlineImageGallery(props: Props) {
  const node = React.useSyncExternalStore(
    subscribeRemoteNodeSelection,
    getActiveRemoteNode
  )
  const auth = React.useSyncExternalStore(
    subscribeAuthRevision,
    getConsoleAuthRevision
  )
  return (
    <Gallery
      key={JSON.stringify([node.epoch, auth, props.owner, props.items])}
      {...props}
    />
  )
}
function Gallery(props: Props) {
  const { items } = props,
    n = items.length
  const [index, set] = React.useState(-1)
  const move = (delta: number) => set((i) => (i + n + delta) % n)
  return (
    <>
      <div
        className={cn(
          "mt-2.5 grid w-full gap-1.5",
          n === 1
            ? "max-w-[360px]"
            : n === 3
              ? "max-w-[400px] grid-cols-2 min-[380px]:grid-cols-3"
              : n === 2
                ? "max-w-[366px] grid-cols-2"
                : "max-w-[340px] grid-cols-2"
        )}
      >
        {items.slice(0, 4).map((href, i) => (
          <Frame key={href} {...props} index={i} show={() => set(i)} />
        ))}
      </div>
      {index >= 0 && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) set(-1)
          }}
        >
          <DialogContent
            staticPresentation
            className="gap-0 overflow-hidden border-0 bg-[#0d0e11] p-0 text-white sm:max-w-5xl"
            onKeyDown={(e) => {
              if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
                e.preventDefault()
                move(e.key === "ArrowLeft" ? -1 : 1)
              }
            }}
          >
            <DialogTitle className="flex h-12 items-center gap-3 bg-black/55 pr-14 pl-4 text-sm">
              <span className="truncate">{fileName(items[index])}</span>
              <span className="shrink-0 font-mono text-white/70 tabular-nums">
                {index + 1} / {n}
              </span>
            </DialogTitle>
            <Frame key={items[index]} {...props} index={index} />
            {n > 1 &&
              [-1, 1].map((d) => <Arrow key={d} delta={d} move={move} />)}
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
function Arrow({ delta, move }: { delta: number; move: (d: number) => void }) {
  const { t } = useI18n()
  return (
    <Button
      size="icon"
      aria-label={t(delta === 1 ? "下一张" : "上一张")}
      className={cn(
        "absolute top-1/2 rounded-full bg-black/55 text-white hover:bg-black/75",
        delta === 1 ? "right-2" : "left-2"
      )}
      onClick={() => move(delta)}
    >
      {delta === 1 ? <ChevronRight /> : <ChevronLeft />}
    </Button>
  )
}
function Frame({
  owner,
  items,
  index,
  show,
  openFile,
}: Props & { index: number; show?: () => void }) {
  const { t } = useI18n(),
    href = items[index],
    name = fileName(href),
    n = items.length
  const ref = React.useRef<HTMLDivElement>(null)
  const [photo, set] = React.useState<Loaded>()
  const [error, fail] = React.useState(0)
  const [attempt, retry] = React.useReducer((v) => v + 1, 0)
  const [action, run] = React.useState<"view" | "download" | null>(null)
  const width = n === 1 ? 720 : 360,
    modal = !show
  const { group, bot, session } = owner
  React.useEffect(() => {
    const element = ref.current!
    let controller: AbortController | undefined,
      url = ""
    const stop = () => {
      controller?.abort()
      controller = undefined
      if (url) URL.revokeObjectURL(url)
      url = ""
    }
    function load() {
      if (controller) return
      controller = new AbortController()
      const { signal } = controller
      fail(0)
      loadPicture({ group, bot, session }, href, width, signal, attempt > 0)
        .then((p) => {
          if (signal.aborted) return
          url = URL.createObjectURL(p.blob)
          set({ ...p, url })
        })
        .catch((e) => {
          if (!signal.aborted)
            fail(e instanceof GatewayApiError ? e.status : 500)
        })
    }
    if (modal || typeof IntersectionObserver === "undefined") {
      load()
      return stop
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) load()
        else {
          stop()
          set(undefined)
        }
      },
      { rootMargin: "240px" }
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
      stop()
    }
  }, [group, bot, session, href, width, attempt, modal])
  const original = React.useRef("")
  React.useEffect(
    () => () => {
      if (original.current) URL.revokeObjectURL(original.current)
    },
    []
  )
  React.useEffect(() => {
    if (!action || !photo) return
    const controller = new AbortController(),
      { signal } = controller
    const request = photo.thumb
      ? loadPicture({ group, bot, session }, href, 0, signal)
      : Promise.resolve(photo)
    request
      .then((p) => {
        if (signal.aborted) return
        let url = photo.url
        if (photo.thumb) {
          url = URL.createObjectURL(p.blob)
          original.current = url
          set({ ...p, url })
        }
        if (action === "download") {
          const a = document.createElement("a")
          a.href = url
          a.download = name
          a.click()
        }
        run(null)
        fail(0)
      })
      .catch(() => {
        if (!signal.aborted) {
          fail(502)
          run(null)
        }
      })
    return () => controller.abort()
  }, [action, photo, group, bot, session, href, name])
  const unavailable = error === 403 || error === 404
  const ratio = photo?.ratio
  return (
    <>
      <div
        ref={ref}
        className={cn(
          "relative flex min-w-0 items-center justify-center overflow-hidden",
          modal ? "h-[68vh] p-4" : "rounded-xl bg-muted/50",
          !modal && n > 1 && "aspect-square",
          !modal &&
            n === 3 &&
            index === 2 &&
            "max-[380px]:col-span-2 max-[380px]:aspect-[2/1]"
        )}
        style={
          !modal && n === 1
            ? {
                aspectRatio: ratio || 1.6,
                width: ratio ? Math.min(360, 280 * ratio) : 280,
                maxWidth: "100%",
                maxHeight: 280,
              }
            : undefined
        }
      >
        {photo ? (
          <button
            type="button"
            disabled={modal}
            onClick={show}
            className="relative size-full"
            aria-label={index === 3 && n > 4 ? name + " +" + (n - 4) : name}
          >
            <img
              className={cn(
                "!m-0 !size-full",
                modal || n === 1 ? "object-contain" : "object-cover"
              )}
              onLoad={(event) => {
                // 减弱动态效果时只保留动图首帧，原图仍可主动查看。
                const img = event.currentTarget
                if (
                  modal ||
                  photo.blob.type !== "image/gif" ||
                  img.src !== photo.url ||
                  !window.matchMedia?.("(prefers-reduced-motion: reduce)")
                    .matches
                )
                  return
                const canvas = document.createElement("canvas")
                canvas.width = Math.min(720, img.naturalWidth)
                canvas.height = Math.max(
                  1,
                  Math.min(
                    1440,
                    Math.round(
                      (img.naturalHeight * canvas.width) / img.naturalWidth
                    )
                  )
                )
                const ctx = canvas.getContext("2d")
                if (ctx) {
                  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
                  img.src = canvas.toDataURL()
                }
              }}
              src={photo.url}
              alt={name}
              onError={() => {
                fail(500)
                set(undefined)
              }}
            />
            {!modal && photo.gif && (
              <span className="absolute bottom-2 left-2 rounded-md bg-black/65 px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-white">
                GIF
              </span>
            )}
            {!modal && index === 3 && n > 4 && (
              <span className="absolute inset-0 grid place-items-center bg-black/55 text-lg font-semibold text-white tabular-nums">
                +{n - 4}
              </span>
            )}
          </button>
        ) : error ? (
          <div className="flex max-w-full flex-wrap items-center justify-center gap-1 p-2 text-xs">
            <ImageOffIcon size={16} />
            <span className="max-w-full truncate">{name}</span>
            {t(unavailable ? "图片不可用" : "图片加载失败")}
            {!unavailable && (
              <>
                <Button size="xs" variant="secondary" onClick={retry}>
                  {t("重试")}
                </Button>
                {openFile && (
                  <button onClick={() => openFile(href, name)}>
                    {t("查看文件")}
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <Skeleton className="size-full rounded-xl motion-reduce:animate-none" />
        )}
      </div>
      {modal && photo && (
        <div className="flex flex-wrap items-center justify-end gap-2 bg-black/65 px-4 py-3 text-xs tabular-nums">
          {error > 0 && <span role="alert">{t("图片加载失败")}</span>}
          {photo.thumb ? (
            <Button
              disabled={!!action}
              className="rounded-full bg-white/15 text-white hover:bg-white/20"
              onClick={() => run("view")}
            >
              {action ? (
                <Spinner />
              ) : (
                t("查看原图") +
                " (" +
                (photo.size / 1048576).toFixed(1) +
                " MB)"
              )}
            </Button>
          ) : (
            <span>{t("已显示原图")}</span>
          )}
          <Button
            disabled={!!action}
            className="rounded-full bg-white text-black hover:bg-white/90"
            onClick={() => run("download")}
          >
            {t("下载原图")}
          </Button>
        </div>
      )}
    </>
  )
}
