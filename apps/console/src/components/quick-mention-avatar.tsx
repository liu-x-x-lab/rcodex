import * as React from "react"
import { translateText } from "@/lib/i18n"

export const QuickMentionContext = React.createContext<
  ((id: string | undefined, name: string) => void) | null
>(null)

export function QuickMentionAvatar({
  id,
  name,
  children,
}: React.PropsWithChildren<{ id?: string; name: string }>) {
  const insert = React.useContext(QuickMentionContext)
  const press = React.useRef<{ x: number; y: number; timer: number } | null>(
    null
  )
  const fired = React.useRef(false)
  const cancel = React.useCallback(() => {
    window.clearTimeout(press.current?.timer)
    press.current = null
  }, [])
  React.useEffect(() => cancel, [cancel, id, name])
  if (!insert) return children
  const title = translateText(`长按或右键快速 @${name}`)
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      className="flex shrink-0 touch-manipulation select-none [-webkit-touch-callout:none]"
      onPointerDown={(e) => {
        cancel()
        fired.current = false
        if (e.button !== 0 || !e.isPrimary) return
        e.currentTarget.setPointerCapture(e.pointerId)
        press.current = {
          x: e.clientX,
          y: e.clientY,
          timer: window.setTimeout(() => {
            fired.current = true
            insert(id, name)
          }, 450),
        }
      }}
      onPointerMove={(e) => {
        const start = press.current
        if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 8)
          cancel()
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onPointerUp={cancel}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        cancel()
        if (!fired.current && e.button === 2) insert(id, name)
      }}
      onClick={(e) => {
        e.stopPropagation()
        if (e.detail === 0) insert(id, name)
        fired.current = false
      }}
    >
      {children}
    </button>
  )
}
