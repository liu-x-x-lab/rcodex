import { ShareButton } from "../market/community"
import { ClockIcon, TerminalIcon, LayoutPanelTopIcon, MessageSquareIcon, PawPrintIcon, PlugIcon, FolderCodeIcon } from "lucide-react"
import { TrustIcon, PluginFeatures } from "@/components/plugins/plugin-meta"
import { Card } from "@/components/ui/card"
import {
  AlertTriangleIcon,
  ArrowRightLeftIcon,
  ArrowUpCircleIcon,
  CopyIcon,
  FileTextIcon,
  MoreHorizontalIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  Settings2Icon,
  ShieldCheckIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { PluginSlotIcon } from "@/components/plugins/plugin-slot-icon"
import {
  formatPluginCapabilityLabel,
  formatPluginEventLabel,
  getPluginDirPath,
  getPluginHookEvents,
  type PluginRecommendedSkill,
  type PluginView,
} from "@/lib/plugins-api"
import { cn } from "@/lib/utils"

interface PluginCardProps {
  plugin: PluginView
  pluginsDir?: string
  pending?: boolean
  highlighted?: boolean
  migrationHintDismissed?: boolean
  onToggleEnabled: (plugin: PluginView, nextEnabled: boolean) => void
  onOpenSettings: (plugin: PluginView, fromEnableIntent?: boolean) => void
  onOpenLogs: (plugin: PluginView) => void
  onOpenAudit: (plugin: PluginView) => void
  onResetCircuit: (plugin: PluginView) => void
  onCheckUpdate: (plugin: PluginView) => void
  onUpdatePlugin: (plugin: PluginView) => void
  onRollbackPlugin: (plugin: PluginView) => void
  onRequestMigrate: (plugin: PluginView) => void
  onDismissMigrationHint: (pluginId: string) => void
  onEnableRecommendedSkill: (plugin: PluginView, skill: PluginRecommendedSkill) => void
  onReviewPermissions: (plugin: PluginView) => void
  onCopyPath: (path: string) => void
  onRequestUninstall: (plugin: PluginView) => void
}

/** 单列插件卡片：首行身份/信任/升级/开关；次行描述与能力；底行按需展开权限升级、排错、V1 迁移或推荐技能。 */
export function PluginCard({
  plugin,
  pluginsDir,
  pending = false,
  highlighted = false,
  migrationHintDismissed = false,
  onToggleEnabled,
  onOpenSettings,
  onOpenLogs,
  onOpenAudit,
  onResetCircuit,
  onCheckUpdate,
  onUpdatePlugin,
  onRollbackPlugin,
  onRequestMigrate,
  onDismissMigrationHint,
  onEnableRecommendedSkill,
  onReviewPermissions,
  onCopyPath,
  onRequestUninstall,
}: PluginCardProps) {
  const hasSchema = (plugin.settingsSchema?.length ?? 0) > 0
  const panels = plugin.capabilities?.panels ?? []
  const messageActions = plugin.capabilities?.messageActions ?? []
  const hasUiEntries = panels.length > 0 || messageActions.length > 0
  const hasManifestError = Boolean(plugin.manifestError)
  const missingCount = plugin.missingRequiredSettings?.length ?? 0
  const needsSetup = !hasManifestError && !plugin.enabled && missingCount > 0
  const isBuiltin = plugin.trustTier === "builtin" || plugin.source === "builtin"

  const addedCaps = plugin.addedCapabilities ?? []
  const hasPrivilegeEscalation = !hasManifestError && plugin.needsPermissionConfirm && addedCaps.length > 0
  const needsPermissionOnly = !hasManifestError && plugin.needsPermissionConfirm && !plugin.enabled && !hasPrivilegeEscalation

  const nextVersion = plugin.availableUpdate?.version || plugin.latestVersion
  const hasVersionUpdate = Boolean(nextVersion && plugin.version && nextVersion !== plugin.version)
  const isCommitUpdate = Boolean(plugin.hasUpdate && (plugin.updateKind === "commit" || !hasVersionUpdate))
  const hasUpdate = Boolean(plugin.hasUpdate || hasVersionUpdate)
  const curSha = plugin.sourceCommitSha ? plugin.sourceCommitSha.slice(0, 7) : ""
  const nextSha = plugin.latestCommitSha ? plugin.latestCommitSha.slice(0, 7) : ""
  const shaCompareTitle =
    curSha && nextSha && curSha !== nextSha
      ? `${curSha} → ${nextSha}`
      : nextSha
        ? `最新提交 ${nextSha}`
        : undefined
  const updateBadgeLabel =
    hasVersionUpdate && nextVersion
      ? `可更新 v${nextVersion}`
      : isCommitUpdate
        ? "有新提交"
        : "有更新"
  const canRollback = Boolean((plugin.canRollback || plugin.previousVersion) && !isBuiltin)

  const skills = plugin.capabilities?.skills ?? []
  const mcpServers = plugin.capabilities?.mcpServers ?? []
  const fileViewers = plugin.capabilities?.fileViewers ?? []
  const commands = plugin.capabilities?.commands ?? []
  const petWidgets = (plugin.contributes?.widgets ?? []).filter((widget) => widget.kind === "pet")
  const primaryLogo = panels[0]?.logoDataUri || panels[0]?.logo || messageActions[0]?.logoDataUri || messageActions[0]?.logo
  const primaryIcon = panels[0]?.icon || messageActions[0]?.icon
  const fileViewerExts = Array.from(
    new Set(fileViewers.flatMap((v) => v.extensions ?? []))
  )
  const hookEvents = getPluginHookEvents(plugin)
  const recentLogs = plugin.recentLogs ?? []
  const latestLog = recentLogs[0]
  const latestFailed =
    latestLog &&
    (latestLog.status === "error" || latestLog.status === "failed" || latestLog.status === "timeout")
  const errorSummary =
    plugin.manifestError ||
    plugin.lastError ||
    (latestFailed ? latestLog.error || `最近一次执行状态：${latestLog.status}` : "")

  const showIssueBar = hasManifestError || plugin.circuitOpen || Boolean(errorSummary)

  const hasMigratableSkills = skills.length > 0 && !plugin.migratedCapabilities?.skills
  const hasMigratableMcp = mcpServers.length > 0 && !plugin.migratedCapabilities?.mcpServers
  const showMigrateBar = !hasManifestError && !migrationHintDismissed && (hasMigratableSkills || hasMigratableMcp)

  const recommendedSkills = plugin.recommendedSkills ?? []
  const showRecommendedBar = plugin.enabled && !hasManifestError && recommendedSkills.length > 0

  const features = []
  if (panels.length) features.push({ icon: LayoutPanelTopIcon, label: `提供工作区界面：${panels.map((p) => p.title || p.id).join("、")}` })
  if (fileViewers.length) features.push({ icon: FolderCodeIcon, label: `打开器：${fileViewers.map((v) => `${v.title}（${v.effectiveMode === "offline" ? "离线" : v.effectiveMode === "self-hosted" ? "内网" : "外部"}）`).join("、")}；支持后缀：${fileViewerExts.join("、")}` })
  if (commands.length) features.push({ icon: TerminalIcon, label: `快捷命令：${commands.map((c) => c.title || c.id).join("、")}`, sensitive: true })
  if (messageActions.length) features.push({ icon: MessageSquareIcon, label: `对话消息操作：${messageActions.map((a) => a.title || a.id).join("、")}` })
  if (hookEvents.length) features.push({ icon: ClockIcon, label: `监听事件：${hookEvents.map(formatPluginEventLabel).join("、")}` })
  if (skills.length) features.push({ icon: SparklesIcon, label: `随插件携带的技能：${skills.join("、")}` })
  if (mcpServers.length) features.push({ icon: PlugIcon, label: `随插件携带的 MCP 服务：${mcpServers.join("、")}` })
  if (petWidgets.length) features.push({ icon: PawPrintIcon, label: "桌宠" })
  const dirPath = getPluginDirPath(plugin, pluginsDir)

  return (
    <Card
      variant="surface"
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-xl p-3 transition-colors",
        highlighted && "ring-2 ring-primary/50"
      )}
    >
      {/* 首行：左侧身份 + 信任来源 + 状态徽标；右侧升级/配置 + 开关 + 更多 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <PluginSlotIcon
            logo={primaryLogo}
            icon={primaryIcon}
            fallback="plugin"
            className="size-4 text-muted-foreground"
          />
          <span className="truncate text-sm font-semibold text-foreground">
            {plugin.name || plugin.id}
          </span>
          {plugin.version && (
            <span className="max-w-16 shrink-0 truncate font-mono tabular-nums text-xs text-muted-foreground">v{plugin.version}</span>
          )}
          {hasUpdate && !hasManifestError && !plugin.circuitOpen && !needsSetup && !plugin.needsPermissionConfirm && (
            shaCompareTitle ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Badge variant="info" className="h-5 cursor-default px-1.5 text-[11px]" />
                  }
                >
                  {updateBadgeLabel}
                </TooltipTrigger>
                <TooltipContent side="bottom">{shaCompareTitle}</TooltipContent>
              </Tooltip>
            ) : (
              <Badge variant="info" className="h-5 px-1.5 text-[11px]">
                {updateBadgeLabel}
              </Badge>
            )
          )}
          {hasManifestError && (
            <Badge variant="destructive" className="h-5 px-1.5 text-[11px]">
              清单异常
            </Badge>
          )}
          {!hasManifestError && plugin.circuitOpen && (
            <Badge variant="destructive" className="h-5 px-1.5 text-[11px]">
              运行已暂停
            </Badge>
          )}
          {hasPrivilegeEscalation && (
            <Badge variant="warning" className="h-5 px-1.5 text-[11px]">
              新增权限待确认
            </Badge>
          )}
          {needsPermissionOnly && (
            <Badge variant="warning" className="h-5 px-1.5 text-[11px]">
              待确认权限
            </Badge>
          )}
          {needsSetup && !plugin.needsPermissionConfirm && (
            <Badge variant="warning" className="h-5 px-1.5 text-[11px]">
              需先配置
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {hasUpdate && !hasManifestError && (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={pending}
              onClick={() => onUpdatePlugin(plugin)}
            >
              <ArrowUpCircleIcon data-icon="inline-start" />
              升级
            </Button>
          )}

          {(hasSchema || hasUiEntries) && !hasManifestError && (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={pending}
              onClick={() => onOpenSettings(plugin, needsSetup)}
              className="relative"
            >
              <Settings2Icon data-icon="inline-start" />
              设置
              {missingCount > 0 && (
                <span
                  aria-hidden="true"
                  className="ml-0.5 size-1.5 rounded-full bg-warning"
                />
              )}
            </Button>
          )}

          {pending && <Spinner className="size-3.5 text-muted-foreground" />}

          <Switch
            size="sm"
            checked={plugin.enabled}
            disabled={pending || hasManifestError}
            aria-label={plugin.enabled ? `停用 ${plugin.name || plugin.id}` : `启用 ${plugin.name || plugin.id}`}
            onCheckedChange={(checked) => onToggleEnabled(plugin, checked)}
          />

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  disabled={pending}
                  aria-label="更多操作"
                />
              }
            >
              <MoreHorizontalIcon className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-40">
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => onOpenAudit(plugin)}>
                  <ShieldCheckIcon />
                  权限与审计
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onOpenLogs(plugin)}>
                  <FileTextIcon />
                  查看日志
                </DropdownMenuItem>
                {(plugin.source === "git" || Boolean(plugin.repoUrl)) && (
                  <DropdownMenuItem
                    title={
                      !hasUpdate && plugin.updateCheckError
                        ? `上次检查失败：${plugin.updateCheckError}`
                        : undefined
                    }
                    onClick={() => onCheckUpdate(plugin)}
                  >
                    <RefreshCwIcon />
                    检查更新
                  </DropdownMenuItem>
                )}
                {canRollback && (
                  <DropdownMenuItem onClick={() => onRollbackPlugin(plugin)}>
                    <RotateCcwIcon />
                    {plugin.previousVersion ? `回滚至 v${plugin.previousVersion}` : "回滚至上一版本"}
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                {!isBuiltin && (
                  <DropdownMenuItem onClick={() => onCopyPath(dirPath)}>
                    <CopyIcon />
                    复制目录路径
                  </DropdownMenuItem>
                )}
                {plugin.repoUrl && (
                  <DropdownMenuItem onClick={() => onCopyPath(plugin.repoUrl!)}>
                    <CopyIcon />
                    复制仓库地址
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>
              {!isBuiltin && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => onRequestUninstall(plugin)}
                    >
                      <Trash2Icon />
                      卸载
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* 次行：描述与能力徽标 */}
      <p className="line-clamp-2 h-9 text-xs leading-[18px] text-muted-foreground">
        {plugin.description}
      </p>

      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {plugin.source !== "builtin" && !plugin.manifestError && <ShareButton localId={plugin.id} />}
        <TrustIcon tier={plugin.trustTier ?? plugin.source} />
        <PluginFeatures permissions={plugin.declaredCapabilities} allowlist={plugin.networkEgressAllowlist} features={features} />
      </div>

      {/* 权限提权暂停条 */}
      {hasPrivilegeEscalation && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-soft px-2 py-1.5 text-xs text-warning-foreground">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <ShieldCheckIcon className="size-3.5 shrink-0" />
            <span className="truncate">
              新版申请了新的权限（
              {addedCaps.map((c) => formatPluginCapabilityLabel(c, plugin.networkEgressAllowlist)).join("、")}
              ），已暂停启用
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {canRollback && (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={pending}
                onClick={() => onRollbackPlugin(plugin)}
              >
                回滚上版本
              </Button>
            )}
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={pending}
              onClick={() => onReviewPermissions(plugin)}
            >
              审查权限并恢复
            </Button>
          </div>
        </div>
      )}

      {/* 异常 / 熔断暂停排错条 */}
      {showIssueBar && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-destructive/5 px-2 py-1.5 text-xs text-destructive">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <AlertTriangleIcon className="size-3.5 shrink-0" />
            <span className="truncate font-mono text-[11px]">
              {hasManifestError
                ? errorSummary
                : plugin.circuitOpen
                  ? `运行连续异常已自动暂停${errorSummary ? `：${errorSummary}` : ""}`
                  : errorSummary}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {needsSetup && (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={pending}
                onClick={() => onOpenSettings(plugin, true)}
              >
                立即配置
              </Button>
            )}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={pending}
              onClick={() => onOpenLogs(plugin)}
            >
              查看详情
            </Button>
            {canRollback && (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={pending}
                onClick={() => onRollbackPlugin(plugin)}
              >
                回滚
              </Button>
            )}
            {plugin.circuitOpen && !hasManifestError && (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={pending}
                onClick={() => onResetCircuit(plugin)}
              >
                <RotateCcwIcon data-icon="inline-start" />
                重置并恢复
              </Button>
            )}
          </div>
        </div>
      )}

      {/* 兼容技能 / MCP 迁移提示条 */}
      {showMigrateBar && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/35 px-2 py-1.5 text-xs">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
            <ArrowRightLeftIcon className="size-3.5 shrink-0" />
            <span className="truncate">
              含可独立管理的技能或 MCP，可迁移至「技能」页配置作用域
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={pending}
              onClick={() => onRequestMigrate(plugin)}
            >
              迁移到技能中心
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label="忽略迁移提示"
              onClick={() => onDismissMigrationHint(plugin.id)}
            >
              <XIcon className="size-3.5" />
            </Button>
          </div>
        </div>
      )}

      {/* 已启用插件的推荐技能引导行 */}
      {showRecommendedBar && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-2 py-1.5 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <SparklesIcon className="size-3.5 shrink-0 text-primary" />
            <span className="text-muted-foreground">推荐搭配技能：</span>
            {recommendedSkills.map((rec) => (
              <span
                key={rec.id}
                className="inline-flex items-center gap-1 rounded-md bg-background px-2 py-0.5 text-[11px]"
              >
                <span className="font-medium text-foreground">{rec.name || rec.id}</span>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => onEnableRecommendedSkill(plugin, rec)}
                  className="ml-0.5 cursor-pointer font-medium text-primary hover:underline disabled:opacity-50"
                >
                  启用
                </button>
              </span>
            ))}
          </div>
        </div>
      )}
    </Card>
  )
}
