import * as React from "react"
import {
  computerUseCoordinate,
  COMPUTER_USE_KEYS,
  type ComputerUseInput,
  type ComputerUseScreenFrame,
} from "@/lib/computer-use-protocol"
import { cn } from "@/lib/utils"

export interface ComputerUseScreenHandle {
  showFrame(frame: ComputerUseScreenFrame | null): void
}

export function ComputerUseScreen({
  ref,
  enabled,
  visible = true,
  agentRunning = false,
  onReadOnlyClick,
  onInput,
}: {
  ref: React.Ref<ComputerUseScreenHandle>
  enabled: boolean
  visible?: boolean
  agentRunning?: boolean
  onReadOnlyClick?: () => void
  onInput(event: ComputerUseInput): boolean
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const generation = React.useRef(0)
  const cancelImage = React.useRef<(() => void) | null>(null)
  const start = React.useRef<[number, number] | null>(null)
  const visibleRef = React.useRef(visible)
  React.useLayoutEffect(() => {
    visibleRef.current = visible
  })
  const [hasRenderedBefore, setHasRenderedBefore] = React.useState(false)
  const [ready, setReady] = React.useState(false)

  React.useImperativeHandle(
    ref,
    () => ({
      showFrame(frame) {
        const canvas = canvasRef.current
        generation.current += 1
        cancelImage.current?.()
        cancelImage.current = null
        if (!canvas) return
        const context = canvas.getContext("2d")
        if (!frame || !visibleRef.current) {
          context?.clearRect(0, 0, canvas.width, canvas.height)
          setReady(false)
          return
        }
        const revision = generation.current
        const img = new Image()
        const bytes = Uint8Array.from(atob(frame.dataBase64), (char) =>
          char.charCodeAt(0)
        )
        const url = URL.createObjectURL(
          new Blob([bytes], { type: `image/${frame.format}` })
        )
        // 仅解码当前帧；新帧、退出、敏感模式或收起隐藏时立即释放旧解码对象。
        const cleanup = () => {
          img.onload = img.onerror = null
          img.src = ""
          URL.revokeObjectURL(url)
        }
        cancelImage.current = cleanup
        img.onload = () => {
          if (
            visibleRef.current &&
            revision === generation.current &&
            img.naturalWidth === frame.width &&
            img.naturalHeight === frame.height
          ) {
            canvas.width = frame.width
            canvas.height = frame.height
            context?.drawImage(img, 0, 0)
            setHasRenderedBefore(true)
            setReady(true)
          }
          cleanup()
          if (cancelImage.current === cleanup) cancelImage.current = null
        }
        img.onerror = () => {
          cleanup()
          if (cancelImage.current === cleanup) cancelImage.current = null
        }
        img.src = url
      },
    }),
    []
  )

  React.useEffect(
    () => () => {
      generation.current += 1
      cancelImage.current?.()
    },
    []
  )

  React.useEffect(() => {
    if (!visible) {
      generation.current += 1
      cancelImage.current?.()
      cancelImage.current = null
      const canvas = canvasRef.current
      canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height)
      setReady(false)
    }
  }, [visible])

  React.useEffect(() => {
    if (!enabled) start.current = null
  }, [enabled])

  const point = (
    event:
      | React.PointerEvent<HTMLCanvasElement>
      | React.MouseEvent<HTMLCanvasElement>
  ) =>
    computerUseCoordinate(
      event.clientX,
      event.clientY,
      event.currentTarget.getBoundingClientRect(),
      event.currentTarget.width,
      event.currentTarget.height
    )

  return (
    <div
      className={cn(
        "relative flex h-full w-full items-center justify-center overflow-hidden rounded-[10px] border bg-background transition-[border-color,box-shadow] duration-150",
        enabled
          ? "border-primary/70 ring-2 ring-primary/20 shadow-sm"
          : "border-border/70 shadow-xs cursor-default"
      )}
    >
      {!ready && (
        <p role="status" className="text-sm text-muted-foreground">
          {hasRenderedBefore && visible
            ? "正在恢复画面"
            : "等待浏览器画面"}
        </p>
      )}
      <canvas
        ref={canvasRef}
        tabIndex={enabled && ready ? 0 : -1}
        aria-label="浏览器画面"
        aria-disabled={!enabled}
        className={
          ready
            ? cn(
                "block max-h-full max-w-full object-contain outline-none focus-visible:ring-2 focus-visible:ring-ring",
                !enabled && "cursor-default"
              )
            : "hidden"
        }
        style={{ touchAction: enabled ? "none" : "auto" }}
        onPointerDown={(event) => {
          if (!enabled) {
            if (agentRunning && event.button === 0) onReadOnlyClick?.()
            return
          }
          if (event.button !== 0) return
          start.current = point(event)
          event.currentTarget.focus()
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerCancel={() => {
          start.current = null
        }}
        onPointerUp={(event) => {
          const from = start.current
          start.current = null
          if (!enabled || !from || event.button !== 0) return
          const to = point(event)
          if (to)
            onInput(
              Math.hypot(to[0] - from[0], to[1] - from[1]) > 3
                ? { type: "drag", start: from, end: to }
                : { type: "left_click", coordinate: to }
            )
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          const p = point(event)
          if (enabled && p) onInput({ type: "right_click", coordinate: p })
        }}
        onWheel={(event) => {
          if (!enabled) return
          event.preventDefault()
          const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)
          const delta = horizontal ? event.deltaX : event.deltaY
          if (delta)
            onInput({
              type: "scroll",
              direction: horizontal
                ? delta > 0
                  ? "right"
                  : "left"
                : delta > 0
                  ? "down"
                  : "up",
              amount: Math.min(
                20,
                Math.max(1, Math.ceil(Math.abs(delta) / 100))
              ),
            })
        }}
        onKeyDown={(event) => {
          if (!enabled || event.nativeEvent.isComposing) return
          // Tab 留给浏览器焦点导航，远端 Tab 使用输入条快捷按钮；Esc 在操控态下透传远端网页。
          if (event.key === "Tab") return
          if (event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            onInput({ type: "keypress", keys: ["Escape"] })
            return
          }
          const key =
            event.key === " "
              ? "Space"
              : event.key.length === 1
                ? event.key.toLowerCase()
                : event.key
          if (
            event.key.length === 1 &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey
          ) {
            event.preventDefault()
            onInput({ type: "type", text: event.key })
            return
          }
          if (
            !COMPUTER_USE_KEYS.has(key) ||
            ["Control", "Alt", "Meta", "Shift"].includes(key)
          )
            return
          event.preventDefault()
          onInput({
            type: "keypress",
            keys: [
              ...(event.ctrlKey ? ["Control"] : []),
              ...(event.altKey ? ["Alt"] : []),
              ...(event.metaKey ? ["Meta"] : []),
              ...(event.shiftKey ? ["Shift"] : []),
              key,
            ],
          })
        }}
      />
    </div>
  )
}
