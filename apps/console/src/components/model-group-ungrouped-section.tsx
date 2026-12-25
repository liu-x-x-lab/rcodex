import * as React from "react"
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import {
  ProviderModelDualPicker,
  type DualPickerSelection,
} from "@/components/provider-model-dual-picker"
import type { ModelCatalogProvider } from "@/components/model-picker-popover"
import {
  findProviderInCatalog,
  isBotRunning,
  type ModelGroupView,
} from "@/components/taskbot-model-group-types"
import type { TaskBot } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export interface ModelGroupUngroupedSectionProps {
  ungroupedBots: TaskBot[]
  groups: ModelGroupView[]
  catalog: ModelCatalogProvider[]
  open: boolean
  selectedIds: string[]
  pendingBotIds: ReadonlySet<string>
  onToggleOpen: () => void
  onToggleSelect: (botId: string) => void
  onClearSelection: () => void
  onCreateGroupWithSelected: () => void
  onJoinGroup: (group: ModelGroupView, botIds: string[]) => void
  onSwitchBotModel: (bot: TaskBot, next: DualPickerSelection, label?: string) => void
}

/**
 * 底部折叠「独立智能体（未分组）」区：
 * - 支持每个独立智能体直接切换 Provider · 模型
 * - 完整保留多选打包建组与单人/批量加入已有分组能力
 * - 375px 窄屏折流不溢出，遵守 Borderless Tonal Surfaces
 */
export const ModelGroupUngroupedSection = React.memo(
  function ModelGroupUngroupedSection({
    ungroupedBots,
    groups,
    catalog,
    open,
    selectedIds,
    pendingBotIds,
    onToggleOpen,
    onToggleSelect,
    onClearSelection,
    onCreateGroupWithSelected,
    onJoinGroup,
    onSwitchBotModel,
  }: ModelGroupUngroupedSectionProps) {
    const { t } = useI18n()

    if (ungroupedBots.length === 0) return null

    return (
      <section className="mt-2 overflow-hidden rounded-[14px] bg-card shadow-2xs">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggleOpen}
          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50"
        >
          <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground tabular-nums">
            {open ? (
              <ChevronDownIcon className="size-4" />
            ) : (
              <ChevronRightIcon className="size-4" />
            )}
            {t("独立智能体")} · {ungroupedBots.length}
          </span>
          <span className="text-[11.5px] text-muted-foreground">
            {open ? t("收起") : t("展开归组")}
          </span>
        </button>

        {open && (
          <div className="flex flex-col gap-1 border-t border-border/50 px-3 py-2.5">
            {selectedIds.length > 0 && (
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-info-soft px-3 py-2 text-xs text-info-foreground">
                <span className="flex items-center gap-2 tabular-nums">
                  <span>
                    {t("已选")} {selectedIds.length}
                  </span>
                  <button
                    type="button"
                    onClick={onClearSelection}
                    className="text-[11.5px] underline-offset-2 hover:underline"
                  >
                    {t("清空")}
                  </button>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={onCreateGroupWithSelected}
                  >
                    {t("打包新建分组")}
                  </Button>
                  {groups.length > 0 && (
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button size="xs" variant="secondary">
                            {t("加入分组")}
                            <ChevronDownIcon data-icon="inline-end" />
                          </Button>
                        }
                      />
                      <DropdownMenuContent align="end">
                        <DropdownMenuGroup>
                          {groups.map((g) => (
                            <DropdownMenuItem
                              key={g.id}
                              onClick={() => onJoinGroup(g, selectedIds)}
                            >
                              <span data-i18n-ignore="true">{g.name}</span>
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </div>
            )}

            {ungroupedBots.map((bot) => {
              const checked = selectedIds.includes(bot.id)
              const running = isBotRunning(bot)
              const isBotPending = pendingBotIds.has(bot.id)
              const matchedProvider = findProviderInCatalog(
                { provider: bot.provider, providerConfigId: bot.providerConfigId },
                catalog
              )
              const botProviderHealth: ModelGroupView["providerHealth"] = !matchedProvider
                ? "ready"
                : matchedProvider.enabled
                  ? "ready"
                  : "disabled"

              return (
                <div
                  key={bot.id}
                  aria-busy={isBotPending}
                  className={cn(
                    "flex flex-col gap-2 rounded-[10px] px-2 py-2 transition-colors hover:bg-muted/50 sm:flex-row sm:items-center sm:gap-2.5",
                    isBotPending && "opacity-85"
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => onToggleSelect(bot.id)}
                      aria-label={bot.name}
                    />
                    <BotAvatar avatar={bot.avatar} seed={bot.id} size="xs" />
                    <div className="flex min-w-0 flex-1 flex-col leading-tight">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          data-i18n-ignore="true"
                          className="truncate text-xs font-medium text-foreground"
                        >
                          {bot.name}
                        </span>
                        {isBotPending && (
                          <Spinner className="size-3 shrink-0 text-muted-foreground" />
                        )}
                      </div>
                      {running && (
                        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <span
                            className="size-1.5 shrink-0 rounded-full bg-info"
                            aria-hidden="true"
                          />
                          <span className="truncate">{t("运行中 · 下轮生效")}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex min-w-0 items-center gap-1.5 pl-6 sm:shrink-0 sm:pl-0">
                    <div className="min-w-0 flex-1 sm:w-[216px] sm:flex-none">
                      <ProviderModelDualPicker
                        catalog={catalog}
                        value={{
                          provider: bot.provider,
                          providerConfigId:
                            bot.providerConfigId || matchedProvider?.providerConfigId || "",
                          model: bot.model ?? null,
                          reasoningEffort: bot.reasoningEffort ?? null,
                        }}
                        providerDisplayName={matchedProvider?.label || bot.provider}
                        providerHealth={botProviderHealth}
                        footerHint={
                          running
                            ? t("当前运行中，新模型将在下一轮生效")
                            : t("仅更新当前智能体模型")
                        }
                        compact
                        align="end"
                        disabled={isBotPending}
                        onSelect={(next, label) => onSwitchBotModel(bot, next, label)}
                      />
                    </div>
                    {groups.length > 0 && (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button size="xs" variant="ghost" disabled={isBotPending}>
                              {t("加入分组")}
                              <ChevronDownIcon data-icon="inline-end" />
                            </Button>
                          }
                        />
                        <DropdownMenuContent align="end">
                          <DropdownMenuGroup>
                            {groups.map((g) => (
                              <DropdownMenuItem
                                key={g.id}
                                onClick={() => onJoinGroup(g, [bot.id])}
                              >
                                <span data-i18n-ignore="true">{g.name}</span>
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>
    )
  }
)
