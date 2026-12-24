import { OpenVikingModelConfigSection } from "@/components/openviking-model-config-section"
import { MetaText, StatusDot } from "@/components/ui/tag-meta"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { ItemSeparator } from "@/components/ui/item"
import { OpenVikingInstallGuideDrawer } from "@/components/openviking-install-guide-drawer"
import { MemorySyncDialog } from "@/components/memory-governance/memory-sync-dialog"
import { memoryV2Api, notifyMemoryBadgeSync } from "@/lib/memory-api"
import * as React from "react"
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  DatabaseIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  PlugZapIcon,
  RotateCcwIcon,
  SaveIcon,
  XCircleIcon,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"
import {
  platformApi,
  type OpenVikingComponentSnapshot,
  type OpenVikingConnectionTestResult,
} from "@/lib/platform-api"

const DEFAULT_TIMEOUT_MS = 1500
const DEFAULT_FAILURE_THRESHOLD = 3
const DEFAULT_COOLDOWN_SECONDS = 30

function safeHttpUrl(raw?: string | null): string | null {
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

function validateUrlDraft(raw: string, enabled: boolean): string | null {
  const trimmed = raw.trim()
  if (!trimmed) {
    return enabled ? "启用 OpenViking 时必须填写服务地址。" : null
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "服务地址仅支持 http:// 或 https:// 协议。"
    }
    if (parsed.username || parsed.password) {
      return "请勿在地址中嵌入账号密码，请使用下方「访问密钥」字段。"
    }
    if (parsed.search || parsed.hash) {
      return "服务地址不能包含查询参数或锚点。"
    }
    return null
  } catch {
    return "服务地址格式不正确，例如 http://127.0.0.1:1933。"
  }
}

function sourceLabel(source: OpenVikingComponentSnapshot["config"]["source"]): string {
  if (source === "ui") return "界面托管"
  if (source === "env") return "环境变量"
  return "默认未配置"
}

export function SystemComponentsPanel({
  refreshSignal,
  embedded = false,
}: {
  refreshSignal?: number
  /** 嵌入「扩展与组件」分段视图时隐藏独立大标题 */
  embedded?: boolean
}) {
  const [snapshot, setSnapshot] = React.useState<OpenVikingComponentSnapshot | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [switchAction, setSwitchAction] = React.useState<"enable" | "disable" | null>(null)
  const [sessionWarning, setSessionWarning] = React.useState(false)
  React.useEffect(() => {
    if (!snapshot?.config.enabled) return
    const controller = new AbortController()
    void memoryV2Api.getStatus(controller.signal).then(status => {
      if (!controller.signal.aborted) setSessionWarning(Boolean(status.ovSessionSync?.lastCommitError))
    }).catch(() => {})
    return () => controller.abort()
  }, [snapshot])
  const [saving, setSaving] = React.useState(false)
  const [testing, setTesting] = React.useState(false)

  // 表单草稿态
  const [enabled, setEnabled] = React.useState(false)
  const [baseUrl, setBaseUrl] = React.useState("")
  const [apiKeyDraft, setApiKeyDraft] = React.useState("")
  const [clearApiKey, setClearApiKey] = React.useState(false)
  const [showApiKey, setShowApiKey] = React.useState(false)
  const [requestTimeoutMs, setRequestTimeoutMs] = React.useState(String(DEFAULT_TIMEOUT_MS))
  const [failureThreshold, setFailureThreshold] = React.useState(
    String(DEFAULT_FAILURE_THRESHOLD)
  )
  const [cooldownSeconds, setCooldownSeconds] = React.useState(String(DEFAULT_COOLDOWN_SECONDS))

  const [urlTouched, setUrlTouched] = React.useState(false)
  const [testResult, setTestResult] = React.useState<OpenVikingConnectionTestResult | null>(null)

  // 测连未保存时，后台刷新不能清掉仅在浏览器内持有的访问密钥。
  const installPending = React.useRef(false)
  const syncFromSnapshot = React.useCallback((next: OpenVikingComponentSnapshot) => {
    installPending.current = false
    setSnapshot(next)
    setEnabled(next.config.enabled)
    setBaseUrl(next.config.baseUrl || "")
    setApiKeyDraft("")
    setClearApiKey(false)
    setRequestTimeoutMs(String(next.config.requestTimeoutMs || DEFAULT_TIMEOUT_MS))
    setFailureThreshold(String(next.config.circuitFailureThreshold || DEFAULT_FAILURE_THRESHOLD))
    setCooldownSeconds(
      String(Math.max(1, Math.round((next.config.circuitCooldownMs || 30_000) / 1000)))
    )
    setUrlTouched(false)
  }, [])

  const loadSnapshot = React.useCallback(async () => {
    if (installPending.current) return
    setLoading(true)
    try {
      const resp = await platformApi.getSystemComponents(true)
      if (!installPending.current && resp?.components?.openViking) {
        syncFromSnapshot(resp.components.openViking)
      }
    } catch (err) {
      toast.add({
        title: "加载系统组件配置失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setLoading(false)
    }
  }, [syncFromSnapshot])

  React.useEffect(() => {
    void loadSnapshot()
  }, [loadSnapshot, refreshSignal])

  const urlError = urlTouched ? validateUrlDraft(baseUrl, enabled) : null

  async function handleTestConnection(install?: { url: string; key: string }) {
    // 回填与测连发生在同一事件，直接传新值，避免读取上次渲染的草稿。
    const target = install?.url ?? baseUrl.trim()
    const hint = install ? `暂未连接到 ${new URL(target).host}，请确认终端中服务已启动完成` : ""
    if (testing) return
    setUrlTouched(true)
    const errText = validateUrlDraft(target, true)
    if (errText) {
      setTestResult({
        ok: false,
        healthy: false,
        latencyMs: 0,
        code: "invalid_url",
        message: errText,
      })
      return
    }

    setTesting(true)
    setTestResult(null)
    try {
      const timeoutNum = Number(requestTimeoutMs)
      const res = await platformApi.testOpenVikingComponent({
        baseUrl: target,
        ...(install ? { apiKey: install.key } : clearApiKey
          ? { clearApiKey: true }
          : apiKeyDraft.trim()
            ? { apiKey: apiKeyDraft.trim() }
            : {}),
        ...(Number.isFinite(timeoutNum) && timeoutNum > 0
          ? { requestTimeoutMs: Math.round(timeoutNum) }
          : {}),
      })
      setTestResult(hint && !res.ok ? { ...res, message: hint } : res)
      if (res.ok) {
        // 若测试的是当前已启用配置，顺带刷新最新运行态徽标
        const refreshed = await platformApi.getSystemComponents(false).catch(() => null)
        if (refreshed?.components?.openViking) {
          setSnapshot(refreshed.components.openViking)
        }
      }
    } catch (err) {
      setTestResult({
        ok: false,
        healthy: false,
        latencyMs: 0,
        code: "unknown",
        message: hint || (err instanceof Error ? err.message : "连接测试失败"),
      })
    } finally {
      setTesting(false)
    }
  }

  async function handleSave(confirmed = false): Promise<boolean> {
    if (saving || !snapshot || (confirmed && (switchAction === "enable") !== enabled)) return false
    setUrlTouched(true)
    const errText = validateUrlDraft(baseUrl, enabled)
    if (errText) {
      toast.add({ title: "无法保存配置", description: errText, type: "error" })
      return false
    }
    if (!confirmed && snapshot.config.enabled !== enabled) {
      setSwitchAction(enabled ? "enable" : "disable")
      return false
    }

    const timeoutNum = Number(requestTimeoutMs)
    const thresholdNum = Number(failureThreshold)
    const cooldownSecNum = Number(cooldownSeconds)

    setSaving(true)
    try {
      const resp = await platformApi.updateOpenVikingComponent({
        enabled,
        baseUrl: baseUrl.trim(),
        ...(clearApiKey
          ? { clearApiKey: true }
          : apiKeyDraft.trim()
            ? { apiKey: apiKeyDraft.trim() }
            : {}),
        ...(Number.isFinite(timeoutNum) ? { requestTimeoutMs: Math.round(timeoutNum) } : {}),
        ...(Number.isFinite(thresholdNum)
          ? { circuitFailureThreshold: Math.round(thresholdNum) }
          : {}),
        ...(Number.isFinite(cooldownSecNum)
          ? { circuitCooldownMs: Math.round(cooldownSecNum * 1000) }
          : {}),
      })
      if (!resp?.ok || !resp.component || resp.component.config.enabled !== enabled) throw new Error("未能确认保存结果，请刷新后重试。")
      notifyMemoryBadgeSync(enabled ? 0 : undefined)
      syncFromSnapshot(resp.component)
      setTestResult(null)
      const runtime = resp.component.runtime
      if (!resp.component.config.enabled) {
        toast.add({
          title: "OpenViking 已关闭",
          description: "已切回本地记忆，置顶规则继续生效。",
          type: "success",
        })
      } else if (runtime.status === "healthy") {
        toast.add({
          title: "配置已保存",
          description: runtime.version
            ? `已连接 OpenViking v${runtime.version}`
            : "OpenViking 连接正常",
          type: "success",
        })
      } else {
        toast.add({
          title: "配置已保存，OpenViking 暂不可用",
          description: "请检查服务地址和访问密钥。",
          type: "warning",
        })
      }
      return true
    } catch (err) {
      toast.add({
        title: "保存失败",
        description: err instanceof Error ? err.message : "请检查输入后重试",
        type: "error",
      })
      return false
    } finally {
      setSaving(false)
    }
  }

  function handleResetAdvancedDefaults() {
    setRequestTimeoutMs(String(DEFAULT_TIMEOUT_MS))
    setFailureThreshold(String(DEFAULT_FAILURE_THRESHOLD))
    setCooldownSeconds(String(DEFAULT_COOLDOWN_SECONDS))
  }

  const runtime = snapshot?.runtime
  const config = snapshot?.config
  const studioHref = safeHttpUrl(runtime?.studioUrl)

  return (
    <div className={embedded ? "flex flex-col gap-6" : "mx-auto flex max-w-4xl flex-col gap-6 pb-8"}>
      {!embedded && (
        <h2 className="text-lg font-semibold">系统组件</h2>
      )}

      {loading ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      ) : (
        <section>
          <h3 className="mb-2 px-1 text-xs font-medium text-muted-foreground">OpenViking 记忆引擎</h3>
        <fieldset disabled={saving || testing || config?.source === "env"} className="tonal-form min-w-0 flex flex-col gap-5 rounded-xl tonal-surface p-5">
          {/* 卡片头部：组件身份、运行态徽标、Studio 外链与启用开关 */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <DatabaseIcon className="size-4.5" />
              </div>
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">

                  {runtime?.status === "healthy" ? (
                    <>
                      <StatusDot tone="success">已连接</StatusDot>
                      {runtime.version && <MetaText className="font-mono">v{runtime.version}</MetaText>}
                    </>
                  ) : runtime?.status === "degraded" ? (
                    <StatusDot tone="warning">暂不可用</StatusDot>
                  ) : (
                    <StatusDot tone="muted">未启用</StatusDot>
                  )}
                  {config && (
                    <span className="text-[11px] text-muted-foreground">
                      来源：{sourceLabel(config.source)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {config?.source === "env" ? (
                <span>环境变量已接管，仅可查看</span>
              ) : config && (
                <OpenVikingInstallGuideDrawer
                  current={baseUrl}
                  hasKey={Boolean(apiKeyDraft || config.hasApiKey)}
                  apply={(url, key) => {
                    installPending.current = true
                    setBaseUrl(url)
                    setApiKeyDraft(key)
                    setShowApiKey(false)
                    setClearApiKey(false)
                    setEnabled(true)
                    void handleTestConnection({ url, key })
                  }}
                />
              )}
              {studioHref && (
                <Button
                  size="xs"
                  variant="secondary"
                  render={<a href={studioHref} target="_blank" rel="noopener noreferrer" />}
                  nativeButton={false}
                >
                  打开 Studio
                  <ExternalLinkIcon data-icon="inline-end" />
                </Button>
              )}
              <Label className="cursor-pointer gap-2 text-xs font-normal text-muted-foreground">
                <span>{enabled ? "已开启" : "已关闭"}</span>
                <Switch
                  checked={enabled}
                  onCheckedChange={(checked) => {
                    setEnabled(checked)
                    setTestResult(null)
                  }}
                  aria-label="启用 OpenViking 记忆引擎"
                />
              </Label>
            </div>
          </div>

          {/* 熔断降级提示条 */}
          {runtime?.status === "degraded" && (
            <Alert variant="warning">
              <AlertTriangleIcon />
              <AlertTitle>OpenViking 暂不可用</AlertTitle>
              <AlertDescription>
                {"请检查服务地址和访问密钥。"}
                {runtime.circuitOpenUntil
                  ? ` 将在 ${new Date(runtime.circuitOpenUntil).toLocaleTimeString()} 后自动尝试恢复。`
                  : " 可核对服务地址后点击「测试连接」验证恢复。"}
              </AlertDescription>
            </Alert>
          )}

          {config?.enabled && sessionWarning && (
            <Alert variant="warning">
              <AlertTriangleIcon />
              <AlertTitle>最近一次会话未能保存为记忆</AlertTitle>
              <AlertDescription>请检查 OpenViking 连接和模型配置。</AlertDescription>
            </Alert>
          )}
          {/* 基础配置表单 */}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={Boolean(urlError)}>
              <FieldLabel htmlFor="ov-base-url">服务地址</FieldLabel>
              <Input
                id="ov-base-url"
                type="url"
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value)
                  if (!urlTouched) setUrlTouched(true)
                  setTestResult(null)
                }}
                onBlur={() => setUrlTouched(true)}
                placeholder="http://127.0.0.1:1933"
                aria-invalid={Boolean(urlError)}
              />
              {urlError && <FieldError>{urlError}</FieldError>}

            </Field>

            <Field>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor="ov-api-key">访问密钥（可选）</FieldLabel>
                {config?.hasApiKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearApiKey((prev) => !prev)
                      setApiKeyDraft("")
                      setTestResult(null)
                    }}
                    className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  >
                    {clearApiKey ? "撤销清空" : "清空密钥"}
                  </button>
                )}
              </div>
              <div className="relative flex items-center">
                <Input
                  id="ov-api-key"
                  type={showApiKey ? "text" : "password"}
                  autoComplete="new-password"
                  value={apiKeyDraft}
                  disabled={clearApiKey}
                  onChange={(e) => {
                    setApiKeyDraft(e.target.value)
                    setTestResult(null)
                  }}
                  placeholder={
                    clearApiKey
                      ? "保存后将清空现有密钥"
                      : config?.hasApiKey
                        ? `已配置（${config.apiKeyMasked || "****"}），留空保持不变`
                        : "服务端开启鉴权时填写"
                  }
                  className="pr-9"
                />
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="absolute right-1.5 text-muted-foreground"
                  onClick={() => setShowApiKey((v) => !v)}
                  aria-label={showApiKey ? "隐藏访问密钥" : "显示访问密钥"}
                  disabled={clearApiKey}
                >
                  {showApiKey ? <EyeOffIcon /> : <EyeIcon />}
                </Button>
              </div>

            </Field>
          </div>

          {/* 测试连接即时反馈 */}
          {testResult && (
            <Alert
              variant={testResult.ok ? "info" : "destructive"}
              className={cn(
                testResult.ok &&
                  "border-success-border bg-success-soft text-success-foreground *:data-[slot=alert-description]:text-success-foreground/90 *:[svg]:text-success"
              )}
            >
              {testResult.ok ? <CheckCircle2Icon /> : <XCircleIcon />}
              <AlertTitle>{testResult.ok ? "连接测试通过" : "连接测试未通过"}</AlertTitle>
              <AlertDescription>{testResult.message}</AlertDescription>
            </Alert>
          )}

          {/* 高级参数（默认折叠） */}
          <ItemSeparator className="my-0 bg-border/45" />
          <Accordion>
            <AccordionItem value="advanced">
              <AccordionTrigger>高级参数（连接与重试）</AccordionTrigger>
              <AccordionContent>

                <div className="flex flex-col gap-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field>
                      <FieldLabel htmlFor="ov-timeout-ms" className="text-xs">
                        请求超时 (ms)
                      </FieldLabel>
                      <Input
                        id="ov-timeout-ms"
                        type="number"
                        min={200}
                        max={3000}
                        step={100}
                        value={requestTimeoutMs}
                        onChange={(e) => setRequestTimeoutMs(e.target.value)}
                      />
                      <FieldDescription className="text-[11px]">
                        范围 200 ~ 3000，默认 1500
                      </FieldDescription>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="ov-failure-threshold" className="text-xs">
                        连续失败上限 (次)
                      </FieldLabel>
                      <Input
                        id="ov-failure-threshold"
                        type="number"
                        min={1}
                        max={20}
                        step={1}
                        value={failureThreshold}
                        onChange={(e) => setFailureThreshold(e.target.value)}
                      />
                      <FieldDescription className="text-[11px]">
                        连续失败触发降级，默认 3 次
                      </FieldDescription>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="ov-cooldown-sec" className="text-xs">
                        冷却时长 (秒)
                      </FieldLabel>
                      <Input
                        id="ov-cooldown-sec"
                        type="number"
                        min={1}
                        max={300}
                        step={5}
                        value={cooldownSeconds}
                        onChange={(e) => setCooldownSeconds(e.target.value)}
                      />
                      <FieldDescription className="text-[11px]">
                        自动重试间隔，默认 30 秒
                      </FieldDescription>
                    </Field>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={handleResetAdvancedDefaults}
                    >
                      <RotateCcwIcon data-icon="inline-start" />
                      恢复默认
                    </Button>
                  </div>
                </div>
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          {/* 底部操作区 */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={testing || saving}
              onClick={() => void handleTestConnection()}
            >
              {testing ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <PlugZapIcon data-icon="inline-start" />
              )}
              测试连接
            </Button>

            <Button
              type="button"
              size="sm"
              disabled={saving || testing || !snapshot}
              onClick={() => void handleSave()}
            >
              {saving ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <SaveIcon data-icon="inline-start" />
              )}
              保存设置
            </Button>
          </div>
        </fieldset>
        </section>
      )}
      {snapshot?.config.enabled && <OpenVikingModelConfigSection key={snapshot.config.baseUrl} snapshot={snapshot} />}
      {switchAction && (
        <MemorySyncDialog action={switchAction} onClose={() => setSwitchAction(null)} onSwitch={() => handleSave(true)} />
      )}
    </div>
  )
}
