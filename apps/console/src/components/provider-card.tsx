import { SpeedNumbers } from "@/components/model-speed"
import type { SpeedResult } from "@/lib/model-speed"
import * as React from "react"
import {
  GaugeIcon,
  BlocksIcon,
  CheckIcon,
  ExternalLinkIcon,
  MoreHorizontalIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react"
import { ClaudeAuthLabel } from "@/components/claude-auth-label"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { useI18n } from "@/lib/i18n"
import type { ExtensionSource, ProviderConfigItem } from "@/lib/platform-api"
import {
  allowEmptyDefaultModel,
  providerTypeLabel,
  supportsProviderModels,
} from "@/lib/provider-form-utils"
import {
  matchPresetForProvider,
  type ProviderPreset,
} from "@/lib/provider-presets"
import { cn } from "@/lib/utils"

export interface CardTestFeedback {
  ok: boolean
  message: string
  discoveredCount?: number
}

function cardRuntimeLabel(type: string, isEnglish: boolean): string {
  if (type === "openai-compatible") {
    return isEnglish ? "OpenAI Compatible" : "OpenAI 兼容"
  }
  const label = providerTypeLabel(type)
  if (!isEnglish) return label
  if (type === "codex") return "Codex Official"
  if (type === "antigravity") return "Antigravity CLI"
  return label
}

/**
 * 区域 A：已配置模型源紧凑双行卡片。
 * 无外框来源 Tag、无底栏分割线与冗余编辑按钮；整卡点击即打开 720px 编辑抽屉。
 */
export const ProviderCard = React.memo(function ProviderCard({
  provider,
  matchedSources,
  toggling,
  testing,
  testFeedback,
  highlighted,
  toggleFeedback = false,
  onEdit,
  onSpeed,
  speedResult,
  onOpenExtensions,
  onToggleEnabled,
  onTestConnection,
  onRefreshModels,
  onDelete,
  cardRef,
}: {
  provider: ProviderConfigItem
  matchedSources: ExtensionSource[]
  usesCliDefaults?: boolean
  toggling: boolean
  testing: boolean
  testFeedback?: CardTestFeedback
  highlighted?: boolean
  toggleFeedback?: boolean
  onEdit: () => void
  onSpeed: () => void
  speedResult?: SpeedResult
  onOpenExtensions: () => void
  onToggleEnabled: (checked: boolean) => void
  onTestConnection: () => void
  onRefreshModels: () => void
  onDelete: () => void
  cardRef?: (el: HTMLElement | null) => void
}) {
  const { isEnglish } = useI18n()
  const matchedPreset = matchPresetForProvider(provider)
  const brandHint = matchedPreset?.brandKey || provider.providerName || provider.type
  const modelCount = Array.isArray(provider.models) ? provider.models.length : 0
  const supportsModels = supportsProviderModels(provider.type)
  const allowsEmptyDefault = allowEmptyDefaultModel(provider.type)
  const extCategoryCount = matchedSources.reduce(
    (sum, src) => sum + (src.categories?.length || 0),
    0
  )

  const runtimeTitle = cardRuntimeLabel(provider.type, isEnglish)

  return (
    <article
      ref={cardRef}
      className={cn(
        "group relative flex flex-col justify-between rounded-xl p-3 transition-[background-color,border-color,box-shadow,opacity] duration-150 motion-reduce:transition-none",
        provider.enabled
          ? "tonal-surface hover:bg-accent/60"
          : "bg-card hover:bg-accent/60",
        toggleFeedback && !highlighted && "ring-2 ring-primary/35",
        highlighted && "ring-2 ring-primary/65 shadow-sm"
      )}
    >
      {/* 整卡空白区点击热区（非嵌套交互，z-0 位于控件之下） */}
      <button
        type="button"
        onClick={onEdit}
        aria-label={`编辑 ${provider.displayName}`}
        className="absolute inset-0 z-0 cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />

      {/* 第 1 行：图标 + 名称/无框纯文本副标 + 开关 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted/50">
            <ModelBrandIcon
              provider={brandHint}
              providerLabel={provider.displayName}
              size={16}
            />
          </span>
          <div className="min-w-0">
            <h3
              title={provider.displayName}
              className="truncate text-[13px] leading-tight font-medium text-foreground"
            >
              {provider.displayName}
            </h3>
            <p className="mt-0.5 truncate text-[11px] leading-tight text-muted-foreground tabular-nums">
              {!supportsModels ? (
                <span data-i18n-ignore={isEnglish ? "true" : undefined}>{runtimeTitle}</span>
              ) : isEnglish ? (
                <span data-i18n-ignore="true">
                  {runtimeTitle} · {modelCount} {modelCount === 1 ? "model" : "models"}
                </span>
              ) : (
                <span>
                  {runtimeTitle} · {modelCount} 模型
                </span>
              )}
              {provider.type === "claude-code" && (
                <span className="ml-1.5 text-xs">
                  <ClaudeAuthLabel provider={provider} />
                </span>
              )}
            </p>
          </div>
        </div>

        <div
          className="relative z-10 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <Switch
            aria-busy={toggling || undefined}
            checked={provider.enabled}
            onCheckedChange={onToggleEnabled}
            aria-label={`启用 ${provider.displayName}`}
            title={provider.enabled ? "已启用" : "已停用"}
          />
        </div>
      </div>

      {/* 第 2 行：状态点 + 默认模型 + 无框扩展入口 ｜ 轻测试 + 更多菜单 */}
      <div className="relative z-10 mt-2.5 flex min-h-6 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              provider.enabled ? "bg-success" : "bg-muted-foreground/35"
            )}
          />
          {provider.defaultModel ? (
            <span
              data-i18n-ignore="true"
              title={provider.defaultModel}
              className="truncate font-mono text-[11.5px] text-foreground/80"
            >
              {provider.defaultModel}
            </span>
          ) : (
            <span className="truncate text-[11.5px] text-muted-foreground">
              {allowsEmptyDefault ? "跟随 CLI 默认" : "未设默认模型"}
            </span>
          )}

          {extCategoryCount > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onOpenExtensions()
              }}
              className="relative z-10 shrink-0 cursor-pointer text-[11px] font-medium text-info-foreground tabular-nums underline-offset-2 hover:underline"
            >
              {isEnglish ? (
                <span data-i18n-ignore="true">Ext({extCategoryCount})</span>
              ) : (
                <span>扩展({extCategoryCount})</span>
              )}
            </button>
          )}
        </div>

        <div className="relative z-10 flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={testing}
            onClick={(e) => {
              e.stopPropagation()
              onTestConnection()
            }}
            className={cn(
              "h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground",
              testFeedback?.ok && "text-success hover:text-success"
            )}
          >
            {testing ? (
              <Spinner className="size-3" />
            ) : testFeedback?.ok ? (
              <CheckIcon className="size-3" />
            ) : null}
            <span>{testing ? "测试中" : "测试"}</span>
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="更多操作"
                  onClick={(e) => e.stopPropagation()}
                  className="size-6 text-muted-foreground hover:text-foreground"
                />
              }
            >
              <MoreHorizontalIcon className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onSpeed}>
                <GaugeIcon />
                模型测速
              </DropdownMenuItem>
              {supportsModels && (
                <DropdownMenuItem onClick={onRefreshModels}>
                  <RefreshCwIcon className="size-3.5" />
                  <span>刷新模型列表</span>
                </DropdownMenuItem>
              )}
              {extCategoryCount > 0 && (
                <DropdownMenuItem onClick={onOpenExtensions}>
                  <BlocksIcon className="size-3.5" />
                  <span>查看扩展</span>
                </DropdownMenuItem>
              )}
              {(supportsModels || extCategoryCount > 0) && <DropdownMenuSeparator />}
              <DropdownMenuItem
                variant="destructive"
                onClick={onDelete}
              >
                <Trash2Icon className="size-3.5" />
                <span>删除模型源</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* 瞬时测试结果反馈（常态隐藏，不撑高卡片） */}
      {!testFeedback &&
        speedResult?.status === "ok" &&
        Date.now() - Date.parse(speedResult.testedAt) < 1800000 && (
          <p className="relative z-10 mt-1.5 truncate font-mono text-[11px] tabular-nums">
            {speedResult.model || (isEnglish ? "Runtime default" : "跟随 CLI 默认")} ·{" "}
            <SpeedNumbers compact r={speedResult} />
          </p>
        )}
      {testFeedback && (
        <p
          title={testFeedback.message}
          className={cn(
            "relative z-10 mt-1.5 truncate text-[11px]",
            testFeedback.ok ? "text-success" : "text-destructive"
          )}
        >
          {testFeedback.message}
        </p>
      )}
    </article>
  )
})

/**
 * 区域 B：推荐模型源 / 中转站预设紧凑卡片（2 行结构）。
 * 无外框状态 Badge，已接入仅用无框绿点+小字，按钮收紧为「填 Key」或「管理 +」。
 */
export const PresetProviderCard = React.memo(function PresetProviderCard({
  preset,
  connectedProviders,
  onQuickEnable,
  onManageProvider,
}: {
  preset: ProviderPreset
  connectedProviders: ProviderConfigItem[]
  onQuickEnable: (preset: ProviderPreset) => void
  onManageProvider: (provider: ProviderConfigItem) => void
}) {
  const isConnected = connectedProviders.length > 0

  return (
    <div className="flex flex-col justify-between rounded-xl tonal-surface p-2.5 transition-colors hover:bg-accent/60">
      {/* 第 1 行：图标 + 名称/简述 + 无框已接入状态 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
            <ModelBrandIcon
              provider={preset.brandKey}
              providerLabel={preset.name}
              size={16}
            />
          </span>
          <div className="min-w-0">
            <div className="truncate text-[13px] leading-tight font-medium text-foreground">
              {preset.name}
            </div>
            <p
              title={preset.domain}
              className="mt-0.5 truncate text-[11px] leading-tight text-muted-foreground"
            >
              {preset.desc}
            </p>
          </div>
        </div>

        {isConnected && (
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-success-foreground">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
            <span>已接入</span>
          </span>
        )}
      </div>

      {/* 第 2 行：获取 Key 轻外链 + 操作按钮 */}
      <div className="mt-2 flex items-center justify-between gap-2">
        <a
          href={preset.keyUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground hover:underline hover:underline-offset-2"
        >
          <span>获取 Key</span>
          <ExternalLinkIcon className="size-2.5" />
        </a>

        {isConnected ? (
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => onManageProvider(connectedProviders[0]!)}
              className="h-6 px-2 text-[11.5px] text-muted-foreground hover:text-foreground"
            >
              管理
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="icon-xs"
              onClick={() => onQuickEnable(preset)}
              title="再添一个"
              aria-label={`再添一个 ${preset.name}`}
              className="size-6 bg-card"
            >
              <PlusIcon className="size-3" />
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={() => onQuickEnable(preset)}
            className="h-6 bg-secondary px-2 text-[11.5px] transition-colors hover:bg-primary hover:text-primary-foreground"
          >
            填 Key
          </Button>
        )}
      </div>
    </div>
  )
})
