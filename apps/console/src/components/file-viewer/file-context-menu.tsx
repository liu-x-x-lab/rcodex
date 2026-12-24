import { copyTextToClipboard } from "@/lib/clipboard-files"
import { ensureLocalAppOpenState, getLocalAppOpenEnabled, subscribeLocalAppOpenEnabled } from "@/lib/local-app-open-state"
import * as React from "react"
import {
  CheckIcon,
  Code2Icon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FolderSearchIcon,
  MonitorIcon,
  PlayIcon,
  PuzzleIcon,
  SparklesIcon,
} from "lucide-react"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { toast } from "@/components/ui/toast"
import {
  DESKTOP_SYSTEM_APP,
  isLikelyTextFile,
  matchFileViewers,
  setDefaultViewerPreference,
  useDefaultViewerPreference,
  usePluginFileViewers,
  type MatchedFileViewer,
} from "@/lib/file-viewer-registry"
import { pluginsApi, type PluginView } from "@/lib/plugins-api"
import {
  canOpenFileWithSystemApp,
  getDesktopFileCapabilities,
  openFileInDesktop,
  subscribeDesktopFileCapabilities,
  type DesktopFileAction,
} from "@/lib/desktop-file-actions"
import type { FileActionSource } from "@/lib/file-viewer-source"
import { canOpenGroupFileLocally, openGroupFileLocally } from "@/lib/botgroup-file-source"
import { cn } from "@/lib/utils"

export const OPEN_SYSTEM_PLUGINS_EVENT = "rcodex:open-system-plugins"

export function navigateToSystemPlugins(highlightPluginId?: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(OPEN_SYSTEM_PLUGINS_EVENT, {
        detail: { pluginId: highlightPluginId },
      })
    )
  }
}

export type FileOpenActionRequest =
  | { kind: "viewer"; match: MatchedFileViewer }
  | { kind: "source" }

function formatModeShortLabel(mode: "offline" | "self-hosted" | "public"): string {
  if (mode === "self-hosted") return "内网"
  if (mode === "public") return "外部"
  return "离线"
}

function formatByteSize(bytes?: number | null): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

interface SharedMenuHandlers {
  source: FileActionSource
  onOpen: (req: FileOpenActionRequest) => void
  onRequestPermissionEnable?: (plugin: PluginView, match: MatchedFileViewer) => void
}

export function useFileMenuState(source: FileActionSource) {
  const { plugins, refresh } = usePluginFileViewers()
  const capabilities = React.useSyncExternalStore(subscribeDesktopFileCapabilities, getDesktopFileCapabilities)
  const matchResult = React.useMemo(
    () => matchFileViewers(source.fileName, plugins),
    [source.fileName, plugins]
  )
  const defaultKey = useDefaultViewerPreference(matchResult.matchedExtension)
  const preferred = matchResult.enabledMatches.find((item) => item.key === defaultKey) ?? matchResult.enabledMatches[0]
  const enabled = React.useSyncExternalStore(subscribeLocalAppOpenEnabled, getLocalAppOpenEnabled)
  const local = canOpenGroupFileLocally(source)
  React.useEffect(() => {
    if (local && defaultKey === DESKTOP_SYSTEM_APP) void ensureLocalAppOpenState()
  }, [local, defaultKey])
  const probeOnOpen = (open: boolean) => {
    if (open && local) void ensureLocalAppOpenState()
  }
  const systemAppOpen = (local && enabled) || Boolean(source.resolveDesktopTarget && canOpenFileWithSystemApp(source.fileName))
  const desktopDefault = systemAppOpen && defaultKey === DESKTOP_SYSTEM_APP
  const revealLabel = source.resolveDesktopTarget && capabilities.canRevealInFolder
    ? capabilities.platform === "darwin" ? "在访达中显示"
      : capabilities.platform === "win32" ? "在资源管理器中显示" : "在文件夹中显示"
    : null
  const textReadable = isLikelyTextFile(source.fileName)
  return { refresh, matchResult, preferred, textReadable, probeOnOpen, systemAppOpen, desktopDefault, revealLabel }
}

async function handleEnableDisabledViewer(
  match: MatchedFileViewer,
  onOpen: (req: FileOpenActionRequest) => void,
  refresh: () => Promise<PluginView[]>,
  onRequestPermissionEnable?: (plugin: PluginView, match: MatchedFileViewer) => void
) {
  if (match.plugin.needsPermissionConfirm) {
    if (onRequestPermissionEnable) {
      onRequestPermissionEnable(match.plugin, match)
      return
    }
    const origins = match.plugin.externalOrigins ?? []
    const tip =
      origins.length > 0
        ? `该插件将连接 ${origins.join("、")}，是否确认启用并打开？`
        : `确认启用插件「${match.pluginName}」并打开文件？`
    if (!window.confirm(tip)) return
  }

  try {
    const resp = await pluginsApi.enable(match.pluginId, match.plugin.needsPermissionConfirm)
    await refresh()
    const enabledPlugin = resp.plugin ?? { ...match.plugin, enabled: true }
    const nextViewer =
      enabledPlugin.capabilities?.fileViewers?.find((v) => v.id === match.viewer.id) ??
      match.viewer
    onOpen({
      kind: "viewer",
      match: { ...match, plugin: enabledPlugin, viewer: nextViewer },
    })
  } catch (err) {
    toast.add({
      title: "启用插件失败",
      description: err instanceof Error ? err.message : "请前往插件中心检查配置",
      type: "error",
    })
  }
}

async function copyFilePath(source: FileActionSource) {
  const target = source.displayPath || source.fileName
  try {
    await copyTextToClipboard(target)
    toast.add({ title: "已复制文件路径", type: "success" })
  } catch {
    toast.add({ title: "复制路径失败", type: "error" })
  }
}

function triggerDownload(source: FileActionSource) {
  void source.downloadOriginal().catch((err) => {
    toast.add({
      title: "下载文件失败",
      description: err instanceof Error ? err.message : "请稍后重试",
      type: "error",
    })
  })
}

export async function runDesktopFileAction(source: FileActionSource, action: DesktopFileAction) {
  if (!source.resolveDesktopTarget) return
  try {
    if (action === "default" && !canOpenFileWithSystemApp(source.fileName)) {
      await openGroupFileLocally(source)
    } else {
      await openFileInDesktop(action, source.resolveDesktopTarget)
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return
    toast.add({
      title: action === "default" ? "无法在本机打开文件" : "无法在本机定位文件",
      description: err instanceof Error ? err.message : "请稍后重试",
      type: "error",
    })
  }
}

function persistDefault(ext: string, key: string, label: string) {
  setDefaultViewerPreference(ext, key)
  toast.add({ title: `已将 ${label} 设为 ${ext} 默认`, type: "success" })
}

function buildHeaderLabel(source: FileActionSource): string {
  const sizeText = formatByteSize(source.sizeBytes)
  return sizeText ? `${source.fileName} · ${sizeText}` : source.fileName
}

export function FileContextMenu({
  source,
  onOpen,
  onRequestPermissionEnable,
  children,
  className,
  inline = false,
}: SharedMenuHandlers & {
  children: React.ReactNode
  className?: string
  /** 行内文流模式：以 span 替代默认块级 div，避免段落/列表内的文件链接被迫换行。 */
  inline?: boolean
}) {
  const { refresh, matchResult, preferred, textReadable, probeOnOpen, systemAppOpen, desktopDefault, revealLabel } = useFileMenuState(source)
  const { enabledMatches, disabledMatches, matchedExtension } = matchResult
  const headerLabel = buildHeaderLabel(source)

  return (
    <ContextMenu onOpenChange={probeOnOpen}>
      <ContextMenuTrigger
        render={inline ? <span /> : undefined}
        className={inline ? cn("inline-flex max-w-full align-baseline", className) : className}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-64">
        <ContextMenuGroup>
          <ContextMenuLabel className="truncate font-mono text-[11px] font-normal text-muted-foreground">
            {headerLabel}
          </ContextMenuLabel>
        </ContextMenuGroup>
        <ContextMenuSeparator />

        {/* 首选主动作：命中插件透出默认预览，无插件时退化为查看源码或下载 */}
        {preferred ? (
          <ContextMenuItem onClick={() => onOpen({ kind: "viewer", match: preferred })}>
            <EyeIcon />
            <span className="truncate">用 {preferred.viewer.title} 打开</span>
            {!desktopDefault && (
              <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                默认 · {formatModeShortLabel(preferred.viewer.effectiveMode)}
              </span>
            )}
          </ContextMenuItem>
        ) : textReadable ? (
          <ContextMenuItem onClick={() => onOpen({ kind: "source" })}>
            <Code2Icon />
            <span>查看源码</span>
          </ContextMenuItem>
        ) : null}
        {systemAppOpen && (
          <ContextMenuItem onClick={() => void runDesktopFileAction(source, "default")}>
            <MonitorIcon />
            <span>用本机默认应用打开</span>
            {desktopDefault && <CheckIcon className="ml-auto" />}
          </ContextMenuItem>
        )}
        {revealLabel && (
          <ContextMenuItem onClick={() => void runDesktopFileAction(source, "reveal")}>
            <FolderSearchIcon />
            <span>{revealLabel}</span>
          </ContextMenuItem>
        )}

        {/* 二级子菜单：打开方式 */}
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <SparklesIcon />
            <span>打开方式</span>
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-60">
            {systemAppOpen && (<ContextMenuItem onClick={() => void runDesktopFileAction(source, "default")}>
              <MonitorIcon />
              <span>打开默认应用程序</span>
              {desktopDefault && <CheckIcon className="ml-auto" />}
            </ContextMenuItem>)}
            {enabledMatches.map((item) => {
              const isSelected = !desktopDefault && preferred?.key === item.key
              return (
                <ContextMenuItem
                  key={item.key}
                  onClick={() => onOpen({ kind: "viewer", match: item })}
                >
                  <CheckIcon className={isSelected ? "opacity-100" : "opacity-0"} />
                  <span className="truncate">{item.viewer.title}</span>
                  <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                    {formatModeShortLabel(item.viewer.effectiveMode)}
                  </span>
                </ContextMenuItem>
              )
            })}

            {enabledMatches.length === 0 && disabledMatches.length > 0 && (
              <>
                {disabledMatches.map((item) => (
                  <ContextMenuItem
                    key={item.key}
                    onClick={() =>
                      void handleEnableDisabledViewer(
                        item,
                        onOpen,
                        refresh,
                        onRequestPermissionEnable
                      )
                    }
                  >
                    <PlayIcon />
                    <span className="truncate">启用「{item.viewer.title}」并打开</span>
                  </ContextMenuItem>
                ))}
                <ContextMenuSeparator />
              </>
            )}

            {textReadable && (
              <ContextMenuItem onClick={() => onOpen({ kind: "source" })}>
                <Code2Icon />
                <span>纯文本 / 源码</span>
              </ContextMenuItem>
            )}

            {matchedExtension && (systemAppOpen || enabledMatches.length > 0) && (
              <ContextMenuSub>
                <ContextMenuSubTrigger>
                  <SparklesIcon />
                  <span>设为 {matchedExtension} 默认</span>
                </ContextMenuSubTrigger>
                <ContextMenuSubContent className="w-56">
                  {enabledMatches.map((item) => (
                    <ContextMenuItem key={item.key} onClick={() => persistDefault(matchedExtension, item.key, item.viewer.title)}>
                      <CheckIcon className={!desktopDefault && preferred?.key === item.key ? "opacity-100" : "opacity-0"} />
                      <span className="truncate">{item.viewer.title}</span>
                    </ContextMenuItem>
                  ))}
                  {systemAppOpen && (
                    <ContextMenuItem onClick={() => persistDefault(matchedExtension, DESKTOP_SYSTEM_APP, "本机默认应用")}>
                      <CheckIcon className={desktopDefault ? "opacity-100" : "opacity-0"} />
                      <span>本机默认应用</span>
                    </ContextMenuItem>
                  )}
                </ContextMenuSubContent>
              </ContextMenuSub>
            )}

            <ContextMenuSeparator />
            <ContextMenuItem
              onClick={() =>
                navigateToSystemPlugins(preferred?.pluginId ?? disabledMatches[0]?.pluginId)
              }
            >
              <PuzzleIcon />
              <span>
                {enabledMatches.length === 0 && disabledMatches.length === 0
                  ? "前往插件中心添加…"
                  : "管理文件打开插件…"}
              </span>
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>

        <ContextMenuSeparator />

        {source.onLocateInSheet && (
          <ContextMenuItem onClick={() => source.onLocateInSheet?.()}>
            <FolderSearchIcon />
            <span>在文件抽屉中定位</span>
          </ContextMenuItem>
        )}
        <ContextMenuItem onClick={() => triggerDownload(source)}>
          <DownloadIcon />
          <span>下载到本地</span>
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void copyFilePath(source)}>
          <CopyIcon />
          <span>复制文件路径</span>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** 显式按钮触发的同构「打开方式」菜单（用于交付卡分体 ▾ 与文件树行尾 ⋯）。 */
export function FileOpenWithDropdown({
  source,
  onOpen,
  onRequestPermissionEnable,
  trigger,
  align = "end",
}: SharedMenuHandlers & {
  trigger: React.ReactElement
  align?: "start" | "end" | "center"
}) {
  const { refresh, matchResult, preferred, textReadable, probeOnOpen, systemAppOpen, desktopDefault, revealLabel } = useFileMenuState(source)
  const { enabledMatches, disabledMatches, matchedExtension } = matchResult

  return (
    <DropdownMenu onOpenChange={probeOnOpen}>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align={align} className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate font-mono text-[11px] font-normal text-muted-foreground">
            {buildHeaderLabel(source)}
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />

        {systemAppOpen && (<DropdownMenuItem onClick={() => void runDesktopFileAction(source, "default")}>
          <MonitorIcon />
          <span>打开默认应用程序</span>
          {desktopDefault && <CheckIcon className="ml-auto" />}
        </DropdownMenuItem>)}
        {enabledMatches.map((item) => {
          const isSelected = !desktopDefault && preferred?.key === item.key
          return (
            <DropdownMenuItem
              key={item.key}
              onClick={() => onOpen({ kind: "viewer", match: item })}
            >
              <CheckIcon className={isSelected ? "opacity-100" : "opacity-0"} />
              <span className="truncate">{item.viewer.title}</span>
              <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                {formatModeShortLabel(item.viewer.effectiveMode)}
              </span>
            </DropdownMenuItem>
          )
        })}

        {revealLabel && (
          <DropdownMenuItem onClick={() => void runDesktopFileAction(source, "reveal")}>
            <FolderSearchIcon />
            <span>{revealLabel}</span>
          </DropdownMenuItem>
        )}

        {enabledMatches.length === 0 && disabledMatches.length > 0 && (
          <>
            {disabledMatches.map((item) => (
              <DropdownMenuItem
                key={item.key}
                onClick={() =>
                  void handleEnableDisabledViewer(
                    item,
                    onOpen,
                    refresh,
                    onRequestPermissionEnable
                  )
                }
              >
                <PlayIcon />
                <span className="truncate">启用「{item.viewer.title}」并打开</span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </>
        )}

        {textReadable && (
          <DropdownMenuItem onClick={() => onOpen({ kind: "source" })}>
            <Code2Icon />
            <span>查看纯文本 / 源码</span>
          </DropdownMenuItem>
        )}

        {matchedExtension && (systemAppOpen || enabledMatches.length > 0) && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <SparklesIcon />
              <span>设为 {matchedExtension} 默认</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-52">
              {enabledMatches.map((item) => (
                <DropdownMenuItem
                  key={item.key}
                  onClick={() => persistDefault(matchedExtension, item.key, item.viewer.title)}
                >
                  <CheckIcon className={!desktopDefault && preferred?.key === item.key ? "opacity-100" : "opacity-0"} />
                  <span className="truncate">{item.viewer.title}</span>
                </DropdownMenuItem>
              ))}
              {systemAppOpen && (
                <DropdownMenuItem onClick={() => persistDefault(matchedExtension, DESKTOP_SYSTEM_APP, "本机默认应用")}>
                  <CheckIcon className={desktopDefault ? "opacity-100" : "opacity-0"} />
                  <span>本机默认应用</span>
                </DropdownMenuItem>
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}

        <DropdownMenuSeparator />
        {source.onLocateInSheet && (
          <DropdownMenuItem onClick={() => source.onLocateInSheet?.()}>
            <FolderSearchIcon />
            <span>在文件抽屉中定位</span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => triggerDownload(source)}>
          <DownloadIcon />
          <span>下载到本地</span>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void copyFilePath(source)}>
          <CopyIcon />
          <span>复制文件路径</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() =>
            navigateToSystemPlugins(enabledMatches[0]?.pluginId ?? disabledMatches[0]?.pluginId)
          }
        >
          <PuzzleIcon />
          <span>
            {enabledMatches.length === 0 && disabledMatches.length === 0
              ? "前往插件中心添加…"
              : "管理文件打开插件…"}
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
