import { AlertTriangleIcon, RotateCcwIcon, SparklesIcon, XIcon } from "lucide-react"
import {
  ModelPickerPopover,
  type ModelCatalogProvider,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { AI_DRAFT_PROMPT_MAX_CHARS } from "@/lib/gateway-api"
import { cn } from "@/lib/utils"

export interface AiDraftGeneratorCardProps {
  inputId: string
  prompt: string
  placeholder: string
  catalog: ModelCatalogProvider[]
  modelValue: ModelPickerValue
  generating: boolean
  hasGenerated: boolean
  errorMessage?: string
  warnings?: string[]
  disabled?: boolean
  hideActionButton?: boolean
  extraFields?: React.ReactNode
  textareaRows?: number
  modelLabel?: string
  onPromptChange: (next: string) => void
  onModelChange: (next: ModelPickerValue) => void
  onGenerate: () => void
  onCancelGenerate: () => void
  onSwitchToManual?: () => void
}

/**
 * 双侧栏共用的 AI 方案生成区：
 * - 复用 ModelPickerPopover（开放推理强度调节、隐藏 Fast 加速开关）选择生成模型；
 * - 支持隐藏内部按钮以统一收口至底部 Footer，并支持内嵌额外轻量字段。
 */
export function AiDraftGeneratorCard({
  inputId,
  prompt,
  placeholder,
  catalog,
  modelValue,
  generating,
  hasGenerated,
  errorMessage,
  warnings,
  disabled = false,
  hideActionButton = false,
  extraFields,
  textareaRows = 3,
  modelLabel,
  onPromptChange,
  onModelChange,
  onGenerate,
  onCancelGenerate,
  onSwitchToManual,
}: AiDraftGeneratorCardProps) {
  const noEnabledProvider = catalog.length > 0 && !catalog.some((p) => p.enabled)
  const inputsDisabled = disabled || generating || noEnabledProvider
  const canGenerate =
    !disabled && !generating && prompt.trim().length > 0 && !noEnabledProvider

  return (
    <div className="flex flex-col gap-3 rounded-xl tonal-surface p-3">
      <Field className="gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <FieldLabel htmlFor={inputId} className="text-xs font-semibold text-foreground">
            需求描述
          </FieldLabel>
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {prompt.length}/{AI_DRAFT_PROMPT_MAX_CHARS}
          </span>
        </div>
        <Textarea
          id={inputId}
          rows={textareaRows}
          maxLength={AI_DRAFT_PROMPT_MAX_CHARS}
          value={prompt}
          disabled={inputsDisabled}
          onChange={(e) => onPromptChange(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canGenerate) {
              e.preventDefault()
              onGenerate()
            }
          }}
          placeholder={placeholder}
          className={cn(
            "bg-background text-xs leading-relaxed",
            textareaRows >= 5 ? "min-h-24" : "min-h-18"
          )}
        />
      </Field>

      <div className="flex flex-col gap-2">
        <Field className="gap-1.5">
          {modelLabel && (
            <FieldLabel className="text-xs font-medium text-muted-foreground">
              {modelLabel}
            </FieldLabel>
          )}
          <div className="flex min-w-0 flex-col">
            <ModelPickerPopover
              catalog={catalog}
              value={modelValue}
              onChange={onModelChange}
              showRuntimeControls={true}
              showServiceTier={false}
              triggerVariant="outline"
              disabled={inputsDisabled}
              placeholder="选择模型与推理强度"
            />
          </div>
        </Field>
        {!hideActionButton && (
          <div className="flex items-center justify-end gap-2">
            {generating ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={onCancelGenerate}
                className="h-8 shrink-0 gap-1.5"
              >
                <Spinner />
                <XIcon className="size-3.5" />
                取消生成
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={!canGenerate}
                onClick={onGenerate}
                className="h-8 shrink-0 gap-1.5"
              >
                <SparklesIcon className="size-3.5" />
                {hasGenerated ? "重新生成" : "生成方案"}
              </Button>
            )}
          </div>
        )}
      </div>

      {extraFields && (
        <fieldset
          disabled={inputsDisabled}
          className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0 disabled:opacity-60"
        >
          {extraFields}
        </fieldset>
      )}

      {noEnabledProvider && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/45 px-2.5 py-2 text-[11.5px] text-muted-foreground">
          <span>当前暂无已启用模型</span>
          {onSwitchToManual && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={disabled || generating}
              onClick={onSwitchToManual}
              className="h-6 shrink-0 px-2 text-[11px]"
            >
              手动创建
            </Button>
          )}
        </div>
      )}

      {errorMessage && (
        <div className="flex flex-col gap-2 rounded-lg bg-[var(--destructive-soft)] px-2.5 py-2 text-[11.5px] text-[var(--destructive-foreground)]">
          <div className="flex items-start gap-1.5">
            <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
            <span className="leading-snug">{errorMessage}</span>
          </div>
          <div className="flex items-center justify-end gap-1.5">
            {onSwitchToManual && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={disabled || generating}
                onClick={onSwitchToManual}
                className="h-6 px-2 text-[11px]"
              >
                手动创建
              </Button>
            )}
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={!canGenerate}
              onClick={onGenerate}
              className="h-6 bg-card px-2 text-[11px]"
            >
              <RotateCcwIcon className="mr-1 size-3" />
              重试
            </Button>
          </div>
        </div>
      )}

      {warnings && warnings.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-lg bg-[var(--warning-soft)] px-2.5 py-2 text-[11px] text-[var(--warning-foreground)]">
          {warnings.map((w, idx) => (
            <li key={idx} className="flex items-start gap-1.5 leading-snug">
              <AlertTriangleIcon className="mt-0.5 size-3 shrink-0" />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
