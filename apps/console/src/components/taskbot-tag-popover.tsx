import * as React from "react"
import { ArrowUpToLineIcon, PlusIcon, TagIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Separator } from "@/components/ui/separator"
import { type TaskBot } from "@/lib/gateway-api"
import {
  TASKBOT_MAX_TAGS,
  TASKBOT_TAG_MAX_CHARS,
  collectTaskBotTagPool,
  formatTaskBotTagValidationMessage,
  normalizeTaskBotTagsLenient,
  pinTaskBotTagAsPrimary,
  removeTaskBotTag,
  toggleTaskBotTag,
  validateAndAddTaskBotTag,
} from "@/lib/taskbot-tags"
import { cn } from "@/lib/utils"

function TaskBotTagEditorBody({
  tags,
  allBots,
  disabled = false,
  autoFocusInput = false,
  onChangeTags,
  onClearError,
  externalError,
}: {
  tags: readonly string[]
  allBots: readonly Pick<TaskBot, "tags">[]
  disabled?: boolean
  autoFocusInput?: boolean
  onChangeTags: (nextTags: string[]) => void
  onClearError?: () => void
  externalError?: string | null
}) {
  const [draftInput, setDraftInput] = React.useState("")
  const [validationError, setValidationError] = React.useState<string | null>(null)
  const inputRef = React.useRef<HTMLInputElement | null>(null)

  const normalizedTags = React.useMemo(
    () => normalizeTaskBotTagsLenient(tags),
    [tags]
  )
  const tagPool = React.useMemo(
    () => collectTaskBotTagPool(allBots),
    [allBots]
  )

  React.useEffect(() => {
    if (autoFocusInput) {
      inputRef.current?.focus()
    }
  }, [autoFocusInput])

  const handleAddFromInput = () => {
    if (disabled) return
    const res = validateAndAddTaskBotTag(normalizedTags, draftInput)
    if (!res.ok) {
      setValidationError(formatTaskBotTagValidationMessage(res.reason))
      return
    }
    setValidationError(null)
    onClearError?.()
    setDraftInput("")
    onChangeTags(res.tags)
  }

  const handleTogglePoolTag = (tag: string) => {
    if (disabled) return
    const res = toggleTaskBotTag(normalizedTags, tag)
    if (!res.ok) {
      setValidationError(formatTaskBotTagValidationMessage(res.reason))
      return
    }
    setValidationError(null)
    onClearError?.()
    onChangeTags(res.tags)
  }

  const shownError = validationError || externalError

  return (
    <div className="flex flex-col gap-2">
      {normalizedTags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {normalizedTags.map((tag, idx) => (
            <span
              key={tag.toLowerCase()}
              className={cn(
                "inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs",
                idx === 0
                  ? "bg-primary/8 font-medium text-foreground"
                  : "bg-muted text-foreground"
              )}
            >
              {idx === 0 && (
                <span className="rounded bg-primary/14 px-1 py-0 text-[10px] font-medium text-primary">
                  主
                </span>
              )}
              <span data-i18n-ignore="true" className="max-w-[120px] truncate">
                {tag}
              </span>
              {idx > 0 && (
                <button
                  type="button"
                  disabled={disabled}
                  title="设为主分组标签"
                  aria-label={`将 ${tag} 设为主标签`}
                  onClick={() => {
                    setValidationError(null)
                    onClearError?.()
                    onChangeTags(pinTaskBotTagAsPrimary(normalizedTags, tag))
                  }}
                  className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none"
                >
                  <ArrowUpToLineIcon className="size-3" />
                </button>
              )}
              <button
                type="button"
                disabled={disabled}
                aria-label={`移除标签 ${tag}`}
                onClick={() => {
                  setValidationError(null)
                  onClearError?.()
                  onChangeTags(removeTaskBotTag(normalizedTags, tag))
                }}
                className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none"
              >
                <XIcon className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex items-center gap-1.5">
        <Input
          ref={inputRef}
          value={draftInput}
          disabled={disabled}
          maxLength={TASKBOT_TAG_MAX_CHARS + 4}
          placeholder="输入标签，回车添加"
          aria-label="新标签"
          className="h-7.5 flex-1 bg-background text-xs"
          onChange={(e) => {
            setDraftInput(e.target.value)
            if (validationError) setValidationError(null)
            onClearError?.()
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault()
              handleAddFromInput()
            }
          }}
        />
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={disabled || !draftInput.trim()}
          onClick={handleAddFromInput}
        >
          <PlusIcon className="size-3.5" />
          添加
        </Button>
      </div>

      {shownError && (
        <p role="alert" className="text-[11px] text-destructive-foreground">
          {shownError}
        </p>
      )}

      {tagPool.length > 0 && (
        <>
          <Separator />
          <div className="flex flex-wrap gap-1">
            {tagPool.map((item) => {
              const selected = normalizedTags.some(
                (t) => t.toLowerCase() === item.tag.toLowerCase()
              )
              const atLimit = !selected && normalizedTags.length >= TASKBOT_MAX_TAGS
              return (
                <button
                  key={item.tag.toLowerCase()}
                  type="button"
                  disabled={disabled || atLimit}
                  aria-pressed={selected}
                  onClick={() => handleTogglePoolTag(item.tag)}
                  className={cn(
                    "inline-flex min-h-6 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition-colors",
                    selected
                      ? "bg-primary/10 font-medium text-foreground"
                      : "bg-muted text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                    (disabled || atLimit) && "cursor-not-allowed opacity-45"
                  )}
                >
                  <span data-i18n-ignore="true">{item.tag}</span>
                  {item.count > 0 && (
                    <span className="text-[10px] opacity-70 tabular-nums">
                      {item.count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

/** 详情顶栏就地非模态快打标 Popover（对齐 ModelPickerPopover 表面与 120~160ms 动效）。 */
export function TaskBotTagPopover({
  botId,
  tags,
  allBots,
  errorText,
  onClearError,
  onUpdateTags,
}: {
  botId: string
  tags?: readonly string[]
  allBots: readonly Pick<TaskBot, "tags">[]
  errorText?: string | null
  onClearError?: () => void
  onUpdateTags: (botId: string, nextTags: string[]) => void
}) {
  const [open, setOpen] = React.useState(false)
  const normalizedTags = React.useMemo(
    () => normalizeTaskBotTagsLenient(tags),
    [tags]
  )

  return (
    <Popover
      open={open}
      modal={false}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (!nextOpen) onClearError?.()
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label="管理智能体标签"
            className="inline-flex h-6 max-w-[200px] items-center gap-1 rounded-full bg-muted/45 px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          />
        }
      >
        <TagIcon className="size-3 shrink-0" />
        {normalizedTags.length === 0 ? (
          <span>+ 标签</span>
        ) : (
          <span className="flex min-w-0 items-center gap-1">
            <span data-i18n-ignore="true" className="truncate text-foreground">
              {normalizedTags[0]}
            </span>
            {normalizedTags.length > 1 && (
              <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                +{normalizedTags.length - 1}
              </span>
            )}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={6}
        showBackdrop={false}
        onClick={(e) => e.stopPropagation()}
        className="w-[min(288px,calc(100vw-24px))] rounded-xl bg-popover p-2.5 shadow-md ring-1 ring-foreground/10 duration-150 motion-reduce:duration-0"
      >
        <TaskBotTagEditorBody
          tags={normalizedTags}
          allBots={allBots}
          autoFocusInput={open}
          externalError={errorText}
          onClearError={onClearError}
          onChangeTags={(nextTags) => onUpdateTags(botId, nextTags)}
        />
      </PopoverContent>
    </Popover>
  )
}

/** 表单内联标签编辑器（用于智能体新建抽屉与设置页）。 */
export function TaskBotTagChipsEditor({
  tags,
  allBots,
  disabled = false,
  onChangeTags,
}: {
  tags: readonly string[]
  allBots: readonly Pick<TaskBot, "tags">[]
  disabled?: boolean
  onChangeTags: (nextTags: string[]) => void
}) {
  return (
    <div className="min-w-0">
      <TaskBotTagEditorBody
        tags={tags}
        allBots={allBots}
        disabled={disabled}
        onChangeTags={onChangeTags}
      />
    </div>
  )
}
