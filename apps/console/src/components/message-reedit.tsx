import * as React from "react"
import { CheckIcon, CopyIcon, PencilIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { translateText } from "@/lib/i18n"

export function CopyMessageAction({ text }: { text: string }) {
  const [copied, setCopied] = React.useState(false)

  React.useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(timer)
  }, [copied])

  if (!text.trim()) return null
  const label = translateText(copied ? "已复制" : "复制")

  async function handleCopy() {
    try {
      await copyTextToClipboard(text)
      setCopied(true)
      toast.add({ title: translateText("已复制"), type: "success" })
    } catch {
      toast.add({ title: translateText("复制失败"), type: "error" })
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            data-slot="copy-message-action"
            aria-label={label}
            className="text-muted-foreground hover:text-foreground"
            onClick={() => void handleCopy()}
          />
        }
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export const EditMessageContext = React.createContext<{
  running: boolean
  edit: (text: string) => void
} | null>(null)

export function EditMessageAction({ text }: { text: string }) {
  const action = React.useContext(EditMessageContext)
  if (!action || !text.trim()) return null
  const label = translateText(action.running ? "中止并重编" : "编辑重发")
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            onClick={() => action.edit(text)}
          />
        }
      >
        <PencilIcon />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

type EditOptions = {
  target?: string
  running: boolean
  blocked: boolean
  draft: string
  setDraft: (value: string) => void
  input: React.RefObject<{
    value: string
    focus: () => void
    setSelectionRange: (start: number, end: number) => void
  } | null>
  stop: () => Promise<boolean>
}

export function useMessageReedit(options: EditOptions) {
  const { target, running, draft } = options
  const current = React.useRef(options)
  const revision = React.useRef(0)
  const lock = React.useRef(false)
  const [pending, setPending] = React.useState<{
    text: string
    revision: number
  }>()
  const [editing, setEditing] = React.useState(false)
  const [error, setError] = React.useState(false)
  React.useLayoutEffect(() => {
    current.current = options
  })
  React.useLayoutEffect(() => {
    setPending(undefined)
    setEditing(false)
    setError(false)
    const generation = revision
    return () => {
      generation.current++
    }
  }, [target])
  React.useLayoutEffect(() => {
    revision.current++
    if (!draft) setEditing(false)
  }, [draft])

  const apply = React.useCallback(async (text: string, version: number) => {
    const state = current.current
    if (
      lock.current ||
      state.blocked ||
      !state.target ||
      version !== revision.current
    )
      return
    lock.current = true
    setError(false)
    try {
      const ok = !state.running || (await state.stop())
      // 中止回执可能晚于切换会话或新输入，不能覆盖后来的草稿。
      if (version !== revision.current) return
      if (!ok) {
        setError(true)
        return
      }
      state.setDraft(text)
      setEditing(true)
      const node = state.input.current
      requestAnimationFrame(() => {
        if (
          node &&
          node === state.input.current &&
          node.value === text &&
          current.current.target === state.target
        ) {
          node.focus()
          node.setSelectionRange(text.length, text.length)
        }
      })
    } catch {
      if (version === revision.current) setError(true)
    } finally {
      lock.current = false
    }
  }, [])
  const action = React.useMemo(
    () => ({
      running,
      edit(text: string) {
        const state = current.current
        if (state.blocked || lock.current) return
        if (state.draft.trim() && state.draft !== text)
          setPending({ text, revision: revision.current })
        else void apply(text, revision.current)
      },
    }),
    [running, apply]
  )

  const bar = (
    <>
      <Dialog
        open={Boolean(pending)}
        onOpenChange={(open) => {
          if (!open) setPending(undefined)
        }}
      >
        <DialogContent>
          <DialogTitle>替换当前输入内容？</DialogTitle>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPending(undefined)}>
              取消
            </Button>
            <Button
              disabled={options.blocked}
              onClick={() => {
                setPending(undefined)
                if (pending) void apply(pending.text, pending.revision)
              }}
            >
              {running ? "中止并替换" : "替换并编辑"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {error && (
        <span role="alert" className="px-3 py-1 text-xs text-destructive">
          中止失败，请重试
        </span>
      )}
      {editing && (
        <div className="flex items-center justify-between px-3 pt-1 text-xs text-muted-foreground">
          正在重新编辑
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="取消"
            onClick={() => {
              options.setDraft("")
              setEditing(false)
              options.input.current?.focus()
            }}
          >
            <XIcon />
          </Button>
        </div>
      )}
    </>
  )
  return { action, bar }
}
