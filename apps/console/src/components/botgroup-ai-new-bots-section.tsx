import * as React from "react"
import { ChevronDownIcon, RotateCcwIcon } from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import {
  ModelPickerPopover,
  type ModelCatalogProvider,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import type {
  BotGroupPendingNewBotDraft,
  TaskBotAvatar,
} from "@/lib/gateway-api"
import { cn } from "@/lib/utils"

export interface BotGroupAiNewBotsSectionProps {
  pendingNewBots: BotGroupPendingNewBotDraft[]
  defaultModel: ModelPickerValue
  modelCatalog: ModelCatalogProvider[]
  hasWorkspace: boolean
  embedded?: boolean
  expandedId?: string | null
  onExpandedIdChange?: (nextId: string | null) => void
  onChangeDefaultModel: (next: ModelPickerValue) => void
  onToggleIncluded: (tempId: string, included: boolean) => void
  onPromoteLead: (tempId: string) => void
  onToggleWritable: (tempId: string, writable: boolean) => void
  onUpdateBotItem: (
    tempId: string,
    patch: {
      name?: string
      focus?: string
      identity?: string
      soul?: string
      modelOverride?: ModelPickerValue | null
    }
  ) => void
}

/**
 * 协作群 AI 创建中的「拟新建智能体」编辑列表：
 * - 统一指定默认执行模型，并支持单人展开后独立覆盖模型、名称、人设与权限。
 */
export function BotGroupAiNewBotsSection({
  pendingNewBots,
  defaultModel,
  modelCatalog,
  hasWorkspace,
  embedded = false,
  expandedId: controlledExpandedId,
  onExpandedIdChange,
  onChangeDefaultModel,
  onToggleIncluded,
  onPromoteLead,
  onToggleWritable,
  onUpdateBotItem,
}: BotGroupAiNewBotsSectionProps) {
  const [internalExpandedId, setInternalExpandedId] = React.useState<string | null>(null)
  const expandedId =
    controlledExpandedId !== undefined ? controlledExpandedId : internalExpandedId
  const toggleExpanded = (tempId: string) => {
    const next = expandedId === tempId ? null : tempId
    if (onExpandedIdChange) {
      onExpandedIdChange(next)
    } else {
      setInternalExpandedId(next)
    }
  }
  const includedCount = pendingNewBots.filter((item) => item.included).length

  if (pendingNewBots.length === 0) return null

  return (
    <section
      className={cn(
        "flex flex-col gap-2.5",
        embedded
          ? "border-t border-border/60 pt-3"
          : "rounded-xl border border-border/75 bg-card p-3"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold text-foreground">待新建成员</span>
          <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px] tabular-nums">
            {includedCount}/{pendingNewBots.length}
          </Badge>
          <Badge
            variant="outline"
            className="h-4.5 border-primary/40 bg-primary/10 px-1.5 text-[10px] font-medium text-primary"
          >
            新建
          </Badge>
        </div>
      </div>

      {includedCount > 0 && (
        <Field className="gap-1.5">
          <FieldLabel className="text-[11px] text-muted-foreground">
            新建成员默认执行模型
          </FieldLabel>
          <ModelPickerPopover
            catalog={modelCatalog}
            value={defaultModel}
            onChange={onChangeDefaultModel}
            triggerVariant="outline"
            showRuntimeControls={true}
            showServiceTier={false}
            placeholder="选择默认执行模型"
          />
        </Field>
      )}

      <div className="flex flex-col gap-2">
        {pendingNewBots.map((item) => {
          const isExpanded = expandedId === item.tempId
          const isLead = item.role === "lead"
          const isWritable = item.role === "dev" || item.role === "ops"
          const effectiveModel = item.modelOverride ?? defaultModel
          const hasOverride = Boolean(
            item.modelOverride && (item.modelOverride.provider || item.modelOverride.model)
          )

          return (
            <div
              key={item.tempId}
              className={cn(
                "rounded-lg border transition-colors",
                item.included
                  ? "border-border/80 bg-background/80"
                  : "border-border/50 bg-muted/35 opacity-70"
              )}
            >
              <div className="flex items-center gap-2 px-2.5 py-2">
                <Checkbox
                  checked={item.included}
                  onCheckedChange={(checked) => onToggleIncluded(item.tempId, Boolean(checked))}
                  aria-label={`勾选新建成员 ${item.bot.name}`}
                />
                <BotAvatar
                  avatar={item.bot.avatar as TaskBotAvatar | undefined}
                  seed={item.handle || item.bot.name}
                  size="xs"
                  preferStatic
                />
                <button
                  type="button"
                  onClick={() => toggleExpanded(item.tempId)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <span className="truncate text-xs font-medium text-foreground">
                    {item.bot.name || "未命名成员"}
                  </span>
                  {isLead && (
                    <Badge variant="default" className="h-4 shrink-0 px-1.5 text-[10px]">
                      负责人
                    </Badge>
                  )}
                  {hasOverride && (
                    <Badge variant="outline" className="h-4 shrink-0 px-1.5 text-[10px]">
                      独立模型
                    </Badge>
                  )}
                </button>
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-label="展开成员详情"
                  onClick={() => toggleExpanded(item.tempId)}
                  className="rounded-md p-1 text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                >
                  <ChevronDownIcon
                    className={cn(
                      "size-3.5 transition-transform duration-150",
                      isExpanded && "rotate-180"
                    )}
                  />
                </button>
              </div>

              {!isExpanded && item.focus && (
                <p className="truncate px-2.5 pb-2 pl-8 text-[11px] text-muted-foreground">
                  {item.focus}
                </p>
              )}

              {isExpanded && (
                <div className="flex flex-col gap-2.5 border-t border-border/60 px-2.5 py-2.5">
                  <Field className="gap-1">
                    <FieldLabel className="text-[11px] text-muted-foreground">名称</FieldLabel>
                    <Input
                      value={item.bot.name}
                      onChange={(e) => onUpdateBotItem(item.tempId, { name: e.target.value })}
                      placeholder="成员名称"
                      className="h-8 bg-card text-xs"
                    />
                  </Field>

                  <Field className="gap-1">
                    <FieldLabel className="text-[11px] text-muted-foreground">
                      职能 / 专长
                    </FieldLabel>
                    <Input
                      value={item.focus}
                      maxLength={300}
                      onChange={(e) => onUpdateBotItem(item.tempId, { focus: e.target.value })}
                      placeholder="成员分工与专注方向"
                      className="h-8 bg-card text-xs"
                    />
                  </Field>

                  <div className="flex flex-col gap-1.5 rounded-md border border-border/60 bg-card/70 px-2.5 py-2">
                    <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                      <span>设为群负责人</span>
                      <Switch
                        checked={isLead}
                        disabled={isLead || !item.included}
                        onCheckedChange={(checked) => {
                          if (checked) onPromoteLead(item.tempId)
                        }}
                      />
                    </label>
                    {hasWorkspace && (
                      <label className="flex cursor-pointer items-center justify-between gap-2 border-t border-border/50 pt-1.5 text-xs">
                        <span>允许修改工作区文件</span>
                        <Switch
                          checked={isWritable}
                          disabled={isLead || !item.included}
                          onCheckedChange={(checked) => onToggleWritable(item.tempId, checked)}
                        />
                      </label>
                    )}
                  </div>

                  <Field className="gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <FieldLabel className="text-[11px] text-muted-foreground">
                        执行模型
                      </FieldLabel>
                      {hasOverride && (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          className="h-5 gap-1 px-1.5 text-[11px] text-muted-foreground"
                          onClick={() => onUpdateBotItem(item.tempId, { modelOverride: null })}
                        >
                          <RotateCcwIcon className="size-2.5" />
                          跟随默认
                        </Button>
                      )}
                    </div>
                    <ModelPickerPopover
                      catalog={modelCatalog}
                      value={effectiveModel}
                      onChange={(next) => onUpdateBotItem(item.tempId, { modelOverride: next })}
                      triggerVariant="outline"
                      showRuntimeControls={true}
                      showServiceTier={false}
                      placeholder="跟随统一默认模型"
                    />
                  </Field>

                  <Field className="gap-1">
                    <FieldLabel className="text-[11px] text-muted-foreground">
                      身份设定（IDENTITY）
                    </FieldLabel>
                    <Textarea
                      rows={2}
                      value={item.bot.identity || ""}
                      onChange={(e) =>
                        onUpdateBotItem(item.tempId, { identity: e.target.value })
                      }
                      className="bg-card text-xs leading-relaxed"
                    />
                  </Field>

                  <Field className="gap-1">
                    <FieldLabel className="text-[11px] text-muted-foreground">
                      行为准则（SOUL）
                    </FieldLabel>
                    <Textarea
                      rows={2}
                      value={item.bot.soul || ""}
                      onChange={(e) => onUpdateBotItem(item.tempId, { soul: e.target.value })}
                      className="bg-card text-xs leading-relaxed"
                    />
                  </Field>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
