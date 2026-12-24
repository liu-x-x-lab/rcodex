import * as React from "react"

import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  MEMORY_KIND_LABELS,
  MEMORY_SCOPE_LABELS,
  memoryV2Api,
  type MemoryEntrySummary,
  type MemoryGovernanceStatusResponse,
  type MemoryProposalKind,
  type MemoryScope,
} from "@/lib/memory-api"

export function MemoryCreateDialog({
  open,
  native = false,
  defaultPinned = false,
  draft,
  pinnedOnly = false,
  defaultScope = "project",
  defaultProjectId,
  defaultGroupId,
  defaultBotId,
  facets,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  native?: boolean
  defaultPinned?: boolean
  draft?: { title: string; content: string }
  pinnedOnly?: boolean
  defaultScope?: MemoryScope
  defaultProjectId?: string
  defaultGroupId?: string
  defaultBotId?: string
  facets?: MemoryGovernanceStatusResponse["facets"]
  onOpenChange: (open: boolean) => void
  onCreated: (entry?: MemoryEntrySummary) => void
}) {
  const [title, setTitle] = React.useState("")
  const [scope, setScope] = React.useState<MemoryScope>(defaultScope)
  const [kind, setKind] = React.useState<MemoryProposalKind>("decision")
  const [projectId, setProjectId] = React.useState(defaultProjectId ?? "")
  const [groupId, setGroupId] = React.useState(defaultGroupId ?? "")
  const [botId, setBotId] = React.useState(defaultBotId ?? "")
  const [content, setContent] = React.useState("")
  const [pathsText, setPathsText] = React.useState("")
  const [pinned, setPinned] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null)
  const [confirmDiscardOpen, setConfirmDiscardOpen] = React.useState(false)
  const formId = React.useId()

  const projectItems = React.useMemo(
    () => Object.fromEntries((facets?.projects ?? []).map((p) => [p.projectId, p.name])),
    [facets?.projects],
  )
  const groupItems = React.useMemo(
    () => Object.fromEntries((facets?.groups ?? []).map((g) => [g.groupId, g.name])),
    [facets?.groups],
  )
  const botItems = React.useMemo(
    () => Object.fromEntries((facets?.bots ?? []).map((b) => [b.botId, b.name])),
    [facets?.bots],
  )

  // 只在打开时初始化，后台刷新或切换模式不能覆盖已编辑的草稿。
  const initialized = React.useRef(false)
  React.useEffect(() => {
    if (!open) {
      initialized.current = false
      return
    }
    if (initialized.current) return
    initialized.current = true
    setPinned(defaultPinned)
    setTitle(draft?.title ?? "")
    setContent(draft?.content ?? "")
    setScope(defaultScope)
    setProjectId(defaultProjectId ?? facets?.projects[0]?.projectId ?? "")
    setGroupId(defaultGroupId ?? facets?.groups[0]?.groupId ?? "")
    setBotId(defaultBotId ?? facets?.bots[0]?.botId ?? "")
    setErrorMessage(null)
  }, [defaultBotId, defaultGroupId, defaultProjectId, defaultScope, defaultPinned, draft, facets, open])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if ((pinnedOnly && !pinned) || !title.trim() || !content.trim()) return
    // 服务端按字符截断，导入长文件时保留原文供用户修改。
    if (title.trim().length > 120 || content.trim().length > 8000) {
      setErrorMessage("标题最多 120 个字符，正文最多 8000 个字符。")
      return
    }
    setSubmitting(true)
    setErrorMessage(null)
    try {
      const relatedPaths = pathsText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean)
      const res = await memoryV2Api.createEntry({
        title: title.trim(),
        content: content.trim(),
        scope,
        kind,
        projectId: scope === "project" || scope === "bot_project" ? projectId || undefined : undefined,
        groupId: scope === "group" ? groupId || undefined : undefined,
        botId: scope === "bot_project" || scope === "bot_global" ? botId || undefined : undefined,
        pinned,
        relatedPaths,
      })
      if (res.status === "conflict" || res.status === "conflict_detected") {
        if (native) {
          setErrorMessage("检测到相似规则冲突")
          return
        }
        toast.add({
          title: "检测到相似规则冲突",
          description: "已生成冲突对比任务，请在「冲突与过期」标签页裁决。",
          type: "warning",
        })
      } else {
        toast.add({
          title: "记忆已创建",
          description:
            res.redactedSecretCount > 0
              ? `系统自动脱敏了 ${res.redactedSecretCount} 处敏感凭证文本。`
              : undefined,
          type: "success",
        })
      }
      setTitle("")
      setContent("")
      setPathsText("")
      setPinned(false)
      onOpenChange(false)
      onCreated(res.entry)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setSubmitting(false)
    }
  }

  const hasDraft = Boolean(title.trim() || content.trim() || pathsText.trim())

  const requestClose = () => {
    if (submitting) return
    if (hasDraft) {
      setConfirmDiscardOpen(true)
      return
    }
    onOpenChange(false)
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (submitting) return
          if (!next) {
            requestClose()
          } else {
            onOpenChange(true)
          }
        }}
      >
        <DialogContent
          showCloseButton={!submitting}
          className="flex max-h-[88vh] flex-col gap-0 p-0 sm:max-w-lg"
        >
          <DialogHeader className="shrink-0 border-b border-border/70 px-5 pt-5 pb-3.5 pr-12">
            <DialogTitle>新建记忆</DialogTitle>
            <DialogDescription>
              将明确的团队约定、工程经验或个人偏好沉淀到指定作用域（系统会自动过滤密钥与令牌）。
            </DialogDescription>
          </DialogHeader>

          <form
            id={formId}
            onSubmit={(e) => void handleSubmit(e)}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <FieldGroup className="gap-3.5">
                {errorMessage && (
                  <div className="rounded-lg border border-destructive-border bg-destructive-soft px-3 py-2 text-xs text-destructive-foreground">
                    {errorMessage}
                  </div>
                )}

                <Field>
                  <FieldLabel htmlFor="mem-create-title" className="text-xs text-muted-foreground">
                    标题
                  </FieldLabel>
                  <Input
                    id="mem-create-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="例如：Gateway 接口统一挂载与鉴权规则"
                    required
                  />
                </Field>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <Field>
                    <FieldLabel className="text-xs text-muted-foreground">归属作用域</FieldLabel>
                    <Select
                      value={scope}
                      items={MEMORY_SCOPE_LABELS}
                      onValueChange={(val) => {
                        if (val) setScope(val as MemoryScope)
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.keys(MEMORY_SCOPE_LABELS) as MemoryScope[]).map((sc) => (
                          <SelectItem key={sc} value={sc}>
                            {MEMORY_SCOPE_LABELS[sc]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>

                  <Field>
                    <FieldLabel className="text-xs text-muted-foreground">分类标签</FieldLabel>
                    <Select
                      value={kind}
                      items={MEMORY_KIND_LABELS}
                      onValueChange={(val) => {
                        if (val) setKind(val as MemoryProposalKind)
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.keys(MEMORY_KIND_LABELS) as MemoryProposalKind[]).map((k) => (
                          <SelectItem key={k} value={k}>
                            {MEMORY_KIND_LABELS[k]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>

                {(scope === "project" || scope === "bot_project") &&
                  (facets?.projects.length ?? 0) > 0 && (
                    <Field>
                      <FieldLabel className="text-xs text-muted-foreground">所属项目</FieldLabel>
                      <Select
                        value={projectId}
                        items={projectItems}
                        onValueChange={(val) => {
                          if (val) setProjectId(val)
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="选择项目" />
                        </SelectTrigger>
                        <SelectContent>
                          {facets?.projects.map((p) => (
                            <SelectItem key={p.projectId} value={p.projectId}>
                              {p.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  )}

                {scope === "group" && (facets?.groups.length ?? 0) > 0 && (
                  <Field>
                    <FieldLabel className="text-xs text-muted-foreground">所属协作群</FieldLabel>
                    <Select
                      value={groupId}
                      items={groupItems}
                      onValueChange={(val) => {
                        if (val) setGroupId(val)
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="选择协作群" />
                      </SelectTrigger>
                      <SelectContent>
                        {facets?.groups.map((g) => (
                          <SelectItem key={g.groupId} value={g.groupId}>
                            {g.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}

                {(scope === "bot_project" || scope === "bot_global") &&
                  (facets?.bots.length ?? 0) > 0 && (
                    <Field>
                      <FieldLabel className="text-xs text-muted-foreground">所属智能体</FieldLabel>
                      <Select
                        value={botId}
                        items={botItems}
                        onValueChange={(val) => {
                          if (val) setBotId(val)
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="选择智能体" />
                        </SelectTrigger>
                        <SelectContent>
                          {facets?.bots.map((b) => (
                            <SelectItem key={b.botId} value={b.botId}>
                              {b.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  )}

                <Field>
                  <FieldLabel htmlFor="mem-create-content" className="text-xs text-muted-foreground">
                    内容正文
                  </FieldLabel>
                  <Textarea
                    id="mem-create-content"
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    rows={6}
                    placeholder="输入具体的技术结论、约定或避坑说明…"
                    required
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="mem-create-paths" className="text-xs text-muted-foreground">
                    关联代码路径（可选，每行一条，用于代码变更自动检测）
                  </FieldLabel>
                  <Textarea
                    id="mem-create-paths"
                    value={pathsText}
                    onChange={(e) => setPathsText(e.target.value)}
                    rows={2}
                    className="font-mono text-xs"
                    placeholder="apps/console/src/views/memory-view.tsx"
                  />
                </Field>

                <Label className="cursor-pointer text-xs font-normal">
                  <Switch size="sm" disabled={pinnedOnly && pinned} checked={pinned} onCheckedChange={setPinned} />
                  <span>设为置顶（始终生效）</span>
                </Label>
              </FieldGroup>
            </div>

            <DialogFooter className="shrink-0 border-t border-border/70 bg-background/95 px-5 py-3">
              <Button type="button" variant="outline" disabled={submitting} onClick={requestClose}>
                取消
              </Button>
              <Button
                type="submit"
                form={formId}
                disabled={submitting || (pinnedOnly && !pinned) || !title.trim() || !content.trim()}
              >
                {submitting && <Spinner data-icon="inline-start" />}
                创建记忆
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmAlertDialog
        open={confirmDiscardOpen}
        onOpenChange={setConfirmDiscardOpen}
        title="放弃未保存的更改？"
        description="当前填写的记忆内容尚未创建保存，关闭后将丢失已输入内容。"
        cancelLabel="继续编辑"
        confirmLabel="放弃更改"
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false)
          setTitle("")
          setContent("")
          setPathsText("")
          setPinned(false)
          onOpenChange(false)
        }}
      />
    </>
  )
}
