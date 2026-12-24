import * as React from "react"
import {
  CheckIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileCode2Icon,
  HardDriveIcon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { toast } from "@/components/ui/toast"
import {
  platformApi,
  type CodexImportCandidate,
  type ProviderConfigItem,
} from "@/lib/platform-api"
import { cn } from "@/lib/utils"

export type ProviderAddType =
  | "codex"
  | "claude-code"
  | "antigravity"
  | "deveco-code"
  | "pi-agent"
  | "deepseek-harness"
  | "openai-compatible"
  | "codex-import"

export interface ProviderAddOption {
  type: ProviderAddType
  title: string
  desc: string
  category: "agent" | "custom"
  badge: string
  brandProvider?: string
  singleton?: boolean
  configuredHint?: string
}

export const PROVIDER_ADD_OPTIONS: ProviderAddOption[] = [
  {
    type: "codex",
    title: "Codex 官方",
    desc: "使用本机 Codex CLI 与 ChatGPT 账号",
    category: "agent",
    badge: "CLI",
    brandProvider: "codex",
    singleton: true,
  },
  {
    type: "claude-code",
    title: "Claude Code",
    desc: "使用 Claude Code 执行研发与分析任务",
    category: "agent",
    badge: "CLI",
    brandProvider: "claude-code",
  },
  {
    type: "antigravity",
    title: "Antigravity CLI",
    desc: "使用本机 Antigravity CLI 与 Google 账号",
    category: "agent",
    badge: "CLI",
    brandProvider: "antigravity",
    singleton: true,
    configuredHint: "已添加，多账号请在现有卡片内切换",
  },
  {
    type: "deveco-code",
    title: "DevEco Code",
    desc: "使用本机 DevEco Code 运行研发任务",
    category: "agent",
    badge: "CLI",
    brandProvider: "deveco-code",
    singleton: true,
    configuredHint: "已添加，多账号请在现有卡片内切换",
  },
  {
    type: "pi-agent",
    title: "PI Agent",
    desc: "连接 PI Agent 多模型与多协议运行时",
    category: "agent",
    badge: "多协议",
    brandProvider: "pi-agent",
  },
  {
    type: "deepseek-harness",
    title: "DeepSeek Harness",
    desc: "连接 DeepSeek Harness 研发运行时",
    category: "agent",
    badge: "Harness",
    brandProvider: "deepseek-harness",
  },
  {
    type: "openai-compatible",
    title: "OpenAI Compatible",
    desc: "连接兼容 OpenAI 协议的自定义模型服务",
    category: "custom",
    badge: "API",
    brandProvider: "openai",
  },
  {
    type: "codex-import",
    title: "从 Codex 导入",
    desc: "读取主机已有或粘贴的 Codex TOML 配置",
    category: "custom",
    badge: "导入",
  },
]

const AGENT_RUNTIME_OPTIONS = PROVIDER_ADD_OPTIONS.filter((opt) => opt.category === "agent")
const CUSTOM_IMPORT_OPTIONS = PROVIDER_ADD_OPTIONS.filter((opt) => opt.category === "custom")

function AgentOptionCard({
  option,
  loading,
  disabled,
  configured,
  onSelect,
}: {
  option: ProviderAddOption
  loading: boolean
  disabled: boolean
  configured: boolean
  onSelect: () => void
}) {
  const singletonLocked = configured && Boolean(option.configuredHint)
  return (
    <button
      type="button"
      disabled={disabled}
      title={singletonLocked ? option.configuredHint : undefined}
      onClick={onSelect}
      className={cn(
        "group flex items-start gap-3 rounded-xl border border-border/70 bg-card p-3 text-left transition-colors outline-none",
        "hover:border-border hover:bg-accent/55 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        "disabled:pointer-events-none disabled:opacity-60"
      )}
    >
      <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted/45">
        {loading ? (
          <Spinner />
        ) : option.type === "codex-import" ? (
          <DownloadIcon className="size-4 text-muted-foreground" />
        ) : option.brandProvider ? (
          <ModelBrandIcon provider={option.brandProvider} providerLabel={option.title} size={18} />
        ) : (
          <SparklesIcon className="size-4 text-muted-foreground" />
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-xs font-semibold text-foreground">{option.title}</span>
          <Badge variant={configured ? "default" : "secondary"} className="h-4 px-1.5 text-[10px]">
            {configured ? "已添加" : option.badge}
          </Badge>
        </div>
        <span className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
          {singletonLocked ? option.configuredHint : option.desc}
        </span>
      </div>

      {!singletonLocked && (
        <ChevronRightIcon className="mt-1 size-4 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
      )}
    </button>
  )
}

/** 添加 Agent 弹窗：按编码 Agent 运行时与自定义接入/导入清晰分组。 */
export function AddProviderDialog({
  open,
  onOpenChange,
  onSelectType,
  busyType,
  existingTypes,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelectType: (type: ProviderAddType) => void
  busyType: ProviderAddType | ""
  existingTypes?: Set<string>
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !busyType && onOpenChange(next)}>
      <DialogContent showCloseButton={!busyType} className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>添加 Agent</DialogTitle>
          <DialogDescription>
            选择要接入的编码 Agent、自定义模型接口，或从本机导入配置。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-1">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">编码 Agent 运行时</span>
              <span className="text-[11px] text-muted-foreground">
                {AGENT_RUNTIME_OPTIONS.length} 种运行时
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {AGENT_RUNTIME_OPTIONS.map((opt) => {
                const configured = Boolean(opt.singleton && existingTypes?.has(opt.type))
                return (
                  <AgentOptionCard
                    key={opt.type}
                    option={opt}
                    loading={busyType === opt.type}
                    disabled={Boolean(busyType) || (configured && Boolean(opt.configuredHint))}
                    configured={configured}
                    onSelect={() => onSelectType(opt.type)}
                  />
                )
              })}
            </div>
          </div>

          <Separator />

          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">自定义接口与配置导入</span>
            <div className="grid gap-2 sm:grid-cols-2">
              {CUSTOM_IMPORT_OPTIONS.map((opt) => (
                <AgentOptionCard
                  key={opt.type}
                  option={opt}
                  loading={busyType === opt.type}
                  disabled={Boolean(busyType)}
                  configured={false}
                  onSelect={() => onSelectType(opt.type)}
                />
              ))}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={Boolean(busyType)}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** 从 Codex 导入配置弹窗（遵循 shadcn FieldGroup + ToggleGroup + Badge + Alert 组合规范）。 */
export function CodexImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported: (provider: ProviderConfigItem) => void
}) {
  const [source, setSource] = React.useState<"host" | "paste">("host")
  const [toml, setToml] = React.useState("")
  const [candidates, setCandidates] = React.useState<CodexImportCandidate[]>([])
  const [selectedKey, setSelectedKey] = React.useState("")
  const [loading, setLoading] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [message, setMessage] = React.useState("")

  const runPreview = React.useCallback(
    async (src: "host" | "paste", text: string) => {
      setLoading(true)
      setMessage("")
      setCandidates([])
      setSelectedKey("")
      try {
        const resp = await platformApi.previewCodexImport(src === "paste" ? { toml: text } : {})
        const list = Array.isArray(resp.candidates) ? resp.candidates : []
        setCandidates(list)
        const firstValid = list.find((c) => !c.reason) ?? list[0]
        setSelectedKey(firstValid?.key || "")
        if (list.length === 0) {
          setMessage("未发现可导入的自定义配置")
        }
      } catch (err) {
        setMessage(err instanceof Error ? err.message : "预览配置失败")
      } finally {
        setLoading(false)
      }
    },
    []
  )

  React.useEffect(() => {
    if (!open) return
    setSource("host")
    setToml("")
    void runPreview("host", "")
  }, [open, runPreview])

  const selected = candidates.find((c) => c.key === selectedKey) ?? null

  async function handleConfirm() {
    if (!selected || selected.reason || saving) return
    setSaving(true)
    try {
      const payload =
        source === "paste"
          ? { toml, key: selected.key, revision: selected.revision }
          : { key: selected.key, revision: selected.revision }
      const resp = await platformApi.confirmCodexImport(payload)
      toast.add({ title: `已导入 Agent「${resp.config.displayName}」`, type: "success" })
      onOpenChange(false)
      onImported(resp.config)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "导入失败，请重试")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !saving && onOpenChange(v)}>
      <DialogContent showCloseButton={!saving} className="max-h-[88vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>从 Codex 导入</DialogTitle>
          <DialogDescription>读取主机 Codex 配置或粘贴 TOML 片段，预览后一键导入。</DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4 py-1">
          <Field>
            <FieldLabel>配置来源</FieldLabel>
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              value={[source]}
              onValueChange={(nextValues) => {
                const next = nextValues[0]
                if (next === "host") {
                  setSource("host")
                  void runPreview("host", "")
                } else if (next === "paste") {
                  setSource("paste")
                  setCandidates([])
                  setSelectedKey("")
                  setMessage("")
                }
              }}
            >
              <ToggleGroupItem value="host">
                <HardDriveIcon data-icon="inline-start" />
                Gateway 主机
              </ToggleGroupItem>
              <ToggleGroupItem value="paste">
                <FileCode2Icon data-icon="inline-start" />
                粘贴 TOML 片段
              </ToggleGroupItem>
            </ToggleGroup>
          </Field>

          {source === "paste" && (
            <Field>
              <FieldLabel htmlFor="codex-import-toml">TOML 片段</FieldLabel>
              <Textarea
                id="codex-import-toml"
                rows={5}
                value={toml}
                onChange={(e) => setToml(e.target.value)}
                placeholder="粘贴已移除密钥的 Codex config.toml 片段"
                className="font-mono text-xs"
              />
              <FieldDescription>支持包含自定义 model_providers 配置段的 TOML 内容。</FieldDescription>
            </Field>
          )}

          <div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={loading || saving || (source === "paste" && !toml.trim())}
              onClick={() => void runPreview(source, toml)}
            >
              {loading ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
              预览配置
            </Button>
          </div>

          {candidates.length > 0 && (
            <Field>
              <FieldLabel>可导入项</FieldLabel>
              <ScrollArea className="max-h-52">
                <div className="flex flex-col gap-1.5 pr-2">
                  {candidates.map((row) => {
                    const active = row.key === selectedKey
                    return (
                      <button
                        key={row.key}
                        type="button"
                        onClick={() => setSelectedKey(row.key)}
                        className={cn(
                          "flex flex-col gap-1 rounded-lg border px-3 py-2 text-left text-xs transition-colors outline-none",
                          "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                          active
                            ? "border-border bg-accent text-accent-foreground"
                            : "border-border/60 bg-card hover:bg-accent/55"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5 font-medium">
                            <span className="truncate">{row.displayName}</span>
                            {row.active && (
                              <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                                当前
                              </Badge>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {row.reason ? (
                              <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                                {row.reason}
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                                {row.hasKey ? "含密钥" : "待填密钥"}
                              </Badge>
                            )}
                            {active && <CheckIcon className="size-3.5 shrink-0" />}
                          </div>
                        </div>
                        <span className="truncate text-[11px] text-muted-foreground">
                          {[
                            row.baseUrl,
                            row.model,
                            row.target && row.target !== row.key ? `另存为 ${row.target}` : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </ScrollArea>
            </Field>
          )}

          {message && (
            <Alert>
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            type="button"
            disabled={saving || !selected || Boolean(selected.reason)}
            onClick={handleConfirm}
          >
            {saving && <Spinner data-icon="inline-start" />}
            确认导入
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
