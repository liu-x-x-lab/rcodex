import * as React from "react"
import {
  AlertTriangleIcon,
  BookmarkPlusIcon,
  CheckCircle2Icon,
  ShieldCheckIcon,
  SparklesIcon,
  Undo2Icon,
} from "lucide-react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  formatSanitizationFieldLabel,
  hasBlockingSanitizationFindings,
  TEMPLATE_EDIT_CATEGORY_ITEMS,
  TEMPLATE_EDIT_CATEGORY_OPTIONS,
  templatesApi,
  type KnowledgeCandidateFile,
  type OrgBlueprintDraft,
  type RoleTemplateDraft,
  type SanitizationFinding,
  type TemplateCategory,
  type TemplateLibraryTab,
} from "@/lib/templates-api"
import { cn } from "@/lib/utils"

export type SaveTemplateTarget =
  | { kind: "role"; botId: string; botName: string }
  | { kind: "blueprint"; groupId: string; groupName: string }

interface DraftSnapshot {
  name: string
  category: TemplateCategory
  description: string
  identity: string
  soul: string
  guidelines: string
  findings: SanitizationFinding[]
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function SaveTemplateDialog({
  open,
  onOpenChange,
  target,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: SaveTemplateTarget | null
  onSaved?: (saved: { kind: TemplateLibraryTab; id: string; name: string }) => void
}) {
  const [loadingScan, setLoadingScan] = React.useState(false)
  const [scanError, setScanError] = React.useState("")
  const [scanNonce, setScanNonce] = React.useState(0)

  const [name, setName] = React.useState("")
  const [category, setCategory] = React.useState<TemplateCategory>("general")
  const [description, setDescription] = React.useState("")
  const [identity, setIdentity] = React.useState("")
  const [soul, setSoul] = React.useState("")
  const [guidelines, setGuidelines] = React.useState("")

  const [availableKnowledgeFiles, setAvailableKnowledgeFiles] = React.useState<
    KnowledgeCandidateFile[]
  >([])
  const [selectedKnowledgePaths, setSelectedKnowledgePaths] = React.useState<string[]>([])
  const [includeGroupKnowledge, setIncludeGroupKnowledge] = React.useState(false)

  const [findings, setFindings] = React.useState<SanitizationFinding[]>([])
  const [redacting, setRedacting] = React.useState(false)
  const [redactedNoticeCount, setRedactedNoticeCount] = React.useState<number | null>(null)
  const [undoSnapshot, setUndoSnapshot] = React.useState<DraftSnapshot | null>(null)
  const [advancedTextOpen, setAdvancedTextOpen] = React.useState(false)

  const [submitting, setSubmitting] = React.useState(false)
  const [submitError, setSubmitError] = React.useState("")
  const [confirmIgnoreOpen, setConfirmIgnoreOpen] = React.useState(false)

  const initializedRef = React.useRef(false)
  const skipNextRescanRef = React.useRef(false)
  const scanReqSeqRef = React.useRef(0)

  React.useEffect(() => {
    if (!open || !target) {
      initializedRef.current = false
      return
    }

    const controller = new AbortController()
    const seq = ++scanReqSeqRef.current
    setLoadingScan(true)
    setScanError("")
    setSubmitError("")
    setRedactedNoticeCount(null)
    setUndoSnapshot(null)
    initializedRef.current = false

    const scanPromise =
      target.kind === "role"
        ? templatesApi
            .saveRoleFromBot({ botId: target.botId, dryRun: true }, controller.signal)
            .then((res) => {
              if (controller.signal.aborted || seq !== scanReqSeqRef.current) return
              const draft = (res.draft ?? {}) as Partial<RoleTemplateDraft>
              skipNextRescanRef.current = true
              setName(draft.name || target.botName)
              setCategory(draft.category || "general")
              setDescription(draft.description || "")
              setIdentity(draft.identity || "")
              setSoul(draft.soul || "")
              setGuidelines("")
              setAvailableKnowledgeFiles(res.availableKnowledgeFiles ?? [])
              setSelectedKnowledgePaths([])
              setFindings(res.findings ?? [])
              setAdvancedTextOpen((res.findings?.length ?? 0) > 0)
              initializedRef.current = true
            })
        : templatesApi
            .saveBlueprintFromGroup(
              { groupId: target.groupId, dryRun: true },
              controller.signal
            )
            .then((res) => {
              if (controller.signal.aborted || seq !== scanReqSeqRef.current) return
              const draft = (res.draft ?? {}) as Partial<OrgBlueprintDraft>
              skipNextRescanRef.current = true
              setName(draft.name || target.groupName)
              setCategory(draft.category || "general")
              setDescription(draft.description || "")
              setIdentity("")
              setSoul("")
              setGuidelines(draft.orchestration?.guidelines || "")
              setAvailableKnowledgeFiles([])
              setSelectedKnowledgePaths([])
              setIncludeGroupKnowledge(false)
              setFindings(res.findings ?? [])
              setAdvancedTextOpen((res.findings?.length ?? 0) > 0)
              initializedRef.current = true
            })

    void scanPromise
      .catch((err) => {
        if (controller.signal.aborted || seq !== scanReqSeqRef.current) return
        setScanError(err instanceof Error ? err.message : "预检查失败，请稍后重试")
      })
      .finally(() => {
        if (seq === scanReqSeqRef.current) {
          setLoadingScan(false)
        }
      })

    return () => controller.abort()
  }, [open, target, scanNonce])

  React.useEffect(() => {
    if (!open || !target || !initializedRef.current) return
    if (skipNextRescanRef.current) {
      skipNextRescanRef.current = false
      return
    }

    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      const seq = ++scanReqSeqRef.current
      if (target.kind === "role") {
        void templatesApi
          .saveRoleFromBot(
            {
              botId: target.botId,
              dryRun: true,
              includeKnowledgePaths: selectedKnowledgePaths,
              overrides: {
                name,
                category,
                description,
                identity,
                soul,
              },
            },
            controller.signal
          )
          .then((res) => {
            if (controller.signal.aborted || seq !== scanReqSeqRef.current) return
            setFindings(res.findings ?? [])
          })
          .catch(() => {})
      } else {
        void templatesApi
          .saveBlueprintFromGroup(
            {
              groupId: target.groupId,
              dryRun: true,
              includeKnowledge: includeGroupKnowledge,
              overrides: {
                name,
                category,
                description,
                orchestration: { guidelines },
              },
            },
            controller.signal
          )
          .then((res) => {
            if (controller.signal.aborted || seq !== scanReqSeqRef.current) return
            setFindings(res.findings ?? [])
          })
          .catch(() => {})
      }
    }, 300)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [
    open,
    target,
    name,
    category,
    description,
    identity,
    soul,
    guidelines,
    selectedKnowledgePaths,
    includeGroupKnowledge,
  ])

  const handleAutoRedact = async () => {
    if (!target || redacting) return
    const previousCount = findings.length
    const snapshot: DraftSnapshot = {
      name,
      category,
      description,
      identity,
      soul,
      guidelines,
      findings: [...findings],
    }

    setRedacting(true)
    setSubmitError("")
    try {
      if (target.kind === "role") {
        const res = await templatesApi.saveRoleFromBot({
          botId: target.botId,
          dryRun: true,
          autoRedact: true,
          includeKnowledgePaths: selectedKnowledgePaths,
          overrides: {
            name,
            category,
            description,
            identity,
            soul,
          },
        })
        const draft = (res.draft ?? {}) as Partial<RoleTemplateDraft>
        skipNextRescanRef.current = true
        setUndoSnapshot(snapshot)
        setName(draft.name || name)
        setDescription(draft.description || "")
        setIdentity(draft.identity || "")
        setSoul(draft.soul || "")
        setFindings(res.findings ?? [])
        setRedactedNoticeCount(Math.max(1, previousCount - (res.findings?.length ?? 0)))
      } else {
        const res = await templatesApi.saveBlueprintFromGroup({
          groupId: target.groupId,
          dryRun: true,
          autoRedact: true,
          includeKnowledge: includeGroupKnowledge,
          overrides: {
            name,
            category,
            description,
            orchestration: { guidelines },
          },
        })
        const draft = (res.draft ?? {}) as Partial<OrgBlueprintDraft>
        skipNextRescanRef.current = true
        setUndoSnapshot(snapshot)
        setName(draft.name || name)
        setDescription(draft.description || "")
        setGuidelines(draft.orchestration?.guidelines || "")
        setFindings(res.findings ?? [])
        setRedactedNoticeCount(Math.max(1, previousCount - (res.findings?.length ?? 0)))
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "自动清理失败，请手动修改相关字段")
    } finally {
      setRedacting(false)
    }
  }

  const handleUndoRedact = () => {
    if (!undoSnapshot) return
    skipNextRescanRef.current = true
    setName(undoSnapshot.name)
    setCategory(undoSnapshot.category)
    setDescription(undoSnapshot.description)
    setIdentity(undoSnapshot.identity)
    setSoul(undoSnapshot.soul)
    setGuidelines(undoSnapshot.guidelines)
    setFindings(undoSnapshot.findings)
    setUndoSnapshot(null)
    setRedactedNoticeCount(null)
  }

  const performSave = async (acknowledgeWarnings: boolean) => {
    if (!target || submitting) return
    setSubmitting(true)
    setSubmitError("")
    try {
      if (target.kind === "role") {
        const res = await templatesApi.saveRoleFromBot({
          botId: target.botId,
          dryRun: false,
          acknowledgeWarnings,
          includeKnowledgePaths: selectedKnowledgePaths,
          overrides: {
            name: name.trim(),
            category,
            description: description.trim(),
            identity,
            soul,
          },
        })
        const savedId = res.role?.id || ""
        const savedName = res.role?.name || name.trim()
        onOpenChange(false)
        toast.add({
          title: "已保存到「我的自定义」",
          description: `专家角色「${savedName}」已就绪`,
          type: "success",
          actionProps: {
            children: "去查看",
            onClick: () =>
              onSaved?.({ kind: "roles", id: savedId, name: savedName }),
          },
        })
      } else {
        const res = await templatesApi.saveBlueprintFromGroup({
          groupId: target.groupId,
          dryRun: false,
          acknowledgeWarnings,
          includeKnowledge: includeGroupKnowledge,
          overrides: {
            name: name.trim(),
            category,
            description: description.trim(),
            orchestration: { guidelines },
          },
        })
        const savedId = res.blueprint?.id || ""
        const savedName = res.blueprint?.name || name.trim()
        onOpenChange(false)
        toast.add({
          title: "已保存到「我的自定义」",
          description: `专家团队「${savedName}」已就绪`,
          type: "success",
          actionProps: {
            children: "去查看",
            onClick: () =>
              onSaved?.({ kind: "blueprints", id: savedId, name: savedName }),
          },
        })
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "保存失败，请稍后重试")
    } finally {
      setSubmitting(false)
      setConfirmIgnoreOpen(false)
    }
  }

  const hasBlock = hasBlockingSanitizationFindings(findings)
  const hasFindings = findings.length > 0

  const handlePrimaryClick = () => {
    if (!name.trim() || hasBlock || submitting || loadingScan) return
    if (hasFindings) {
      setConfirmIgnoreOpen(true)
      return
    }
    void performSave(false)
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && submitting) return
          onOpenChange(nextOpen)
        }}
      >
        <DialogContent
          showCloseButton={!submitting}
          className="tonal-form bg-background flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
        >
          <DialogHeader className="shrink-0 border-b border-border/60 px-5 pt-4 pb-3">
            <div className="flex items-center gap-2.5 pr-8">
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <BookmarkPlusIcon className="size-4" />
              </span>
              <DialogTitle className="text-base font-semibold">
                {target?.kind === "blueprint" ? "存为专家团队" : "存为专家角色"}
              </DialogTitle>
            </div>
          </DialogHeader>

          <ScrollArea className="min-h-0 flex-1">
            {loadingScan ? (
              <div className="flex flex-col gap-3 p-5">
                <Skeleton className="h-9 w-full rounded-lg" />
                <Skeleton className="h-20 w-full rounded-lg" />
                <Skeleton className="h-16 w-full rounded-xl" />
              </div>
            ) : scanError ? (
              <div className="flex flex-col items-center gap-3 p-6 text-center text-xs text-destructive-foreground">
                <span>{scanError}</span>
                <Button size="xs" variant="secondary" onClick={() => setScanNonce((n) => n + 1)}>
                  重新扫描
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-4 p-5">
                <div className="flex items-center gap-2 rounded-lg bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
                  <ShieldCheckIcon className="size-4 shrink-0 text-primary" />
                  <span>保存时会自动移除记忆、聊天记录、密钥与本地目录</span>
                </div>

                {hasFindings ? (
                  <div
                    className={cn(
                      "flex flex-col gap-2.5 rounded-xl p-3.5 text-xs",
                      hasBlock
                        ? "border-destructive/35 bg-destructive-soft/65 text-destructive-foreground"
                        : "border-warning-border bg-warning-soft text-warning-foreground"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-medium">
                        <AlertTriangleIcon className="size-4 shrink-0" />
                        <span>
                          {hasBlock
                            ? `检测到 ${findings.length} 项高风险敏感信息，请先清理后再保存`
                            : `检测到 ${findings.length} 处可能的路径或隐私内容`}
                        </span>
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        disabled={redacting}
                        className="border-warning-border bg-card text-foreground"
                        onClick={() => void handleAutoRedact()}
                      >
                        {redacting ? <Spinner /> : <SparklesIcon data-icon="inline-start" />}
                        一键清理
                      </Button>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      {findings.slice(0, 6).map((item, idx) => (
                        <div
                          key={`${item.field}-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-card/85 px-2.5 py-1.5 text-foreground"
                        >
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                              {formatSanitizationFieldLabel(item.field)}
                            </Badge>
                            <code className="max-w-[260px] truncate rounded bg-warning-soft px-1.5 py-0.5 font-mono text-[11px] text-warning-foreground">
                              {item.matchPreview || item.snippet}
                            </code>
                          </div>
                          <span className="text-[11px] text-muted-foreground">
                            {item.suggestion}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-success-soft px-3.5 py-2.5 text-xs text-success-foreground">
                    <div className="flex items-center gap-2">
                      <CheckCircle2Icon className="size-4 shrink-0" />
                      <span>
                        {redactedNoticeCount !== null
                          ? `已清理 ${redactedNoticeCount} 处敏感信息`
                          : "未发现本机路径或隐私信息"}
                      </span>
                    </div>
                    {undoSnapshot && (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        className="h-6 px-2 text-xs text-foreground"
                        onClick={handleUndoRedact}
                      >
                        <Undo2Icon data-icon="inline-start" />
                        撤销清理
                      </Button>
                    )}
                  </div>
                )}

                <FieldGroup className="tonal-surface rounded-xl p-4 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                  <Field className="sm:col-span-2">
                    <FieldLabel htmlFor="save-tpl-name">名称</FieldLabel>
                    <Input
                      id="save-tpl-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="输入便于识别的名称"
                    />
                  </Field>

                  <Field>
                    <FieldLabel>分类</FieldLabel>
                    <Select
                      value={category}
                      items={TEMPLATE_EDIT_CATEGORY_ITEMS}
                      onValueChange={(value) => {
                        if (value) setCategory(value as TemplateCategory)
                      }}
                    >
                      <SelectTrigger className="w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TEMPLATE_EDIT_CATEGORY_OPTIONS.map((opt) => (
                          <SelectItem key={opt.id} value={opt.id}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </FieldGroup>

                <Field>
                  <FieldLabel htmlFor="save-tpl-desc">描述</FieldLabel>
                  <Textarea
                    id="save-tpl-desc"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="简述适用场景或协作专长"
                  />
                </Field>

                <Accordion value={advancedTextOpen ? ["details"] : []} onValueChange={(value) => setAdvancedTextOpen(value.length > 0)}>
                  <AccordionItem value="details" className="tonal-surface rounded-xl px-3">
                    <AccordionTrigger>
                      <span>
                        {target?.kind === "role" ? "编辑角色身份与原则正文" : "编辑群协作规约"}
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="mt-2.5 flex flex-col gap-3 pb-3">
                      {target?.kind === "role" ? (
                        <>
                          <Field>
                            <FieldLabel htmlFor="save-tpl-identity" className="text-xs">
                              角色身份
                            </FieldLabel>
                            <Textarea
                              id="save-tpl-identity"
                              rows={4}
                              value={identity}
                              onChange={(e) => setIdentity(e.target.value)}
                              className="text-xs leading-relaxed"
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="save-tpl-soul" className="text-xs">
                              工作原则
                            </FieldLabel>
                            <Textarea
                              id="save-tpl-soul"
                              rows={4}
                              value={soul}
                              onChange={(e) => setSoul(e.target.value)}
                              className="text-xs leading-relaxed"
                            />
                          </Field>
                        </>
                      ) : (
                        <Field>
                          <FieldLabel htmlFor="save-tpl-guidelines" className="text-xs">
                            群协作规约
                          </FieldLabel>
                          <Textarea
                            id="save-tpl-guidelines"
                            rows={4}
                            value={guidelines}
                            onChange={(e) => setGuidelines(e.target.value)}
                            className="text-xs leading-relaxed"
                          />
                        </Field>
                      )}
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>

                {target?.kind === "role" && availableKnowledgeFiles.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-medium text-foreground">
                      可选附带公开参考资料
                    </span>
                    <div className="flex flex-col gap-1.5 rounded-xl bg-card p-2.5">
                      {availableKnowledgeFiles.map((file) => {
                        const checked = selectedKnowledgePaths.includes(file.path)
                        return (
                          <label
                            key={file.path}
                            title={file.reason}
                            className={cn(
                              "flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs",
                              file.selectable
                                ? "cursor-pointer hover:bg-muted/40"
                                : "cursor-not-allowed opacity-55"
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Checkbox
                                checked={checked}
                                disabled={!file.selectable}
                                onCheckedChange={(nextChecked) => {
                                  setSelectedKnowledgePaths((prev) =>
                                    nextChecked
                                      ? [...prev, file.path]
                                      : prev.filter((item) => item !== file.path)
                                  )
                                }}
                              />
                              <span className="truncate font-mono text-[11px] text-foreground">
                                {file.path}
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
                              {formatFileSize(file.sizeBytes)}
                              {!file.selectable && (
                                <Badge variant="outline" className="h-4 px-1 text-[10px]">
                                  {file.reason || "超限"}
                                </Badge>
                              )}
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )}

                {target?.kind === "blueprint" && (
                  <div className="flex items-center justify-between gap-3 rounded-xl bg-card px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground">
                        包含群内公开参考资料
                      </div>
                    </div>
                    <Switch
                      checked={includeGroupKnowledge}
                      onCheckedChange={setIncludeGroupKnowledge}
                    />
                  </div>
                )}

                {submitError && (
                  <div className="rounded-xl bg-destructive-soft px-3 py-2 text-xs text-destructive-foreground">
                    {submitError}
                  </div>
                )}
              </div>
            )}
          </ScrollArea>

          <DialogFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border/60 bg-card px-5 py-3">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!name.trim() || hasBlock || submitting || loadingScan || Boolean(scanError)}
              variant={hasFindings && !hasBlock ? "secondary" : "default"}
              onClick={handlePrimaryClick}
            >
              {submitting ? <Spinner /> : null}
              {hasBlock
                ? "请先清理敏感信息"
                : hasFindings
                  ? "忽略告警并保存"
                  : "保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={confirmIgnoreOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !submitting) setConfirmIgnoreOpen(false)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>仍有未清理的隐私提示</AlertDialogTitle>
            <AlertDialogDescription>
              当前还有 {findings.length} 处可能包含本地路径或隐私片段，建议先点击「一键清理」。确认直接保存到「我的自定义」吗？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>返回修改</AlertDialogCancel>
            <AlertDialogAction
              disabled={submitting}
              onClick={(event) => {
                event.preventDefault()
                void performSave(true)
              }}
            >
              {submitting ? <Spinner /> : null}
              确认保存
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
