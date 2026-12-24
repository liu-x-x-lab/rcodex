import * as React from "react"
import { ArrowLeftIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export interface RightSideDrawerResizeConfig {
  width: number
  minWidth?: number
  maxWidth?: number
  onWidthChange: (width: number) => void
  onResetWidth?: () => void
}

export interface RightSideDrawerShellProps {
  open: boolean
  ariaLabel: string
  backAriaLabel: string
  closeAriaLabel: string
  closeTitle?: string
  title: React.ReactNode
  headerExtra?: React.ReactNode
  headerActions?: React.ReactNode
  widthClassName?: string
  innerWidthClassName?: string
  drawerStyle?: React.CSSProperties
  resizable?: RightSideDrawerResizeConfig
  fullscreen?: boolean
  hideHeader?: boolean
  closeOnEscape?: boolean
  onRequestClose: () => void
  children: React.ReactNode
}

/**
 * 右侧推入式侧栏共享骨架：
 * - <768px 全屏滑入；768~1279px 右贴边浮层抽屉；>=1280px 同级推入栏（默认 400px，支持按需扩宽与拖拽调宽）。
 */
export function RightSideDrawerShell({
  open,
  ariaLabel,
  backAriaLabel,
  closeAriaLabel,
  closeTitle,
  title,
  headerExtra,
  headerActions,
  widthClassName,
  innerWidthClassName,
  drawerStyle,
  resizable,
  fullscreen = false,
  hideHeader = false,
  closeOnEscape = false,
  onRequestClose,
  children,
}: RightSideDrawerShellProps) {
  const dragCleanupRef = React.useRef<(() => void) | null>(null)

  React.useEffect(() => {
    return () => {
      dragCleanupRef.current?.()
      dragCleanupRef.current = null
    }
  }, [])

  React.useEffect(() => {
    if (!open || !closeOnEscape) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      if (target?.tagName === "CANVAS") return
      onRequestClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, closeOnEscape, onRequestClose])

  const handleResizePointerDown = (
    event: React.PointerEvent<HTMLDivElement>
  ) => {
    if (!resizable || event.button !== 0) return
    event.preventDefault()
    dragCleanupRef.current?.()
    const startX = event.clientX
    const startWidth = resizable.width
    const minW = resizable.minWidth ?? 420
    const maxW = resizable.maxWidth ?? 760
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.round(
        Math.min(maxW, Math.max(minW, startWidth + (startX - moveEvent.clientX)))
      )
      resizable.onWidthChange(next)
    }
    const onUp = () => {
      cleanup()
    }
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onUp)
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null
    }
    dragCleanupRef.current = cleanup
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onUp)
  }

  return (
    <>
      {open && !fullscreen && (
        <div
          aria-hidden="true"
          onClick={onRequestClose}
          className="absolute inset-0 z-20 bg-black/20 backdrop-blur-[1px] transition-opacity duration-200 xl:hidden"
        />
      )}

      <aside
        aria-label={ariaLabel}
        aria-hidden={!open}
        inert={!open ? true : undefined}
        style={open && !fullscreen ? drawerStyle : undefined}
        className={cn(
          fullscreen && open
            ? "fixed inset-0 z-50 flex h-full w-full flex-col overflow-hidden bg-background"
            : cn(
                "relative flex h-full flex-col overflow-hidden bg-background transition-[width,transform,opacity,border-color] duration-250 ease-out motion-reduce:transition-none",
                "absolute inset-0 z-30 md:inset-y-0 md:right-0 md:left-auto md:border-l md:border-border/70 md:shadow-2xl",
                "xl:static xl:z-auto xl:shrink-0 xl:shadow-none",
                widthClassName ?? "md:w-[400px]",
                open
                  ? cn(
                      "translate-x-0 opacity-100 xl:border-l xl:border-border/60",
                      widthClassName ? "" : "xl:w-[400px]"
                    )
                  : "pointer-events-none translate-x-full opacity-0 xl:w-0 xl:translate-x-0 xl:border-l-0 xl:opacity-0"
              )
        )}
      >
        {open && !fullscreen && resizable && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="调整视图宽度"
            onPointerDown={handleResizePointerDown}
            onDoubleClick={() => resizable.onResetWidth?.()}
            className="absolute inset-y-0 left-0 z-20 hidden w-1.5 cursor-col-resize transition-colors hover:bg-primary/25 xl:block"
          />
        )}
        <div
          className={cn(
            "flex h-full w-full flex-col bg-muted/20 dark:bg-sidebar/55",
            fullscreen ? "w-full" : (innerWidthClassName ?? "xl:w-[400px]")
          )}
        >
          {!hideHeader && (
            <header className="flex h-13.5 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-background/95 px-4">
              <div className="flex min-w-0 items-center gap-2">
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="-ml-1 shrink-0 md:hidden"
                  onClick={onRequestClose}
                  aria-label={backAriaLabel}
                >
                  <ArrowLeftIcon />
                </Button>
                <h2 className="truncate text-sm font-semibold tracking-tight">{title}</h2>
                {headerExtra}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {headerActions}
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  className="hidden shrink-0 md:inline-flex"
                  onClick={onRequestClose}
                  title={closeTitle}
                  aria-label={closeAriaLabel}
                >
                  <XIcon />
                </Button>
              </div>
            </header>
          )}
          {children}
        </div>
      </aside>
    </>
  )
}

export function RightSideDrawerDiscardBanner({
  title,
  confirmLabel,
  continueBtnRef,
  onCancel,
  onConfirm,
}: {
  title: string
  confirmLabel: string
  continueBtnRef?: React.RefObject<HTMLButtonElement | null>
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <div className="flex flex-col gap-2 border-t border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-2.5">
      <p className="text-xs font-medium text-[var(--warning-foreground)]">{title}</p>
      <div className="flex items-center justify-end gap-2">
        <Button
          ref={continueBtnRef}
          type="button"
          size="xs"
          variant="outline"
          onClick={onCancel}
          className="h-7 bg-card px-2.5 text-xs"
        >
          继续编辑
        </Button>
        <Button
          type="button"
          size="xs"
          variant="destructive"
          onClick={onConfirm}
          className="h-7 px-2.5 text-xs"
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  )
}
