import { useI18n } from "@/lib/i18n"
import { sessionsApi } from "@/lib/sessions-api"
import { FirstTurnDraft, type DraftStage } from "@/lib/session-first-turn"
import { appendSessionPendingFiles } from "@/lib/session-attachment-input"
import { resolveDropPayload } from "@/lib/desktop-folder-drop"
import {
  extractClipboardFiles,
  shouldPreventDefaultOnFilePaste,
  PendingAttachmentsStrip,
  type PendingImagePreviewPayload,
} from "@/components/pending-attachments-strip"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip"
import * as React from "react"
import {
  PaperclipIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  CheckIcon,
  FolderGit2Icon,
  FolderIcon,
  FolderOpenIcon,
  MessageSquareIcon,
  ShieldCheckIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react"
import { SessionColdStartGuide } from "@/components/session-cold-start-guide"
import {
  ModelPickerPopover,
  type ModelCatalogProvider,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupTextarea,
} from "@/components/ui/input-group"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { WorkspaceDirectoryPicker } from "@/components/workspace-directory-picker"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { filterProvidersForSessionType } from "@/lib/session-model-selection"
import { cn } from "@/lib/utils"

export interface SessionCreatePermissionOption {
  value: string
  label: string
  desc: string
}

const MAX_RECENT_WORKSPACES = 6

const DEV_SAMPLE_PROMPTS = [
  "梳理当前仓库目录结构与核心入口",
  "检查最近一次测试或构建失败的原因",
  "审阅当前工作区未提交的改动风险",
] as const

const ASSISTANT_SAMPLE_PROMPTS = [
  "帮我拆解今天的工作优先级与阻塞项",
  "解释这段日志报错并给出排查步骤",
  "起草一份简洁的技术方案评审提纲",
] as const

/**
 * 新建会话工作区内嵌草稿页：
 * 沿用居中呼吸感布局与对话页同款输入卡片，避免模态弹窗打断工作流；
 * 支持研发会话 / 日常助手一键切换、目录浏览 Popover、近期项目快捷填充与 Enter 直接启动。
 */
export function SessionCreateDraft({
  catalog,
  catalogLoaded = true,
  onOpenProviders,
  sessionType,
  onSessionTypeChange,
  workspace,
  onWorkspaceChange,
  recentWorkspaces,
  modelSelection,
  onModelSelectionChange,
  permission,
  onPermissionChange,
  permissionOptions,
  prompt,
  onPromptChange,
  onPreviewImage,
  focusToken,
  onCreated,
  onBackMobile,
}: {
  catalog: ModelCatalogProvider[]
  catalogLoaded?: boolean
  onOpenProviders?: () => void
  sessionType: "development" | "assistant"
  onSessionTypeChange: (next: "development" | "assistant") => void
  workspace: string
  onWorkspaceChange: (next: string) => void
  recentWorkspaces: string[]
  modelSelection: ModelPickerValue
  onModelSelectionChange: (next: ModelPickerValue) => void
  permission?: string
  onPermissionChange: (next: string) => void
  permissionOptions: SessionCreatePermissionOption[]
  prompt: string
  onPromptChange: (next: string) => void
  onPreviewImage: (payload: PendingImagePreviewPayload) => void
  focusToken: number
  onCreated: (id: string) => void
  onBackMobile?: () => void
}) {
  const promptRef = React.useRef<HTMLTextAreaElement | null>(null)
  const [permOpen, setPermOpen] = React.useState(false)
  const [workspaceError, setWorkspaceError] = React.useState("")

  // 目录浏览器 Popover 状态：仅在用户打开时懒加载授权根目录与子目录列表
  const [browserOpen, setBrowserOpen] = React.useState(false)
  const [authorizing, setAuthorizing] = React.useState(false)

  React.useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      promptRef.current?.focus()
    })
    return () => window.cancelAnimationFrame(id)
  }, [focusToken])

  React.useEffect(() => {
    if (sessionType === "assistant" || workspace.trim()) {
      setWorkspaceError("")
    }
  }, [sessionType, workspace])

  const currentPermLabel =
    permissionOptions.find((o) => o.value === permission)?.label ||
    permission ||
    "权限"

  const quickWorkspaces = React.useMemo(
    () => recentWorkspaces.slice(0, MAX_RECENT_WORKSPACES),
    [recentWorkspaces]
  )
  const hasAnyEnabledProvider = React.useMemo(
    () => catalog.some((p) => p.enabled),
    [catalog]
  )
  const hasEnabledProviderForType = React.useMemo(
    () => filterProvidersForSessionType(catalog, sessionType).length > 0,
    [catalog, sessionType]
  )
  const samplePrompts =
    sessionType === "development"
      ? DEV_SAMPLE_PROMPTS
      : ASSISTANT_SAMPLE_PROMPTS

  const { t } = useI18n()
  const [files, setFiles] = React.useState<File[]>([])
  const [progress, setProgress] = React.useState("")
  const creating = Boolean(progress)
  const [dragging, setDragging] = React.useState(false)
  const picker = React.useRef<HTMLInputElement>(null)
  const draft = React.useRef<FirstTurnDraft | null>(null)
  const reset = React.useCallback(() => {
    draft.current?.abandon(sessionsApi)
    draft.current = null
  }, [])
  // 切换目录/类型时只丢弃远端暂存，保留本地选图。
  React.useEffect(() => reset, [sessionType, workspace, reset])
  const append = (items: FileList | File[]) => {
    if (creating) return
    const result = appendSessionPendingFiles(files, items)
    setWorkspaceError(
      result.oversizedCount
        ? t("部分附件超过 20 MB，已跳过")
        : result.truncatedCount
          ? t("每条消息最多添加 5 个附件")
          : ""
    )
    setFiles(result.nextFiles)
  }
  const handleFormSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (creating || (!prompt.trim() && !files.length)) return
    if (catalogLoaded && !hasAnyEnabledProvider) {
      setWorkspaceError("请先启用至少一个模型源，再启动会话。")
      return
    }
    if (catalogLoaded && !hasEnabledProviderForType) {
      setWorkspaceError("当前会话类型暂无可用模型源，请先在模型配置中启用。")
      return
    }
    if (sessionType === "development" && !workspace.trim()) {
      setWorkspaceError("研发会话需要选择工作区目录，或切换为「日常助手」。")
      return
    }
    setWorkspaceError("")
    const attempt = (draft.current ??= new FirstTurnDraft())
    if (attempt.submitting) return
    let phase: DraftStage = "create"
    try {
      const id = await attempt.submit(
        sessionsApi,
        {
          prompt: prompt.trim(),
          provider: modelSelection.provider || undefined,
          providerConfigId: modelSelection.providerConfigId,
          model: modelSelection.model || undefined,
          reasoningEffort: modelSelection.reasoningEffort || undefined,
          serviceTier: modelSelection.serviceTier || undefined,
          permissionMode: permission,
          workspacePath:
            sessionType === "development" ? workspace.trim() : undefined,
          sessionType,
        },
        files,
        (stage, index) => {
          phase = stage
          setProgress(
            stage === "create"
              ? t("正在创建会话…")
              : stage === "send"
                ? t("正在发送首条消息…")
                : files.length === 1
                  ? t("正在上传附件…")
                  : t("正在上传附件") + " (" + index + "/" + files.length + ")…"
          )
        }
      )
      if (id && draft.current === attempt) onCreated(id)
    } catch (error) {
      if (draft.current !== attempt) return
      const messages = {
        create: t("创建会话失败"),
        upload: t("附件上传失败"),
        send: t("首条消息发送失败"),
      }
      setWorkspaceError(
        /(image|vision|图片).*(unsupported|not support|不支持)|(unsupported|not support|不支持).*(image|vision|图片)/i.test(
          String((error as { code?: string })?.code) + String(error)
        )
          ? t("当前模型不支持图片，请切换模型或移除图片后再试")
          : messages[phase] + t("，草稿已保留，请重试")
      )
    } finally {
      if (draft.current === attempt) setProgress("")
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 md:px-8 md:py-6">
      {onBackMobile && (
        <div className="mb-2 flex items-center gap-2 md:hidden">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="返回会话列表"
            disabled={creating}
            onClick={() => {
              reset()
              setFiles([])
              onBackMobile()
            }}
          >
            <ArrowLeftIcon />
          </Button>
          <span className="text-sm font-semibold">新建会话</span>
        </div>
      )}

      {/* 视觉黄金居中留白：上 2 下 3 比例，与原版内嵌草稿页保持一致的舒展观感 */}
      <div className="min-h-4 flex-[2_1_0]" aria-hidden="true" />

      <form
        onSubmit={handleFormSubmit}
        aria-busy={creating}
        noValidate
        className="mx-auto flex w-full max-w-3xl flex-col gap-3"
      >
        <fieldset disabled={creating} className="contents">
          <h2 className="sr-only">新建会话</h2>

          {catalogLoaded && !hasAnyEnabledProvider && onOpenProviders && (
            <SessionColdStartGuide compact onGoProviders={onOpenProviders} />
          )}

          {/* 顶栏上下文：会话类型切换 + 工作区选择 */}
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              aria-label="会话类型"
              value={[sessionType]}
              onValueChange={(nextValues) => {
                const next = nextValues[0]
                if (next === "development" || next === "assistant") {
                  onSessionTypeChange(next)
                }
              }}
            >
              <ToggleGroupItem value="development" aria-label="研发会话">
                <FolderGit2Icon data-icon="inline-start" />
                研发会话
              </ToggleGroupItem>
              <ToggleGroupItem value="assistant" aria-label="日常助手">
                <MessageSquareIcon data-icon="inline-start" />
                日常助手
              </ToggleGroupItem>
            </ToggleGroup>

            {sessionType === "development" && (
              <div className="min-w-60 flex-1">
                <InputGroup>
                  <InputGroupAddon align="inline-start">
                    <FolderIcon />
                  </InputGroupAddon>
                  <InputGroupInput
                    value={workspace}
                    onChange={(e) => onWorkspaceChange(e.target.value)}
                    placeholder="输入或选择项目工作区目录"
                    aria-label="工作区目录"
                    aria-invalid={Boolean(workspaceError) || undefined}
                    spellCheck={false}
                    autoComplete="off"
                    className="font-mono text-xs"
                  />
                  <InputGroupAddon align="inline-end" className="gap-1">
                    {workspace.trim() && (
                      <InputGroupButton
                        size="icon-xs"
                        aria-label="清空工作区路径"
                        onClick={() => onWorkspaceChange("")}
                      >
                        <XIcon />
                      </InputGroupButton>
                    )}
                    <Popover
                      open={browserOpen}
                      onOpenChange={(open) => {
                        if (!authorizing) setBrowserOpen(open)
                      }}
                    >
                      <PopoverTrigger
                        render={
                          <InputGroupButton
                            size="xs"
                            variant="ghost"
                            aria-label="浏览目录"
                            disabled={authorizing}
                          />
                        }
                      >
                        <FolderOpenIcon data-icon="inline-start" />
                        浏览
                      </PopoverTrigger>
                      <PopoverContent
                        aria-label="浏览目录"
                        align="end"
                        className="flex w-[min(28rem,calc(100vw-2rem))] flex-col gap-2.5 p-3"
                      >
                        {browserOpen && (
                          <WorkspaceDirectoryPicker
                            initialPath={workspace}
                            onAuthorizingChange={setAuthorizing}
                            onSelect={(path) => {
                              onWorkspaceChange(path)
                              setBrowserOpen(false)
                              promptRef.current?.focus()
                            }}
                          />
                        )}
                      </PopoverContent>
                    </Popover>
                  </InputGroupAddon>
                </InputGroup>
              </div>
            )}
          </div>

          {/* 主输入卡片：与会话页底部输入框一脉相承 */}
          <PendingAttachmentsStrip
            files={files}
            onPreviewImage={onPreviewImage}
            onRemove={(index) => {
              if (creating) return
              if (files.length === 1) reset()
              setFiles(files.filter((_, i) => i !== index))
              setWorkspaceError("")
            }}
          />
          <input
            hidden
            multiple
            type="file"
            ref={picker}
            disabled={creating}
            onChange={(e) => {
              if (e.target.files) append(e.target.files)
              e.target.value = ""
            }}
          />
          <InputGroup
            className={cn(
              "h-auto flex-col items-stretch rounded-2xl bg-card shadow-xs",
              dragging &&
                "border-primary/60 bg-primary/[0.03] ring-2 ring-primary/20"
            )}
            onDragOver={(e) => {
              e.preventDefault()
              if (!creating) setDragging(true)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                setDragging(false)
            }}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              append(resolveDropPayload(e.dataTransfer).attachmentFiles)
            }}
          >
            <InputGroupTextarea
              ref={promptRef}
              onPaste={(e) => {
                const items = extractClipboardFiles(e.clipboardData)
                if (!items.length) return
                if (shouldPreventDefaultOnFilePaste(e.clipboardData, items))
                  e.preventDefault()
                append(items)
              }}
              rows={4}
              value={prompt}
              onChange={(e) => onPromptChange(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault()
                  handleFormSubmit()
                }
              }}
              placeholder={
                sessionType === "development"
                  ? t("描述任务或粘贴图片，Enter 启动会话…")
                  : t("输入问题或粘贴附件，Enter 开始对话…")
              }
              disabled={creating}
              className="max-h-64 min-h-28 resize-none px-4 pt-3.5 pb-1 text-sm"
            />
            <InputGroupAddon
              align="block-end"
              className="justify-between px-3 pb-2.5"
            >
              <div className="flex flex-wrap items-center gap-1">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        disabled={creating}
                        onClick={() => picker.current?.click()}
                        aria-label={t("添加附件")}
                      />
                    }
                  >
                    <PaperclipIcon />
                  </TooltipTrigger>
                  <TooltipContent>{t("添加图片或文件（最多 5 个）")}</TooltipContent>
                </Tooltip>
                <ModelPickerPopover
                  catalog={catalog}
                  sessionType={sessionType}
                  disabled={creating}
                  value={modelSelection}
                  onChange={onModelSelectionChange}
                />

                {permissionOptions.length > 0 && (
                  <Popover open={permOpen} onOpenChange={setPermOpen}>
                    <PopoverTrigger
                      render={
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={creating}
                          className="text-muted-foreground hover:text-foreground"
                        />
                      }
                    >
                      <ShieldCheckIcon data-icon="inline-start" />
                      <span>{currentPermLabel}</span>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-60 p-1.5">
                      <div className="flex flex-col gap-0.5">
                        {permissionOptions.map((opt) => {
                          const selected = permission === opt.value
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => {
                                onPermissionChange(opt.value)
                                setPermOpen(false)
                              }}
                              className={cn(
                                "flex flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors",
                                selected ? "bg-accent" : "hover:bg-accent/60"
                              )}
                            >
                              <div className="flex items-center justify-between text-xs font-medium">
                                <span>{opt.label}</span>
                                {selected && <CheckIcon className="size-3.5" />}
                              </div>
                              <span className="text-[11px] text-muted-foreground">
                                {opt.desc}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </PopoverContent>
                  </Popover>
                )}
              </div>

              {progress && (
                <span
                  role="status"
                  className="ml-auto text-xs text-muted-foreground tabular-nums"
                >
                  {progress}
                </span>
              )}
              <Button
                type="submit"
                size="icon-sm"
                disabled={(!prompt.trim() && !files.length) || creating}
                aria-label="启动会话"
              >
                {creating ? <Spinner /> : <ArrowUpIcon />}
              </Button>
            </InputGroupAddon>
          </InputGroup>

          {workspaceError && (
            <p role="alert" className="px-1 text-xs text-destructive">
              {workspaceError}
            </p>
          )}

          {/* 无近期目录时引导一键切「日常助手」，降低首次试聊门槛 */}
          {sessionType === "development" &&
            quickWorkspaces.length === 0 &&
            !workspace.trim() && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
                <span>
                  暂无近期项目目录，可点击上方「浏览」选择目录，或先用日常助手免目录对话。
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={() => {
                    onSessionTypeChange("assistant")
                    promptRef.current?.focus()
                  }}
                >
                  <MessageSquareIcon data-icon="inline-start" />
                  切换为日常助手
                </Button>
              </div>
            )}

          {/* 近期项目快捷选择（仅研发会话显示，点击即填目录并聚焦输入框） */}
          {sessionType === "development" && quickWorkspaces.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 px-0.5">
              {quickWorkspaces.map((ws) => {
                const name = ws.replace(/\/+$/, "").split("/").pop() || ws
                const active =
                  workspace.trim().replace(/\/+$/, "") ===
                  ws.replace(/\/+$/, "")
                return (
                  <Button
                    key={ws}
                    type="button"
                    size="xs"
                    variant={active ? "secondary" : "ghost"}
                    title={ws}
                    onClick={() => {
                      onWorkspaceChange(ws)
                      promptRef.current?.focus()
                    }}
                    className={cn(!active && "text-muted-foreground")}
                  >
                    <FolderIcon data-icon="inline-start" />
                    <span className="max-w-44 truncate">{name}</span>
                  </Button>
                )
              })}
            </div>
          )}

          {/* 示例指令芯片：点击即填充并聚焦，降低空白输入冷启动门槛 */}
          {!prompt.trim() && !files.length && (
            <div className="flex flex-wrap items-center gap-1.5 px-0.5 pt-0.5">
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <SparklesIcon className="size-3" />
                试试：
              </span>
              {samplePrompts.map((sample) => (
                <Button
                  key={sample}
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    onPromptChange(sample)
                    promptRef.current?.focus()
                  }}
                  className="rounded-full font-normal text-muted-foreground hover:text-foreground"
                >
                  {sample}
                </Button>
              ))}
            </div>
          )}
        </fieldset>
      </form>

      <div className="min-h-6 flex-[3_1_0]" aria-hidden="true" />
    </div>
  )
}
