import { MetaText, StatusDot } from "@/components/ui/tag-meta"
import * as React from "react"
import { ServerIcon } from "lucide-react"
import { RemoteNodeForm } from "@/components/remote-node-form"
import { useRemoteNodes } from "@/components/remote-nodes-state"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { GatewayApiError } from "@/lib/gateway-api"
import { getActiveRemoteNode, LOCAL_NODE_ID, selectRemoteNode } from "@/lib/remote-node-selection"
import {
  remoteNodesApi, useActiveRemoteNode, type RemoteNodeLogEntry,
  type RemoteNodeProbeResult, type RemoteNodeStatus, type RemoteNodeSummary, type SshCandidateHost,
} from "@/lib/remote-nodes-api"

const STATUS_LABELS: Record<RemoteNodeStatus, string> = {
  disconnected: "未连接", connecting: "连接中", connected: "已连接", reconnecting: "正在重连", error: "连接失败",
}
const DIAGNOSTICS: Record<string, string> = {
  remote_node_ssh_reachable: "SSH 连接正常",
  remote_node_ssh_failed: "SSH 连接失败，请检查密钥、主机指纹和网络",
  remote_node_gateway_ready: "远端 Gateway 已就绪",
  remote_node_gateway_not_ready: "远端 Gateway 未就绪，请检查监听地址和端口",
  remote_node_missing_dependencies: "远端缺少运行依赖",
  remote_node_gateway_unavailable: "远端 Gateway 暂时不可用",
  remote_node_remote_unauthorized: "远程主机认证失败，请检查 Gateway 令牌",
  remote_node_tunnel_limit_reached: "最多可同时连接 8 台远程主机",
  remote_node_limit_reached: "最多可添加 32 台远程主机",
  remote_node_invalid_config: "远程主机设置无效，请检查字段格式",
  remote_node_tunnel_lost: "SSH 隧道已断开",
  remote_node_connecting: "连接中",
  remote_node_connected: "已连接",
  remote_node_disconnected: "未连接",
  remote_node_reconnecting: "正在重连",
}

function ProbeResult({ result }: { result: RemoteNodeProbeResult }) {
  return (
    <div className="rounded-lg bg-muted/50 p-3 text-xs" aria-live="polite">
      {result.diagnostics.map((code) => <p key={code}>{DIAGNOSTICS[code] ?? code}</p>)}
      {result.nodeVersion && <p>Node.js {result.nodeVersion}</p>}
      {result.gatewayBinPath && <p className="break-all"><code>{result.gatewayBinPath}</code></p>}
      {result.missingDependencies.includes("node") && <p>请先在远端安装 Node.js 22.13 或更高版本。</p>}
      {result.installHint && <p className="mt-1"><span>在远端执行安装命令</span><br /><code>{result.installHint}</code></p>}
    </div>
  )
}

export function RemoteNodesPanel() {
  const { nodes, loadFailed, refresh } = useRemoteNodes()
  const active = useActiveRemoteNode()
  const [candidates, setCandidates] = React.useState<SshCandidateHost[] | null>(null)
  const [form, setForm] = React.useState<{ node: RemoteNodeSummary | null } | null>(null)
  const [removeNode, setRemoveNode] = React.useState<RemoteNodeSummary | null>(null)
  const [pending, setPending] = React.useState("")
  const [error, setError] = React.useState("")
  const [probe, setProbe] = React.useState<{ id: string; result: RemoteNodeProbeResult } | null>(null)
  const [logs, setLogs] = React.useState<{ id: string; entries: RemoteNodeLogEntry[] } | null>(null)
  const remoteNodes = nodes.filter((node) => node.id !== LOCAL_NODE_ID)

  async function run<Result>(key: string, action: () => Promise<Result>, done?: (result: Result) => void, id?: string) {
    if (pending) return
    const scope = getActiveRemoteNode().signal
    setPending(key)
    setError("")
    try {
      const result = await action()
      if (!scope.aborted) done?.(result)
    } catch (failure) {
      if (scope.aborted) return
      const apiError = failure instanceof GatewayApiError ? failure : null
      const diagnostics = apiError?.details?.probe as RemoteNodeProbeResult | undefined
      if (id && diagnostics) setProbe({ id, result: diagnostics })
      setError((apiError && DIAGNOSTICS[apiError.code]) || "远程主机操作失败，请稍后重试")
    } finally {
      if (!scope.aborted) {
        setPending("")
        if (key !== "candidates" && key !== "logs") void refresh()
      }
    }
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 pb-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">远程主机</h2>
          <p className="text-xs text-muted-foreground">通过 SSH 连接远端 Gateway，访问该主机的会话与工作区。</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={!!pending} onClick={() => void run("candidates", remoteNodesApi.candidates, setCandidates)}>从 SSH 配置导入</Button>
          <Button size="sm" disabled={!!pending} onClick={() => { setError(""); setForm({ node: null }) }}>添加远程主机</Button>
        </div>
      </header>

      {pending && <p role="status" className="text-xs text-muted-foreground">正在处理…</p>}
      {loadFailed && <p role="alert" className="text-sm text-destructive">无法加载远程主机，请刷新重试。</p>}
      {error && !form && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {candidates && (
        <div className="rounded-xl border border-border p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="font-medium">SSH 配置中的主机</h3>
            <Button variant="ghost" size="sm" onClick={() => setCandidates(null)}>关闭</Button>
          </div>
          {candidates.length === 0 && <p className="text-sm text-muted-foreground">未找到可导入的 SSH 主机。</p>}
          <ul className="max-h-64 divide-y divide-border overflow-auto">
            {candidates.map((candidate) => {
              const imported = candidate.alreadyImported || remoteNodes.some((node) => node.sshHost?.toLowerCase() === candidate.alias.toLowerCase())
              return (
                <li key={candidate.alias} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0" data-i18n-ignore="true">
                    <p className="truncate text-sm">{candidate.alias}</p>
                    {candidate.hostname && <p className="truncate text-xs text-muted-foreground">{candidate.hostname}</p>}
                  </div>
                  <Button size="sm" variant="outline" disabled={!!pending || imported} onClick={() => void run("import", () => remoteNodesApi.create({ name: candidate.alias, sshHost: candidate.alias, remotePort: 8787, autoStartRemoteGateway: true }), () => {
                    setCandidates((list) => list?.map((item) => item.alias === candidate.alias ? { ...item, alreadyImported: true } : item) ?? null)
                  })}>{imported ? "已导入" : "导入"}</Button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {remoteNodes.length === 0 && !loadFailed && <p className="rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">尚未添加远程主机。</p>}
      {remoteNodes.map((node) => {
        const connected = node.status === "connected"
        const selected = node.id === active.id
        const disconnectable = connected || node.status === "reconnecting" || node.status === "connecting"
        return (
          <article key={node.id} className="space-y-3 rounded-xl border border-border p-4">
            <div className="flex flex-wrap items-center gap-2">
              <ServerIcon className="size-4 text-muted-foreground" />
              <h3 className="min-w-0 max-w-full truncate font-medium" data-i18n-ignore="true">{node.name}</h3>
              <StatusDot tone={connected ? "success" : node.status === "error" ? "error" : disconnectable ? "warning" : "muted"}>
                {STATUS_LABELS[node.status]}
              </StatusDot>
              {selected && <MetaText>当前主机</MetaText>}
              {(node.remoteVersion || node.latencyMs !== undefined) && (
                <MetaText className="font-mono">
                  {[node.remoteVersion && `v${node.remoteVersion}`, node.latencyMs !== undefined && `${node.latencyMs} ms`].filter(Boolean).join(" · ")}
                </MetaText>
              )}
            </div>
            <p className="text-xs text-muted-foreground"><code>{node.sshHost}:{node.remotePort}</code></p>
            {node.lastError && <p className="text-xs text-muted-foreground">{DIAGNOSTICS[node.lastError] ?? node.lastError}</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" disabled={!!pending} onClick={() => void run("probe", () => remoteNodesApi.probe(node.id), (result) => setProbe({ id: node.id, result }), node.id)}>探测环境</Button>
              <Button size="sm" variant="outline" disabled={!!pending} onClick={() => void run("connection", () => disconnectable ? remoteNodesApi.disconnect(node.id) : remoteNodesApi.connect(node.id), () => setProbe(null), node.id)}>{disconnectable ? "断开" : "连接"}</Button>
              <Button size="sm" variant={connected && !selected ? "default" : "outline"} disabled={!connected || selected || !!pending} onClick={() => selectRemoteNode(node.id, node.name)}>切换到此主机</Button>
              <Button size="sm" variant="ghost" disabled={!!pending} onClick={() => void run("logs", () => remoteNodesApi.logs(node.id), (entries) => setLogs({ id: node.id, entries }))}>诊断日志</Button>
              <Button size="sm" variant="ghost" disabled={!!pending} onClick={() => { setError(""); setForm({ node }) }}>编辑</Button>
              <Button size="sm" variant="ghost" disabled={!!pending} onClick={() => setRemoveNode(node)}>移除</Button>
            </div>
            {probe?.id === node.id && <ProbeResult result={probe.result} />}
            {logs?.id === node.id && (
              <div className="rounded-lg bg-muted/50 p-3 text-xs">
                <div className="flex items-center justify-between"><h4 className="font-medium">诊断日志</h4><Button size="sm" variant="ghost" onClick={() => setLogs(null)}>关闭</Button></div>
                {logs.entries.length === 0 ? <p>暂无诊断日志。</p> : (
                  <ul className="max-h-56 space-y-1 overflow-auto">
                    {logs.entries.map((entry, index) => <li key={`${entry.timestamp}-${index}`}><time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleString()}</time> · {DIAGNOSTICS[entry.code] ?? entry.code}</li>)}
                  </ul>
                )}
              </div>
            )}
          </article>
        )
      })}

      {form && <RemoteNodeForm node={form.node} saving={pending === "save"} error={error} onClose={() => { setError(""); setForm(null) }} onSave={(values) => {
        const id = form.node?.id
        void run("save", () => id ? remoteNodesApi.update(id, values) : remoteNodesApi.create(values), () => setForm(null))
      }} />}
      <ConfirmAlertDialog
        open={!!removeNode}
        onOpenChange={(open) => { if (!open) setRemoveNode(null) }}
        title="移除远程主机？"
        description={error || "将断开连接并移除此主机的配置，不会删除远端的文件或会话。"}
        confirmLabel="移除"
        pending={pending === "remove"}
        onConfirm={() => {
          if (!removeNode) return
          const id = removeNode.id
          return run("remove", () => remoteNodesApi.remove(id), () => {
            setRemoveNode(null)
            setCandidates(null)
            if (active.id === id) selectRemoteNode(LOCAL_NODE_ID)
          })
        }}
      />
    </div>
  )
}
