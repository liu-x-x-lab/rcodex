import * as React from "react"
import { FileTextIcon, FolderOpenIcon, HomeIcon, PaperclipIcon } from "lucide-react"
import {
  EntityFilesSheet,
  triggerBlobDownload,
  type EntityFileScopeTab,
  type EntityFilesAdapter,
  type EntitySelectedFileTarget,
} from "@/components/entity-files-sheet"
import {
  gatewayApi,
  type BotGroupFileScope,
  type TaskBotFileScope,
} from "@/lib/gateway-api"

export type BotGroupSelectedFileTarget = EntitySelectedFileTarget<BotGroupFileScope>
export type TaskBotSelectedFileTarget = EntitySelectedFileTarget<TaskBotFileScope>

/** 通过带鉴权的 BOT 群流式下载接口保存文件到本地，不依赖任何会话。 */
export async function triggerBotGroupFileDownload(
  groupId: string,
  scope: BotGroupFileScope,
  filePath: string,
  displayName?: string
): Promise<void> {
  const blob = await gatewayApi.downloadBotGroupFile(groupId, scope, filePath)
  triggerBlobDownload(blob, displayName || filePath.split("/").pop() || "download")
}

/** 通过带鉴权的单个小助手流式下载接口保存文件到本地，不依赖任何会话。 */
export async function triggerTaskBotFileDownload(
  botId: string,
  scope: TaskBotFileScope,
  filePath: string,
  displayName?: string
): Promise<void> {
  const blob = await gatewayApi.downloadTaskBotFile(botId, scope, filePath)
  triggerBlobDownload(blob, displayName || filePath.split("/").pop() || "download")
}

/** BOT 群独立文件查看与下载抽屉（支持工作区/独立交付目录与群附件）。 */
export function BotGroupFilesSheet({
  open,
  onOpenChange,
  groupId,
  groupName,
  workspacePath,
  initialFile,
  onOpenFileLink,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  groupId: string
  groupName: string
  workspacePath?: string
  initialFile?: BotGroupSelectedFileTarget | null
  onOpenFileLink?: (href: string, label: string) => void
}) {
  const scopes = React.useMemo<EntityFileScopeTab<BotGroupFileScope>[]>(() => {
    const list: EntityFileScopeTab<BotGroupFileScope>[] = [
      {
        value: "workspace",
        label: workspacePath ? "工作区" : "交付目录",
        icon: FolderOpenIcon,
        description: workspacePath || "群独立交付工作区（无需绑定会话或代码仓库）",
        emptyDescription: "群成员生成的报告、文档、演示稿或代码文件会保存在这里。",
      },
    ]
    if (workspacePath) {
      list.push({
        value: "deliverables",
        label: "交付物",
        icon: FileTextIcon,
        description: "群独立交付目录（交互稿、视觉原型与方案文档，与代码仓隔离）",
        emptyDescription: "设计、产品与评审成员生成的交互稿、视觉原型或文档会保存在这里。",
      })
    }
    list.push({
      value: "attachments",
      label: "群附件",
      icon: PaperclipIcon,
      description: "群聊上传附件（可直接预览或下载）",
      emptyDescription: "在群聊中上传的文件与图片会集中显示在这里。",
    })
    return list
  }, [workspacePath])

  const adapter = React.useMemo<EntityFilesAdapter<BotGroupFileScope>>(
    () => ({
      groupId,
      allowWorkspaceWriteback: false,
      upload: scope => scope === "attachments" ? undefined :
        item => gatewayApi.uploadBotGroupFile(groupId, scope, item),
      resolveDesktopTarget: (scope, path, fileName) => ({ kind: "botgroup", groupId, file: { scope, path }, fileName }),
      listDir: async (scope, relPath, signal) => {
        const resp = await gatewayApi.listBotGroupFiles(groupId, { scope, path: relPath, signal })
        return {
          entries: Array.isArray(resp.listing?.entries) ? resp.listing.entries : [],
          parentPath: resp.listing?.parentPath ?? null,
          truncated: Boolean(resp.listing?.truncated),
        }
      },
      readText: (scope, filePath, signal) =>
        gatewayApi.readBotGroupFileContent(groupId, scope, filePath, signal),
      downloadBlob: (scope, filePath, opts) =>
        gatewayApi.downloadBotGroupFile(groupId, scope, filePath, opts),
    }),
    [groupId]
  )
  const initialTarget = React.useMemo(() => initialFile?.scope === "deliverables" && !workspacePath
    ? { ...initialFile, scope: "workspace" as const }
    : initialFile, [initialFile, workspacePath])

  return (
    <EntityFilesSheet
      open={open}
      onOpenChange={onOpenChange}
      entityKey={`group:${groupId}:${workspacePath ?? ""}`}
      title="群文件"
      entityName={groupName}
      scopes={scopes}
      defaultScope="workspace"
      adapter={adapter}
      initialFile={initialTarget}
      onOpenFileLink={onOpenFileLink}
    />
  )
}

/** 单个小助手独立文件查看与下载抽屉（支持绑定工作区与小助手专属目录，严禁暴露凭据文件）。 */
export function TaskBotFilesSheet({
  open,
  onOpenChange,
  botId,
  botName,
  workspacePath,
  initialFile,
  onOpenFileLink,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  botId: string
  botName: string
  workspacePath?: string
  initialFile?: TaskBotSelectedFileTarget | null
  onOpenFileLink?: (href: string, label: string) => void
}) {
  const scopes = React.useMemo<EntityFileScopeTab<TaskBotFileScope>[]>(() => {
    const list: EntityFileScopeTab<TaskBotFileScope>[] = [
      {
        value: "workspace",
        label: workspacePath ? "工作区" : "专属目录",
        icon: FolderOpenIcon,
        description: workspacePath || "智能体独立交付与知识目录（不依赖会话）",
        emptyDescription: "智能体生成的报告、演示稿、表格或文档文件会保存在这里。",
      },
    ]
    if (workspacePath) {
      list.push({
        value: "home",
        label: "专属目录",
        icon: HomeIcon,
        description: "智能体个人知识库、记忆与交付文件目录",
        emptyDescription: "智能体专属目录下暂无可展示的文件。",
      })
    }
    return list
  }, [workspacePath])

  const adapter = React.useMemo<EntityFilesAdapter<TaskBotFileScope>>(
    () => ({
      upload: scope => scope === "workspace" && workspacePath?.trim()
        ? item => gatewayApi.uploadTaskBotFile(botId, item) : undefined,
      listDir: async (scope, relPath, signal) => {
        const resp = await gatewayApi.listTaskBotFiles(botId, { scope, path: relPath, signal })
        return {
          entries: Array.isArray(resp.listing?.entries) ? resp.listing.entries : [],
          parentPath: resp.listing?.parentPath ?? null,
          truncated: Boolean(resp.listing?.truncated),
        }
      },
      readText: (scope, filePath, signal) =>
        gatewayApi.readTaskBotFileContent(botId, scope, filePath, signal),
      downloadBlob: (scope, filePath, opts) =>
        gatewayApi.downloadTaskBotFile(botId, scope, filePath, opts),
    }),
    [botId, workspacePath]
  )

  return (
    <EntityFilesSheet
      open={open}
      onOpenChange={onOpenChange}
      entityKey={`bot:${botId}:${workspacePath ?? ""}`}
      title="智能体文件"
      entityName={botName}
      scopes={scopes}
      defaultScope="workspace"
      adapter={adapter}
      initialFile={initialFile}
      onOpenFileLink={onOpenFileLink}
    />
  )
}
