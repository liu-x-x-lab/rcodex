import * as React from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  groupGeneratedPath,
  loadGroupGeneratedImage,
} from "@/lib/group-generated-image"
import {
  getActiveRemoteNode,
  subscribeRemoteNodeSelection,
} from "@/lib/remote-node-selection"
import { getConsoleAuthRevision } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"

interface Props {
  groupId: string
  sessionId: string
  source: string
  alt: string
}

export function GroupGeneratedImage(props: Props) {
  const node = React.useSyncExternalStore(
    subscribeRemoteNodeSelection,
    getActiveRemoteNode
  )
  const { t } = useI18n()
  const path = groupGeneratedPath(props.source, props.sessionId)
  if (!path)
    return (
      <span className="text-muted-foreground">
        {props.alt} · {t("图片不可用")}
      </span>
    )
  const key = JSON.stringify([
    node.epoch,
    getConsoleAuthRevision(),
    props.groupId,
    path,
  ])
  return <ImagePreview key={key} {...props} source={path} />
}

function ImagePreview({ groupId, sessionId, source, alt }: Props) {
  const ref = React.useRef<HTMLSpanElement>(null)
  const [url, setUrl] = React.useState("")
  const [failed, setFailed] = React.useState(false)
  const [attempt, retry] = React.useReducer((n) => n + 1, 0)
  const [open, setOpen] = React.useState(false)
  const { t } = useI18n()
  const label = alt || t("图片预览")

  React.useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let local = ""
    let observer: IntersectionObserver | undefined
    const load = async () => {
      observer?.disconnect()
      try {
        const blob = await loadGroupGeneratedImage(
          groupId,
          sessionId,
          source,
          signal,
          attempt > 0
        )
        if (signal.aborted) return
        local = URL.createObjectURL(blob)
        setUrl(local)
      } catch {
        if (!signal.aborted) setFailed(true)
      }
    }
    if (ref.current && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) void load()
        },
        { rootMargin: "320px" }
      )
      observer.observe(ref.current)
    } else void load()
    return () => {
      observer?.disconnect()
      controller.abort()
      if (local) URL.revokeObjectURL(local)
    }
  }, [groupId, sessionId, source, attempt])

  return (
    <span
      ref={ref}
      className="my-1 inline-flex max-w-full items-center gap-2 align-middle"
    >
      {failed ? (
        <>
          <span className="text-xs text-muted-foreground">
            {label} · {t("图片加载失败")}
          </span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              setFailed(false)
              setUrl("")
              retry()
            }}
          >
            {t("重试")}
          </Button>
        </>
      ) : url ? (
        <>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="max-w-full cursor-zoom-in overflow-hidden rounded-lg focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img
              className="max-h-80 max-w-full object-contain"
              alt={label}
              src={url}
              decoding="async"
              onError={() => setFailed(true)}
            />
          </button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="sm:max-w-4xl">
              <DialogHeader>
                <DialogTitle className="truncate">{label}</DialogTitle>
              </DialogHeader>
              <img
                className="mx-auto max-h-[75vh] max-w-full object-contain"
                alt={label}
                src={url}
              />
              <a
                className="justify-self-end text-sm underline"
                href={url}
                download={source.split("/").pop()}
              >
                {t("下载原图")}
              </a>
            </DialogContent>
          </Dialog>
        </>
      ) : (
        <span role="status" className="inline-flex min-h-16 items-center gap-2">
          <Spinner />
          {label}
        </span>
      )}
    </span>
  )
}
