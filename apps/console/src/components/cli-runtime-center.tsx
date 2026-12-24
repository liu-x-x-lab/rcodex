import { TerminalIcon } from "lucide-react"
import { ModelBrandIcon, resolveModelBrandKey } from "@/components/model-brand-icon"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import type { ProviderConfigItem, RuntimeStatusInfo } from "@/lib/platform-api"

export const RUNTIME_SOURCE_LABELS: Record<string, string> = {
  managed: "Gateway 托管",
  bundled: "内置",
  system: "本机已装",
  env: "自定义路径",
  none: "未安装",
}

export function hasRuntimeUpdate(rt: RuntimeStatusInfo): boolean {
  return Boolean(
    rt.installed &&
      rt.canUpdate &&
      rt.latestVersion &&
      rt.version &&
      rt.latestVersion !== rt.version
  )
}

function findLinkedProvider(
  runtimeId: string,
  providers: ProviderConfigItem[]
): ProviderConfigItem | undefined {
  if (runtimeId === "codex") {
    return (
      providers.find((p) => p.type === "codex") ??
      providers.find((p) => p.type === "openai-compatible")
    )
  }
  return providers.find((p) => p.type === runtimeId)
}

/**
 * 运行时品牌图标：仅对具备官方矢量资产的 CLI 显示品牌 SVG，其余统一用单色线性终端图标，避免彩色字母占位块。
 */
function RuntimeBrandIcon({ runtime }: { runtime: RuntimeStatusInfo }) {
  const brandKey = resolveModelBrandKey(undefined, runtime.id, runtime.label)
  if (brandKey) {
    return <ModelBrandIcon provider={runtime.id} providerLabel={runtime.label} size={18} />
  }
  return <TerminalIcon className="size-4.5 text-muted-foreground" />
}

export interface CliRuntimeCenterProps {
  runtimes: RuntimeStatusInfo[]
  providers: ProviderConfigItem[]
  loading?: boolean
  checkingAll: boolean
  lastCheckedAt: string | null
  busyIds: Record<string, boolean>
  errorsById: Record<string, string>
  batchProgress: {
    currentIndex: number
    total: number
    currentLabel: string
    cancelling: boolean
  } | null
  onCheckAll: () => void
  onCheckSingle: (runtimeId: string) => void
  onInstallOrUpdate: (runtime: RuntimeStatusInfo) => void
  onUpdateAll: () => void
  onCancelBatch: () => void
  onJumpProvider: (providerId: string) => void
}

/**
 * 集中 CLI 运行时中心：
 * - 极简中性风格：顶栏一行摘要 + 细分割线清单，聚合 5 个受管 CLI 的安装态、来源与版本差异；
 * - 支持全量检查更新、前端串行队列一键更新（含取消）与单项安装/升级/重试。
 */
export function CliRuntimeCenter({
  runtimes,
  providers,
  loading = false,
  checkingAll,
  lastCheckedAt,
  busyIds,
  errorsById,
  batchProgress,
  onCheckAll,
  onCheckSingle,
  onInstallOrUpdate,
  onUpdateAll,
  onCancelBatch,
  onJumpProvider,
}: CliRuntimeCenterProps) {
  const installedCount = runtimes.filter((r) => r.installed).length
  const totalCount = runtimes.length || 5
  const updatable = runtimes.filter(hasRuntimeUpdate)
  const anyBusy =
    checkingAll ||
    Boolean(batchProgress) ||
    Object.values(busyIds).some(Boolean)

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {/* 极简顶栏：标题 + 单行状态摘要 + 克制操作按钮 */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/60 px-5 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <SidebarTrigger className="-ml-1 md:hidden" />
          <h2 className="truncate text-[15px] font-semibold tracking-tight text-foreground">
            CLI 运行时
          </h2>
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            <span>
              {installedCount}/{totalCount} 已安装
            </span>
            {" · "}
            {updatable.length > 0 ? (
              <span className="text-info">{updatable.length} 项可更新</span>
            ) : (
              <span>全部最新</span>
            )}
            <span>{lastCheckedAt ? ` · 检查于 ${lastCheckedAt}` : " · 尚未检查远端"}</span>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading || anyBusy}
            onClick={onCheckAll}
          >
            {checkingAll && <Spinner className="size-3.5" />}
            {checkingAll ? "检查中" : "检查更新"}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={loading || anyBusy || updatable.length === 0}
            onClick={onUpdateAll}
          >
            {batchProgress && <Spinner className="size-3.5" />}
            {batchProgress
              ? `更新中 (${batchProgress.currentIndex}/${batchProgress.total})`
              : updatable.length > 0
                ? `更新全部 (${updatable.length})`
                : "更新全部"}
          </Button>
        </div>
      </header>

      <ScrollArea className="min-h-0 flex-1 px-6 py-6">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-10">
          {/* 串行更新队列进度条 */}
          {batchProgress && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/55 px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-foreground">
                <Spinner className="size-3.5" />
                <span className="tabular-nums">
                  正在更新 {batchProgress.currentIndex}/{batchProgress.total}：
                  {batchProgress.currentLabel}
                  {batchProgress.cancelling ? "（将在当前项完成后停止）" : "…"}
                </span>
              </div>
              {!batchProgress.cancelling && (
                <Button type="button" size="xs" variant="ghost" onClick={onCancelBatch}>
                  取消剩余
                </Button>
              )}
            </div>
          )}

          {loading && runtimes.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
              <Spinner />
              <span>正在读取本地 CLI 运行时状态…</span>
            </div>
          ) : (
            <div className="divide-y divide-border/65 border-y border-border/65">
              {runtimes.map((rt) => {
                const hasUp = hasRuntimeUpdate(rt)
                const isRowBusy = Boolean(busyIds[rt.id] || rt.installing)
                const rowError = errorsById[rt.id]
                const sourceLabel = RUNTIME_SOURCE_LABELS[rt.source || ""] || rt.source || ""
                const linked = findLinkedProvider(rt.id, providers)
                const managedUnsupported = rt.canInstall === false && rt.canUpdate === false

                return (
                  <div
                    key={rt.id}
                    className="flex flex-col gap-3 px-1 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <span className="mt-0.5 grid size-5.5 shrink-0 place-items-center">
                        <RuntimeBrandIcon runtime={rt} />
                      </span>

                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-foreground">
                            {rt.label}
                          </span>
                          {rt.installed && sourceLabel && (
                            <span
                              className="text-xs text-muted-foreground"
                              title={rt.displayCommand || undefined}
                            >
                              {sourceLabel}
                            </span>
                          )}
                          {!rt.installed ? (
                            <span className="inline-flex items-center gap-1.5 text-xs text-warning-foreground">
                              <span className="size-1.5 rounded-full bg-warning" />
                              未安装
                            </span>
                          ) : hasUp ? (
                            <span className="inline-flex items-center gap-1.5 text-xs text-info">
                              <span className="size-1.5 rounded-full bg-info" />
                              可更新
                            </span>
                          ) : managedUnsupported ? (
                            <span className="text-xs text-muted-foreground">外部渠道管理</span>
                          ) : null}
                        </div>

                        {(rt.note || linked) && (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                            {rt.note && <span>{rt.note}</span>}
                            {rt.note && linked && <span>·</span>}
                            {linked && (
                              <button
                                type="button"
                                onClick={() => onJumpProvider(linked.id)}
                                className="text-muted-foreground underline decoration-border underline-offset-3 transition-colors hover:text-foreground"
                              >
                                配置「{linked.displayName}」
                              </button>
                            )}
                          </div>
                        )}

                        {rowError && (
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-destructive">
                            <span className="min-w-0 break-words">{rowError}</span>
                            {!managedUnsupported && (
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                disabled={isRowBusy || anyBusy}
                                className="h-6 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                                onClick={() => onInstallOrUpdate(rt)}
                              >
                                重试
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center justify-between gap-4 sm:justify-end">
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {rt.installed ? (
                          hasUp ? (
                            <>
                              v{rt.version} →{" "}
                              <strong className="font-semibold text-foreground">
                                v{rt.latestVersion}
                              </strong>
                            </>
                          ) : rt.version ? (
                            `v${rt.version}`
                          ) : (
                            "版本未知"
                          )
                        ) : rt.recommendedVersion ? (
                          `推荐 v${rt.recommendedVersion}`
                        ) : (
                          "—"
                        )}
                      </span>

                      {managedUnsupported ? (
                        <span className="text-xs text-muted-foreground">本机维护</span>
                      ) : !rt.installed ? (
                        <Button
                          type="button"
                          size="xs"
                          disabled={isRowBusy || anyBusy}
                          onClick={() => onInstallOrUpdate(rt)}
                        >
                          {isRowBusy && <Spinner className="size-3" />}
                          {isRowBusy ? "安装中" : "一键安装"}
                        </Button>
                      ) : hasUp ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={isRowBusy || anyBusy}
                          onClick={() => onInstallOrUpdate(rt)}
                        >
                          {isRowBusy && <Spinner className="size-3" />}
                          {isRowBusy ? "更新中" : "更新"}
                        </Button>
                      ) : rt.canUpdate ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={isRowBusy || anyBusy}
                          onClick={() => onCheckSingle(rt.id)}
                        >
                          {isRowBusy && <Spinner className="size-3" />}
                          {isRowBusy ? "检查中" : "检查"}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}
