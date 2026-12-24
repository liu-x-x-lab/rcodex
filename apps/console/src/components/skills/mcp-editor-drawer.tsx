import * as React from "react"
import { PlusIcon, RotateCcwIcon, Trash2Icon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  ALL_SKILL_TARGET_RUNTIMES,
  normalizeSkillRuntimes,
  SKILL_ID_PATTERN,
  SKILL_RUNTIME_OPTIONS,
  skillCenterApi,
  slugifySkillId,
  type McpTransportType,
  type SkillCenterMcpView,
  type SkillRuntimeId,
} from "@/lib/skill-center-api"

interface McpEditorDrawerProps {
  open: boolean
  mcp: SkillCenterMcpView | null
  onOpenChange: (open: boolean) => void
  onSaved: (item: SkillCenterMcpView, testAfterSave?: boolean) => void
}

interface SecretRow {
  key: string
  value: string
  savedMask: boolean
}

export function McpEditorDrawer({
  open,
  mcp,
  onOpenChange,
  onSaved,
}: McpEditorDrawerProps) {
  const isEdit = Boolean(mcp)
  const [name, setName] = React.useState("")
  const [serverId, setServerId] = React.useState("")
  const [idEdited, setIdEdited] = React.useState(false)
  const [transportGroup, setTransportGroup] = React.useState<"stdio" | "remote">("stdio")
  const [remoteTransport, setRemoteTransport] = React.useState<"http" | "sse">("http")
  const [command, setCommand] = React.useState("")
  const [argsText, setArgsText] = React.useState("")
  const [cwd, setCwd] = React.useState("")
  const [url, setUrl] = React.useState("")
  const [plainKvText, setPlainKvText] = React.useState("")
  const [secretRows, setSecretRows] = React.useState<SecretRow[]>([])
  const [clearedSecrets, setClearedSecrets] = React.useState<string[]>([])
  const [runtimes, setRuntimes] = React.useState<SkillRuntimeId[]>([...ALL_SKILL_TARGET_RUNTIMES])
  const [error, setError] = React.useState("")
  const [saving, setSaving] = React.useState<"save" | "save-test" | null>(null)

  React.useEffect(() => {
    if (!open) return
    setError("")
    setClearedSecrets([])
    if (mcp) {
      setName(mcp.name || mcp.id)
      setServerId(mcp.id)
      setIdEdited(true)
      const isStdio = mcp.transport === "stdio"
      setTransportGroup(isStdio ? "stdio" : "remote")
      setRemoteTransport(mcp.transport === "sse" ? "sse" : "http")
      setCommand(mcp.command || "")
      setArgsText((mcp.args ?? []).join("\n"))
      setCwd(mcp.cwd || "")
      setUrl(mcp.url || "")
      const kvSource = isStdio ? mcp.env : mcp.headers
      setPlainKvText(
        kvSource
          ? Object.entries(kvSource)
              .map(([k, v]) => `${k}=${v}`)
              .join("\n")
          : "",
      )
      setSecretRows(
        (mcp.configuredSecrets ?? []).map((key) => ({
          key,
          value: "",
          savedMask: true,
        })),
      )
      setRuntimes(
        mcp.runtimes && mcp.runtimes.length > 0
          ? normalizeSkillRuntimes(mcp.runtimes)
          : [...ALL_SKILL_TARGET_RUNTIMES],
      )
      return
    }
    setName("")
    setServerId("")
    setIdEdited(false)
    setTransportGroup("stdio")
    setRemoteTransport("http")
    setCommand("")
    setArgsText("")
    setCwd("")
    setUrl("")
    setPlainKvText("")
    setSecretRows([])
    setRuntimes([...ALL_SKILL_TARGET_RUNTIMES])
  }, [open, mcp])

  const parseKvLines = (raw: string): Record<string, string> => {
    const out: Record<string, string> = {}
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const idx = trimmed.indexOf("=")
      if (idx <= 0) continue
      const k = trimmed.slice(0, idx).trim()
      const v = trimmed.slice(idx + 1).trim()
      if (k) out[k] = v
    }
    return out
  }

  const toggleRuntime = (id: SkillRuntimeId, checked: boolean) => {
    setRuntimes((prev) => {
      if (checked) return prev.includes(id) ? prev : [...prev, id]
      const next = prev.filter((item) => item !== id)
      return next.length > 0 ? next : prev
    })
  }

  const submitForm = async (testAfterSave: boolean) => {
    if (saving) return
    const trimmedName = name.trim()
    const trimmedId = (mcp?.id || serverId).trim()
    if (!trimmedName) {
      setError("请输入服务名称")
      return
    }
    if (!isEdit && !SKILL_ID_PATTERN.test(trimmedId)) {
      setError("服务标识须为 2~64 位小写字母、数字、连字符或下划线")
      return
    }

    const transport: McpTransportType = transportGroup === "stdio" ? "stdio" : remoteTransport
    if (transport === "stdio" && !command.trim()) {
      setError("请输入启动命令")
      return
    }
    if (transport !== "stdio") {
      try {
        const parsed = new URL(url.trim())
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          setError("服务地址仅支持 http:// 或 https://")
          return
        }
      } catch {
        setError("请输入合法的服务地址")
        return
      }
    }

    const secrets: Record<string, string> = {}
    for (const row of secretRows) {
      const k = row.key.trim()
      if (!k || row.savedMask || !row.value.trim()) continue
      secrets[k] = row.value.trim()
    }
    const kvRecord = parseKvLines(plainKvText)

    setError("")
    setSaving(testAfterSave ? "save-test" : "save")
    try {
      const payload = {
        name: trimmedName,
        transport,
        ...(transport === "stdio"
          ? {
              command: command.trim(),
              args: argsText
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter(Boolean),
              cwd: cwd.trim() || undefined,
              env: Object.keys(kvRecord).length > 0 ? kvRecord : undefined,
            }
          : {
              url: url.trim(),
              headers: Object.keys(kvRecord).length > 0 ? kvRecord : undefined,
            }),
        ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
        ...(clearedSecrets.length > 0 ? { clearSecrets: clearedSecrets } : {}),
        runtimes,
      }

      const resp =
        isEdit && mcp
          ? await skillCenterApi.updateMcpServer(mcp.id, payload)
          : await skillCenterApi.createMcpServer({ id: trimmedId, ...payload })

      toast.add({ title: `已保存「${resp.item.name}」`, type: "success" })
      onOpenChange(false)
      onSaved(resp.item, testAfterSave)
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存 MCP 配置失败")
    } finally {
      setSaving(null)
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!saving && !next) onOpenChange(false)
      }}
    >
      <SheetContent
        side="right"
        showCloseButton={!saving}
        className="flex w-full flex-col gap-0 p-0 sm:max-w-[440px]"
      >
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle className="text-sm font-semibold">
            {isEdit ? "配置 MCP 工具" : "添加 MCP 工具"}
          </SheetTitle>
        </SheetHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <Tabs
            value={transportGroup}
            onValueChange={(v) => {
              if (v === "stdio" || v === "remote") {
                setTransportGroup(v)
                setError("")
              }
            }}
          >
            <TabsList className="w-full">
              <TabsTrigger value="stdio" className="flex-1 text-xs">
                本地命令 stdio
              </TabsTrigger>
              <TabsTrigger value="remote" className="flex-1 text-xs">
                远程服务 HTTP/SSE
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <FieldGroup className="gap-3.5">
            <Field>
              <FieldLabel className="text-xs">服务名称</FieldLabel>
              <Input
                value={name}
                onChange={(e) => {
                  const next = e.target.value
                  setName(next)
                  setError("")
                  if (!isEdit && !idEdited) {
                    setServerId(slugifySkillId(next))
                  }
                }}
                placeholder="例如：GitHub MCP"
                className="text-xs"
              />
            </Field>

            {!isEdit && (
              <Field>
                <FieldLabel className="text-xs">服务标识</FieldLabel>
                <Input
                  value={serverId}
                  onChange={(e) => {
                    setIdEdited(true)
                    setServerId(e.target.value)
                    setError("")
                  }}
                  placeholder="github-mcp"
                  className="font-mono text-xs"
                />
              </Field>
            )}

            {transportGroup === "stdio" ? (
              <>
                <Field>
                  <FieldLabel className="text-xs">启动命令</FieldLabel>
                  <Input
                    value={command}
                    onChange={(e) => {
                      setCommand(e.target.value)
                      setError("")
                    }}
                    placeholder="npx"
                    className="font-mono text-xs"
                  />
                </Field>
                <Field>
                  <FieldLabel className="text-xs">命令参数（每行一项）</FieldLabel>
                  <Textarea
                    value={argsText}
                    onChange={(e) => setArgsText(e.target.value)}
                    rows={3}
                    placeholder={"-y\n@modelcontextprotocol/server-github"}
                    className="font-mono text-xs"
                  />
                </Field>
                <Field>
                  <FieldLabel className="text-xs">工作目录（可选）</FieldLabel>
                  <Input
                    value={cwd}
                    onChange={(e) => setCwd(e.target.value)}
                    placeholder="/path/to/workspace"
                    className="font-mono text-xs"
                  />
                </Field>
                <Field>
                  <FieldLabel className="text-xs">常规环境变量（KEY=VALUE）</FieldLabel>
                  <Textarea
                    value={plainKvText}
                    onChange={(e) => setPlainKvText(e.target.value)}
                    rows={2}
                    placeholder="NODE_ENV=production"
                    className="font-mono text-xs"
                  />
                </Field>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-foreground">协议类型</span>
                  <Tabs
                    value={remoteTransport}
                    onValueChange={(v) => {
                      if (v === "http" || v === "sse") setRemoteTransport(v)
                    }}
                  >
                    <TabsList>
                      <TabsTrigger value="http" className="px-3 text-xs">
                        HTTP
                      </TabsTrigger>
                      <TabsTrigger value="sse" className="px-3 text-xs">
                        SSE
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>
                <Field>
                  <FieldLabel className="text-xs">服务地址</FieldLabel>
                  <Input
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value)
                      setError("")
                    }}
                    placeholder="https://mcp.example.com/sse"
                    className="font-mono text-xs"
                  />
                </Field>
                <Field>
                  <FieldLabel className="text-xs">常规请求头（KEY=VALUE）</FieldLabel>
                  <Textarea
                    value={plainKvText}
                    onChange={(e) => setPlainKvText(e.target.value)}
                    rows={2}
                    placeholder="X-Workspace=default"
                    className="font-mono text-xs"
                  />
                </Field>
              </>
            )}
          </FieldGroup>

          {/* 加密凭据区：已存密钥仅展示掩码并支持重置，绝不回显明文 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                {transportGroup === "stdio" ? "敏感环境变量" : "认证密钥请求头"}
              </span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() =>
                  setSecretRows((prev) => [...prev, { key: "", value: "", savedMask: false }])
                }
              >
                <PlusIcon data-icon="inline-start" />
                添加密钥
              </Button>
            </div>

            {secretRows.length > 0 && (
              <div className="space-y-2 rounded-xl border border-border bg-muted/35 p-3">
                {secretRows.map((row, index) => (
                  <div key={`${row.key}-${index}`} className="flex items-center gap-2">
                    <Input
                      value={row.key}
                      disabled={row.savedMask}
                      onChange={(e) => {
                        const val = e.target.value
                        setSecretRows((prev) =>
                          prev.map((item, idx) => (idx === index ? { ...item, key: val } : item)),
                        )
                      }}
                      placeholder={transportGroup === "stdio" ? "API_KEY" : "Authorization"}
                      className="h-8 w-36 font-mono text-xs"
                    />
                    {row.savedMask ? (
                      <div className="flex flex-1 items-center justify-between rounded-md border border-border bg-card px-2.5 py-1.5 text-xs">
                        <span className="font-mono text-muted-foreground">••••••</span>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            setSecretRows((prev) =>
                              prev.map((item, idx) =>
                                idx === index ? { ...item, savedMask: false, value: "" } : item,
                              ),
                            )
                            setClearedSecrets((prev) => prev.filter((k) => k !== row.key))
                          }}
                        >
                          <RotateCcwIcon data-icon="inline-start" />
                          重置
                        </Button>
                      </div>
                    ) : (
                      <Input
                        type="password"
                        value={row.value}
                        onChange={(e) => {
                          const val = e.target.value
                          setSecretRows((prev) =>
                            prev.map((item, idx) =>
                              idx === index ? { ...item, value: val } : item,
                            ),
                          )
                        }}
                        placeholder="输入密钥值"
                        className="h-8 flex-1 font-mono text-xs"
                      />
                    )}
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="删除密钥"
                      onClick={() => {
                        if (row.savedMask && row.key) {
                          setClearedSecrets((prev) =>
                            prev.includes(row.key) ? prev : [...prev, row.key],
                          )
                        }
                        setSecretRows((prev) => prev.filter((_, idx) => idx !== index))
                      }}
                    >
                      <Trash2Icon className="size-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-foreground">生效运行时</div>
            <div className="flex flex-wrap gap-2">
              {SKILL_RUNTIME_OPTIONS.map((rt) => (
                <Label
                  key={rt.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-normal"
                >
                  <Checkbox
                    checked={runtimes.includes(rt.id)}
                    onCheckedChange={(checked) => toggleRuntime(rt.id, Boolean(checked))}
                  />
                  <span>{rt.label}</span>
                </Label>
              ))}
            </div>
          </div>

          {error && <FieldError>{error}</FieldError>}
        </div>

        <SheetFooter className="flex-row justify-end gap-2 border-t border-border px-5 py-3.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={Boolean(saving)}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={Boolean(saving)}
            onClick={() => void submitForm(true)}
          >
            {saving === "save-test" && <Spinner data-icon="inline-start" />}
            保存并测试
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={Boolean(saving)}
            onClick={() => void submitForm(false)}
          >
            {saving === "save" && <Spinner data-icon="inline-start" />}
            保存
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
