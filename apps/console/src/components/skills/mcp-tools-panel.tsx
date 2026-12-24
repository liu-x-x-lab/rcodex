import { ModelBrandIcon } from "@/components/model-brand-icon"
import { IconMeta, MetaText } from "@/components/ui/tag-meta"
import { Card } from "@/components/ui/card"
import { catalogGrid, CatalogSearch, useCatalogQuery } from "@/components/catalog-controls"
import * as React from "react"
import {
  ChevronDownIcon,
  MoreHorizontalIcon,
  PlugZapIcon,
  PlusIcon,
  Settings2Icon,
  Trash2Icon,
} from "lucide-react"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import {
  formatSkillRuntimeLabel,
  redactMcpTarget,
  skillCenterApi,
  type McpLastTestResult,
  type SkillCenterMcpView,
} from "@/lib/skill-center-api"
import { cn } from "@/lib/utils"
import { McpEditorDrawer } from "./mcp-editor-drawer"

type ProtocolFilter = "all" | "stdio" | "remote"

interface McpToolsPanelProps {
  items: SkillCenterMcpView[]
  loading: boolean
  onRefresh: () => void
  onOpenPlugins?: () => void
}

export function McpToolsPanel({
  items,
  loading,
  onRefresh,
  onOpenPlugins,
}: McpToolsPanelProps) {
  const [query, setQuery] = React.useState("")
  const [protocolFilter, setProtocolFilter] = React.useState<ProtocolFilter>("all")
  const [testingIds, setTestingIds] = React.useState<Record<string, boolean>>({})
  const [pendingIds, setPendingIds] = React.useState<Record<string, boolean>>({})
  const [testResults, setTestResults] = React.useState<Record<string, McpLastTestResult>>({})
  const [drawerOpen, setDrawerOpen] = React.useState(false)
  const [editingMcp, setEditingMcp] = React.useState<SkillCenterMcpView | null>(null)
  const [deleteTarget, setDeleteTarget] = React.useState<SkillCenterMcpView | null>(null)

  const normalizedQuery = useCatalogQuery(query).trim().toLowerCase()
  const filteredItems = items.filter((item) => {
    if (protocolFilter === "stdio" && item.transport !== "stdio") return false
    if (protocolFilter === "remote" && item.transport === "stdio") return false
    if (!normalizedQuery) return true
    return (
      (item.name || "").toLowerCase().includes(normalizedQuery) ||
      item.id.toLowerCase().includes(normalizedQuery) ||
      redactMcpTarget(item).toLowerCase().includes(normalizedQuery)
    )
  })

  const runTest = async (mcp: SkillCenterMcpView) => {
    if (testingIds[mcp.id]) return
    setTestingIds((prev) => ({ ...prev, [mcp.id]: true }))
    try {
      const res = await skillCenterApi.testMcpServer(mcp.id)
      setTestResults((prev) => ({
        ...prev,
        [mcp.id]: {
          ok: res.ok,
          latencyMs: res.latencyMs,
          toolCount: res.toolCount,
          toolsPreview: res.toolsPreview,
          error: res.error,
          testedAt: new Date().toISOString(),
        },
      }))
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [mcp.id]: {
          ok: false,
          error: err instanceof Error ? err.message : "连接测试失败",
          testedAt: new Date().toISOString(),
        },
      }))
    } finally {
      setTestingIds((prev) => {
        const next = { ...prev }
        delete next[mcp.id]
        return next
      })
    }
  }

  const toggleEnabled = async (mcp: SkillCenterMcpView, nextEnabled: boolean) => {
    if (pendingIds[mcp.id] || mcp.origin === "v1-plugin") return
    setPendingIds((prev) => ({ ...prev, [mcp.id]: true }))
    try {
      await skillCenterApi.updateMcpServer(mcp.id, { enabled: nextEnabled })
      onRefresh()
    } catch (err) {
      toast.add({
        title: "更新状态失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setPendingIds((prev) => {
        const next = { ...prev }
        delete next[mcp.id]
        return next
      })
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    const target = deleteTarget
    setPendingIds((prev) => ({ ...prev, [target.id]: true }))
    try {
      await skillCenterApi.deleteMcpServer(target.id)
      toast.add({ title: `已删除「${target.name || target.id}」`, type: "success" })
      setDeleteTarget(null)
      onRefresh()
    } catch (err) {
      toast.add({
        title: "删除失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setPendingIds((prev) => {
        const next = { ...prev }
        delete next[target.id]
        return next
      })
    }
  }

  return (
    <div className="space-y-3">
      <div className="tonal-surface flex flex-wrap items-center justify-between gap-2.5 rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-2">
          <CatalogSearch value={query} onChange={setQuery} placeholder="搜索 MCP 服务…" />

          <div className="inline-flex flex-wrap gap-1.5" role="group" aria-label="协议筛选">
            {(
              [
                { value: "all", label: "全部" },
                { value: "stdio", label: "stdio" },
                { value: "remote", label: "HTTP/SSE" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setProtocolFilter(opt.value)}
                className={cn(
                  "h-7 rounded-full px-2.5 text-xs font-medium transition-colors",
                  protocolFilter === opt.value
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={() => {
            setEditingMcp(null)
            setDrawerOpen(true)
          }}
        >
          <PlusIcon data-icon="inline-start" />
          添加 MCP
        </Button>
      </div>

      {loading ? (
        <div className={catalogGrid}>
          {[0, 1, 2, 3].map((idx) => (
            <Skeleton key={idx} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <Empty className="border-0 tonal-surface py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <PlugZapIcon />
            </EmptyMedia>
            <EmptyTitle>暂未添加 MCP 工具</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setEditingMcp(null)
                setDrawerOpen(true)
              }}
            >
              <PlusIcon data-icon="inline-start" />
              添加 MCP
            </Button>
          </EmptyContent>
        </Empty>
      ) : filteredItems.length === 0 ? (
        <Empty className="tonal-surface border-0 flex flex-col items-center gap-2 rounded-xl px-4 py-10 text-center">
          <span className="text-xs text-muted-foreground">没有匹配的 MCP 服务</span>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            onClick={() => {
              setQuery("")
              setProtocolFilter("all")
            }}
          >
            重置筛选
          </Button>
        </Empty>
      ) : (
        <div className={catalogGrid}>
          {filteredItems.map((mcp) => {
            const isLegacy = mcp.origin === "v1-plugin"
            const testResult = testResults[mcp.id] ?? mcp.lastTest
            const isTesting = Boolean(testingIds[mcp.id])
            const isPending = Boolean(pendingIds[mcp.id])
            const statusDotClass =
              testResult?.ok === true
                ? "bg-success"
                : testResult?.ok === false
                  ? "bg-destructive"
                  : "bg-muted-foreground/40"

            return (
              <Card
                variant="surface"
                key={`${mcp.origin ?? "center"}:${mcp.id}`}
                className="flex flex-col gap-2 rounded-xl p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span
                      className={cn("size-1.5 shrink-0 rounded-full", statusDotClass)}
                      aria-label={
                        testResult?.ok === true
                          ? "可用"
                          : testResult?.ok === false
                            ? "异常"
                            : "未测试"
                      }
                    />
                    <span className="truncate text-sm font-semibold text-foreground">
                      {mcp.name || mcp.id}
                    </span>
                    <MetaText className="font-mono">{mcp.transport === "stdio" ? "stdio" : mcp.transport.toUpperCase()}{isLegacy && <> · <span>来自旧插件</span></>}</MetaText>
                    {mcp.shadowedBySkillCenter && (
                      <Badge variant="warning" className="h-5 px-1.5 text-[11px] font-normal">
                        已被技能中心覆盖
                      </Badge>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {!isLegacy && (
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        disabled={isTesting || isPending}
                        onClick={() => void runTest(mcp)}
                      >
                        {isTesting && <Spinner data-icon="inline-start" />}
                        测试
                      </Button>
                    )}
                    {isLegacy ? (
                      onOpenPlugins && (
                        <Button type="button" size="xs" variant="secondary" onClick={onOpenPlugins}>
                          前往插件迁移
                        </Button>
                      )
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        disabled={isPending}
                        onClick={() => {
                          setEditingMcp(mcp)
                          setDrawerOpen(true)
                        }}
                      >
                        <Settings2Icon data-icon="inline-start" />
                        配置
                      </Button>
                    )}

                    <Switch
                      size="sm"
                      checked={mcp.enabled}
                      disabled={isPending || isLegacy}
                      aria-label={mcp.enabled ? `停用 ${mcp.name || mcp.id}` : `启用 ${mcp.name || mcp.id}`}
                      onCheckedChange={(checked) => void toggleEnabled(mcp, checked)}
                    />

                    {!isLegacy && (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              disabled={isPending}
                              aria-label="更多操作"
                            />
                          }
                        >
                          <MoreHorizontalIcon className="size-4" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => setDeleteTarget(mcp)}
                          >
                            <Trash2Icon />
                            删除
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </div>

                <div className="flex min-w-0 flex-col gap-2 text-xs text-muted-foreground">
                  <span className="truncate font-mono">{redactMcpTarget(mcp)}</span>
                  {mcp.runtimes && mcp.runtimes.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {mcp.runtimes.map((rt) => (
                        <IconMeta key={rt} label={formatSkillRuntimeLabel(rt)}>
                          <ModelBrandIcon provider={rt} providerLabel={formatSkillRuntimeLabel(rt)} size={14} />
                        </IconMeta>
                      ))}
                    </div>
                  )}
                </div>

                {testResult &&
                  (testResult.ok ? (
                    <Collapsible>
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-success-soft px-3 py-1.5 text-xs text-success-foreground">
                        <span>
                          {`连接正常 · 发现 ${testResult.toolCount ?? testResult.toolsPreview?.length ?? 0} 个工具`}
                          {typeof testResult.latencyMs === "number" ? ` · ${testResult.latencyMs}ms` : ""}
                        </span>
                        {testResult.toolsPreview && testResult.toolsPreview.length > 0 && (
                          <CollapsibleTrigger className="inline-flex items-center gap-1 font-medium hover:underline">
                            查看工具
                            <ChevronDownIcon className="size-3.5" />
                          </CollapsibleTrigger>
                        )}
                      </div>
                      {testResult.toolsPreview && testResult.toolsPreview.length > 0 && (
                        <CollapsibleContent className="pt-2">
                          <div className="flex flex-wrap gap-1.5 rounded-lg bg-muted/40 p-2.5">
                            {testResult.toolsPreview.map((toolName) => (
                              <span
                                key={toolName}
                                className="rounded bg-card px-2 py-0.5 font-mono text-[11px] text-foreground"
                              >
                                {toolName}
                              </span>
                            ))}
                          </div>
                        </CollapsibleContent>
                      )}
                    </Collapsible>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-destructive-soft px-3 py-1.5 text-xs text-destructive-foreground">
                      <span className="min-w-0 flex-1 truncate">
                        {testResult.error || "连接失败"}
                      </span>
                      {!isLegacy && (
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          disabled={isTesting}
                          onClick={() => void runTest(mcp)}
                        >
                          重试
                        </Button>
                      )}
                    </div>
                  ))}
              </Card>
            )
          })}
        </div>
      )}

      <McpEditorDrawer
        open={drawerOpen}
        mcp={editingMcp}
        onOpenChange={setDrawerOpen}
        onSaved={(saved, testAfterSave) => {
          onRefresh()
          if (testAfterSave) {
            void runTest(saved)
          }
        }}
      />

      <ConfirmAlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null)
        }}
        title={deleteTarget ? `确认删除「${deleteTarget.name || deleteTarget.id}」？` : "确认删除 MCP？"}
        description="删除后将同步销毁已保存的认证密钥。"
        confirmLabel="确认删除"
        destructive
        pending={deleteTarget ? Boolean(pendingIds[deleteTarget.id]) : false}
        onConfirm={handleConfirmDelete}
      />
    </div>
  )
}
