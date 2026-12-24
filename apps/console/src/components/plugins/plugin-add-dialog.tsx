import * as React from "react"
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  Code2Icon,
  CopyIcon,
  FolderInputIcon,
  GitBranchIcon,
  RefreshCwIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "@/components/ui/toast"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import { RCODEX_PLUGIN_API_DTS } from "@/lib/plugin-host-bridge"
import {
  isLanHttpGitUrl,
  PLUGIN_ID_PATTERN,
  pluginsApi,
  slugifyPluginId,
  validatePluginGitUrl,
  type PluginView,
} from "@/lib/plugins-api"

export type AddPluginInitialTab = "git" | "local" | "scaffold"

interface PluginAddDialogProps {
  open: boolean
  initialTab?: AddPluginInitialTab
  pluginsDir: string
  existingPluginIds?: string[]
  onOpenChange: (open: boolean) => void
  onInstalled: (plugin?: PluginView) => void
  onRescanned?: (plugins: PluginView[]) => void
}

function validateGitUrl(raw: string): string {
  return validatePluginGitUrl(raw)
}

export function PluginAddDialog({
  open,
  initialTab = "git",
  pluginsDir,
  existingPluginIds = [],
  onOpenChange,
  onInstalled,
  onRescanned,
}: PluginAddDialogProps) {
  const [tab, setTab] = React.useState<AddPluginInitialTab>(initialTab)

  // Tab 1: Git 安装
  const [repoUrl, setRepoUrl] = React.useState("")
  const [gitRef, setGitRef] = React.useState("")
  const [gitError, setGitError] = React.useState("")
  const [installing, setInstalling] = React.useState(false)

  // Tab 2: 本地导入
  const [copiedDir, setCopiedDir] = React.useState(false)
  const [scanningLocal, setScanningLocal] = React.useState(false)

  // Tab 3: 开发者模式
  const [name, setName] = React.useState("")
  const [pluginId, setPluginId] = React.useState("")
  const [idManuallyEdited, setIdManuallyEdited] = React.useState(false)
  const [capSkill, setCapSkill] = React.useState(true)
  const [capHook, setCapHook] = React.useState(true)
  const [capMcp, setCapMcp] = React.useState(false)
  const [capFileViewer, setCapFileViewer] = React.useState(false)
  const [scaffoldError, setScaffoldError] = React.useState("")
  const [scaffolding, setScaffolding] = React.useState(false)
  const [createdInfo, setCreatedInfo] = React.useState<{
    id: string
    name: string
    dirPath: string
    plugin?: PluginView
  } | null>(null)
  const [copiedPrompt, setCopiedPrompt] = React.useState(false)

  const busy = installing || scaffolding || scanningLocal

  React.useEffect(() => {
    if (!open) return
    setTab(initialTab)
    setRepoUrl("")
    setGitRef("")
    setGitError("")
    setCopiedDir(false)
    setName("")
    setPluginId("")
    setIdManuallyEdited(false)
    setCapSkill(true)
    setCapHook(true)
    setCapMcp(false)
    setCapFileViewer(false)
    setScaffoldError("")
    setCreatedInfo(null)
    setCopiedPrompt(false)
  }, [open, initialTab])

  function handleNameChange(nextName: string) {
    setName(nextName)
    setScaffoldError("")
    if (!idManuallyEdited) {
      setPluginId(slugifyPluginId(nextName))
    }
  }

  async function handleGitSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    const err = validateGitUrl(repoUrl)
    if (err) {
      setGitError(err)
      return
    }
    setGitError("")
    setInstalling(true)
    try {
      const resp = await pluginsApi.installGit({
        repoUrl: repoUrl.trim(),
        ref: gitRef.trim() || undefined,
      })
      const displayName = resp.plugin?.name || resp.plugin?.id || "新插件"
      toast.add({
        title: `已安装《${displayName}》`,
        description: "默认处于停用状态，确认配置与权限后开启即可。",
        type: "success",
      })
      onOpenChange(false)
      onInstalled(resp.plugin)
    } catch (error) {
      const msg = error instanceof Error ? error.message : "请检查仓库地址、网络或清单格式"
      setGitError(msg)
      toast.add({ title: "安装插件失败", description: msg, type: "error" })
    } finally {
      setInstalling(false)
    }
  }

  async function handleCopyLocalDir() {
    try {
      await copyTextToClipboard(pluginsDir)
      setCopiedDir(true)
      window.setTimeout(() => setCopiedDir(false), 1800)
      toast.add({ title: "已复制插件目录路径", type: "success" })
    } catch {
      toast.add({ title: "复制失败", type: "error" })
    }
  }

  async function handleLocalRescan() {
    if (busy) return
    setScanningLocal(true)
    try {
      const resp = await pluginsApi.rescan()
      const nextPlugins = Array.isArray(resp.plugins) ? resp.plugins : []
      const existingSet = new Set(existingPluginIds)
      const added = nextPlugins.filter((p) => !existingSet.has(p.id))
      onRescanned?.(nextPlugins)
      if (added.length > 0) {
        toast.add({
          title: `已导入 ${added.length} 个本地插件`,
          description: added.map((p) => p.name || p.id).join("、"),
          type: "success",
        })
        onOpenChange(false)
      } else {
        toast.add({
          title: "已完成目录扫描",
          description: `共发现 ${nextPlugins.length} 个插件，暂未发现新目录。`,
          type: "info",
        })
      }
    } catch (err) {
      toast.add({
        title: "扫描目录失败",
        description: err instanceof Error ? err.message : "请检查目录权限后重试",
        type: "error",
      })
    } finally {
      setScanningLocal(false)
    }
  }

  async function handleScaffoldSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    const trimmedName = name.trim()
    const trimmedId = pluginId.trim()
    if (!trimmedName) {
      setScaffoldError("请输入插件名称")
      return
    }
    if (!PLUGIN_ID_PATTERN.test(trimmedId)) {
      setScaffoldError("标识支持 publisher.name 或 2~48 位小写字母、数字和连字符")
      return
    }
    if (!capSkill && !capHook && !capMcp && !capFileViewer) {
      setScaffoldError("请至少勾选一项示例能力")
      return
    }
    setScaffoldError("")
    setScaffolding(true)
    try {
      const resp = await pluginsApi.scaffold({
        id: trimmedId,
        name: trimmedName,
        capabilities: {
          skill: capSkill,
          hook: capHook,
          mcp: capMcp,
          fileViewer: capFileViewer,
        },
      })
      const baseDir = pluginsDir ? pluginsDir.replace(/\/+$/, "") : "~/.rcodex/plugins"
      const resolvedDir = resp.pluginDir || resp.plugin?.dirPath || `${baseDir}/${trimmedId}`
      setCreatedInfo({
        id: trimmedId,
        name: trimmedName,
        dirPath: resolvedDir,
        plugin: resp.plugin,
      })
      onInstalled(resp.plugin)
    } catch (error) {
      const msg = error instanceof Error ? error.message : "请检查目录权限或插件标识是否重复"
      setScaffoldError(msg)
      toast.add({ title: "生成模板失败", description: msg, type: "error" })
    } finally {
      setScaffolding(false)
    }
  }

  async function handleCopyDeveloperPrompt(customDir?: string, customId?: string, customName?: string) {
    const selectedCaps = [
      capSkill ? "Skill" : null,
      capHook ? "Hook" : null,
      capMcp ? "MCP" : null,
      capFileViewer ? "File Viewer" : null,
    ]
      .filter(Boolean)
      .join(" / ")

    const targetDir = customDir || previewPath
    const targetId = customId || pluginId.trim() || "<publisher>.<plugin-name>"
    const targetName = customName || name.trim() || "示例插件"

    const prompt = [
      `请帮我在 ${targetDir} 开发 rCodex 插件「${targetName}」（插件标识：${targetId}）。`,
      `需要包含能力：${selectedCaps || "面板 / 命令 / 文件打开"}。`,
      `清单文件为 rcodex-plugin.json，请声明最小必要 permissions（如 workspace:read、session:read、telemetry:read、storage:plugin、ui:notify 等）与 settingsSchema。`,
      `若提供界面面板（contributes.panels[]），请规划标准 UI 插入点 placement（workspace.header | sidebar.nav | sidebar.footer | composer.toolbar | status.bar）、打开载体 openMode（drawer | modal | page | popover）与入口样式 displayMode（icon-only | icon-label）；可选提供插件目录内本地相对路径 logo（.svg/.png/.webp，≤ 64KB），宿主统一提供「界面展示」覆盖设置。`,
      `若提供界面扩展，请构建离线静态前端入口并在页面内通过 window.rcodex 与主界面通信，不要加载外链或绕过网关权限校验。`,
      "",
      "以下是 rCodex 插件宿主官方 SDK 类型签名（rcodex-plugin-api.d.ts）：",
      "```ts",
      RCODEX_PLUGIN_API_DTS.trim(),
      "```",
    ].join("\n")

    try {
      await copyTextToClipboard(prompt)
      setCopiedPrompt(true)
      toast.add({ title: "已复制 AI 开发规范提示词", type: "success" })
      window.setTimeout(() => setCopiedPrompt(false), 1800)
    } catch {
      toast.add({ title: "复制失败", type: "error" })
    }
  }

  const showLanHttpHint = !gitError && isLanHttpGitUrl(repoUrl)

  const previewDirBase = pluginsDir ? pluginsDir.replace(/\/+$/, "") : "~/.rcodex/plugins"
  const previewPath = `${previewDirBase}/${pluginId.trim() || "<id>"}`

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!busy} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>添加插件</DialogTitle>
          <DialogDescription>
            支持从 Git 仓库安装、导入本地插件目录，或生成开发模板进行自定义扩展。
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(next) => {
            if (!busy && (next === "git" || next === "local" || next === "scaffold")) {
              setTab(next)
            }
          }}
        >
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="git" className="gap-1.5">
              <GitBranchIcon className="size-3.5" />
              <span>从 Git 安装</span>
            </TabsTrigger>
            <TabsTrigger value="local" className="gap-1.5">
              <FolderInputIcon className="size-3.5" />
              <span>本地导入</span>
            </TabsTrigger>
            <TabsTrigger value="scaffold" className="gap-1.5">
              <Code2Icon className="size-3.5" />
              <span>开发者模式</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="git" className="pt-3">
            <form onSubmit={(e) => void handleGitSubmit(e)} className="flex flex-col gap-4">
              <FieldGroup className="gap-3.5">
                <Field>
                  <FieldLabel htmlFor="plugin-git-url">仓库地址</FieldLabel>
                  <Input
                    id="plugin-git-url"
                    value={repoUrl}
                    disabled={busy}
                    onChange={(e) => {
                      setRepoUrl(e.target.value)
                      if (gitError) setGitError("")
                    }}
                    onBlur={() => {
                      if (repoUrl.trim()) {
                        setGitError(validateGitUrl(repoUrl))
                      }
                    }}
                    placeholder="https://github.com/your-org/rcodex-plugin.git"
                    className="font-mono text-xs"
                    required
                  />
                  <FieldDescription>
                    支持 https://、ssh://、git@ 或局域网 http:// 地址，安装后需确认权限方可启用。
                  </FieldDescription>
                  {showLanHttpHint && (
                    <div className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
                      <AlertTriangleIcon className="size-3.5 shrink-0" />
                      <span>将通过局域网 HTTP 拉取，请确认仓库来源可信</span>
                    </div>
                  )}
                  <FieldError>{gitError}</FieldError>
                </Field>

                <Collapsible>
                  <CollapsibleTrigger className="group/collapsible-trigger flex w-fit cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                    <span>高级选项</span>
                    <ChevronDownIcon className="size-3.5 transition-transform duration-150 group-aria-expanded/collapsible-trigger:rotate-180" />
                  </CollapsibleTrigger>
                  <CollapsibleContent className="pt-2.5">
                    <Field>
                      <FieldLabel htmlFor="plugin-git-ref">分支或 Tag（可选）</FieldLabel>
                      <Input
                        id="plugin-git-ref"
                        value={gitRef}
                        disabled={busy}
                        onChange={(e) => setGitRef(e.target.value)}
                        placeholder="留空跟随仓库默认分支"
                        className="font-mono text-xs"
                      />
                    </Field>
                  </CollapsibleContent>
                </Collapsible>
              </FieldGroup>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onOpenChange(false)}
                >
                  取消
                </Button>
                <Button type="submit" disabled={busy || !repoUrl.trim()}>
                  {installing && <Spinner data-icon="inline-start" />}
                  {installing ? "正在拉取并校验…" : "安装"}
                </Button>
              </DialogFooter>
            </form>
          </TabsContent>

          <TabsContent value="local" className="pt-3">
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-muted/35 p-3.5 text-xs">
                <div className="font-medium text-foreground">宿主插件目录</div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background px-2.5 py-2">
                  <span className="truncate font-mono text-[11px] text-foreground">{pluginsDir}</span>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => void handleCopyLocalDir()}
                  >
                    {copiedDir ? <CheckIcon data-icon="inline-start" /> : <CopyIcon data-icon="inline-start" />}
                    {copiedDir ? "已复制" : "复制路径"}
                  </Button>
                </div>
                <p className="leading-relaxed text-muted-foreground">
                  将包含 rcodex-plugin.json 的插件文件夹放入上述目录后，点击下方扫描即可加载。
                </p>
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onOpenChange(false)}
                >
                  关闭
                </Button>
                <Button type="button" disabled={busy} onClick={() => void handleLocalRescan()}>
                  {scanningLocal ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <RefreshCwIcon data-icon="inline-start" />
                  )}
                  {scanningLocal ? "正在扫描…" : "扫描插件目录"}
                </Button>
              </DialogFooter>
            </div>
          </TabsContent>

          <TabsContent value="scaffold" className="pt-3">
            {createdInfo ? (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-muted/35 p-3.5 text-xs">
                  <div className="font-medium text-foreground">
                    已生成本地插件模板「{createdInfo.name}」
                  </div>
                  <div className="font-mono text-[11px] break-all text-muted-foreground">
                    {createdInfo.dirPath}
                  </div>
                  <p className="text-muted-foreground">
                    可直接编辑目录内的 rcodex-plugin.json 与扩展代码，或复制 AI 开发规范交给智能体完善实现。
                  </p>
                </div>

                <DialogFooter className="sm:justify-between">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      void handleCopyDeveloperPrompt(
                        createdInfo.dirPath,
                        createdInfo.id,
                        createdInfo.name
                      )
                    }
                  >
                    {copiedPrompt ? (
                      <CheckIcon data-icon="inline-start" />
                    ) : (
                      <CopyIcon data-icon="inline-start" />
                    )}
                    复制 AI 开发规范
                  </Button>
                  <Button type="button" onClick={() => onOpenChange(false)}>
                    完成
                  </Button>
                </DialogFooter>
              </div>
            ) : (
              <form onSubmit={(e) => void handleScaffoldSubmit(e)} className="flex flex-col gap-4">
                <FieldGroup className="gap-3.5">
                  <Field>
                    <FieldLabel htmlFor="plugin-scaffold-name">插件名称</FieldLabel>
                    <Input
                      id="plugin-scaffold-name"
                      value={name}
                      disabled={busy}
                      onChange={(e) => handleNameChange(e.target.value)}
                      placeholder="例如：代码评审助手"
                      required
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="plugin-scaffold-id">插件标识</FieldLabel>
                    <Input
                      id="plugin-scaffold-id"
                      value={pluginId}
                      disabled={busy}
                      onChange={(e) => {
                        setIdManuallyEdited(true)
                        setPluginId(e.target.value.toLowerCase())
                        if (scaffoldError) setScaffoldError("")
                      }}
                      placeholder="acme.code-review"
                      className="font-mono text-xs"
                      required
                    />
                    <FieldDescription className="font-mono text-[11px] break-all">
                      目录预览：{previewPath}
                    </FieldDescription>
                  </Field>

                  <Field>
                    <FieldLabel>包含示例能力</FieldLabel>
                    <div className="flex flex-col gap-2 pt-0.5">
                      <Label className="cursor-pointer text-xs font-normal">
                        <Checkbox
                          checked={capHook}
                          disabled={busy}
                          onCheckedChange={setCapHook}
                        />
                        <span>事件钩子示例（Webhook / 脚本异步响应事件）</span>
                      </Label>
                      <Label className="cursor-pointer text-xs font-normal">
                        <Checkbox
                          checked={capFileViewer}
                          disabled={busy}
                          onCheckedChange={setCapFileViewer}
                        />
                        <span>文件打开方式（离线隔离视图模板）</span>
                      </Label>
                      <Label className="cursor-pointer text-xs font-normal">
                        <Checkbox
                          checked={capSkill}
                          disabled={busy}
                          onCheckedChange={setCapSkill}
                        />
                        <span>配套技能示例</span>
                      </Label>
                      <Label className="cursor-pointer text-xs font-normal">
                        <Checkbox
                          checked={capMcp}
                          disabled={busy}
                          onCheckedChange={setCapMcp}
                        />
                        <span>配套 MCP 工具示例</span>
                      </Label>
                    </div>
                  </Field>

                  <FieldError>{scaffoldError}</FieldError>
                </FieldGroup>

                <DialogFooter className="sm:justify-between">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleCopyDeveloperPrompt()}
                  >
                    {copiedPrompt ? (
                      <CheckIcon data-icon="inline-start" />
                    ) : (
                      <CopyIcon data-icon="inline-start" />
                    )}
                    复制 AI 开发规范
                  </Button>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => onOpenChange(false)}
                    >
                      取消
                    </Button>
                    <Button type="submit" disabled={busy || !name.trim() || !pluginId.trim()}>
                      {scaffolding && <Spinner data-icon="inline-start" />}
                      {scaffolding ? "正在生成…" : "生成模板"}
                    </Button>
                  </div>
                </DialogFooter>
              </form>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
