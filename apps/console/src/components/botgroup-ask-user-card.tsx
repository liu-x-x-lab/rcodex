import * as React from "react"
import {
  BanIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CornerDownRightIcon,
  PencilLineIcon,
  SendHorizontalIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  buildAskOptionReplyText,
  isAskOptionDraftDirty,
  resolveAskMatchedDecisionSummary,
  switchAskOptionDraft,
} from "@/lib/botgroup-ask-user-decision"
import { parseAskUserDecision, type ParsedAskUserOption } from "@/lib/botgroup-ask-user-parser"
import type { BotGroupAskUserStatus } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"

/** 从选项文本中剥离「推荐 / 推荐方案 / Recommended」标签并保留干净正文字段。 */
function extractRecommendBadge(rawLabel: string): { text: string; recommended: boolean } {
  let text = rawLabel.trim()
  let recommended = false

  const prefixRe = /^(?:推荐方案|推荐|Recommended)\s*[:：\-—]?\s*/i
  if (prefixRe.test(text)) {
    recommended = true
    text = text.replace(prefixRe, "").trim()
  }

  const suffixRe = /\s*[（(【[]\s*(?:推荐方案|推荐|Recommended)\s*[）)】\]]\s*$/i
  if (suffixRe.test(text)) {
    recommended = true
    text = text.replace(suffixRe, "").trim()
  }

  return { text: text || rawLabel.trim(), recommended }
}

/**
 * BOT 群「待你拍板」问答卡片：
 * - 顶栏承接状态徽标与提问人，正文展示题干与交互选项；
 * - 未拍板时点击选项整行即直接发送确认（1 次点击拍板；若当前卡内已有未发送编辑草稿，点选自动走草稿保护而不丢稿）；
 * - 选项右侧提供独立的「编辑」按钮，点击后原地展开可编辑输入框按需补充后再发送；
 * - 已拍板自动收敛为静默态并高亮已选方案，含补充或自定义回复时展示 1 行摘要。
 */
export const BotGroupAskUserCard = React.memo(function BotGroupAskUserCard({
  question,
  options: rawOptions,
  senderName,
  status,
  resolved: resolvedProp = false,
  resolvedChoiceKey,
  matchedReply,
  sending,
  dismissing = false,
  onQuickReply,
  onPrefillReply,
  onDismiss,
}: {
  question?: string
  options?: unknown
  senderName?: string
  status?: BotGroupAskUserStatus
  resolved?: boolean
  resolvedChoiceKey?: string
  matchedReply?: string
  sending: boolean
  dismissing?: boolean
  onQuickReply: (replyText: string) => void
  onPrefillReply: (draftText: string) => void
  onDismiss?: () => void
}) {
  const effectiveStatus: BotGroupAskUserStatus =
    status ?? (resolvedProp ? "resolved" : "pending")
  const resolved = effectiveStatus === "resolved"
  const dismissed = effectiveStatus === "dismissed"
  const isSettled = effectiveStatus !== "pending"

  const parsed = React.useMemo(
    () => parseAskUserDecision(question, rawOptions),
    [question, rawOptions]
  )

  const [selectedOptionKey, setSelectedOptionKey] = React.useState<string | null>(null)
  const [optionDraft, setOptionDraft] = React.useState("")
  const [baseTemplate, setBaseTemplate] = React.useState("")
  const [pendingSwitchOption, setPendingSwitchOption] =
    React.useState<ParsedAskUserOption | null>(null)
  const [escConfirmPending, setEscConfirmPending] = React.useState(false)
  const [quickSendingKey, setQuickSendingKey] = React.useState<string | null>(null)

  const [customOpen, setCustomOpen] = React.useState(false)
  const [customDraft, setCustomDraft] = React.useState("")
  const [customEscConfirmPending, setCustomEscConfirmPending] = React.useState(false)
  const [dismissedExpanded, setDismissedExpanded] = React.useState(false)

  const optionInputRef = React.useRef<HTMLTextAreaElement | null>(null)
  const customInputRef = React.useRef<HTMLTextAreaElement | null>(null)

  const focusTextareaAtEnd = React.useCallback(
    (ref: React.RefObject<HTMLTextAreaElement | null>) => {
      requestAnimationFrame(() => {
        const el = ref.current
        if (!el) return
        el.focus()
        const len = el.value.length
        el.setSelectionRange(len, len)
      })
    },
    []
  )

  React.useEffect(() => {
    if (!sending) {
      setQuickSendingKey(null)
    }
  }, [sending])

  // 仅在卡片收敛为已拍板或已忽略时清空选中态与草稿；发送失败保留草稿不丢失。
  React.useEffect(() => {
    if (isSettled) {
      setSelectedOptionKey(null)
      setOptionDraft("")
      setBaseTemplate("")
      setPendingSwitchOption(null)
      setEscConfirmPending(false)
      setQuickSendingKey(null)
      setCustomOpen(false)
      setCustomDraft("")
      setCustomEscConfirmPending(false)
    }
  }, [isSettled])

  const decisionSummary = React.useMemo(() => {
    if (!resolved) {
      return { selectedKey: null, kind: "none" as const, summaryText: "" }
    }
    return resolveAskMatchedDecisionSummary({
      options: parsed.options,
      explicitKey: resolvedChoiceKey,
      matchedReply,
    })
  }, [matchedReply, parsed.options, resolved, resolvedChoiceKey])

  if (!parsed.prompt && parsed.options.length === 0) {
    return null
  }

  if (dismissed) {
    const promptPreview = parsed.prompt.replace(/\s+/g, " ").trim()
    return (
      <Card
        size="sm"
        data-testid="botgroup-ask-dismissed-card"
        className="mt-1.5 w-full max-w-2xl bg-muted/20 transition-colors"
      >
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 text-xs">
            <Badge variant="secondary" className="shrink-0 gap-1">
              <BanIcon className="size-3" />
              <span>已忽略</span>
            </Badge>
            {senderName && (
              <span className="shrink-0 text-muted-foreground">· {senderName}</span>
            )}
            {promptPreview && (
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {promptPreview}
              </span>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-testid="botgroup-ask-dismissed-toggle"
            onClick={() => setDismissedExpanded((prev) => !prev)}
            className="h-6 shrink-0 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            <span>{dismissedExpanded ? "收起" : "展开"}</span>
            <ChevronDownIcon
              className={cn(
                "size-3 transition-transform duration-150 motion-reduce:transition-none",
                dismissedExpanded && "rotate-180"
              )}
            />
          </Button>
        </div>

        {dismissedExpanded && (
          <CardContent
            data-testid="botgroup-ask-dismissed-detail"
            className="flex flex-col gap-2.5 border-t border-border/50 pt-2.5"
          >
            {parsed.prompt && (
              <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-muted-foreground">
                {parsed.prompt}
              </p>
            )}
            {parsed.options.length > 0 && (
              <div className="flex flex-col gap-1.5">
                {parsed.options.map((option) => (
                  <div
                    key={`${option.key}-${option.label}`}
                    className="flex items-center gap-2.5 rounded-lg border border-border/50 bg-background/40 px-2.5 py-2 text-[13px] leading-snug text-muted-foreground"
                  >
                    <kbd className="inline-flex size-5 shrink-0 items-center justify-center rounded-md border border-border/60 bg-muted/50 font-mono text-[11px] font-semibold text-muted-foreground">
                      {option.key}
                    </kbd>
                    <span className="min-w-0 flex-1">
                      {extractRecommendBadge(option.label).text}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        )}
      </Card>
    )
  }

  const isBusy = sending || dismissing
  const isOptionDirty =
    selectedOptionKey !== null && isAskOptionDraftDirty(optionDraft, baseTemplate)

  function handleSelectOption(option: ParsedAskUserOption) {
    if (isBusy || isSettled) return

    if (selectedOptionKey === null) {
      // 若自定义输入已有未发送文字，触发同一套轻量保护；空草稿则直接切到预设选项编辑
      if (customOpen && customDraft.trim().length > 0) {
        setOptionDraft(customDraft)
        setBaseTemplate("")
        setCustomOpen(false)
        setCustomDraft("")
        setSelectedOptionKey(option.key)
        setPendingSwitchOption(option)
        setEscConfirmPending(false)
        focusTextareaAtEnd(optionInputRef)
        return
      }
      const template = buildAskOptionReplyText(option)
      setCustomOpen(false)
      setCustomDraft("")
      setCustomEscConfirmPending(false)
      setSelectedOptionKey(option.key)
      setBaseTemplate(template)
      setOptionDraft(template)
      setPendingSwitchOption(null)
      setEscConfirmPending(false)
      focusTextareaAtEnd(optionInputRef)
      return
    }

    if (selectedOptionKey === option.key) {
      setPendingSwitchOption(null)
      setEscConfirmPending(false)
      focusTextareaAtEnd(optionInputRef)
      return
    }

    const result = switchAskOptionDraft({
      currentDraft: optionDraft,
      currentBaseTemplate: baseTemplate,
      nextOption: option,
    })
    if (result.status === "switched") {
      setSelectedOptionKey(option.key)
      setBaseTemplate(result.nextBaseTemplate)
      setOptionDraft(result.nextDraft)
      setPendingSwitchOption(null)
      setEscConfirmPending(false)
      focusTextareaAtEnd(optionInputRef)
      return
    }

    setPendingSwitchOption(option)
    setEscConfirmPending(false)
  }

  function handleConfirmReplaceSwitch() {
    if (!pendingSwitchOption) return
    const nextTemplate = buildAskOptionReplyText(pendingSwitchOption)
    setSelectedOptionKey(pendingSwitchOption.key)
    setBaseTemplate(nextTemplate)
    setOptionDraft(nextTemplate)
    setPendingSwitchOption(null)
    setEscConfirmPending(false)
    focusTextareaAtEnd(optionInputRef)
  }

  function handleKeepCurrentDraft() {
    setPendingSwitchOption(null)
    focusTextareaAtEnd(optionInputRef)
  }

  function handleOptionSubmit() {
    const trimmed = optionDraft.trim()
    if (!trimmed || isBusy) return
    setPendingSwitchOption(null)
    setEscConfirmPending(false)
    onQuickReply(trimmed)
  }

  function handleQuickSendOption(option: ParsedAskUserOption) {
    if (isBusy || isSettled) return
    setPendingSwitchOption(null)
    setEscConfirmPending(false)
    setQuickSendingKey(option.key)
    onQuickReply(buildAskOptionReplyText(option))
  }

  function handlePrimaryOptionClick(option: ParsedAskUserOption) {
    if (isBusy || isSettled) return
    // 若当前正处于卡内编辑态且有未发送的编辑草稿，点击选项沿用草稿保护/切换逻辑，避免绕过草稿误发丢稿。
    const hasUnsentDraft =
      (selectedOptionKey !== null && isOptionDirty) ||
      (customOpen && customDraft.trim().length > 0)
    if (hasUnsentDraft) {
      handleSelectOption(option)
      return
    }
    handleQuickSendOption(option)
  }

  function handleOptionCancel() {
    setSelectedOptionKey(null)
    setOptionDraft("")
    setBaseTemplate("")
    setPendingSwitchOption(null)
    setEscConfirmPending(false)
  }

  function handleOpenCustomInput() {
    if (isBusy) return
    if (selectedOptionKey !== null) {
      if (isOptionDirty) {
        setCustomDraft(optionDraft)
      }
      setSelectedOptionKey(null)
      setOptionDraft("")
      setBaseTemplate("")
      setPendingSwitchOption(null)
      setEscConfirmPending(false)
    }
    setCustomOpen(true)
    setCustomEscConfirmPending(false)
    focusTextareaAtEnd(customInputRef)
  }

  function handleCustomSubmit() {
    const trimmed = customDraft.trim()
    if (!trimmed || isBusy) return
    setCustomEscConfirmPending(false)
    onQuickReply(trimmed)
  }

  return (
    <Card
      size="sm"
      className={cn(
        "mt-1.5 w-full max-w-2xl transition-colors",
        resolved && "bg-muted/25"
      )}
    >
      <CardHeader className="border-b border-border/60">
        <CardTitle className="flex flex-wrap items-center gap-2 text-xs">
          {resolved ? (
            <>
              <Badge variant="secondary" className="gap-1">
                <CheckCircle2Icon className="size-3" />
                <span>已拍板回复</span>
              </Badge>
              {decisionSummary.kind === "custom" && (
                <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                  自定义回复
                </Badge>
              )}
            </>
          ) : (
            <Badge variant="warning" className="gap-1.5">
              <span className="size-1.5 animate-pulse rounded-full bg-warning" />
              <span>待你拍板</span>
            </Badge>
          )}
          {senderName && (
            <span className="font-normal text-muted-foreground">· {senderName}</span>
          )}
        </CardTitle>

        {!resolved && (!parsed.interactiveChoices || Boolean(onDismiss)) && (
          <CardAction className="flex items-center gap-1">
            {!parsed.interactiveChoices && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={isBusy}
                onClick={() => {
                  const template =
                    parsed.options.length >= 2
                      ? parsed.options.map((opt) => `${opt.key}. `).join("\n")
                      : ""
                  onPrefillReply(template)
                }}
              >
                <CornerDownRightIcon className="size-3" />
                <span>去输入框回复</span>
              </Button>
            )}
            {onDismiss && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-testid="botgroup-ask-dismiss-btn"
                disabled={isBusy}
                onClick={onDismiss}
                className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
              >
                {dismissing ? (
                  <>
                    <Spinner className="size-3" />
                    <span>忽略中…</span>
                  </>
                ) : (
                  <span>忽略</span>
                )}
              </Button>
            )}
          </CardAction>
        )}
      </CardHeader>

      <CardContent className="flex flex-col gap-3">
        {parsed.prompt && (
          <p
            className={cn(
              "whitespace-pre-wrap text-[13px] leading-relaxed",
              resolved ? "text-muted-foreground" : "text-foreground"
            )}
          >
            {parsed.prompt}
          </p>
        )}

        {parsed.options.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {parsed.options.map((option) => {
              const { text: cleanLabel, recommended } = extractRecommendBadge(option.label)
              const isResolvedSelected =
                resolved && decisionSummary.selectedKey === option.key
              const isDraftSelected =
                !resolved && selectedOptionKey === option.key

              if (parsed.interactiveChoices && !resolved) {
                return (
                  <div
                    key={`${option.key}-${option.label}`}
                    data-testid={`botgroup-ask-option-${option.key}`}
                    data-selected={isDraftSelected ? "true" : "false"}
                    className={cn(
                      "group flex items-center gap-2 rounded-lg border p-1.5 pl-2.5 transition-colors",
                      isDraftSelected
                        ? "border-primary bg-primary/10 ring-1 ring-primary/20"
                        : "border-primary/25 bg-primary/[0.03] hover:border-primary/55 hover:bg-primary/10"
                    )}
                  >
                    <button
                      type="button"
                      data-testid={`botgroup-ask-quick-send-${option.key}`}
                      disabled={sending}
                      aria-pressed={isDraftSelected}
                      onClick={() => handlePrimaryOptionClick(option)}
                      className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 py-0.5 text-left text-[13px] leading-snug text-foreground outline-none disabled:cursor-not-allowed disabled:opacity-60"
                      title="点击直接发送确认"
                    >
                      <kbd
                        className={cn(
                          "mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-md border font-mono text-[11px] font-semibold shadow-2xs transition-colors",
                          isDraftSelected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-primary/30 bg-primary/12 text-primary"
                        )}
                      >
                        {sending && quickSendingKey === option.key ? (
                          <Spinner className="size-3" />
                        ) : (
                          option.key
                        )}
                      </kbd>
                      <span className="min-w-0 flex-1">
                        <span>{cleanLabel}</span>
                        {recommended && (
                          <Badge
                            variant="secondary"
                            className="ml-1.5 inline-flex h-4 border border-primary/25 bg-primary/12 align-text-bottom px-1.5 text-[10px] text-primary"
                          >
                            推荐
                          </Badge>
                        )}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center">
                      <Button
                        type="button"
                        variant={isDraftSelected ? "secondary" : "ghost"}
                        size="xs"
                        data-testid={`botgroup-ask-edit-${option.key}`}
                        disabled={sending}
                        className={cn(
                          "h-6 gap-1 px-1.5 text-[11px] transition-colors",
                          isDraftSelected
                            ? "text-primary"
                            : "text-muted-foreground hover:bg-primary/10 hover:text-primary"
                        )}
                        title="编辑后再发送"
                        aria-label="编辑后再发送"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleSelectOption(option)
                        }}
                      >
                        <PencilLineIcon className="size-3" />
                        <span>编辑</span>
                      </Button>
                    </div>
                  </div>
                )
              }

              return (
                <div
                  key={`${option.key}-${option.label}`}
                  className={cn(
                    "flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-[13px] leading-snug transition-colors",
                    isResolvedSelected
                      ? "border-primary/45 bg-primary/10 text-foreground"
                      : resolved
                        ? "border-border/50 bg-background/40 text-muted-foreground"
                        : "border-primary/25 bg-primary/[0.03] text-foreground"
                  )}
                >
                  <kbd
                    className={cn(
                      "inline-flex size-5 shrink-0 items-center justify-center rounded-md border font-mono text-[11px] font-semibold",
                      isResolvedSelected
                        ? "border-primary/50 bg-primary text-primary-foreground"
                        : resolved
                          ? "border-border/60 bg-muted/50 text-muted-foreground"
                          : "border-primary/30 bg-primary/12 text-primary"
                    )}
                  >
                    {option.key}
                  </kbd>
                  <span className="min-w-0 flex-1">
                    <span>{cleanLabel}</span>
                    {recommended && !isResolvedSelected && (
                      <Badge
                        variant="secondary"
                        className="ml-1.5 inline-flex h-4 border border-primary/25 bg-primary/12 align-text-bottom px-1.5 text-[10px] text-primary"
                      >
                        推荐
                      </Badge>
                    )}
                  </span>
                  {isResolvedSelected && (
                    <Badge className="h-4 shrink-0 px-1.5 text-[10px]">
                      {decisionSummary.kind === "supplemented"
                        ? "已选（含补充）"
                        : "已选"}
                    </Badge>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {/* 卡内原地编辑确认区（方案 A：先选后发、原地补充） */}
        {!resolved && selectedOptionKey !== null && (
          <div
            data-testid="botgroup-ask-inline-editor"
            className="flex flex-col gap-2 rounded-lg border border-primary/45 bg-background/95 p-2.5 shadow-2xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span className="font-medium text-primary">
                {`已选方案 ${selectedOptionKey}`}
                <span className="ml-1.5 font-normal text-muted-foreground">
                  可补充或修改后确认发送
                </span>
              </span>
              <span>Ctrl/Cmd+Enter 发送 · Esc 收起</span>
            </div>

            {pendingSwitchOption && (
              <div
                data-testid="botgroup-ask-switch-guard"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/45 bg-warning/10 px-2.5 py-1.5 text-[11.5px] text-foreground"
              >
                <span>
                  {`草稿已修改，是否替换为方案 ${pendingSwitchOption.key}？`}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={sending}
                    onClick={handleKeepCurrentDraft}
                  >
                    保留草稿
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    disabled={sending}
                    onClick={handleConfirmReplaceSwitch}
                  >
                    替换为新方案
                  </Button>
                </div>
              </div>
            )}

            <Textarea
              ref={optionInputRef}
              data-testid="botgroup-ask-selected-input"
              value={optionDraft}
              disabled={sending}
              onChange={(e) => {
                setOptionDraft(e.target.value)
                if (escConfirmPending) setEscConfirmPending(false)
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  handleOptionSubmit()
                  return
                }
                if (e.key === "Escape") {
                  e.preventDefault()
                  if (pendingSwitchOption) {
                    setPendingSwitchOption(null)
                    return
                  }
                  if (!isOptionDirty || escConfirmPending) {
                    handleOptionCancel()
                  } else {
                    setEscConfirmPending(true)
                  }
                }
              }}
              rows={2}
              placeholder="输入自定义方案或补充意见…"
              className="min-h-14 resize-none border-primary/25 text-[13px] focus-visible:border-primary"
            />

            {escConfirmPending && (
              <p className="rounded-md bg-[var(--warning-soft)] px-2 py-1 text-[11px] font-medium text-[var(--warning-foreground)]">
                草稿有未发送修改，再按一次 Esc 将放弃编辑
              </p>
            )}

            <div className="flex items-center justify-end gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={sending}
                onClick={handleOptionCancel}
              >
                取消
              </Button>
              <Button
                type="button"
                size="xs"
                data-testid="botgroup-ask-selected-send-btn"
                disabled={sending || !optionDraft.trim()}
                onClick={handleOptionSubmit}
              >
                {sending && quickSendingKey === null ? (
                  <>
                    <Spinner className="size-3" />
                    <span>发送中…</span>
                  </>
                ) : (
                  <>
                    <SendHorizontalIcon className="size-3" />
                    <span>确认并发送</span>
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        {!resolved && (
          <div className="flex flex-col gap-2">
            {!customOpen ? (
              <button
                type="button"
                data-testid="botgroup-ask-custom-option-btn"
                disabled={sending}
                onClick={handleOpenCustomInput}
                className="group flex w-full cursor-pointer items-center gap-2.5 rounded-lg border border-dashed border-primary/35 bg-primary/[0.02] px-2.5 py-2 text-left text-[13px] leading-snug text-foreground transition-colors hover:border-primary/60 hover:bg-primary/8 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/12 text-primary">
                  <PencilLineIcon className="size-3" />
                </span>
                <span className="min-w-0 flex-1 font-medium">自定义输入</span>
              </button>
            ) : (
              <div className="flex flex-col gap-2 rounded-lg border border-primary/45 bg-background/95 p-2.5">
                <Textarea
                  ref={customInputRef}
                  data-testid="botgroup-ask-custom-input"
                  value={customDraft}
                  disabled={sending}
                  onChange={(e) => {
                    setCustomDraft(e.target.value)
                    if (customEscConfirmPending) setCustomEscConfirmPending(false)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault()
                      handleCustomSubmit()
                      return
                    }
                    if (e.key === "Escape") {
                      e.preventDefault()
                      if (!customDraft.trim() || customEscConfirmPending) {
                        setCustomOpen(false)
                        setCustomDraft("")
                        setCustomEscConfirmPending(false)
                      } else {
                        setCustomEscConfirmPending(true)
                      }
                    }
                  }}
                  rows={2}
                  placeholder="输入自定义方案或补充意见…"
                  className="min-h-14 resize-none border-primary/25 text-[13px] focus-visible:border-primary"
                />
                {customEscConfirmPending && (
                  <p className="rounded-md bg-[var(--warning-soft)] px-2 py-1 text-[11px] font-medium text-[var(--warning-foreground)]">
                    草稿有未发送修改，再按一次 Esc 将放弃编辑
                  </p>
                )}
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={sending}
                    onClick={() => {
                      setCustomOpen(false)
                      setCustomDraft("")
                      setCustomEscConfirmPending(false)
                    }}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    data-testid="botgroup-ask-custom-send-btn"
                    disabled={sending || !customDraft.trim()}
                    onClick={handleCustomSubmit}
                  >
                    {sending && quickSendingKey === null ? (
                      <>
                        <Spinner className="size-3" />
                        <span>发送中…</span>
                      </>
                    ) : (
                      <>
                        <SendHorizontalIcon className="size-3" />
                        <span>确认并发送</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {resolved &&
          (decisionSummary.kind === "supplemented" ||
            decisionSummary.kind === "custom") &&
          decisionSummary.summaryText && (
            <p
              data-testid="botgroup-ask-resolved-summary"
              title={matchedReply?.trim()}
              className="truncate rounded-md border border-border/50 bg-background/60 px-2.5 py-1.5 text-[11.5px] text-muted-foreground"
            >
              {decisionSummary.kind === "supplemented"
                ? `补充内容：${decisionSummary.summaryText}`
                : `回复内容：${decisionSummary.summaryText}`}
            </p>
          )}
      </CardContent>
    </Card>
  )
})
