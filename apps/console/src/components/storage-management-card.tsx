import { DiskWarning } from "@/components/disk-warning"
import * as React from "react"
import { RefreshCwIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Switch } from "@/components/ui/switch"
import { Spinner } from "@/components/ui/spinner"
import {
  gatewayApi,
  GatewayApiError,
  type StorageCleanupCategory,
  type StorageCleanupResponse,
  type StorageCleanupRequest,
  type StoragePolicy,
  type StorageSummaryResponse,
} from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"
import { formatDiskBytes as size } from "@/lib/managed-workspace-root"

type Category = StorageSummaryResponse["categories"][number]
const colors: Record<Category["id"], string> = {
  plugins: "bg-chart-1",
  profile_cache: "bg-chart-2",
  history_backups: "bg-chart-3",
  botgroup_worktrees: "bg-chart-4",
  botgroup_archives: "bg-chart-5",
  sessions_and_logs: "bg-muted-foreground",
}

function canClean(c: Category): c is Category & { id: StorageCleanupCategory } {
  return (
    c.autoCleanable &&
    c.riskLevel === "safe" &&
    c.reclaimableBytes > 0 &&
    (c.id === "plugins" ||
      c.id === "profile_cache" ||
      c.id === "history_backups")
  )
}

function FileRow({
  item,
}: {
  item: { label: string; path: string; bytes: number }
}) {
  return (
    <li className="flex flex-wrap justify-between gap-2 py-1 text-xs">
      <span className="min-w-0 flex-1 break-all">
        {item.label}
        {item.path !== item.label && (
          <span className="block text-muted-foreground">{item.path}</span>
        )}
      </span>
      <span className="tabular-nums">{size(item.bytes)}</span>
    </li>
  )
}

function CleanupReport({ result }: { result: StorageCleanupResponse }) {
  const { t } = useI18n()
  const preview = result.mode === "dry_run"
  return (
    <div
      className="grid min-w-0 gap-2 rounded-xl bg-muted/50 p-3 text-sm"
      role="status"
    >
      {preview ? (
        <>
          <p className="text-xs text-muted-foreground">
            清理时会重新检查所选分类，实际清单可能变化。
          </p>
          <strong>
            {t("待清理项")} {result.totalPlannedCount} · {t("预计释放")}{" "}
            {size(result.estimatedBytes)}
          </strong>
          {result.totalPlannedCount > result.plannedItems.length && (
            <span className="text-xs text-muted-foreground">
              {t("仅显示前")} {result.plannedItems.length} {t("项")}
            </span>
          )}
          <ul className="max-h-52 overflow-auto">
            {result.plannedItems.slice(0, 100).map((item, i) => (
              <FileRow key={i} item={item} />
            ))}
          </ul>
        </>
      ) : (
        <strong>
          {t("已清理")} {result.deletedCount} · {t("已释放")}{" "}
          {size(result.reclaimedBytes)}
        </strong>
      )}
      {(result.skipped.length > 0 || result.errors.length > 0) && (
        <details className="text-warning-foreground">
          <summary className="cursor-pointer">
            {t("已跳过")} {result.skipped.length} · {t("失败")}{" "}
            {result.errors.length}
          </summary>
          <ul className="max-h-40 overflow-auto text-xs break-all">
            {result.errors.map((error, i) => (
              <li key={i}>{error}</li>
            ))}
            {result.skipped.map((item, i) => (
              <li key={i}>
                {item.path} · {item.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

export function StorageManagementCard() {
  const { t, dateLocale } = useI18n()
  const [data, setData] = React.useState<StorageSummaryResponse>()
  const [selected, setSelected] = React.useState<StorageCleanupCategory[]>([])
  const [result, setResult] = React.useState<StorageCleanupResponse>()
  const feedback = React.useRef<HTMLDivElement>(null)
  const [error, setError] = React.useState("")
  const [savingWorktree, setSavingWorktree] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const lock = React.useRef(false)
  const mounted = React.useRef(false)
  const preview = result?.mode === "dry_run"
  const locked = busy || preview
  const [scanAttempts, setScanAttempts] = React.useState(0)

  // 长清单插入后让键盘焦点落在预览说明，避免直接跳到破坏性操作。
  React.useEffect(() => {
    if (result || error) feedback.current?.focus()
  }, [result, error])

  // 同步锁覆盖点击到 React 提交禁用态之间的间隙；写操作不自动重试。
  const run = React.useCallback(async (work: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError("")
    try {
      await work()
    } catch (e) {
      if (!mounted.current) return
      setError(
        e instanceof GatewayApiError && e.status === 409
          ? "已有清理任务正在执行，请稍后再试"
          : e instanceof Error
            ? e.message
            : "操作失败，请重试"
      )
    } finally {
      lock.current = false
      if (mounted.current) setBusy(false)
    }
  }, [])

  const load = React.useCallback(async (refresh: boolean) => {
    const summary = await gatewayApi.getStorageSummary(refresh)
    if (!mounted.current) return
    setData(summary)
    setSelected((prev) =>
      prev.filter((id) =>
        summary.categories.some((c) => c.id === id && canClean(c))
      )
    )
  }, [])
  React.useEffect(() => {
    mounted.current = true
    void run(() => load(false))
    return () => {
      mounted.current = false
    }
  }, [load, run])

  // 后台扫描只在管理页有限次读取缓存，不重复触发扫描。
  React.useEffect(() => {
    if (!data?.scanning || busy || error || scanAttempts >= 10) return
    const timer = window.setTimeout(() => {
      setScanAttempts((n) => n + 1)
      void run(() => load(false))
    }, 3000)
    return () => window.clearTimeout(timer)
  }, [data, busy, error, scanAttempts, run, load])

  const updatePolicy = (patch: Partial<StoragePolicy>) =>
    run(async () => {
      const worktree = patch.autoReclaimWorktrees !== undefined || patch.worktreeIdleDays !== undefined
      if (worktree) setSavingWorktree(true)
      const { policy } = await gatewayApi.updateStoragePolicy(patch).finally(() => {
        if (worktree && mounted.current) setSavingWorktree(false)
      })
      if (!mounted.current) return
      setData((prev) => prev && { ...prev, policy })
      setResult(undefined)
      if (patch.keepPluginVersions !== undefined) {
        setScanAttempts(0)
        await load(true)
      }
    })
  const cleanup = (mode: StorageCleanupRequest["mode"]) =>
    run(async () => {
      if (
        !data ||
        (mode === "execute" && (!preview || !result.totalPlannedCount))
      )
        return
      const targets = data.categories
        .filter(canClean)
        .filter((c) => selected.includes(c.id))
        .map((c) => ({ categoryId: c.id }))
      if (!targets.length) return
      // 确认时沿用预览的分类与保留数量，失败后必须重新预览。
      setResult(undefined)
      const response = await gatewayApi.runStorageCleanup({
        mode,
        targets,
        policyOverrides: { keepPluginVersions: data.policy.keepPluginVersions },
      })
      if (!mounted.current) return
      if (!response.ok || response.mode !== mode)
        throw new Error("操作失败，请重试")
      setResult(response)
      if (mode === "execute") {
        setSelected([])
        setScanAttempts(0)
        await load(true)
      }
    })

  const scanning = data?.scanning && scanAttempts < 10 && !error
  return (
    <section
      aria-busy={busy}
      className="mx-auto flex max-w-4xl min-w-0 flex-col gap-5 pb-8 text-sm"
    >
      <DiskWarning snapshot={data?.disk} />
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">存储管理</h2>
          {data && (
            <div className="text-xs text-muted-foreground">
              {data.scanning
                ? t("正在扫描")
                : data.stale
                  ? t("上次扫描")
                  : t("扫描时间")}{" "}
              {data.scannedAt &&
                new Date(data.scannedAt).toLocaleString(dateLocale)}
            </div>
          )}
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={locked || scanning}
          onClick={() => {
            setScanAttempts(0)
            void run(() => load(true))
          }}
        >
          {busy || scanning ? <Spinner /> : <RefreshCwIcon />}重新扫描
        </Button>
      </header>
      {!data && error && (
        <p role="alert" className="break-words text-destructive">
          {t(error)}
        </p>
      )}
      {data && (
        <>
          <div className="grid min-w-0 gap-4 rounded-xl border p-4">
            <div className="flex flex-wrap gap-x-12 gap-y-2 text-xs text-muted-foreground">
              <div>
                rCodex 占用
                <strong className="block text-xl font-semibold text-foreground tabular-nums">
                  {size(data.rcodexTotalBytes)}
                </strong>
              </div>
              <div>
                可清理空间
                <strong className="block text-xl font-semibold text-foreground tabular-nums">
                  {size(data.reclaimableBytes)}
                </strong>
              </div>
            </div>
            <div
              aria-hidden="true"
              className="flex h-2.5 overflow-hidden rounded-full bg-muted"
            >
              {data.categories.map((c) => (
                <span
                  key={c.id}
                  className={colors[c.id]}
                  style={{
                    width:
                      (100 * c.bytes) / Math.max(1, data.rcodexTotalBytes) +
                      "%",
                  }}
                />
              ))}
            </div>
            <div className="divide-y">
              {data.categories.map((c) => {
                const name = t(c.label)
                const top = [...c.topItems]
                  .sort((a, b) => b.bytes - a.bytes)
                  .slice(0, 3)
                const id = canClean(c) ? c.id : null
                return (
                  <div
                    key={c.id}
                    className="flex min-w-0 items-start gap-3 py-3"
                  >
                    {id ? (
                      <Checkbox
                        className="mt-1"
                        aria-label={name}
                        disabled={locked || data.scanning}
                        checked={selected.includes(id)}
                        onCheckedChange={(checked) => {
                          setResult(undefined)
                          setSelected((prev) =>
                            checked
                              ? [...prev, id]
                              : prev.filter((v) => v !== id)
                          )
                        }}
                      />
                    ) : (
                      <span className="w-4 shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="flex items-center gap-2 font-medium">
                          <span
                            className={
                              "size-2 shrink-0 rounded-full " + colors[c.id]
                            }
                          />
                          {name}
                        </span>
                        <span className="tabular-nums">{size(c.bytes)}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
                        <span>
                          文件数 {c.fileCount.toLocaleString(dateLocale)}
                        </span>
                        <span>可清理 {size(c.reclaimableBytes)}</span>
                      </div>
                      {top.length > 0 && (
                        <details className="mt-1 text-xs">
                          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                            占用最大项
                          </summary>
                          <ul>
                            {top.map((item) => (
                              <FileRow key={item.id} item={item} />
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            {(result || error) && (
              <div
                ref={feedback}
                tabIndex={-1}
                className="min-w-0 rounded-xl focus-visible:ring-2 focus-visible:ring-ring"
              >
                {result && <CleanupReport result={result} />}
                {error && (
                  <p role="alert" className="break-words text-destructive">
                    {t(error)}
                  </p>
                )}
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {preview ? (
                <>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => setResult(undefined)}
                  >
                    取消
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={
                      busy ||
                      result.totalPlannedCount === 0 ||
                      !result.plannedItems.length ||
                      result.errors.length > 0
                    }
                    onClick={() => void cleanup("execute")}
                  >
                    确认清理
                  </Button>
                </>
              ) : (
                <Button
                  disabled={busy || data.scanning || !selected.length}
                  onClick={() => void cleanup("dry_run")}
                >
                  预览清理
                </Button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-muted/40 p-4">
            <label className="flex flex-wrap items-center gap-2">
              插件保留版本数
              <select
                className="rounded-md border bg-background px-2 py-1"
                value={data.policy.keepPluginVersions}
                disabled={locked || data.scanning}
                onChange={(e) =>
                  void updatePolicy({
                    keepPluginVersions: Number(e.target.value),
                  })
                }
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              压缩冷归档
              <Switch
                disabled={locked || data.scanning}
                checked={data.policy.compressColdArchives}
                onCheckedChange={(checked) =>
                  void updatePolicy({ compressColdArchives: checked })
                }
              />
            </label>
          </div>
          <div className="mx-4 flex flex-col gap-3 border-t border-border/50 pt-4">
            <label className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2">自动回收闲置工作树{savingWorktree && <Spinner />}</span>
              <Switch checked={data.policy.autoReclaimWorktrees ?? false} disabled={locked}
                onCheckedChange={(checked) => void updatePolicy({ autoReclaimWorktrees: checked })} />
            </label>
            {data.policy.autoReclaimWorktrees && <>
              <label className="flex items-center gap-2">
                闲置满
                <select className="rounded-md bg-muted px-2 py-1" disabled={locked}
                  value={data.policy.worktreeIdleDays ?? 7}
                  onChange={(e) => void updatePolicy({ worktreeIdleDays: Number(e.target.value) })}>
                  {Array.from(new Set([3, 7, 14, 30, data.policy.worktreeIdleDays ?? 7])).map((days) =>
                    <option key={days} value={days}>{days} {t("天")}</option>)}
                </select>
              </label>
              <p className="text-xs text-muted-foreground">仅回收干净且已合入的无会话工作树</p>
            </>}
          </div>
          {!!data.externalHints?.length && (
            <details className="min-w-0 rounded-xl border p-4">
              <summary className="cursor-pointer">外部目录（只读）</summary>
              <ul className="mt-2 divide-y">
                {data.externalHints.map((item) => (
                  <FileRow key={item.id} item={item} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  )
}
