import { updateMessage } from "./update-diagnostic.ts"
import * as React from "react"
import {
  platformApi,
  type DiagnosticsGatewayUpdate,
  type DiagnosticsSnapshot,
  type GatewayUpdateStatus,
} from "./platform-api.ts"
import { subscribeRemoteNodeSelection } from "./remote-node-selection.ts"

const MAX_RELEASE_HIGHLIGHTS = 5
const MAX_RELEASE_HIGHLIGHT_LENGTH = 160
export const DEFAULT_RELEASE_NOTES_URL = "https://github.com/liu-x-x-lab/rcodex/releases"

export type GatewayVersionRelation =
  | "update-available"
  | "up-to-date"
  | "ahead-of-manifest"
  | "unknown"

export interface GatewayUpdateStoreSnapshot {
  diagnostics: DiagnosticsSnapshot | null
  runtimeStatus: GatewayUpdateStatus | null
  loading: boolean
  loaded: boolean
  checkError: string
}

export interface GatewayUpdatePresentation {
  hasUpdateIndicator: boolean
  action: "download" | "restart" | "none"
  actionLabel: string
  busy: boolean
  phase: string
  stage: string
  currentVersion: string
  targetVersion: string
  latestVersion: string
  installedVersion: string
  supported: boolean
  unsupportedReason: string
  errorMessage: string
  isError: boolean
  releaseHighlights: string[]
  releaseNotesUrl: string
  publishedAt: string
  versionRelation: GatewayVersionRelation
  upgradeDocUrl: string
  lastCheckedAt: string
  statusText: string
}

const INITIAL_SNAPSHOT: GatewayUpdateStoreSnapshot = {
  diagnostics: null,
  runtimeStatus: null,
  loading: false,
  loaded: false,
  checkError: "",
}

let snapshot: GatewayUpdateStoreSnapshot = { ...INITIAL_SNAPSHOT }
const listeners = new Set<() => void>()
let inFlightPromise: Promise<GatewayUpdateStoreSnapshot> | null = null
let activeEpoch = 0
export const GATEWAY_UPDATE_INTERVAL_MS = 60 * 60 * 1000
let lastRefreshedAt: number | null = null

// 手动刷新与前台补检共享时间窗口，避免切回标签后紧接着再次请求。
export function gatewayUpdateDelay(now = Date.now()): number {
  if (lastRefreshedAt === null || now < lastRefreshedAt) return 0
  return Math.max(0, GATEWAY_UPDATE_INTERVAL_MS - (now - lastRefreshedAt))
}

export function updateReminder(presentation: GatewayUpdatePresentation) {
  if (!presentation.hasUpdateIndicator) return null
  const { phase, targetVersion, releaseHighlights } = presentation
  const version = targetVersion ? `v${targetVersion}` : ""
  const title = phase === "ready" ? (version ? `${version} 已就绪` : "新版本已就绪")
    : phase === "restarting" ? "正在重启升级…"
    : phase === "installing" ? presentation.statusText
    : version ? `发现新版本 v${targetVersion}` : "发现可用更新"
  return {
    title,
    link: phase === "ready" ? "去重启" : presentation.busy ? "查看进度" : "去更新",
    highlights: releaseHighlights.slice(0, 3),
  }
}

function emitSnapshot(): void {
  for (const listener of listeners) {
    listener()
  }
}

function setSnapshot(patch: Partial<GatewayUpdateStoreSnapshot>): void {
  snapshot = { ...snapshot, ...patch }
  emitSnapshot()
}

function cleanText(value?: string | null): string {
  return typeof value === "string" ? value.trim() : ""
}

export function normalizeReleaseHighlights(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().slice(0, MAX_RELEASE_HIGHLIGHT_LENGTH))
    .filter(Boolean)
    .slice(0, MAX_RELEASE_HIGHLIGHTS)
}

/** 仅放行 http/https 协议的外链，防止异常协议注入。 */
export function safeUpgradeDocUrl(value?: string | null): string {
  const raw = cleanText(value)
  if (!raw) return ""
  try {
    const parsed = new URL(raw)
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : ""
  } catch {
    return ""
  }
}

function parseSemverTriplet(value?: string | null): [number, number, number] | null {
  const raw = cleanText(value)
  if (!raw) return null
  const match = raw.match(/^v?(\d+)\.(\d+)\.(\d+)(?:[+-].*)?$/i)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** 对比三段语义版本（忽略 -dev 等预发布后缀与前导 v）。 */
export function compareSemverTriplet(a?: string | null, b?: string | null): -1 | 0 | 1 | null {
  const left = parseSemverTriplet(a)
  const right = parseSemverTriplet(b)
  if (!left || !right) return null
  for (let i = 0; i < 3; i += 1) {
    if (left[i]! > right[i]!) return 1
    if (left[i]! < right[i]!) return -1
  }
  return 0
}

function resolveVersionRelation(
  currentVersion: string,
  latestVersion: string,
  manifestHasUpdate: boolean,
  hasManifestError: boolean
): GatewayVersionRelation {
  const cmp = compareSemverTriplet(currentVersion, latestVersion)
  if (manifestHasUpdate) {
    return cmp !== null && cmp > 0 ? "ahead-of-manifest" : "update-available"
  }
  if (hasManifestError || cmp === null) return "unknown"
  if (cmp > 0) return "ahead-of-manifest"
  if (cmp === 0) return "up-to-date"
  return "unknown"
}

export function shouldPollGatewayUpdate(status?: GatewayUpdateStatus | null): boolean {
  return status?.phase === "installing" || status?.phase === "restarting"
}

export function deriveGatewayUpdatePresentation(input: {
  diagnostics?: DiagnosticsSnapshot | null
  runtimeStatus?: GatewayUpdateStatus | null
  fallbackVersion?: string | null
  checkError?: string | null
}): GatewayUpdatePresentation {
  const manifestUpdate: DiagnosticsGatewayUpdate | null = input.diagnostics?.gatewayUpdate ?? null
  const runtimeStatus = input.runtimeStatus ?? null
  const phase = cleanText(runtimeStatus?.phase) || "idle"
  const stage = cleanText(runtimeStatus?.stage) || phase
  const currentVersion =
    cleanText(runtimeStatus?.currentVersion) ||
    cleanText(input.diagnostics?.gatewayVersion) ||
    cleanText(input.fallbackVersion)
  const manifestLatestVersion = cleanText(manifestUpdate?.latestVersion)
  const targetVersion = cleanText(runtimeStatus?.targetVersion) || manifestLatestVersion
  const installedVersion = cleanText(runtimeStatus?.installedVersion)
  const supported = runtimeStatus?.supported !== false
  const unsupportedReason =
    cleanText(runtimeStatus?.unsupportedReason) ||
    "此 Gateway 不是通过全局 npm 安装，请在部署设备上更新。"
  const runtimeError = updateMessage(runtimeStatus?.errorMessage)
  const manifestError = updateMessage(input.checkError || manifestUpdate?.errorMessage)
  const releaseHighlights = normalizeReleaseHighlights(manifestUpdate?.releaseHighlights)
  const upgradeDocUrl = safeUpgradeDocUrl(manifestUpdate?.upgradeDocUrl)
  const releaseNotesUrl =
    safeUpgradeDocUrl(manifestUpdate?.releaseNotesUrl) || DEFAULT_RELEASE_NOTES_URL
  const publishedAt = cleanText(manifestUpdate?.publishedAt)
  const lastCheckedAt = cleanText(manifestUpdate?.lastCheckedAt)
  const versionRelation = resolveVersionRelation(
    currentVersion,
    manifestLatestVersion,
    Boolean(manifestUpdate?.hasUpdate && manifestLatestVersion),
    Boolean(manifestError)
  )
  const manifestHasUpdate =
    Boolean(manifestUpdate?.hasUpdate && manifestLatestVersion) &&
    versionRelation !== "ahead-of-manifest"

  if (phase === "installing") {
    const statusText =
      stage === "checking"
        ? "正在检查更新…"
        : stage === "verifying"
          ? "正在校验安装…"
          : targetVersion
            ? `正在下载并安装 v${targetVersion}…`
            : "正在下载并安装更新…"
    const actionLabel =
      stage === "checking"
        ? "正在检查更新"
        : stage === "verifying"
          ? "正在校验安装"
          : "正在下载并安装"
    return {
      hasUpdateIndicator: true,
      action: "none",
      actionLabel,
      busy: true,
      phase,
      stage,
      currentVersion,
      targetVersion,
      latestVersion: manifestLatestVersion,
      installedVersion,
      supported,
      unsupportedReason,
      errorMessage: "",
      isError: false,
      releaseHighlights,
      releaseNotesUrl,
      publishedAt,
      versionRelation: "update-available",
      upgradeDocUrl,
      lastCheckedAt,
      statusText,
    }
  }

  if (phase === "ready") {
    const readyVersion = targetVersion || installedVersion
    return {
      hasUpdateIndicator: true,
      action: "restart",
      actionLabel: "重启升级",
      busy: false,
      phase,
      stage,
      currentVersion,
      targetVersion: readyVersion,
      latestVersion: manifestLatestVersion,
      installedVersion,
      supported,
      unsupportedReason,
      errorMessage: "",
      isError: false,
      releaseHighlights,
      releaseNotesUrl,
      publishedAt,
      versionRelation: "update-available",
      upgradeDocUrl,
      lastCheckedAt,
      statusText: readyVersion
        ? `v${readyVersion} 已下载就绪，点击重启即可生效。`
        : "新版本已下载就绪，点击重启即可生效。",
    }
  }

  if (phase === "restarting") {
    const restartingVersion = targetVersion || installedVersion
    return {
      hasUpdateIndicator: true,
      action: "none",
      actionLabel: "正在重启",
      busy: true,
      phase,
      stage,
      currentVersion,
      targetVersion: restartingVersion,
      latestVersion: manifestLatestVersion,
      installedVersion,
      supported,
      unsupportedReason,
      errorMessage: "",
      isError: false,
      releaseHighlights,
      releaseNotesUrl,
      publishedAt,
      versionRelation: "update-available",
      upgradeDocUrl,
      lastCheckedAt,
      statusText: restartingVersion
        ? `Gateway 正在重启并应用 v${restartingVersion}…`
        : "Gateway 正在重启升级…",
    }
  }

  if (phase === "failed") {
    const canRetryRestart = Boolean(installedVersion && installedVersion === targetVersion)
    return {
      hasUpdateIndicator: manifestHasUpdate || canRetryRestart,
      action: supported ? (canRetryRestart ? "restart" : "download") : "none",
      actionLabel: supported ? (canRetryRestart ? "重试重启" : "重试下载") : "",
      busy: false,
      phase,
      stage,
      currentVersion,
      targetVersion,
      latestVersion: manifestLatestVersion,
      installedVersion,
      supported,
      unsupportedReason,
      errorMessage: runtimeError || "更新失败，请稍后重试。",
      isError: true,
      releaseHighlights,
      releaseNotesUrl,
      publishedAt,
      versionRelation: canRetryRestart ? "update-available" : versionRelation,
      upgradeDocUrl,
      lastCheckedAt,
      statusText: runtimeError || "更新失败，请稍后重试。",
    }
  }

  if (manifestHasUpdate) {
    if (!supported) {
      return {
        hasUpdateIndicator: true,
        action: "none",
        actionLabel: "",
        busy: false,
        phase,
        stage,
        currentVersion,
        targetVersion,
        latestVersion: manifestLatestVersion,
        installedVersion,
        supported,
        unsupportedReason,
        errorMessage: "",
        isError: false,
        releaseHighlights,
        releaseNotesUrl,
        publishedAt,
        versionRelation: "update-available",
        upgradeDocUrl,
        lastCheckedAt,
        statusText: unsupportedReason,
      }
    }
    return {
      hasUpdateIndicator: true,
      action: "download",
      actionLabel: "下载更新",
      busy: false,
      phase,
      stage,
      currentVersion,
      targetVersion,
      latestVersion: manifestLatestVersion,
      installedVersion,
      supported,
      unsupportedReason,
      errorMessage: "",
      isError: false,
      releaseHighlights,
      releaseNotesUrl,
      publishedAt,
      versionRelation: "update-available",
      upgradeDocUrl,
      lastCheckedAt,
      statusText: currentVersion
        ? `当前 v${currentVersion}，可升级至 v${targetVersion}`
        : `可升级至 v${targetVersion}`,
    }
  }

  if (manifestError) {
    return {
      hasUpdateIndicator: false,
      action: "none",
      actionLabel: "",
      busy: false,
      phase,
      stage,
      currentVersion,
      targetVersion: "",
      latestVersion: "",
      installedVersion,
      supported,
      unsupportedReason,
      errorMessage: manifestError,
      isError: true,
      releaseHighlights: [],
      releaseNotesUrl: DEFAULT_RELEASE_NOTES_URL,
      publishedAt: "",
      versionRelation: "unknown",
      upgradeDocUrl: "",
      lastCheckedAt,
      statusText: manifestError,
    }
  }

  return {
    hasUpdateIndicator: false,
    action: "none",
    actionLabel: "",
    busy: false,
    phase,
    stage,
    currentVersion,
    targetVersion: "",
    latestVersion: manifestLatestVersion,
    installedVersion,
    supported,
    unsupportedReason,
    errorMessage: "",
    isError: false,
    releaseHighlights,
    releaseNotesUrl,
    publishedAt,
    versionRelation,
    upgradeDocUrl,
    lastCheckedAt,
    statusText: currentVersion ? `当前 v${currentVersion} 已是最新版本` : "当前已是最新版本",
  }
}

export function getGatewayUpdateSnapshot(): GatewayUpdateStoreSnapshot {
  return snapshot
}

export function subscribeGatewayUpdateState(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useGatewayUpdateState(): GatewayUpdateStoreSnapshot {
  return React.useSyncExternalStore(
    subscribeGatewayUpdateState,
    getGatewayUpdateSnapshot,
    getGatewayUpdateSnapshot
  )
}

export function applyRuntimeUpdateStatus(status: GatewayUpdateStatus | null): void {
  setSnapshot({ runtimeStatus: status, loaded: true })
}

export function resetGatewayUpdateState(): void {
  activeEpoch += 1
  lastRefreshedAt = null
  inFlightPromise = null
  snapshot = { ...INITIAL_SNAPSHOT }
  emitSnapshot()
}

export async function refreshGatewayUpdateState(options?: {
  silent?: boolean
}): Promise<GatewayUpdateStoreSnapshot> {
  if (options?.silent && inFlightPromise) {
    return inFlightPromise
  }

  lastRefreshedAt = Date.now()
  const epoch = activeEpoch
  if (!options?.silent) {
    setSnapshot({ loading: true, checkError: "" })
  } else {
    setSnapshot({ loading: true })
  }

  const run = (async (): Promise<GatewayUpdateStoreSnapshot> => {
    const [diagRes, statusRes] = await Promise.allSettled([
      platformApi.getDiagnostics(),
      platformApi.getGatewayUpdateStatus(),
    ])
    if (activeEpoch !== epoch) {
      return snapshot
    }

    const nextDiagnostics =
      diagRes.status === "fulfilled" ? diagRes.value : snapshot.diagnostics
    const nextRuntimeStatus =
      statusRes.status === "fulfilled"
        ? (statusRes.value.status ?? null)
        : snapshot.runtimeStatus

    let checkError = ""
    if (diagRes.status === "rejected") {
      const msg =
        diagRes.reason instanceof Error ? diagRes.reason.message : "检查更新失败"
      checkError = updateMessage(msg) || "检查更新失败"
    } else if (nextDiagnostics?.gatewayUpdate?.errorMessage) {
      checkError = updateMessage(nextDiagnostics.gatewayUpdate.errorMessage)
    }

    setSnapshot({
      diagnostics: nextDiagnostics,
      runtimeStatus: nextRuntimeStatus,
      loading: false,
      loaded: true,
      checkError,
    })
    return snapshot
  })().finally(() => {
    if (inFlightPromise === run) {
      inFlightPromise = null
    }
  })

  inFlightPromise = run
  return run
}

subscribeRemoteNodeSelection(() => {
  resetGatewayUpdateState()
})
