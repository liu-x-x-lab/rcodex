import * as React from "react"
import { RefreshCwIcon, Trash2Icon } from "lucide-react"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { formatMarketplaceSyncTime, skillMarketplaceApi } from "@/lib/skill-marketplace-api"
import { sourceProblem, validateSourceUrl, type MarketSource } from "@/lib/skill-marketplace-sources"

const api = skillMarketplaceApi.sources

function SourceRow({ source, changed }: { source: MarketSource; changed: () => void }) {
  const [removing, setRemoving] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await action()
      setRemoving(false)
    } catch (err) {
      setRemoving(false)
      setError(err instanceof Error ? err.message : "操作失败")
    } finally {
      changed()
      setBusy(false)
    }
  }
  const problem = error || (source.enabled && source.lastError)
  return <div className="min-w-0 space-y-1 border-b py-2">
    <div className="flex items-center gap-1.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span title={source.name} className="truncate text-sm font-medium">{source.name}</span>
          <Badge variant="secondary">{source.builtin ? "内置" : source.kind === "git_repo" ? "Git" : "JSON"}</Badge>
        </div>
        <div className="truncate text-xs text-muted-foreground" title={source.url}>{source.url}</div>
        {source.enabled && <div className="text-xs text-muted-foreground tabular-nums">
          {source.syncing ? "同步中…" : source.lastError && !source.lastSyncedAt ? "同步失败" : source.stale ? "缓存" : formatMarketplaceSyncTime(source.lastSyncedAt)} · {source.skillCount}
          {source.truncated && <span>仅显示部分结果</span>}
        </div>}
      </div>
      {busy && <Spinner />}
      {!source.builtin && <Switch size="sm" checked={source.enabled} disabled={busy}
        aria-label={source.name} onCheckedChange={value => void run(() => api.toggle(source.id, value))} />}
      <Button size="icon-sm" variant="ghost" aria-label="刷新市场源" title={source.name}
        disabled={busy || !source.enabled || source.syncing} onClick={() => void run(() => api.refresh(source.id))}>
        <RefreshCwIcon className={source.syncing ? "motion-safe:animate-spin" : ""} />
      </Button>
      {!source.builtin && !source.preset && <Button size="icon-sm" variant="ghost" aria-label="移除市场源"
        disabled={busy} onClick={() => setRemoving(true)}><Trash2Icon /></Button>}
    </div>
    {problem && <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
      <span className="min-w-0 flex-1 break-all">{sourceProblem(problem)}</span>
      {source.enabled && <Button variant="outline" size="xs" disabled={busy || source.syncing}
        onClick={() => void run(() => api.refresh(source.id))}>重试</Button>}
    </div>}
    <ConfirmAlertDialog open={removing} onOpenChange={setRemoving} pending={busy}
      title="移除市场源？" description={source.name + " · " + "移除后不会删除已安装的技能。"}
      confirmLabel="移除" onConfirm={() => run(() => api.remove(source.id))} />
  </div>
}

export function MarketSourcesDialog({ open, onOpenChange, sources, changed, error, limit }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  sources: MarketSource[]
  changed: () => void
  error: string
  limit: number
}) {
  const [url, setUrl] = React.useState("")
  const [name, setName] = React.useState("")
  const [branch, setBranch] = React.useState("")
  const [root, setRoot] = React.useState("")
  const [problem, setProblem] = React.useState("")
  const [adding, setAdding] = React.useState(false)
  const pending = React.useRef<AbortController | null>(null)
  const git = /^https:\/\//i.test(url.trim()) && !/\.json(?:[?#]|$)/i.test(url.trim())
  const cancel = () => {
    pending.current?.abort()
    pending.current = null
    setAdding(false)
  }
  React.useEffect(() => () => pending.current?.abort(), [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (pending.current) return
    const reason = validateSourceUrl(url, sources)
    setProblem(reason)
    if (reason) return
    const controller = new AbortController()
    pending.current = controller
    setAdding(true)
    try {
      await api.add({ name: name.trim() || undefined, url: url.trim(),
        gitRef: git && branch.trim() || undefined,
        scanRoots: git && root.trim() ? [root.trim()] : undefined }, controller.signal)
      if (controller.signal.aborted) return
      setName("")
      setUrl("")
      setBranch("")
      setRoot("")
      changed()
    } catch (err) {
      if (!controller.signal.aborted) setProblem(err instanceof Error ? err.message : "添加失败")
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setAdding(false)
      }
    }
  }

  return <Dialog open={open} onOpenChange={value => {
    if (!value) cancel()
    onOpenChange(value)
  }}>
    <DialogContent className="sm:max-w-xl">
      <DialogHeader><DialogTitle>管理市场源</DialogTitle></DialogHeader>
      <div className="min-w-0 max-h-[75vh] overflow-y-auto pr-1">
        {error && <div role="alert" className="text-sm text-destructive">{error}
          <Button size="xs" variant="ghost" onClick={changed}>重试</Button></div>}
        {[...sources].sort((a,b) => Number(b.builtin) - Number(a.builtin) || Number(b.enabled) - Number(a.enabled))
          .map(source => <SourceRow key={source.id} source={source} changed={changed} />)}
        <form onSubmit={submit} className="mt-3 space-y-3">
          <h3 className="text-sm font-medium">添加自定义市场源</h3>
          {problem && <p role="alert" className="break-all text-xs text-destructive">{problem}</p>}
          <FieldGroup className="gap-2">
            <Field><FieldLabel htmlFor="market-url">JSON 索引或 Git 仓库地址</FieldLabel>
              <Input id="market-url" required maxLength={512} disabled={adding} placeholder="https://"
                value={url} onChange={e => setUrl(e.target.value)} /></Field>
            <Field><FieldLabel htmlFor="market-name">显示名称（可选）</FieldLabel>
              <Input id="market-name" maxLength={80} disabled={adding} value={name} onChange={e => setName(e.target.value)} /></Field>
            {git && <div className="grid grid-cols-2 gap-2">
              <Field><FieldLabel htmlFor="market-branch">分支（可选）</FieldLabel>
                <Input id="market-branch" disabled={adding} value={branch} onChange={e => setBranch(e.target.value)} /></Field>
              <Field><FieldLabel htmlFor="market-root">子目录（可选）</FieldLabel>
                <Input id="market-root" disabled={adding} value={root} onChange={e => setRoot(e.target.value)} /></Field>
            </div>}
          </FieldGroup>
          <div className="flex items-center justify-end gap-2">
            {sources.length >= limit && <span className="text-xs">市场源数量已达上限</span>}
            {adding && <Button type="button" size="sm" variant="outline" onClick={cancel}>取消</Button>}
            <Button type="submit" size="sm" disabled={adding || sources.length >= limit}>{adding ? "校验中…" : "添加市场源"}</Button>
          </div>
        </form>
      </div>
    </DialogContent>
  </Dialog>
}
