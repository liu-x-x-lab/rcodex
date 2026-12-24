import * as React from "react"
import { RotateCcwIcon, ShieldAlertIcon } from "lucide-react"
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
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import {
  formatPluginCapabilityLabel,
  formatPluginEventLabel,
  getPluginDirPath,
  getPluginHookEvents,
  isHighRiskPluginCapability,
  type PluginView,
} from "@/lib/plugins-api"
import type { MigrateConflictStrategy } from "@/lib/skill-center-api"

export function PluginPermissionAlertDialog({
  plugin,
  pending = false,
  onOpenChange,
  onConfirm,
  onRollback,
}: {
  plugin: PluginView | null
  pending?: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (plugin: PluginView) => void | Promise<void>
  onRollback?: (plugin: PluginView) => void | Promise<void>
}) {
  const skills = plugin?.capabilities?.skills ?? []
  const mcpServers = plugin?.capabilities?.mcpServers ?? []
  const fileViewers = plugin?.capabilities?.fileViewers ?? []
  const externalOrigins = plugin?.externalOrigins ?? []
  const hookEvents = plugin ? getPluginHookEvents(plugin) : []

  const declaredCaps = plugin?.declaredCapabilities ?? []
  const approvedCaps = plugin?.approvedCapabilities ?? []
  const addedCaps = plugin?.addedCapabilities ?? []
  const isEscalation = addedCaps.length > 0
  const allowlist = plugin?.networkEgressAllowlist
  const isCommunity = (plugin?.trustTier ?? (plugin?.source === "git" ? "community" : undefined)) === "community"

  return (
    <AlertDialog
      open={Boolean(plugin)}
      onOpenChange={(next) => {
        if (pending) return
        if (!next) onOpenChange(false)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex flex-wrap items-center gap-2">
            <ShieldAlertIcon className="size-4 text-warning" />
            <span>
              {isEscalation
                ? `「${plugin?.name || plugin?.id}」新增权限确认`
                : `启用「${plugin?.name || plugin?.id}」前请确认权限`}
            </span>
            {isCommunity && (
              <Badge variant="outline" className="h-5 border-transparent bg-warning-soft px-1.5 text-[11px] font-normal text-warning-foreground">
                社区来源
              </Badge>
            )}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {isEscalation
              ? "升级后的版本申请了新的访问能力，请确认安全后再恢复启用："
              : "该插件声明了以下运行能力，请确认来源可信后再启用："}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="flex flex-col gap-2.5 rounded-lg bg-muted/30 p-3 text-xs leading-relaxed text-foreground">
          {isEscalation ? (
            <>
              <div>
                <div className="mb-1.5 font-medium text-warning-foreground">
                  本次新增权限
                </div>
                <div className="flex flex-col gap-1">
                  {addedCaps.map((cap) => (
                    <div key={cap} className="flex items-center justify-between gap-2 rounded-md bg-warning-soft px-2.5 py-1.5">
                      <span>{formatPluginCapabilityLabel(cap, allowlist)}</span>
                      {isHighRiskPluginCapability(cap) && (
                        <Badge variant="warning" className="h-4 px-1 text-[10px]">
                          高权限
                        </Badge>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              {approvedCaps.length > 0 && (
                <div className="border-t border-border/60 pt-2">
                  <div className="mb-1 text-[11px] font-medium text-muted-foreground">
                    原有已授权权限
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                    {approvedCaps.map((cap) => (
                      <Badge key={cap} variant="secondary" className="h-5 px-1.5 font-normal">
                        {formatPluginCapabilityLabel(cap, allowlist)}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : declaredCaps.length > 0 ? (
            <div className="flex flex-col gap-1">
              {declaredCaps.map((cap) => (
                <div key={cap} className="flex items-center justify-between gap-2 rounded-md bg-background/70 px-2.5 py-1.5">
                  <span>{formatPluginCapabilityLabel(cap, allowlist)}</span>
                  {isHighRiskPluginCapability(cap) && (
                    <Badge variant="warning" className="h-4 px-1 text-[10px]">
                      高权限
                    </Badge>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <>
              {hookEvents.length > 0 && (
                <div>
                  <span className="font-medium">Hook：</span>
                  <span className="text-muted-foreground">
                    {`执行扩展脚本或发起请求，监听 ${hookEvents.map(formatPluginEventLabel).join("、")}。`}
                  </span>
                </div>
              )}
              {mcpServers.length > 0 && (
                <div>
                  <span className="font-medium">MCP：</span>
                  <span className="text-muted-foreground">
                    启动或连接扩展工具服务（{mcpServers.join("、")}）。
                  </span>
                </div>
              )}
              {skills.length > 0 && (
                <div>
                  <span className="font-medium">技能：</span>
                  <span className="text-muted-foreground">
                    提供 {skills.length} 项预设技能说明。
                  </span>
                </div>
              )}
              {fileViewers.length > 0 && (
                <div>
                  <span className="font-medium">文件打开方式：</span>
                  <span className="text-muted-foreground">
                    {externalOrigins.length > 0
                      ? `打开文件时将把内容发送至 ${externalOrigins.join("、")} 进行渲染，请确认该目标服务可信。`
                      : `纯本地离线沙箱渲染（${fileViewers.flatMap((v) => v.extensions).join("、")}），不访问外部网络。`}
                  </span>
                </div>
              )}
            </>
          )}
          <p className="border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
            安全边界：扩展代码仅限声明的最小权限范围，运行异常或超时将自动暂停，不影响主对话。
          </p>
        </div>

        <AlertDialogFooter className="flex-wrap gap-2">
          <AlertDialogCancel disabled={pending}>取消</AlertDialogCancel>
          {isEscalation && plugin && (plugin.canRollback || plugin.previousVersion) && onRollback && (
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => void onRollback(plugin)}
            >
              <RotateCcwIcon data-icon="inline-start" />
              {plugin.previousVersion ? `回滚至 v${plugin.previousVersion}` : "回滚至上一版本"}
            </Button>
          )}
          <AlertDialogAction
            type="button"
            disabled={pending || !plugin}
            onClick={() => {
              if (plugin) void onConfirm(plugin)
            }}
          >
            {pending && <Spinner data-icon="inline-start" />}
            {isEscalation ? "确认新权限并恢复" : "确认启用"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function PluginRollbackAlertDialog({
  plugin,
  pending = false,
  onOpenChange,
  onConfirm,
}: {
  plugin: PluginView | null
  pending?: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (plugin: PluginView) => void | Promise<void>
}) {
  return (
    <AlertDialog
      open={Boolean(plugin)}
      onOpenChange={(next) => {
        if (pending) return
        if (!next) onOpenChange(false)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            回滚「{plugin?.name || plugin?.id}」至上一版本？
          </AlertDialogTitle>
          <AlertDialogDescription>
            {plugin?.previousVersion
              ? `将切回已缓存的 v${plugin.previousVersion} 版本与原有授权范围，立即生效。`
              : "将切回升级前缓存的上一版本与原有授权范围，立即生效。"}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>取消</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            disabled={pending || !plugin}
            onClick={() => {
              if (plugin) void onConfirm(plugin)
            }}
          >
            {pending && <Spinner data-icon="inline-start" />}
            确认回滚
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function PluginMigrateAlertDialog({
  plugin,
  conflictStrategy,
  hasConflict = false,
  pending = false,
  onStrategyChange,
  onOpenChange,
  onConfirm,
}: {
  plugin: PluginView | null
  conflictStrategy: MigrateConflictStrategy
  hasConflict?: boolean
  pending?: boolean
  onStrategyChange: (strategy: MigrateConflictStrategy) => void
  onOpenChange: (open: boolean) => void
  onConfirm: (plugin: PluginView) => void | Promise<void>
}) {
  const skills = plugin?.capabilities?.skills ?? []
  const mcpServers = plugin?.capabilities?.mcpServers ?? []

  return (
    <AlertDialog
      open={Boolean(plugin)}
      onOpenChange={(next) => {
        if (pending) return
        if (!next) onOpenChange(false)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            将「{plugin?.name || plugin?.id}」的技能与 MCP 迁入技能中心
          </AlertDialogTitle>
          <AlertDialogDescription>
            迁入后可在「技能」页独立编辑内容并按智能体或协作群设置作用域，原插件继续保留。
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="flex flex-col gap-2 rounded-lg bg-muted/30 p-3 text-xs">
          {skills.length > 0 && !plugin?.migratedCapabilities?.skills && (
            <div>
              <span className="font-medium">待迁移技能（{skills.length}）：</span>
              <span className="text-muted-foreground">{skills.join("、")}</span>
            </div>
          )}
          {mcpServers.length > 0 && !plugin?.migratedCapabilities?.mcpServers && (
            <div>
              <span className="font-medium">待迁移 MCP（{mcpServers.length}）：</span>
              <span className="text-muted-foreground">{mcpServers.join("、")}</span>
            </div>
          )}

          <div className="border-t border-border/60 pt-2">
            <div className="mb-1.5 font-medium text-foreground">
              {hasConflict ? "检测到同名技能或 MCP，请选择处理方式：" : "遇到同名配置时的处理方式"}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "skip", label: "跳过同名项" },
                  { id: "rename", label: "重命名保留两份" },
                  { id: "overwrite", label: "覆盖现有配置" },
                ] as const
              ).map((option) => (
                <Button
                  key={option.id}
                  type="button"
                  size="xs"
                  variant={conflictStrategy === option.id ? "default" : "secondary"}
                  disabled={pending}
                  onClick={() => onStrategyChange(option.id)}
                >
                  {option.label}
                </Button>
              ))}
            </div>
          </div>
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>取消</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            disabled={pending || !plugin}
            onClick={() => {
              if (plugin) void onConfirm(plugin)
            }}
          >
            {pending && <Spinner data-icon="inline-start" />}
            开始迁移
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function PluginUninstallAlertDialog({
  plugin,
  pluginsDir,
  pending = false,
  onOpenChange,
  onConfirm,
}: {
  plugin: PluginView | null
  pluginsDir?: string
  pending?: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (plugin: PluginView, deleteFiles: boolean) => void | Promise<void>
}) {
  const isGit = plugin?.source === "git"
  const [deleteFiles, setDeleteFiles] = React.useState(false)

  React.useEffect(() => {
    if (plugin) {
      setDeleteFiles(plugin.source === "git")
    }
  }, [plugin])

  const dirPath = plugin ? getPluginDirPath(plugin, pluginsDir) : ""

  return (
    <AlertDialog
      open={Boolean(plugin)}
      onOpenChange={(next) => {
        if (pending) return
        if (!next) onOpenChange(false)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>卸载「{plugin?.name || plugin?.id}」？</AlertDialogTitle>
          <AlertDialogDescription>
            {isGit
              ? `将立即停用所有扩展能力并删除插件目录 ${dirPath} 与托管配置。`
              : "将立即停用该插件的所有扩展能力并移除托管注册记录。"}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {plugin && !isGit && (
          <Label className="cursor-pointer rounded-lg bg-muted/60 px-3 py-2.5 text-xs font-normal text-foreground">
            <Checkbox
              checked={deleteFiles}
              disabled={pending}
              onCheckedChange={setDeleteFiles}
            />
            <span>同时删除本地目录文件（{dirPath}）</span>
          </Label>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>取消</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="destructive"
            disabled={pending || !plugin}
            onClick={() => {
              if (plugin) void onConfirm(plugin, isGit ? true : deleteFiles)
            }}
          >
            {pending && <Spinner data-icon="inline-start" />}
            {!isGit && deleteFiles ? "卸载并删除文件" : "确认卸载"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function PluginExternalOriginConfirmDialog({
  open,
  pluginName,
  externalOrigins,
  pending = false,
  onOpenChange,
  onConfirm,
}: {
  open: boolean
  pluginName: string
  externalOrigins: string[]
  pending?: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void | Promise<void>
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return
        onOpenChange(next)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <ShieldAlertIcon className="size-4 text-warning" />
            <span>确认外部文件渲染授权</span>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {`保存「${pluginName}」配置后，打开对应文件时将把文件内容发送至以下外部或内网服务进行渲染：`}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="flex flex-col gap-1.5 rounded-lg bg-warning/5 p-3 font-mono text-xs text-foreground">
          {externalOrigins.map((origin) => (
            <div key={origin} className="break-all">
              {origin}
            </div>
          ))}
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>取消</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            disabled={pending}
            onClick={() => void onConfirm()}
          >
            {pending && <Spinner data-icon="inline-start" />}
            确认授权并保存
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
