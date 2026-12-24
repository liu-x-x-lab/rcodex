import { useSyncExternalStore } from "react"
import { requestJson, type RequestJsonOptions } from "./gateway-api"
import { getActiveRemoteNode, subscribeRemoteNodeSelection } from "./remote-node-selection"

export type RemoteNodeStatus = "disconnected" | "connecting" | "connected" | "reconnecting" | "error"

export interface RemoteNodeSummary {
  id: string
  name: string
  sshHost?: string
  hostname?: string
  user?: string
  port?: number
  remotePort?: number
  autoStartRemoteGateway?: boolean
  remoteGatewayBin?: string
  hasRemoteToken: boolean
  status: RemoteNodeStatus
  remoteVersion?: string
  latencyMs?: number
  lastError?: string
}

export interface RemoteNodeInput {
  name: string
  sshHost: string
  hostname?: string
  user?: string
  port?: number | null
  identityFile?: string
  remotePort: number
  autoStartRemoteGateway: boolean
  remoteGatewayBin?: string
  remoteToken?: string
}

export interface SshCandidateHost {
  alias: string
  hostname?: string
  alreadyImported: boolean
}

export interface RemoteNodeProbeResult {
  sshReachable: boolean
  nodeVersion?: string
  gatewayBinPath?: string
  gatewayRunning: boolean
  remoteHealthOk: boolean
  missingDependencies: string[]
  installHint?: string
  diagnostics: string[]
}

export interface RemoteNodeLogEntry {
  timestamp: string
  code: string
}

function requestNode<T>(path = "", options: RequestJsonOptions = {}): Promise<T> {
  return requestJson<T>(`/nodes${path}`, { ...options, controlPlane: true })
}

export const remoteNodesApi = {
  list: (signal?: AbortSignal) => requestNode<RemoteNodeSummary[]>("", { signal, timeoutMs: 8_000 }),
  candidates: () => requestNode<SshCandidateHost[]>("/ssh-candidates"),
  create: (input: RemoteNodeInput) => requestNode<RemoteNodeSummary>("", { method: "POST", body: JSON.stringify(input) }),
  update: (id: string, input: RemoteNodeInput) => requestNode<RemoteNodeSummary>(`/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(input) }),
  remove: (id: string) => requestNode<{ ok: true }>(`/${encodeURIComponent(id)}`, { method: "DELETE" }),
  probe: (id: string) => requestNode<RemoteNodeProbeResult>(`/${encodeURIComponent(id)}/probe`, { method: "POST" }),
  connect: (id: string) => requestNode<RemoteNodeSummary>(`/${encodeURIComponent(id)}/connect`, { method: "POST" }),
  disconnect: (id: string) => requestNode<RemoteNodeSummary>(`/${encodeURIComponent(id)}/disconnect`, { method: "POST" }),
  logs: (id: string) => requestNode<RemoteNodeLogEntry[]>(`/${encodeURIComponent(id)}/logs`),
}

export function useActiveRemoteNode() {
  return useSyncExternalStore(subscribeRemoteNodeSelection, getActiveRemoteNode, getActiveRemoteNode)
}
