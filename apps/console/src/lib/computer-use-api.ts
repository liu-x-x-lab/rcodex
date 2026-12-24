import {
  GatewayApiError,
  requestJson,
  type RequestJsonOptions,
} from "./gateway-api.ts"
import {
  computerUseExpiry,
  isComputerUseStatus,
  type ComputerUseCapabilities,
  type ComputerUseInputEnvelope,
  type ComputerUseLease,
  type ComputerUseMode,
  type ComputerUseSession,
  type ComputerUseTakeoverSession,
} from "./computer-use-protocol.ts"
export type {
  ComputerUseCapabilities,
  ComputerUseMode,
  ComputerUseSession,
  ComputerUseLease,
  ComputerUseTakeoverSession,
} from "./computer-use-protocol.ts"
export type CreateComputerUseOwner =
  | { gatewaySessionId: string; taskBotId?: never; threadId?: never }
  | { taskBotId: string; threadId?: string; gatewaySessionId?: never }
export type CreateComputerUseRequest = CreateComputerUseOwner & {
  mode?: ComputerUseMode
  initialUrl?: string
  incognito?: boolean
  prompt?: string
  providerId?: string
  model?: string
  networkPolicy: { allowedHosts: string[] }
  persistentBrowserSpaceId?: string | null
}
const IPV4_HOST_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
const EXPLICIT_HOST_PORT_RE = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}(?:[/?#]|$)/i

function isValidInitialHostname(hostname: string): boolean {
  if (!hostname) return false
  if (hostname.toLowerCase() === "localhost") return true
  const ipv4Match = IPV4_HOST_RE.exec(hostname)
  if (ipv4Match) {
    return ipv4Match.slice(1).every((part) => Number(part) <= 255)
  }
  return (
    hostname.includes(".") &&
    !hostname.startsWith(".") &&
    !hostname.endsWith(".") &&
    !hostname.includes("..")
  )
}

export function parseComputerUseInitialUrl(raw?: string): {
  valid: boolean
  initialUrl?: string
} {
  const trimmed = raw?.trim() ?? ""
  if (!trimmed) return { valid: true }
  // 仅过滤 ASCII 控制字符（C0 和 DEL），保留其余 Unicode 字符。
  if (trimmed.length > 2048 || /\s|(?=\p{ASCII})\p{Cc}/u.test(trimmed)) {
    return { valid: false }
  }
  const hasHttpScheme = /^https?:\/\//i.test(trimmed)
  if (
    !hasHttpScheme &&
    /^[A-Za-z][A-Za-z0-9+.-]*:/.test(trimmed) &&
    !EXPLICIT_HOST_PORT_RE.test(trimmed)
  ) {
    return { valid: false }
  }
  const candidate = hasHttpScheme ? trimmed : `https://${trimmed}`
  if (candidate.length > 2048) {
    return { valid: false }
  }
  try {
    const parsed = new URL(candidate)
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      !parsed.username &&
      !parsed.password &&
      isValidInitialHostname(parsed.hostname)
    ) {
      return { valid: true, initialUrl: candidate }
    }
  } catch {
    // 非法 URL 格式统一交由调用方提示
  }
  return { valid: false }
}
export type ComputerUseActiveQuery =
  | { gatewaySessionId: string }
  | { taskBotId: string; threadId?: string }
export interface ComputerUseApi {
  capabilities(signal?: AbortSignal): Promise<ComputerUseCapabilities>
  create(
    input: CreateComputerUseRequest,
    signal?: AbortSignal
  ): Promise<ComputerUseSession>
  getActive(
    query: ComputerUseActiveQuery,
    signal?: AbortSignal
  ): Promise<ComputerUseSession | null>
  getSession(id: string, signal?: AbortSignal): Promise<ComputerUseSession>
  start(id: string, signal?: AbortSignal): Promise<ComputerUseSession>
  takeover(
    id: string,
    signal?: AbortSignal
  ): Promise<ComputerUseTakeoverSession>
  renew(
    id: string,
    leaseId: string,
    signal?: AbortSignal
  ): Promise<ComputerUseLease>
  release(
    id: string,
    leaseId: string,
    signal?: AbortSignal
  ): Promise<ComputerUseSession>
  input(
    id: string,
    input: ComputerUseInputEnvelope,
    signal?: AbortSignal
  ): Promise<void>
  stop(id: string, signal?: AbortSignal): Promise<ComputerUseSession>
  bindVncLease?(
    id: string,
    payload: { leaseId: string; vncConnectionId?: string },
    signal?: AbortSignal
  ): Promise<void>
  clearTaskBotBrowserState?(
    taskBotId: string,
    signal?: AbortSignal
  ): Promise<{ cleared: boolean }>
}
type Request = <T>(path: string, options?: RequestJsonOptions) => Promise<T>
export function computerUseSessionPath(id: string): string {
  return `/computer-use/sessions/${encodeURIComponent(id)}`
}
const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/.test(value)
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)
const validTime = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) &&
  Number.isFinite(Date.parse(value))
function invalidResponse(): never {
  throw new Error("Invalid computer use response")
}
function readLease(value: unknown, expectedId?: string): ComputerUseLease {
  if (
    !record(value) ||
    !validId(value.leaseId) ||
    !validTime(value.expiresAt) ||
    (expectedId !== undefined && value.leaseId !== expectedId) ||
    Date.parse(value.expiresAt as string) <= Date.now()
  )
    return invalidResponse()
  return { leaseId: value.leaseId, expiresAt: value.expiresAt }
}
function readSession(
  value: unknown,
  id?: string,
  gatewaySessionId?: string,
  takeover = false
): ComputerUseSession {
  if (
    !record(value) ||
    !validId(value.sessionId) ||
    !validId(value.gatewaySessionId) ||
    !isComputerUseStatus(value.status) ||
    (id !== undefined && value.sessionId !== id) ||
    (gatewaySessionId !== undefined &&
      value.gatewaySessionId !== gatewaySessionId) ||
    !validTime(value.expiresAt) ||
    typeof value.sensitiveInput !== "boolean" ||
    (value.reason !== undefined &&
      (typeof value.reason !== "string" || value.reason.length > 500)) ||
    value.control !==
      (value.status === "agent_running"
        ? "agent"
        : value.status === "user_control"
          ? "user"
          : "none") ||
    (!takeover && Object.hasOwn(value, "lease"))
  )
    return invalidResponse()
  return {
    sessionId: value.sessionId,
    gatewaySessionId: value.gatewaySessionId,
    status: value.status,
    control:
      value.status === "agent_running"
        ? "agent"
        : value.status === "user_control"
          ? "user"
          : "none",
    expiresAt: value.expiresAt,
    sensitiveInput: value.sensitiveInput,
    ...(value.mode === "manual" ||
    value.mode === "direct" ||
    value.mode === "loop"
      ? { mode: value.mode }
      : {}),
    ...(typeof value.incognito === "boolean"
      ? { incognito: value.incognito }
      : {}),
    ...(typeof value.prompt === "string" ? { prompt: value.prompt } : {}),
    ...(typeof value.reason === "string" ? { reason: value.reason } : {}),
  }
}
export function parseComputerUseTakeoverResponse(
  raw: unknown,
  id?: string,
  gatewaySessionId?: string
): ComputerUseTakeoverSession {
  const value = readSession(raw, id, gatewaySessionId, true)
  const lease = readLease((raw as Record<string, unknown>).lease)
  if (
    value.status !== "user_control" ||
    !value.sensitiveInput ||
    computerUseExpiry(lease.expiresAt) > computerUseExpiry(value.expiresAt)
  )
    return invalidResponse()
  return { ...value, lease }
}
export function computerUseErrorMessage(
  error: unknown,
  fallback = "浏览器操作失败，请重新连接后重试"
): string {
  // 不透传错误 message/details，避免输入载荷或宿主信息进入 UI/错误记录。
  const code = error instanceof GatewayApiError ? error.code : ""
  switch (code) {
    case "COMPUTER_USE_UNAVAILABLE":
      return "浏览器工作空间暂不可用"
    case "COMPUTER_USE_BUSY":
      return "浏览器工作空间正在使用中，请稍后重试"
    case "COMPUTER_USE_NOT_FOUND":
      return "浏览器任务不存在或无权访问"
    case "COMPUTER_USE_LEASE_INVALID":
      return "接管已失效，请重新接管"
    case "COMPUTER_USE_CONTROL_REQUIRED":
      return "请先接管再操作"
    case "COMPUTER_USE_SENSITIVE_INPUT_BLOCKED":
      return "当前无法输入，请重新接管"
    default:
      return fallback
  }
}
export function createComputerUseApi(
  request: Request = requestJson
): ComputerUseApi {
  const post = (
    path: string,
    data: unknown,
    signal?: AbortSignal,
    timeoutMs = 20_000
  ) =>
    request<unknown>(path, {
      method: "POST",
      body: JSON.stringify(data),
      signal,
      cache: "no-store",
      timeoutMs,
    })
  const session = async (
    promise: Promise<unknown>,
    id?: string,
    gatewayId?: string
  ) => readSession(await promise, id, gatewayId)
  return {
    async capabilities(signal) {
      try {
        const value = await request<ComputerUseCapabilities>(
          "/computer-use/capabilities",
          { signal, cache: "no-store", timeoutMs: 8_000 }
        )
        return {
          available: value?.available === true,
          enabled: value?.enabled !== false,
          ...(value?.streamTransport === "vnc" || value?.streamTransport === "jpeg"
            ? { streamTransport: value.streamTransport }
            : {}),
          ...(typeof value?.vncAvailable === "boolean"
            ? { vncAvailable: value.vncAvailable }
            : {}),
          ...(typeof value?.persistentProfile === "boolean"
            ? { persistentProfile: value.persistentProfile }
            : {}),
        }
      } catch (error) {
        if (
          error instanceof GatewayApiError &&
          (error.status === 404 || error.code === "COMPUTER_USE_UNAVAILABLE")
        )
          return { available: false }
        throw error
      }
    },
    create: (input, signal) =>
      session(
        post(
          "/computer-use/sessions",
          {
            ...input,
            persistentBrowserSpaceId: input.persistentBrowserSpaceId ?? null,
          },
          signal,
          60_000
        ),
        undefined,
        "gatewaySessionId" in input ? input.gatewaySessionId : undefined
      ),
    async getActive(query, signal) {
      const params = new URLSearchParams()
      if ("gatewaySessionId" in query) {
        params.set("gatewaySessionId", query.gatewaySessionId)
      } else {
        params.set("taskBotId", query.taskBotId)
        if (query.threadId) params.set("threadId", query.threadId)
      }
      try {
        const raw = await request<unknown>(
          `/computer-use/sessions/active?${params.toString()}`,
          { signal, cache: "no-store", timeoutMs: 8_000 }
        )
        if (!record(raw) || !Object.hasOwn(raw, "session")) {
          return invalidResponse()
        }
        if (raw.session === null) return null
        return readSession(
          raw.session,
          undefined,
          "gatewaySessionId" in query ? query.gatewaySessionId : undefined
        )
      } catch (error) {
        if (
          error instanceof GatewayApiError &&
          (error.status === 404 || error.code === "COMPUTER_USE_NOT_FOUND")
        )
          return null
        throw error
      }
    },
    getSession: (id, signal) =>
      session(
        request(computerUseSessionPath(id), { signal, cache: "no-store" }),
        id
      ),
    start: (id, signal) =>
      session(
        post(`${computerUseSessionPath(id)}/start`, {}, signal, 60_000),
        id
      ),
    async takeover(id, signal) {
      const raw = await post(
        `${computerUseSessionPath(id)}/takeover`,
        {},
        signal
      )
      return parseComputerUseTakeoverResponse(raw, id)
    },
    renew: async (id, leaseId, signal) =>
      readLease(
        await post(
          `${computerUseSessionPath(id)}/lease/renew`,
          { leaseId },
          signal
        ),
        leaseId
      ),
    release: (id, leaseId, signal) =>
      session(
        post(
          `${computerUseSessionPath(id)}/lease/release`,
          { leaseId },
          signal
        ),
        id
      ),
    input: async (id, input, signal) => {
      await post(`${computerUseSessionPath(id)}/input`, input, signal)
    },
    stop: (id, signal) =>
      session(post(`${computerUseSessionPath(id)}/stop`, {}, signal), id),
    bindVncLease: async (id, payload, signal) => {
      await post(`${computerUseSessionPath(id)}/vnc/bind-lease`, payload, signal)
    },
    clearTaskBotBrowserState: async (taskBotId, signal) => {
      const raw = await request<unknown>(
        `/computer-use/taskbots/${encodeURIComponent(taskBotId)}/browser-state`,
        { method: "DELETE", signal, cache: "no-store", timeoutMs: 20_000 }
      )
      if (!record(raw) || typeof raw.cleared !== "boolean") {
        return invalidResponse()
      }
      return { cleared: raw.cleared }
    },
  }
}
export const computerUseApi = createComputerUseApi()
