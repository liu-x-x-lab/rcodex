import type { BridgeErrorCode } from "./plugins-helpers.ts"

export const PLUGIN_HOST_PROTOCOL = "rcodex-host-bridge/v1"
export const DEFAULT_BRIDGE_HANDSHAKE_TIMEOUT_MS = 8_000
export const PLUGIN_UI_MAX_PAYLOAD_BYTES = 256 * 1024
export const PLUGIN_DOWNLOAD_ALLOWED_EXTENSIONS = [".json", ".txt", ".md"] as const
export type PluginDownloadMimeType = "application/json" | "text/plain" | "text/markdown"
const PLUGIN_DOWNLOAD_ALLOWED_MIMES = new Set<string>([
  "application/json",
  "text/plain",
  "text/markdown",
])
const MAX_SEEN_REQ_IDS = 500

export type BridgeEventName =
  | "theme.changed"
  | "activeContext.changed"
  | "session.completed"
  | "session.failed"
  | "session.usage.updated"
  | "workspace.fileChanged"

export interface BridgeInitContext {
  pluginId: string
  slotId: string
  theme: "light" | "dark"
  themeTokens?: Record<string, string>
  locale: string
  grantedCapabilities: readonly string[]
  activeWorkspaceId?: string
  initialPayload?: unknown
}

export interface BridgeRequestFrame {
  protocol: typeof PLUGIN_HOST_PROTOCOL
  sessionNonce: string
  type: "bridge:req"
  reqId: string
  method: string
  params?: Record<string, unknown>
}

export interface BridgeResponseFrame {
  protocol: typeof PLUGIN_HOST_PROTOCOL
  sessionNonce: string
  type: "bridge:res"
  reqId: string
  ok: boolean
  data?: unknown
  error?: { code: BridgeErrorCode; message: string; retryAfterMs?: number }
}

export interface BridgeEventFrame {
  protocol: typeof PLUGIN_HOST_PROTOCOL
  sessionNonce: string
  type: "bridge:event"
  event: BridgeEventName
  payload: unknown
}

export interface BridgeUiHandlers {
  getContext: () => {
    theme: "light" | "dark"
    themeTokens?: Record<string, string>
    locale: string
    initialPayload?: unknown
  }
  notify: (input: { level: "info" | "success" | "warning" | "error"; message: string }) => void | Promise<void>
  confirm: (input: { title: string; description?: string; confirmText?: string }) => Promise<boolean>
  copyText?: (text: string) => void | Promise<void>
  downloadFile?: (input: {
    filename: string
    content: string
    mimeType: PluginDownloadMimeType
  }) => void | Promise<void>
  openFile: (relPath: string, opts?: { viewerId?: string }) => void | Promise<void>
  openPanel: (panelId: string, payload?: unknown) => void | Promise<void>
  runCommand: (commandId: string, args?: unknown) => void | Promise<void>
}

export interface PluginHostBridgeOptions {
  context: BridgeInitContext
  getContentWindow: () => Window | null
  uiHandlers: BridgeUiHandlers
  invokeRpc: (
    method: string,
    params: Record<string, unknown> | undefined,
    signal: AbortSignal
  ) => Promise<unknown>
  onReady?: () => void
  onHandshakeTimeout?: () => void
  onPermissionDenied?: (method: string, message: string) => void
  mapRpcError?: (err: unknown) => { code: BridgeErrorCode; message: string; retryAfterMs?: number }
  handshakeTimeoutMs?: number
  messageTarget?: Pick<Window, "addEventListener" | "removeEventListener">
}

export interface PluginHostBridgeController {
  readonly sessionNonce: string
  isReady: () => boolean
  isDestroyed: () => boolean
  pushEvent: (event: BridgeEventName, payload: unknown) => void
  destroy: () => void
}

/** 生成 256-bit 防伪造随机会话 Nonce（64 位十六进制串）。 */
export function generateSessionNonce(): string {
  const bytes = new Uint8Array(32)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

function sanitizeBridgeContext(ctx: BridgeInitContext): BridgeInitContext {
  return {
    pluginId: ctx.pluginId,
    slotId: ctx.slotId,
    theme: ctx.theme,
    ...(ctx.themeTokens ? { themeTokens: { ...ctx.themeTokens } } : {}),
    locale: ctx.locale,
    grantedCapabilities: [...ctx.grantedCapabilities],
    ...(ctx.activeWorkspaceId ? { activeWorkspaceId: ctx.activeWorkspaceId } : {}),
    ...(ctx.initialPayload !== undefined ? { initialPayload: ctx.initialPayload } : {}),
  }
}

function measureUtf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/** 校验插件侧 ui.downloadFile 参数：仅允许安全基础文件名与 .json/.txt/.md 扩展名，上限 256 KiB。 */
export function validatePluginDownloadInput(params: Record<string, unknown>): {
  filename: string
  content: string
  mimeType: PluginDownloadMimeType
} {
  const rawFilename = typeof params.filename === "string" ? params.filename.trim() : ""
  if (
    !rawFilename ||
    rawFilename.length > 120 ||
    rawFilename.startsWith(".") ||
    rawFilename.includes("/") ||
    rawFilename.includes("\\") ||
    rawFilename.includes("..") ||
    /[:*?"<>|]/.test(rawFilename) ||
    hasControlChar(rawFilename)
  ) {
    throw { code: "INVALID_PARAMS" as BridgeErrorCode, message: "filename must be a safe basename without path separators" }
  }
  const lower = rawFilename.toLowerCase()
  const matchedExt = PLUGIN_DOWNLOAD_ALLOWED_EXTENSIONS.find((ext) => lower.endsWith(ext))
  if (!matchedExt) {
    throw { code: "INVALID_PARAMS" as BridgeErrorCode, message: "filename extension must be .json, .txt, or .md" }
  }
  if (typeof params.content !== "string") {
    throw { code: "INVALID_PARAMS" as BridgeErrorCode, message: "content must be a string" }
  }
  if (measureUtf8Bytes(params.content) > PLUGIN_UI_MAX_PAYLOAD_BYTES) {
    throw { code: "PAYLOAD_TOO_LARGE" as BridgeErrorCode, message: "download content exceeds 256 KiB limit" }
  }
  let mimeType: PluginDownloadMimeType
  if (params.mimeType === undefined) {
    mimeType =
      matchedExt === ".json"
        ? "application/json"
        : matchedExt === ".md"
          ? "text/markdown"
          : "text/plain"
  } else if (typeof params.mimeType === "string" && PLUGIN_DOWNLOAD_ALLOWED_MIMES.has(params.mimeType)) {
    mimeType = params.mimeType as PluginDownloadMimeType
  } else {
    throw { code: "INVALID_PARAMS" as BridgeErrorCode, message: "unsupported mimeType for downloadFile" }
  }
  return { filename: rawFilename, content: params.content, mimeType }
}

/** 校验插件侧 ui.copyText 参数：上限 256 KiB。 */
export function validatePluginCopyText(params: Record<string, unknown>): string {
  if (typeof params.text !== "string") {
    throw { code: "INVALID_PARAMS" as BridgeErrorCode, message: "text must be a string" }
  }
  if (measureUtf8Bytes(params.text) > PLUGIN_UI_MAX_PAYLOAD_BYTES) {
    throw { code: "PAYLOAD_TOO_LARGE" as BridgeErrorCode, message: "copyText exceeds 256 KiB limit" }
  }
  return params.text
}

function defaultMapError(err: unknown): {
  code: BridgeErrorCode
  message: string
  retryAfterMs?: number
} {
  if (err && typeof err === "object" && "code" in err) {
    const rec = err as { code?: BridgeErrorCode; message?: unknown; retryAfterMs?: number }
    return {
      code: rec.code || "INTERNAL_ERROR",
      message: typeof rec.message === "string" ? rec.message : "RPC failed",
      retryAfterMs: typeof rec.retryAfterMs === "number" ? rec.retryAfterMs : undefined,
    }
  }
  return {
    code: "INTERNAL_ERROR",
    message: err instanceof Error ? err.message : "RPC failed",
  }
}

/**
 * 宿主侧 rcodex-host-bridge/v1 状态机：
 * - 以 event.source === iframe.contentWindow 严格鉴权（适配 srcDoc null origin）
 * - 校验 256-bit sessionNonce 与 reqId 去重
 * - 本地处置 ui.* 方法，其余能力安全转发至网关 RPC
 */
export function createPluginHostBridge(
  options: PluginHostBridgeOptions
): PluginHostBridgeController {
  const sessionNonce = generateSessionNonce()
  const seenReqIds = new Set<string>()
  const inflight = new AbortController()
  const target: Pick<Window, "addEventListener" | "removeEventListener"> =
    options.messageTarget ?? window

  let ready = false
  let destroyed = false

  const timeoutMs = options.handshakeTimeoutMs ?? DEFAULT_BRIDGE_HANDSHAKE_TIMEOUT_MS
  const handshakeTimer =
    timeoutMs > 0
      ? globalThis.setTimeout(() => {
          if (destroyed || ready) return
          options.onHandshakeTimeout?.()
        }, timeoutMs)
      : null

  const postToSandbox = (payload: unknown) => {
    if (destroyed) return
    const win = options.getContentWindow()
    if (!win) return
    win.postMessage(payload, "*")
  }

  const sendResponse = (
    reqId: string,
    result:
      | { ok: true; data: unknown }
      | { ok: false; error: { code: BridgeErrorCode; message: string; retryAfterMs?: number } }
  ) => {
    const frame: BridgeResponseFrame = {
      protocol: PLUGIN_HOST_PROTOCOL,
      sessionNonce,
      type: "bridge:res",
      reqId,
      ...(result.ok
        ? { ok: true, data: result.data }
        : { ok: false, error: result.error }),
    }
    postToSandbox(frame)
  }

  const dispatchLocalUi = async (
    method: string,
    params: Record<string, unknown> | undefined
  ): Promise<unknown> => {
    const p = params ?? {}
    if (method === "ui.getContext") {
      return options.uiHandlers.getContext()
    }
    if (method === "ui.getTheme") {
      const ctx = options.uiHandlers.getContext()
      return { theme: ctx.theme, locale: ctx.locale }
    }
    if (method === "ui.notify") {
      const rawLevel = p.level
      const level: "info" | "success" | "warning" | "error" =
        rawLevel === "success" || rawLevel === "warning" || rawLevel === "error"
          ? rawLevel
          : "info"
      const message = typeof p.message === "string" ? p.message : ""
      if (!message.trim()) {
        throw { code: "INVALID_PARAMS" as BridgeErrorCode, message: "message is required" }
      }
      await options.uiHandlers.notify({ level, message })
      return null
    }
    if (method === "ui.confirm") {
      const title = typeof p.title === "string" ? p.title : ""
      if (!title.trim()) {
        throw { code: "INVALID_PARAMS" as BridgeErrorCode, message: "title is required" }
      }
      return await options.uiHandlers.confirm({
        title,
        description: typeof p.description === "string" ? p.description : undefined,
        confirmText: typeof p.confirmText === "string" ? p.confirmText : undefined,
      })
    }
    if (method === "ui.copyText") {
      if (!options.context.grantedCapabilities.includes("ui:notify")) {
        throw {
          code: "PERMISSION_DENIED" as BridgeErrorCode,
          message: 'ui.copyText requires capability "ui:notify"',
        }
      }
      const text = validatePluginCopyText(p)
      if (!options.uiHandlers.copyText) {
        throw { code: "NOT_FOUND" as BridgeErrorCode, message: "copyText is not available" }
      }
      await options.uiHandlers.copyText(text)
      return null
    }
    if (method === "ui.downloadFile") {
      if (!options.context.grantedCapabilities.includes("ui:notify")) {
        throw {
          code: "PERMISSION_DENIED" as BridgeErrorCode,
          message: 'ui.downloadFile requires capability "ui:notify"',
        }
      }
      const validated = validatePluginDownloadInput(p)
      if (!options.uiHandlers.downloadFile) {
        throw { code: "NOT_FOUND" as BridgeErrorCode, message: "downloadFile is not available" }
      }
      await options.uiHandlers.downloadFile(validated)
      return null
    }
    if (method === "ui.openFile") {
      const relPath = typeof p.relPath === "string" ? p.relPath : ""
      if (!relPath.trim()) {
        throw { code: "INVALID_PARAMS" as BridgeErrorCode, message: "relPath is required" }
      }
      const opts =
        p.opts && typeof p.opts === "object"
          ? {
              viewerId:
                typeof (p.opts as Record<string, unknown>).viewerId === "string"
                  ? ((p.opts as Record<string, unknown>).viewerId as string)
                  : undefined,
            }
          : undefined
      await options.uiHandlers.openFile(relPath, opts)
      return null
    }
    if (method === "ui.openPanel") {
      const panelId = typeof p.panelId === "string" ? p.panelId : ""
      if (!panelId.trim()) {
        throw { code: "INVALID_PARAMS" as BridgeErrorCode, message: "panelId is required" }
      }
      await options.uiHandlers.openPanel(panelId, p.payload)
      return null
    }
    if (method === "ui.runCommand") {
      const commandId = typeof p.commandId === "string" ? p.commandId : ""
      if (!commandId.trim()) {
        throw { code: "INVALID_PARAMS" as BridgeErrorCode, message: "commandId is required" }
      }
      await options.uiHandlers.runCommand(commandId, p.args)
      return null
    }
    throw { code: "NOT_FOUND" as BridgeErrorCode, message: `Unknown ui method: ${method}` }
  }

  const onMessage = (event: MessageEvent) => {
    if (destroyed) return
    const expectedWin = options.getContentWindow()
    if (!expectedWin || event.source !== expectedWin) return

    const data = event.data
    if (!data || typeof data !== "object") return
    const frame = data as Record<string, unknown>
    if (frame.protocol !== PLUGIN_HOST_PROTOCOL) return

    if (frame.type === "bridge:hello") {
      if (handshakeTimer !== null) {
        globalThis.clearTimeout(handshakeTimer)
      }
      ready = true
      const liveUi = options.uiHandlers.getContext()
      postToSandbox({
        protocol: PLUGIN_HOST_PROTOCOL,
        type: "bridge:init",
        sessionNonce,
        context: sanitizeBridgeContext({
          ...options.context,
          theme: liveUi.theme,
          ...(liveUi.themeTokens ? { themeTokens: liveUi.themeTokens } : {}),
          locale: liveUi.locale,
          ...(liveUi.initialPayload !== undefined
            ? { initialPayload: liveUi.initialPayload }
            : {}),
        }),
      })
      options.onReady?.()
      return
    }

    if (frame.type !== "bridge:req") return
    if (!ready || frame.sessionNonce !== sessionNonce) return

    const reqId = typeof frame.reqId === "string" ? frame.reqId : ""
    const method = typeof frame.method === "string" ? frame.method : ""
    if (!reqId || !method || seenReqIds.has(reqId)) return

    if (seenReqIds.size >= MAX_SEEN_REQ_IDS) {
      const oldest = seenReqIds.values().next().value
      if (oldest !== undefined) seenReqIds.delete(oldest)
    }
    seenReqIds.add(reqId)

    const params =
      frame.params && typeof frame.params === "object"
        ? (frame.params as Record<string, unknown>)
        : undefined

    const exec = async () => {
      try {
        const result = method.startsWith("ui.")
          ? await dispatchLocalUi(method, params)
          : await options.invokeRpc(method, params, inflight.signal)
        if (!destroyed) {
          sendResponse(reqId, { ok: true, data: result ?? null })
        }
      } catch (err) {
        if (destroyed) return
        const mapped = (options.mapRpcError ?? defaultMapError)(err)
        if (mapped.code === "PERMISSION_DENIED") {
          options.onPermissionDenied?.(method, mapped.message)
        }
        sendResponse(reqId, { ok: false, error: mapped })
      }
    }

    void exec()
  }

  target.addEventListener("message", onMessage as EventListener)

  return {
    sessionNonce,
    isReady: () => ready && !destroyed,
    isDestroyed: () => destroyed,
    pushEvent: (event, payload) => {
      if (destroyed || !ready) return
      const frame: BridgeEventFrame = {
        protocol: PLUGIN_HOST_PROTOCOL,
        sessionNonce,
        type: "bridge:event",
        event,
        payload,
      }
      postToSandbox(frame)
    },
    destroy: () => {
      if (destroyed) return
      destroyed = true
      ready = false
      if (handshakeTimer !== null) {
        globalThis.clearTimeout(handshakeTimer)
      }
      inflight.abort()
      seenReqIds.clear()
      target.removeEventListener("message", onMessage as EventListener)
    },
  }
}

/** 供开发者模式一键复制给 AI 助手的官方 TypeScript SDK 声明（rcodex-plugin-api.d.ts 核心签名）。 */
export const RCODEX_PLUGIN_API_DTS = `// rcodex-plugin-api.d.ts (pluginApi: 1)
export interface RcodesPluginApiV1 {
  readonly apiVersion: 1;
  readonly pluginId: string;
  readonly slotId: string;
  readonly grantedCapabilities: readonly string[];

  readonly workspace: {
    getActive(): Promise<{ workspaceId: string; rootName: string; gitBranch?: string } | null>;
    listDir(relPath?: string): Promise<Array<{ name: string; path: string; kind: "file" | "dir"; sizeBytes?: number }>>;
    readFile(relPath: string, opts?: { encoding?: "utf8" | "base64" }): Promise<{ content: string; sizeBytes: number; mtimeMs: number }>;
    writeFile(relPath: string, content: string, opts?: { encoding?: "utf8" | "base64"; expectedMtimeMs?: number }): Promise<{ mtimeMs: number; sizeBytes: number }>;
    gitStatus(): Promise<{ branch: string; dirty: boolean; changed: Array<{ path: string; status: string }> }>;
    gitDiff(opts?: { path?: string; staged?: boolean; maxBytes?: number }): Promise<{ diff: string; truncated: boolean }>;
    gitLog(opts?: { sinceHours?: number; limit?: number; includeFiles?: boolean }): Promise<{
      isGitRepo: boolean;
      branch: string;
      truncated: boolean;
      commits: Array<{
        hash: string;
        authorName: string;
        committedAt: string;
        subject: string;
        filesChanged: number;
        insertions: number;
        deletions: number;
        files: Array<{ path: string; insertions: number; deletions: number }>;
      }>;
    }>;
  };

  readonly sessions: {
    list(opts?: { limit?: number; cursor?: string }): Promise<{
      items: Array<{
        id: string;
        title: string;
        status: string;
        updatedAt: string;
        provider?: string;
        providerName?: string;
        model?: string;
        workspaceName?: string;
        botId?: string;
        botName?: string;
        groupId?: string;
        groupName?: string;
        botHandle?: string;
        currentTps?: number;
        avgTps?: number;
        peakTps?: number;
        sparkline?: number[];
        usage?: {
          total: number;
          input: number;
          cachedInput: number;
          output: number;
          reasoning: number;
          lastTokens?: number;
          contextWindow?: number;
          costUsd: number;
        };
      }>;
      nextCursor?: string;
    }>;
    getMessages(sessionId: string, opts?: { limit?: number }): Promise<Array<{ id: string; role: string; text: string; createdAt: string }>>;
    create(input: { title?: string; prompt: string; runtime?: string }): Promise<{ sessionId: string }>;
    sendMessage(sessionId: string, input: { text: string }): Promise<{ messageId: string }>;
  };

  readonly botgroups: {
    list(): Promise<Array<{ id: string; name: string; memberCount: number }>>;
    listBots(opts?: { includeDisabled?: boolean }): Promise<Array<{
      id: string;
      name: string;
      role?: string;
      provider: string;
      model?: string;
      enabled: boolean;
      groups: Array<{
        groupId: string;
        groupName: string;
        handle?: string;
        role?: string;
      }>;
    }>>;
    getMessages(groupId: string, opts?: { limit?: number }): Promise<Array<{ id: string; sender: string; senderBotId?: string; text: string; createdAt: string }>>;
    postMessage(groupId: string, input: { text: string }): Promise<{ messageId: string }>;
    listDeliverables(groupId: string): Promise<Array<{ name: string; sizeBytes: number; updatedAt: string }>>;
    exportTemplate(groupId: string): Promise<{ template: Record<string, unknown>; markdownText: string; sanitization: { redactedCount: number; findings: Array<Record<string, unknown>> } }>;
    getCloneResources(): Promise<{ providers: Array<Record<string, unknown>>; existingBots: Array<Record<string, unknown>>; existingGroupNames: string[]; limits: Record<string, number> }>;
    previewImport(input: { template?: Record<string, unknown>; templateJson?: string; overrides?: Record<string, unknown> }): Promise<Record<string, unknown>>;
    importTemplate(input: { template?: Record<string, unknown>; templateJson?: string; overrides?: Record<string, unknown>; clientRequestId: string; confirmedByUser: true }): Promise<Record<string, unknown>>;
  };

  readonly agents: {
    listModels(): Promise<Array<{ id: string; label: string; provider: string }>>;
    invoke(input: {
      modelId?: string;
      system?: string;
      prompt: string;
      maxTokens?: number;
      temperature?: number;
    }): Promise<{ text: string; modelId: string; usage?: { inputTokens?: number; outputTokens?: number } }>;
  };

  readonly ui: {
    getContext(): Promise<{ theme: "light" | "dark"; themeTokens?: Record<string, string>; locale: string; initialPayload?: unknown }>;
    notify(input: { level: "info" | "success" | "warning" | "error"; message: string }): Promise<void>;
    confirm(input: { title: string; description?: string; confirmText?: string }): Promise<boolean>;
    copyText(text: string): Promise<void>;
    downloadFile(input: { filename: string; content: string; mimeType?: "application/json" | "text/plain" | "text/markdown" }): Promise<void>;
    openFile(relPath: string, opts?: { viewerId?: string }): Promise<void>;
    openPanel(panelId: string, payload?: unknown): Promise<void>;
    runCommand(commandId: string, args?: unknown): Promise<void>;
  };

  readonly storage: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
    listKeys(): Promise<string[]>;
    getPublicSettings(): Promise<Record<string, string | boolean | number>>;
  };

  readonly network: {
    fetch(input: {
      url: string;
      method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
      headers?: Record<string, string>;
      body?: string;
      timeoutMs?: number;
    }): Promise<{ status: number; ok: boolean; headers: Record<string, string>; body: string; truncated: boolean }>;
  };

  readonly telemetry: {
    getLive(opts?: { limit?: number }): Promise<{
      generatedAt: string;
      liveTps: number;
      peakTps: number;
      avgTps: number;
      activeCostUsd: number;
      activeTokens: { total: number; input: number; cachedInput: number; output: number; reasoning: number };
      sessions: Array<{
        id: string;
        title: string;
        status: string;
        provider: string;
        providerName: string;
        model?: string;
        workspaceName: string;
        botId?: string;
        botName?: string;
        groupId?: string;
        groupName?: string;
        botHandle?: string;
        updatedAt: string;
        currentTps: number;
        avgTps: number;
        peakTps: number;
        sparkline: number[];
        usage: {
          total: number;
          input: number;
          cachedInput: number;
          output: number;
          reasoning: number;
          lastTokens?: number;
          contextWindow?: number;
          costUsd: number;
        };
      }>;
      recentEvents: Array<{
        sessionId: string;
        timestamp: string;
        deltaOutputTokens: number;
        model?: string;
        provider?: string;
      }>;
    }>;
    getSummary(opts?: { period?: "today" | "7d" | "14d" | "30d" | "all" }): Promise<Record<string, unknown>>;
    getQuotas(opts?: { refresh?: boolean }): Promise<{
      fetchedAt: string;
      items: Array<{
        providerId: string;
        providerName: string;
        providerType: string;
        kind: "rate-limits" | "balance" | "antigravity" | "unsupported";
        accountLabel?: string;
        isActive?: boolean;
        loggedIn?: boolean;
        checkedAt?: string;
        stale?: boolean;
        refreshing?: boolean;
        windows?: Array<{
          id: string;
          name?: string;
          period: "primary" | "secondary";
          usedPercent: number;
          windowDurationMins?: number;
          resetsAt?: number;
        }>;
        balance?: {
          unit?: "USD" | "CNY" | "TOKENS" | "CUSTOM";
          unitSymbol?: string;
          unlimited?: boolean;
          limit?: number;
          used?: number;
          remaining?: number;
          expiresAt?: number;
        };
        antigravity?: Record<string, unknown>;
        error?: string;
      }>;
    }>;
  };

  readonly events: {
    on(
      event: "theme.changed" | "activeContext.changed" | "session.completed" | "session.failed" | "session.usage.updated" | "workspace.fileChanged",
      handler: (payload: unknown) => void,
    ): () => void;
  };
}

export interface RcodexPluginPanelManifestV2 {
  id: string;
  title: string;
  icon?: string;
  /** Local relative path (.svg / .png / .webp, <= 64KB), converted to a safe Data URI by Gateway */
  logo?: string;
  placement?: "workspace.header" | "sidebar.nav" | "sidebar.footer" | "composer.toolbar" | "status.bar";
  allowedPlacements?: Array<"workspace.header" | "sidebar.nav" | "sidebar.footer" | "composer.toolbar" | "status.bar">;
  openMode?: "drawer" | "modal" | "page" | "popover";
  displayMode?: "icon-only" | "icon-label";
  /** Legacy fallback: workspace-drawer | modal | page */
  location?: "workspace-drawer" | "modal" | "page";
  entry: string;
}

declare global {
  interface Window {
    readonly rcodex: RcodesPluginApiV1;
  }
}
`
