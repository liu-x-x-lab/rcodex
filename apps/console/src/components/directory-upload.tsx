import * as React from "react"
import { useI18n } from "@/lib/i18n"
import { UploadIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { DirectoryUploads, type SendFile } from "@/lib/directory-uploads"
import {
  getActiveRemoteNode,
  subscribeRemoteNodeSelection,
} from "@/lib/remote-node-selection"
import type { UseLazyFileTreeResult } from "@/hooks/use-lazy-file-tree"
import type { LazyTreeEntry } from "@/lib/lazy-file-tree"

export function useDirectoryUpload<T extends LazyTreeEntry>({
  owner,
  scope,
  label,
  send,
  tree,
  showTree,
}: {
  owner: string
  scope: string
  label: string
  send?: SendFile
  tree: UseLazyFileTreeResult<T>
  showTree: (scope: string) => void
}) {
  const { t } = useI18n()
  const node = React.useSyncExternalStore(
    subscribeRemoteNodeSelection,
    getActiveRemoteNode
  )
  const [directory, setDirectory] = React.useState("")
  const [hover, setHover] = React.useState<string>()
  const [highlight, setHighlight] = React.useState("")
  const [batch, setBatch] = React.useState<DirectoryUploads>()
  const [locate, setLocate] = React.useState<{
    scope: string
    path: string
    file: string
  }>()
  const active = React.useRef<DirectoryUploads | undefined>(undefined)
  const input = React.useRef<HTMLInputElement>(null)
  const picker = React.useRef<((files: File[]) => void) | null>(null)
  const [, notify] = React.useReducer((n) => n + 1, 0)
  const current = React.useRef({ scope, directory })
  React.useLayoutEffect(() => {
    current.current = { scope, directory }
  }, [scope, directory])

  React.useEffect(() => {
    setBatch(undefined)
    setLocate(undefined)
    return () => {
      active.current?.cancel()
      active.current = undefined
      picker.current = null
    }
  }, [owner, node])
  React.useEffect(() => {
    setDirectory("")
    setHover(undefined)
    setHighlight("")
  }, [owner, scope, node])

  React.useEffect(() => {
    if (!locate || locate.scope !== scope) return
    setLocate(undefined)
    setDirectory(locate.path)
    void tree.openRoot(locate.file)
    setHighlight(locate.file)
  }, [locate, scope, tree])

  React.useEffect(() => {
    if (!highlight) return
    const timer = window.setTimeout(() => setHighlight(""), 3500)
    return () => window.clearTimeout(timer)
  }, [highlight])

  async function run(queue: DirectoryUploads, retry = false) {
    await queue.run(notify, retry)
    if (active.current !== queue || current.current.scope !== queue.scope)
      return
    // 断线或取消也可能已经落盘，重读原目录；切换目录不抢焦点。
    await tree.reloadDir(queue.path)
    if (
      active.current !== queue ||
      current.current.scope !== queue.scope ||
      current.current.directory !== queue.path
    )
      return
    const last = queue.items.findLast((item) => item.result)
    if (last) setLocate({ scope, path: queue.path, file: last.result })
  }

  const busy = batch?.running || false
  const blocked = busy || Boolean(batch?.items.some((item) => item.error))
  function start(files: File[], path: string) {
    if (
      !files.length ||
      !send ||
      blocked ||
      active.current?.running ||
      node.signal.aborted
    )
      return
    const queue = new DirectoryUploads(files, path, scope, label, send)
    active.current = queue
    setBatch(queue)
    void run(queue)
  }
  function pick(path: string) {
    if (!send || blocked || !tree.directoryReady(path)) return
    picker.current = (files) => start(files, path)
    input.current?.click()
  }
  const uploadButton = (path: string) => (
    <Button
      type="button"
      variant="outline"
      size="xs"
      disabled={!send || blocked || !tree.directoryReady(path)}
      onClick={() => pick(path)}
    >
      <UploadIcon data-icon="inline-start" />
      上传文件
    </Button>
  )
  const target = (event: React.DragEvent) =>
    (event.target as HTMLElement).closest<HTMLElement>("[data-upload-dir]")
      ?.dataset.uploadDir ?? directory
  const dropProps = {
    onDragOver(event: React.DragEvent) {
      if (!event.dataTransfer.types.includes("Files")) return
      event.preventDefault()
      const path = target(event)
      event.dataTransfer.dropEffect =
        !send || blocked || tree.directoryFailed(path) ? "none" : "copy"
      setHover(event.dataTransfer.dropEffect === "copy" ? path : undefined)
    },
    onDragLeave(event: React.DragEvent) {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null))
        setHover(undefined)
    },
    onDrop(event: React.DragEvent) {
      if (!event.dataTransfer.types.includes("Files")) return
      event.preventDefault()
      event.stopPropagation()
      setHover(undefined)
      const path = target(event)
      if (
        !send ||
        blocked ||
        tree.directoryFailed(path) ||
        !tree.directoryReady("")
      )
        return
      if (
        Array.from(event.dataTransfer.items).some(
          (item) => item.webkitGetAsEntry?.()?.isDirectory
        )
      ) {
        toast.add({ title: "请选择文件，暂不支持上传文件夹", type: "error" })
        return
      }
      selectDir(path)
      start(Array.from(event.dataTransfer.files), path)
    },
  }

  function selectDir(path: string) {
    setDirectory(path)
    if (path && !tree.expandedPaths.has(path)) tree.toggleDir(path)
  }

  const panel = (
    <div className="flex min-w-0 flex-col gap-1 text-xs">
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          picker.current?.(Array.from(e.target.files ?? []))
          e.target.value = ""
        }}
      />
      {send ? (
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate" title={hover ?? directory}>
            {t("上传至")} ./{(hover ?? directory) && (hover ?? directory) + "/"}
          </span>
          {directory && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => selectDir("")}
            >
              根目录
            </Button>
          )}
          {tree.directoryFailed(directory) && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => tree.retryDir(directory)}
            >
              重新加载
            </Button>
          )}
        </div>
      ) : (
        <span className="text-muted-foreground">当前目录只读</span>
      )}
      {batch && (
        <div className="min-w-0 rounded-lg bg-muted/50 px-2 py-1">
          <div className="flex flex-wrap items-center gap-1">
            <span
              className="min-w-0 flex-1 truncate"
              title={batch.label + " ./" + batch.path}
            >
              {batch.items.filter((i) => i.result).length}/{batch.items.length}{" "}
              · {batch.label} ./{batch.path}
            </span>
            {busy ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  batch.cancel()
                  notify()
                }}
              >
                取消剩余
              </Button>
            ) : (
              <>
                {batch.items.some((i) => i.error) && (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => void run(batch, true)}
                  >
                    重试失败项
                  </Button>
                )}
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="关闭上传列表"
                  onClick={() => {
                    active.current = undefined
                    setBatch(undefined)
                  }}
                >
                  <XIcon />
                </Button>
              </>
            )}
          </div>
          <div className="max-h-[18dvh] overflow-y-auto">
            {batch.items.map((item, i) => (
              <div key={i} className="flex flex-wrap items-center gap-1 py-0.5">
                <span className="min-w-0 flex-1 truncate" title={item.name}>
                  {item.name}
                </span>
                {item.result ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      showTree(batch.scope)
                      setLocate({
                        scope: batch.scope,
                        path: batch.path,
                        file: item.result,
                      })
                    }}
                  >
                    查看文件
                  </Button>
                ) : item.error ? (
                  <span className="max-w-[65%] break-words text-destructive">
                    {item.error}
                  </span>
                ) : item.pending ? (
                  <>
                    <span className="tabular-nums">{item.progress}%</span>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={"取消上传 " + item.name}
                      onClick={() => {
                        item.controller.abort()
                        notify()
                      }}
                    >
                      <XIcon />
                    </Button>
                  </>
                ) : (
                  <span>已取消</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
  return {
    panel,
    dropProps,
    button: uploadButton(directory),
    empty: send ? uploadButton("") : null,
    treeProps: {
      uploadDir: send ? directory : undefined,
      hoverDir: hover,
      highlight,
      onSelectDir: send ? selectDir : undefined,
      emptyUpload: send ? uploadButton : undefined,
    },
    canClose: () =>
      !busy || window.confirm(t("关闭将取消剩余上传，已上传的文件会保留。")),
  }
}
