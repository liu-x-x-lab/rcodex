import * as React from "react"
import type { FileOpenActionRequest } from "@/components/file-viewer/file-context-menu"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useRequestEpoch } from "@/hooks/use-request-epoch"
import {
  captureGroupFileScope,
  invalidateBotGroupFile,
  type BotGroupFileLink,
} from "@/lib/botgroup-file-source"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import { GatewayApiError, isAbortError } from "@/lib/gateway-api"
import { platformApi } from "@/lib/platform-api"
import { useI18n } from "@/lib/i18n"

export type OpenResolvedGroupFile = (
  link: BotGroupFileLink,
  resolved: Awaited<ReturnType<BotGroupFileLink["resolve"]>>,
  action?: FileOpenActionRequest
) => Promise<void>

type AccessPrompt = {
  epoch: number
  fileName: string
  root: string
  authorize: () => Promise<void>
}

function suggestedDirectory(error: unknown) {
  if (
    !(error instanceof GatewayApiError) ||
    error.status !== 403 ||
    error.code !== "botgroup_external_root_not_allowed"
  )
    return
  const root = error.details?.suggestedRoot
  // 只接受服务端给出的明确目录，不从消息文本、文件名或错误提示反推权限。
  if (
    typeof root !== "string" ||
    !root.trim() ||
    !/^(?:\/|[a-z]:[/\\]|\\\\)/i.test(root) ||
    /^(?:[a-z]:)?[/\\]*$/i.test(root.trim()) ||
    /[\r\n\0]/.test(root)
  )
    return
  const name = error.details?.fileName
  return { root, fileName: typeof name === "string" ? name.trim() : "" }
}

export function useBotGroupFileAccess(
  groupId: string | undefined,
  openResolved: OpenResolvedGroupFile
) {
  const requests = useRequestEpoch()
  const [prompt, setPrompt] = React.useState<AccessPrompt | null>(null)
  React.useLayoutEffect(() => {
    setPrompt(null)
    return requests.cancel
  }, [groupId, requests])

  const openGroupFile = React.useCallback(
    (link: BotGroupFileLink, action?: FileOpenActionRequest) => {
      if (!groupId || link.groupId !== groupId) return
      const request = requests.begin()
      const sameScope = captureGroupFileScope()
      const current = () => request.isCurrent() && sameScope()
      setPrompt(null)

      async function open(allowPrompt: boolean) {
        let resolving = true
        try {
          const resolved = await link.resolve()
          if (!current()) return
          resolving = false
          await openResolved(link, resolved, action)
        } catch (error) {
          if (!current() || isAbortError(error)) return
          const suggestion =
            resolving && allowPrompt && suggestedDirectory(error)
          if (suggestion) {
            setPrompt({
              epoch: request.epoch,
              root: suggestion.root,
              fileName: suggestion.fileName || link.fileName,
              authorize: async () => {
                if (!request.isCurrent()) return
                if (!sameScope()) {
                  setPrompt(null)
                  return
                }
                await platformApi.addFilesystemRoot(suggestion.root)
                if (!request.isCurrent()) return
                setPrompt(null)
                if (!sameScope()) return
                invalidateBotGroupFile(link.groupId, link.href)
                // 仅重试一次，继续原先的查看方式；再次拒绝时直接提示原因。
                await open(false)
              },
            })
            return
          }
          toast.add({
            title: `无法打开「${link.fileName}」`,
            description:
              error instanceof Error
                ? error.message
                : "请确认该文件仍位于当前群目录内",
            type: "error",
          })
        }
      }
      void open(true)
    },
    [groupId, requests, openResolved]
  )

  return {
    openGroupFile,
    accessDialog: prompt && (
      <FileAccessDialog
        key={prompt.epoch}
        prompt={prompt}
        onCancel={() => {
          requests.cancel()
          setPrompt(null)
        }}
      />
    ),
  }
}

function FileAccessDialog({
  prompt,
  onCancel,
}: {
  prompt: AccessPrompt
  onCancel: () => void
}) {
  const { t } = useI18n()
  const [busy, setBusy] = React.useState(false)
  const lock = React.useRef(false)
  const [error, setError] = React.useState("")
  const [copied, setCopied] = React.useState(false)
  const authorize = async () => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError("")
    try {
      await prompt.authorize()
    } catch (err) {
      lock.current = false
      setBusy(false)
      setError(
        err instanceof Error && err.message ? err.message : "目录授权失败"
      )
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !lock.current) onCancel()
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>允许访问此目录及其子目录？</DialogTitle>
          <DialogDescription className="break-all">
            {prompt.fileName}
          </DialogDescription>
        </DialogHeader>
        <code
          dir="ltr"
          className="max-h-40 overflow-auto rounded-md bg-muted p-3 text-xs break-all whitespace-pre-wrap select-text"
        >
          {prompt.root}
        </code>
        {error && (
          <p role="alert" className="text-sm break-words text-destructive">
            {t(error)}
          </p>
        )}
        <DialogFooter className="flex-wrap">
          <Button
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              try {
                await copyTextToClipboard(prompt.root)
                setCopied(true)
              } catch {
                setError("复制失败，请手动选中复制")
              }
            }}
          >
            {copied ? t("已复制") : t("复制路径")}
          </Button>
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            取消
          </Button>
          <Button disabled={busy} onClick={authorize}>
            {busy && <Spinner />}授权该目录并打开
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
