export const MAX_REMOTE_NODES = 32;
export const MAX_ACTIVE_REMOTE_TUNNELS = 8;
export const DEFAULT_REMOTE_PORT = 8787;
export const LOCAL_NODE_ID = "local";

export type RemoteNodeStatus = "disconnected" | "connecting" | "connected" | "reconnecting" | "error";

export interface RemoteNodeConfig {
  id: string;
  name: string;
  sshHost: string;
  hostname?: string;
  user?: string;
  port?: number;
  identityFile?: string;
  remotePort: number;
  autoStartRemoteGateway: boolean;
  remoteGatewayBin?: string;
  remoteToken: string;
  createdAt: string;
  updatedAt: string;
}

export interface RemoteNodeRuntime {
  status: RemoteNodeStatus;
  latencyMs?: number;
  remoteVersion?: string;
  lastError?: string;
  localForwardPort?: number;
}

export interface RemoteNodePublicSummary extends RemoteNodeRuntime {
  id: string;
  name: string;
  sshHost?: string;
  hostname?: string;
  user?: string;
  port?: number;
  remotePort?: number;
  autoStartRemoteGateway?: boolean;
  remoteGatewayBin?: string;
  hasRemoteToken: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface SshCandidateHost {
  alias: string;
  hostname?: string;
  user?: string;
  port?: number;
  identityFile?: string;
  proxyJump?: string;
  alreadyImported: boolean;
}

export interface RemoteNodeProbeResult {
  sshReachable: boolean;
  nodeVersion?: string;
  gatewayBinPath?: string;
  gatewayRunning: boolean;
  remoteHealthOk: boolean;
  missingDependencies: string[];
  installHint?: string;
  diagnostics: string[];
}

export interface RemoteNodeLogEntry {
  timestamp: string;
  code: string;
}

export class RemoteNodeError extends Error {
  constructor(readonly code: string, readonly statusCode: number, readonly probe?: RemoteNodeProbeResult) {
    super(code);
    this.name = "RemoteNodeError";
  }
}

export function isRemoteNodeId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_-]{1,63}$/.test(value) && value !== LOCAL_NODE_ID;
}

export function matchRemoteNodeSocketPath(pathname: string) {
  const match = pathname.match(/^\/nodes\/([^/]+)\/(console-ws|ws)$/);
  return match && isRemoteNodeId(match[1]) ? { id: match[1], socket: match[2] } : undefined;
}

export function isSshHost(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9[\]:_.][a-z0-9[\]:_.-]{0,252}$/i.test(value);
}

export function toRemoteNodeSummary(config: RemoteNodeConfig, runtime: RemoteNodeRuntime): RemoteNodePublicSummary {
  return {
    ...runtime,
    id: config.id,
    name: config.name,
    sshHost: config.sshHost,
    hostname: config.hostname,
    user: config.user,
    port: config.port,
    remotePort: config.remotePort,
    autoStartRemoteGateway: config.autoStartRemoteGateway,
    remoteGatewayBin: config.remoteGatewayBin,
    hasRemoteToken: Boolean(config.remoteToken),
    createdAt: config.createdAt,
    updatedAt: config.updatedAt,
  };
}
