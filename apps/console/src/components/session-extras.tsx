import * as React from "react"
import {
  CheckIcon,
  DownloadIcon,
  FolderIcon,
  FolderOpenIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { WorkspaceDirectoryPicker } from "@/components/workspace-directory-picker"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"
import {
  normalizeImportableThreadGroups,
  type NormalizedImportableThreadGroup,
  type NormalizedImportableThreadItem,
} from "@/lib/importable-threads"
import {
  sessionsApi,
  type ImportableThreadItem,
  type SessionInputRequest,
  type SessionSummaryItem,
} from "@/lib/sessions-api"

export type InputRequestSubmitHandler = (
  requestId: string,
  answers: Record<string, string[]>,
  opts: { skippedQuestionIds?: string[]; cancel?: boolean }
) => Promise<void> | void

/**
 * Agent 结构化提问（ask_user_question / ask_question）交互卡片：
 * 支持单选、多选、自定义「其他」输入、单题「暂不回答」跳过及整体取消。
 */
export function SessionInputRequestCard({
  sessionId,
  request,
  onResolved,
  onSubmitResolve,
  actorName,
  badgeLabel = "待你拍板",
  contextLabel,
}: {
  sessionId?: string
  request: SessionInputRequest
  onResolved: () => Promise<void> | void
  onSubmitResolve?: InputRequestSubmitHandler
  actorName?: string
  badgeLabel?: string
  contextLabel?: string
}) {
  const [selectedMap, setSelectedMap] = React.useState<Record<string, string[]>>({})
  const [otherMap, setOtherMap] = React.useState<Record<string, string>>({})
  const [skippedIds, setSkippedIds] = React.useState<Set<string>>(new Set())
  const [submitting, setSubmitting] = React.useState(false)
  const submitLockRef = React.useRef(false)
  const [genericNote, setGenericNote] = React.useState("")

  function toggleOption(qId: string, label: string, multiSelect?: boolean) {
    setSkippedIds((prev) => {
      if (!prev.has(qId)) return prev
      const next = new Set(prev)
      next.delete(qId)
      return next
    })
    setSelectedMap((prev) => {
      const cur = prev[qId] || []
      if (!multiSelect) {
        return { ...prev, [qId]: cur[0] === label ? [] : [label] }
      }
      const next = cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label]
      return { ...prev, [qId]: next }
    })
  }

  function toggleSkip(qId: string) {
    setSkippedIds((prev) => {
      const next = new Set(prev)
      if (next.has(qId)) next.delete(qId)
      else next.add(qId)
      return next
    })
  }

  async function handleSubmit() {
    if (submitting || submitLockRef.current) return
    const answers: Record<string, string[]> = {}
    const skipped: string[] = []
    if (request.questions.length === 0) {
      const trimmed = genericNote.trim()
      if (trimmed) answers.response = [trimmed]
    } else {
      for (const q of request.questions) {
        if (skippedIds.has(q.id)) {
          skipped.push(q.id)
          continue
        }
        const picks = [...(selectedMap[q.id] || [])]
        const custom = (otherMap[q.id] || "").trim()
        if (custom) {
          if (q.multiSelect) picks.push(custom)
          else picks.splice(0, picks.length, custom)
        }
        const clean = [...new Set(picks.filter(Boolean))]
        if (clean.length === 0) {
          toast.add({
            title: `请回答「${q.header || q.question.slice(0, 20)}」或勾选暂不回答`,
            type: "info",
          })
          return
        }
        answers[q.id] = clean
      }
    }

    submitLockRef.current = true
    setSubmitting(true)
    try {
      if (onSubmitResolve) {
        await onSubmitResolve(request.id, answers, { skippedQuestionIds: skipped })
      } else if (sessionId) {
        await sessionsApi.resolveInputRequest(sessionId, request.id, answers, {
          skippedQuestionIds: skipped,
        })
      } else {
        throw new Error("缺少提问提交处理器")
      }
      toast.add({ title: "回答已提交，助手将继续推进", type: "success" })
      await onResolved()
    } catch (err) {
      toast.add({
        title: "提交回答失败",
        description: err instanceof Error ? err.message : "请检查所选选项后重试",
        type: "error",
      })
    } finally {
      submitLockRef.current = false
      setSubmitting(false)
    }
  }

  async function handleCancel() {
    if (submitting || submitLockRef.current) return
    submitLockRef.current = true
    setSubmitting(true)
    try {
      if (onSubmitResolve) {
        await onSubmitResolve(request.id, {}, { cancel: true })
      } else if (sessionId) {
        await sessionsApi.resolveInputRequest(sessionId, request.id, {}, { cancel: true })
      } else {
        throw new Error("缺少提问取消处理器")
      }
      toast.add({ title: "已跳过本次提问", type: "info" })
      await onResolved()
    } catch (err) {
      toast.add({
        title: "操作失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      submitLockRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <Card size="sm" className="w-full">
      <CardHeader className="border-b border-border/60">
        <CardTitle className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="warning" className="gap-1.5">
            <span className="size-1.5 animate-pulse rounded-full bg-warning" />
            <span>{badgeLabel}</span>
          </Badge>
          {contextLabel && (
            <Badge variant="secondary" className="max-w-48 truncate text-[10px]">
              {contextLabel}
            </Badge>
          )}
          <span>
            {request.questions.length === 0
              ? actorName?.trim()
                ? `${actorName.trim()} 需要你确认后继续`
                : "助手需要你确认后继续"
              : actorName?.trim()
                ? `${actorName.trim()} 需要你确认以下问题（${request.questions.length}）`
                : `助手需要你确认以下问题（${request.questions.length}）`}
          </span>
        </CardTitle>
        <CardAction>
          <Button type="button" size="xs" variant="ghost" disabled={submitting} onClick={handleCancel}>
            忽略提问
          </Button>
        </CardAction>
      </CardHeader>

      <CardContent className="flex flex-col gap-3">
        {request.questions.length === 0 && (
          <div className="flex flex-col gap-2 rounded-xl bg-muted/35 p-3">
            <Input
              value={genericNote}
              onChange={(e) => setGenericNote(e.target.value)}
              placeholder="可选填写补充说明或确认内容…"
              className="h-8 bg-background text-xs"
            />
          </div>
        )}
        {request.questions.map((q, idx) => {
          const isSkipped = skippedIds.has(q.id)
          const picks = selectedMap[q.id] || []
          const allowFreeInput = q.isOther || q.options.length === 0
          return (
            <div
              key={q.id}
              className="flex flex-col gap-2.5 rounded-xl border border-border/60 bg-muted/25 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
                    <kbd className="inline-flex size-5 shrink-0 items-center justify-center rounded-md border border-border/80 bg-background font-mono text-[11px] font-semibold text-foreground">
                      {idx + 1}
                    </kbd>
                    {q.header && (
                      <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                        {q.header}
                      </Badge>
                    )}
                    <span>{q.question}</span>
                  </div>
                  {q.multiSelect && (
                    <span className="text-[11px] text-muted-foreground">可多选</span>
                  )}
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant={isSkipped ? "secondary" : "ghost"}
                  onClick={() => toggleSkip(q.id)}
                  className="shrink-0 text-[11px]"
                >
                  {isSkipped ? "已跳过" : "暂不回答"}
                </Button>
              </div>

              {!isSkipped && (
                <>
                  {q.options.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      {q.options.map((opt) => {
                        const active = picks.includes(opt.label)
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => toggleOption(q.id, opt.label, q.multiSelect)}
                            className={cn(
                              "flex w-full cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-left text-xs transition-colors",
                              active
                                ? "border-primary/45 bg-primary/8 text-foreground"
                                : "border-border/70 bg-background text-foreground hover:border-border hover:bg-accent/55"
                            )}
                          >
                            <span
                              className={cn(
                                "mt-0.5 grid size-4 shrink-0 place-items-center rounded border transition-colors",
                                active
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-muted-foreground/40 bg-background"
                              )}
                            >
                              {active && <CheckIcon className="size-3" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block font-medium">{opt.label}</span>
                              {opt.description && (
                                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                                  {opt.description}
                                </span>
                              )}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {allowFreeInput && (
                    <Input
                      type={q.isSecret ? "password" : "text"}
                      value={otherMap[q.id] || ""}
                      onChange={(e) => {
                        const val = e.target.value
                        setOtherMap((prev) => ({ ...prev, [q.id]: val }))
                        if (val.trim() && !q.multiSelect) {
                          setSelectedMap((prev) => ({ ...prev, [q.id]: [] }))
                        }
                      }}
                      placeholder={
                        q.options.length > 0 ? "或填写其他补充回答…" : "输入你的回答…"
                      }
                      className="h-8 bg-background text-xs"
                    />
                  )}
                </>
              )}
            </div>
          )
        })}
      </CardContent>

      <CardFooter className="justify-end gap-2 bg-muted/35 py-2.5">
        <Button type="button" size="sm" disabled={submitting} onClick={handleSubmit}>
          {submitting && <Spinner className="size-3.5" />}
          提交回答
        </Button>
      </CardFooter>
    </Card>
  )
}

/**
 * 导入本地 CLI（Codex / Claude Code / Antigravity 等）历史线程弹窗。
 */
export function ImportThreadsDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported: (session: SessionSummaryItem) => void
}) {
  const [loading, setLoading] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [groups, setGroups] = React.useState<NormalizedImportableThreadGroup[]>([])
  const [importingId, setImportingId] = React.useState("")

  const loadThreads = React.useCallback(async () => {
    setLoading(true)
    try {
      const resp = await sessionsApi.listImportableThreads()
      setGroups(normalizeImportableThreadGroups(resp))
    } catch (err) {
      toast.add({
        title: "读取可导入历史会话失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    if (open) void loadThreads()
  }, [open, loadThreads])

  const filteredGroups = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (item) =>
            !q ||
            (item.title || "").toLowerCase().includes(q) ||
            (item.preview || "").toLowerCase().includes(q) ||
            (item.workspacePath || "").toLowerCase().includes(q) ||
            (item.threadId || "").toLowerCase().includes(q)
        ),
      }))
      .filter((g) => g.items.length > 0)
  }, [groups, query])

  async function handleImport(item: NormalizedImportableThreadItem | ImportableThreadItem) {
    const threadId = String(item.threadId ?? ("id" in item ? item.id : "") ?? "").trim()
    if (!threadId) {
      toast.add({
        title: "导入会话失败",
        description: "缺少会话线程标识，请刷新列表后重试",
        type: "error",
      })
      return
    }
    if (importingId) return
    setImportingId(threadId)
    try {
      const resp = await sessionsApi.importSession({
        threadId,
        provider: item.provider,
        title: item.title,
      })
      if (resp.session) {
        toast.add({ title: "会话已导入", type: "success" })
        onOpenChange(false)
        onImported(resp.session)
      }
    } catch (err) {
      toast.add({
        title: "导入会话失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setImportingId("")
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>导入本地 CLI 历史会话</DialogTitle>
          <DialogDescription>
            将本机 Codex、Claude Code 等 CLI 中的历史线程接入控制台继续对话。
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索标题、目录或线程 ID…"
            className="h-8 pl-8 text-xs"
          />
        </div>

        <ScrollArea className="max-h-88 pr-2">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
              <Spinner className="mr-2 size-4" />
              正在扫描本机历史线程…
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              暂无可导入的本机历史会话
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {filteredGroups.map((g) => (
                <div key={g.key} className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-1.5 px-1 text-xs font-semibold text-muted-foreground">
                    <ModelBrandIcon provider={g.provider} providerLabel={g.label} size={14} />
                    <span className="truncate">{g.label}</span>
                    <span className="tabular-nums opacity-70">({g.items.length})</span>
                  </div>
                  {g.items.slice(0, 40).map((item) => {
                    const busy = importingId === item.threadId
                    return (
                      <div
                        key={`${g.key}:${item.threadId}`}
                        className="flex items-center justify-between gap-3 rounded-xl bg-muted/40 px-3 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium">
                            {item.title || item.preview || item.threadId}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                            {item.workspacePath || item.threadId}
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="xs"
                          variant={item.alreadyImported ? "ghost" : "secondary"}
                          disabled={Boolean(importingId)}
                          onClick={() => handleImport(item)}
                        >
                          {busy ? (
                            <Spinner className="size-3" />
                          ) : (
                            <DownloadIcon className="size-3" />
                          )}
                          {item.alreadyImported ? "打开" : "导入"}
                        </Button>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          )}
        </ScrollArea>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * 工作区目录输入 + 快捷项目芯片 + 主机目录浏览选择器（免手敲路径）。
 */
export function WorkspacePathField({
  value,
  onChange,
  recentWorkspaces = [],
  placeholder = "留空为日常助手会话；选择项目目录为研发会话",
  inputId,
}: {
  value: string
  onChange: (next: string) => void
  recentWorkspaces?: string[]
  placeholder?: string
  inputId?: string
}) {
  const [browserOpen, setBrowserOpen] = React.useState(false)
  const [authorizing, setAuthorizing] = React.useState(false)

  const normalizedRecents = React.useMemo(() => {
    const seen = new Set<string>()
    const items: string[] = []
    for (const raw of recentWorkspaces) {
      const trimmed = raw.trim()
      if (!trimmed) continue
      const key = trimmed.replace(/\/+$/, "") || trimmed
      if (seen.has(key)) continue
      seen.add(key)
      items.push(trimmed)
      if (items.length >= 6) break
    }
    return items
  }, [recentWorkspaces])

  return (
    <div className="flex flex-col gap-2">
      <InputGroup className="bg-card">
        <InputGroupAddon align="inline-start">
          <FolderIcon />
        </InputGroupAddon>
        <InputGroupInput
          id={inputId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          className="font-mono text-xs"
        />
        <InputGroupAddon align="inline-end" className="gap-1">
          {value.trim() && (
            <InputGroupButton
              size="icon-xs"
              aria-label="清空工作区路径"
              onClick={() => onChange("")}
            >
              <XIcon />
            </InputGroupButton>
          )}
          <InputGroupButton
            size="xs"
            variant={browserOpen ? "secondary" : "ghost"}
            aria-label="浏览目录"
            aria-expanded={browserOpen}
            disabled={authorizing}
            onClick={() => setBrowserOpen(!browserOpen)}
          >
            <FolderOpenIcon data-icon="inline-start" />
            {browserOpen ? "收起" : "浏览"}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>

      {normalizedRecents.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {normalizedRecents.map((ws) => {
            const name = ws.replace(/\/+$/, "").split("/").pop() || ws
            const active = value.trim().replace(/\/+$/, "") === ws.replace(/\/+$/, "")
            return (
              <button
                key={ws}
                type="button"
                title={ws}
                onClick={() => onChange(ws)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] transition-colors",
                  active
                    ? "bg-accent font-medium text-accent-foreground"
                    : "bg-muted/60 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                )}
              >
                <FolderIcon className="size-3" />
                {name}
              </button>
            )
          })}
        </div>
      )}

      {browserOpen && (
        <div className="min-w-0 rounded-xl border border-border/70 bg-muted/30 p-3">
          <WorkspaceDirectoryPicker
            initialPath={value}
            onAuthorizingChange={setAuthorizing}
            onSelect={(path) => {
              onChange(path)
              setBrowserOpen(false)
            }}
          />
        </div>
      )}
    </div>
  )
}
