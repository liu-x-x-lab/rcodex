import * as React from "react"
import { SearchIcon, XIcon, TriangleAlertIcon } from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Empty, EmptyTitle } from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupInput,
  InputGroupButton,
  InputGroupAddon,
} from "@/components/ui/input-group"
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { MetaText, StatusDot } from "@/components/ui/tag-meta"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import {
  isBotRunning,
  memberSelection,
  toggleMembers,
  type ModelGroupDialogProps,
  type ModelGroupView,
} from "./taskbot-model-group-types"

type Selection = Pick<ModelGroupDialogProps, "bots" | "saving"> & {
  ids: string[]
  target?: ModelGroupView
}
type Picker = Selection & {
  mode: "create" | "add"
  catalog: ModelGroupDialogProps["catalog"]
  setIds: ModelGroupDialogProps["setCreateMembers"]
}

export function ModelGroupMemberPicker({
  mode,
  bots,
  target,
  ids,
  setIds,
  saving,
  catalog,
}: Picker) {
  const { t } = useI18n()
  const [query, setQuery] = React.useState("")
  const [search, setSearch] = React.useState("")
  const [model, setModel] = React.useState("")
  const [review, setReview] = React.useState(false)
  const [scope, setScope] = React.useState(() =>
    bots.some((b) => !b.modelGroupId) ? "free" : "all"
  )
  React.useEffect(() => {
    const timeout = setTimeout(() => setSearch(query.trim().toLowerCase()), 150)
    return () => clearTimeout(timeout)
  }, [query])
  const picked = React.useMemo(() => {
    const result = new Set(ids)
    for (const id of target?.memberBotIds ?? []) result.delete(id)
    return result
  }, [ids, target])
  const { rows, items, counts } = React.useMemo(() => {
    const labels = new Map(
      catalog.map((p) => [p.providerConfigId || p.provider, p.label])
    )
    const locked = new Set(target?.memberBotIds)
    const models = new Map<string, number>()
    type Row = {
      bot: Picker["bots"][number]
      label: string
      locked: boolean
      group: string
      keywords: string
    }
    const free: Row[] = [],
      current: Row[] = []
    const groups = new Map<string, typeof free>()
    for (const bot of bots) {
      const provider =
        labels.get(bot.providerConfigId || bot.provider) || bot.provider
      const label = [bot.model || t("默认模型"), provider]
        .filter(Boolean)
        .join(" · ")
      models.set(label, (models.get(label) ?? 0) + 1)
      const row = {
        bot,
        label,
        locked: locked.has(bot.id),
        group: bot.modelGroupName || t("在其他分组"),
        keywords: [bot.name, bot.description, bot.provider, label]
          .join(" ")
          .toLowerCase(),
      }
      if (row.locked) current.push(row)
      else if (!bot.modelGroupId) free.push(row)
      else {
        const bucket = groups.get(bot.modelGroupId) ?? []
        bucket.push(row)
        groups.set(bot.modelGroupId, bucket)
      }
    }
    const others = Array.from(groups.values()).flat()
    const items: Record<string, string> = { "": t("全部模型") }
    for (const [key, n] of models) items[key] = key + " (" + n + ")"
    return {
      rows: [...free, ...others, ...current],
      items,
      counts: { free: free.length, other: others.length, all: bots.length },
    }
  }, [bots, target, catalog, t])
  const modelFilter = Object.hasOwn(items, model) ? model : ""
  const reviewing = review && picked.size > 0
  const visible = React.useMemo(
    () =>
      rows.filter(({ bot, label, locked, keywords }) =>
        reviewing
          ? picked.has(bot.id) && !locked
          : (scope === "all" ||
              (!locked &&
                (scope === "free" ? !bot.modelGroupId : !!bot.modelGroupId))) &&
            (!modelFilter || label === modelFilter) &&
            keywords.includes(search)
      ),
    [rows, scope, modelFilter, search, reviewing, picked]
  )
  const available = visible.filter((r) => !r.locked).map((r) => r.bot.id)
  const all = available.length > 0 && available.every((id) => picked.has(id))
  function reset() {
    setScope("all")
    setModel("")
    setQuery("")
    setSearch("")
    setReview(false)
  }
  function toggle(keys: string[]) {
    if (saving) return
    const next = toggleMembers([...picked], keys)
    if (!next.length) setReview(false)
    setIds(next)
  }
  const botsById = React.useMemo(() => new Set(bots.map((b) => b.id)), [bots])
  const missing = [...picked].filter((id) => !botsById.has(id))
  return (
    <section
      aria-label={t("选择成员")}
      inert={saving}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/25"
    >
      <div className="flex shrink-0 flex-col gap-2 px-4 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <h3 className="mr-auto text-sm font-medium">{t("选择成员")}</h3>
          {picked.size > 0 && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setIds([])
                setReview(false)
              }}
            >
              {t("清空")}
            </Button>
          )}
          <Button
            size="xs"
            variant={reviewing ? "secondary" : "ghost"}
            disabled={!picked.size}
            aria-pressed={reviewing}
            onClick={() => setReview(!reviewing)}
          >
            {t("已选")} {picked.size} / {bots.length}
          </Button>
        </div>
        {missing.length > 0 && (
          <Button size="xs" variant="secondary" onClick={() => toggle(missing)}>
            {t("移除失效成员")} ({missing.length})
          </Button>
        )}
        {!reviewing && (
          <>
            <InputGroup className="h-8 border-0 bg-muted/75 focus-within:bg-card">
              <InputGroupInput
                autoFocus={mode === "add"}
                aria-label={t("搜索名称、模型或供应商")}
                placeholder={t("搜索名称、模型或供应商")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              {query && (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    aria-label={t("清空")}
                    onClick={() => {
                      setQuery("")
                      setSearch("")
                    }}
                  >
                    <XIcon />
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>
            <div className="flex flex-wrap items-center gap-1.5">
              <ToggleGroup
                aria-label={t("成员归属")}
                size="sm"
                value={[scope]}
                onValueChange={(v) => {
                  if (v[0]) setScope(v[0])
                }}
                className="max-w-full flex-wrap rounded-lg bg-muted/75 p-0.5"
              >
                {(
                  [
                    ["free", "未分组"],
                    ["all", "全部"],
                    ["other", "其他分组"],
                  ] as const
                ).map(([key, title]) => (
                  <ToggleGroupItem
                    className="px-1.5 text-xs aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
                    key={key}
                    value={key}
                  >
                    {t(title)} {counts[key]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <Select
                items={items}
                value={modelFilter}
                onValueChange={(v) => setModel(v ?? "")}
              >
                <SelectTrigger
                  size="sm"
                  aria-label={t("全部模型")}
                  title={items[modelFilter]}
                  className="max-w-40 border-0 bg-muted/75"
                >
                  <SelectValue className="min-w-0">
                    <span className="truncate">{items[modelFilter]}</span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent
                  align="start"
                  alignItemWithTrigger={false}
                  className="w-max min-w-[min(var(--anchor-width),var(--available-width))] max-w-[min(22rem,var(--available-width))]"
                >
                  <SelectGroup>
                    {Object.entries(items).map(([key, label]) => (
                      <SelectItem key={key} value={key} title={label}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button
                size="xs"
                variant="ghost"
                className="ml-auto"
                disabled={!available.length}
                onClick={() => toggle(available)}
              >
                {t(all ? "取消全选" : "全选当前")}
              </Button>
            </div>
          </>
        )}
      </div>
      <ScrollArea
        className="flex-1"
        key={JSON.stringify([scope, model, search, reviewing])}
      >
        <div className="flex flex-col gap-1 px-2 pb-3">
          {!visible.length && (
            <Empty className="border-0">
              <EmptyTitle>
                {t(
                  !bots.length
                    ? "还没有智能体，可先创建空分组"
                    : "没有匹配的智能体"
                )}
              </EmptyTitle>
              {!!bots.length && (
                <Button variant="secondary" size="sm" onClick={reset}>
                  {t("重置筛选")}
                </Button>
              )}
            </Empty>
          )}
          {visible.map(({ bot, label, locked, group }) => {
            const checked = locked || picked.has(bot.id)
            const transfer = checked && !locked && !!bot.modelGroupId
            return (
              <div
                key={bot.id}
                role="checkbox"
                tabIndex={locked ? -1 : 0}
                aria-checked={checked}
                aria-disabled={locked}
                onClick={() => !locked && toggle([bot.id])}
                onKeyDown={(e) => {
                  if (
                    !locked &&
                    !e.repeat &&
                    (e.key === " " || e.key === "Enter")
                  ) {
                    e.preventDefault()
                    toggle([bot.id])
                  }
                }}
                className={cn(
                  "flex min-h-14 items-center gap-2 rounded-lg px-2 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  locked ? "opacity-65" : "cursor-pointer hover:bg-muted",
                  checked && !locked && "bg-primary/5",
                  transfer &&
                    "bg-warning-soft/65 shadow-[inset_2.5px_0_var(--warning-foreground)] hover:bg-warning-soft"
                )}
              >
                <Checkbox
                  aria-hidden
                  tabIndex={-1}
                  disabled={locked}
                  checked={checked}
                  className="pointer-events-none"
                />
                <BotAvatar avatar={bot.avatar} seed={bot.id} size="sm" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <span
                      title={bot.name}
                      className="min-w-0 flex-1 truncate text-sm font-medium"
                    >
                      {bot.name}
                    </span>
                    {locked ? (
                      <MetaText>{t("已在本组")}</MetaText>
                    ) : (
                      isBotRunning(bot) && (
                        <StatusDot tone="info">
                          {t("运行中 · 下轮生效")}
                        </StatusDot>
                      )
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-muted-foreground">
                    <MetaText>
                      {t("当前")} · {label}
                    </MetaText>
                    {!locked && (
                      <span
                        className={cn(
                          "wrap-anywhere",
                          transfer && "font-medium text-warning-foreground"
                        )}
                      >
                        {!bot.modelGroupId
                          ? t("未分组")
                          : transfer
                            ? t(`将从「${group}」迁入`)
                            : t(`原属「${group}」`)}
                      </span>
                    )}
                  </div>
                </div>
                {reviewing && <XIcon aria-hidden className="size-4" />}
              </div>
            )
          })}
        </div>
      </ScrollArea>
    </section>
  )
}

export function MemberError({
  message,
  onRefresh,
  saving,
}: {
  message: string | null
  onRefresh: () => void
  saving: boolean
}) {
  const { t } = useI18n()
  return message ? (
    <Alert variant="destructive" className="shrink-0 border-0" role="alert">
      <AlertDescription className="flex items-center justify-between gap-2">
        {message}
        <Button
          variant="secondary"
          size="xs"
          disabled={saving}
          onClick={onRefresh}
        >
          {t("刷新")}
        </Button>
      </AlertDescription>
    </Alert>
  ) : null
}

export function MemberFooter({
  bots,
  ids,
  target,
  saving,
  disabled,
  onCancel,
  onSubmit,
  next,
}: Selection & {
  disabled: boolean
  onCancel: () => void
  onSubmit: () => void
  next?: () => void
}) {
  const { t } = useI18n()
  const { selected, transfers, missing } = memberSelection(bots, ids, target)
  const n = selected.length,
    k = transfers.length
  const sources = [
    ...new Set(transfers.map((b) => b.modelGroupName || t("其他分组"))),
  ]
  const names =
    sources
      .slice(0, 2)
      .map((s) => "「" + s + "」")
      .join(", ") + (sources.length > 2 ? "…" : "")
  const action = target
    ? k
      ? "确认添加并迁入"
      : "确认添加"
    : k
      ? "创建并迁入"
      : n
        ? "创建并纳管"
        : "创建分组"
  return (
    <footer className="shrink-0 border-t border-border/60 bg-muted/45">
      {k > 0 && (
        <div
          role="status"
          className="flex items-center gap-2 bg-warning-soft px-4 py-2 text-xs wrap-anywhere text-warning-foreground"
        >
          <TriangleAlertIcon className="size-4 shrink-0" />
          <span>
            {t(`确认后，${k} 位智能体将从${names}移出并改用本组模型。`)}
            {transfers.some(isBotRunning) && t("运行中成员下轮生效")}
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3">
        <div className="mr-auto flex items-center gap-2 text-xs tabular-nums">
          <div className="flex [&>*+*]:-ml-1">
            {selected.slice(0, 4).map((bot) => (
              <BotAvatar
                key={bot.id}
                seed={bot.id}
                avatar={bot.avatar}
                size="xs"
              />
            ))}
          </div>
          {t("已选")} {n}
          {k > 0 && (
            <span className="text-warning-foreground">
              {t("跨组迁入")} {k}
            </span>
          )}
        </div>
        <Button variant="ghost" disabled={saving} onClick={onCancel}>
          {t("取消")}
        </Button>
        {next && (
          <Button
            variant="secondary"
            className="md:hidden"
            disabled={saving}
            onClick={next}
          >
            {t("下一步")}
          </Button>
        )}
        <Button
          disabled={disabled || missing || saving || (!!target && !n)}
          onClick={onSubmit}
        >
          {saving && <Spinner />}
          {t(action)}
          {n > 0 && " (" + n + ")"}
        </Button>
      </div>
    </footer>
  )
}
