import {
  consoleBuildId,
  safeErrorCode,
  safeErrorName,
} from "./console-recovery.ts"

export type ConsoleErrorReportScope = "root" | "view" | "chrome" | "panel" | "composer" | "item"
export type ConsoleErrorReportType = "RenderError" | "TypeError" | "ModuleError"
export type ConsoleErrorReportRoute =
  | "sessions"
  | "botgroups"
  | "taskbots"
  | "providers"
  | "usage"
  | "automation"
  | "system"
  | "other"

export interface ConsoleErrorReportPayload {
  build: string
  scope: ConsoleErrorReportScope
  type: ConsoleErrorReportType
  errorName: string | null
  code: string | null
  component: string | null
  resource: string | null
  topFrame: string | null
  route: ConsoleErrorReportRoute
  count: number
}

export interface ConsoleErrorReporterOptions {
  endpoint?: string
  token?: string | null
  route?: string
  now?: number
  fetchImpl?: typeof fetch
  storage?: Pick<Storage, "getItem"> | null
}

export const CONSOLE_ERROR_REPORT_DISABLE_KEY = "rcodexConsoleErrorReport"
export const CONSOLE_ERROR_DEDUP_WINDOW_MS = 60_000
export const CONSOLE_ERROR_MAX_REPORTS_PER_LIFECYCLE = 20

const TOKEN_PREFIX = "rcodexConsoleToken"
const SAFE_COMPONENT_RE = /^[A-Z][A-Za-z0-9_]{0,63}$/
const SAFE_RESOURCE_RE = /^\/assets\/[A-Za-z0-9_-]{1,96}-[\w-]{6,16}\.(?:js|css)$/i
const SAFE_TOP_FRAME_RE = /^assets\/[A-Za-z0-9_-]{1,96}-[\w-]{6,16}\.js:\d{1,7}:\d{1,7}$/
const SAFE_BUILD_ID_RE = /^[A-Za-z0-9._-]{1,64}$/

const ALLOWED_SCOPES = new Set<ConsoleErrorReportScope>([
  "root",
  "view",
  "chrome",
  "panel",
  "composer",
  "item",
])

const ALLOWED_ROUTES = new Set<ConsoleErrorReportRoute>([
  "sessions",
  "botgroups",
  "taskbots",
  "providers",
  "usage",
  "automation",
  "system",
  "other",
])

const MODULE_FAILURE_RE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading (?:CSS )?chunk .+ failed|Unable to preload CSS|Failed to load module script/i

// 指纹去重缓存与生命周期上报计数（模块级轻量状态，避免重复打爆本机 Gateway）
const lastSentByFingerprint = new Map<string, number>()
let totalSentCount = 0

function readErrorText(error: unknown): string {
  return error instanceof Error ? error.message : typeof error === "string" ? error : ""
}

function isModuleError(error: unknown): boolean {
  return (error instanceof Error && error.name === "ChunkLoadError") || MODULE_FAILURE_RE.test(readErrorText(error))
}

/**
 * 仅从堆栈中提取匹配严格哈希格式的 assets/<file>.js:<line>:<col> 顶层帧；其余一律置 null。
 */
export function extractSafeTopFrame(stack: unknown): string | null {
  if (typeof stack !== "string" || !stack) return null
  for (const rawLine of stack.split(/\r?\n/)) {
    const match = rawLine.match(
      /(assets\/[A-Za-z0-9_-]{1,96}-[\w-]{6,16}\.js)(?:[?#][^\s)]*)?(:\d{1,7}:\d{1,7})(?=\)?\s*$)/
    )
    const candidate = match ? `${match[1]}${match[2]}` : null
    if (candidate && SAFE_TOP_FRAME_RE.test(candidate)) {
      return candidate
    }
  }
  return null
}

/**
 * 仅从模块加载异常中提取构建生成的 /assets/<hash>.(js|css) 资源路径。
 */
export function extractSafeResource(error: unknown): string | null {
  if (!isModuleError(error)) return null
  const pathOnly = readErrorText(error).split(/[?#]/, 1)[0] ?? ""
  const asset = pathOnly.match(/\/assets\/[A-Za-z0-9_-]{1,96}-[\w-]{6,16}\.(?:js|css)(?=\s|$|['")])/i)?.[0]
  return asset && SAFE_RESOURCE_RE.test(asset) ? asset : null
}

/**
 * 归一化当前路由为固定枚举，避免上传会话 ID、查询参数或自定义路径。
 */
export function resolveSafeRoute(hint?: unknown): ConsoleErrorReportRoute {
  if (typeof hint === "string") {
    const normalized = hint.trim().toLowerCase()
    if (ALLOWED_ROUTES.has(normalized as ConsoleErrorReportRoute)) {
      return normalized as ConsoleErrorReportRoute
    }
  }
  if (typeof window === "undefined") return "other"
  const rawHash = window.location?.hash?.replace(/^#\/?/, "") ?? ""
  const rawPath = window.location?.pathname ?? ""
  const candidate = (rawHash || rawPath)
    .split(/[?#]/, 1)[0]
    ?.split("/")
    .filter(Boolean)
    .find((seg) => ALLOWED_ROUTES.has(seg.toLowerCase() as ConsoleErrorReportRoute))
  return candidate ? (candidate.toLowerCase() as ConsoleErrorReportRoute) : "other"
}

export function isConsoleErrorReportEnabled(storage?: Pick<Storage, "getItem"> | null): boolean {
  try {
    const target = storage === undefined
      ? (typeof window !== "undefined" ? window.localStorage : null)
      : storage
    if (!target) return true
    return target.getItem(CONSOLE_ERROR_REPORT_DISABLE_KEY) !== "off"
  } catch {
    return true
  }
}

function defaultEndpoint(): string {
  if (typeof window === "undefined") return "/console-api/client-errors"
  const match = window.location?.pathname?.match(/^(\/(?:gw-[a-f0-9]{16}|g\/[^/]+))(?:\/|$)/)
  return `${match ? match[1] : ""}/console-api/client-errors`
}

function defaultAuthToken(storage?: Pick<Storage, "getItem"> | null): string {
  try {
    const target = storage === undefined
      ? (typeof window !== "undefined" ? window.localStorage : null)
      : storage
    if (!target) return ""
    const origin =
      typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null"
        ? window.location.origin
        : "unknown-origin"
    return target.getItem(`${TOKEN_PREFIX}:${origin}`)?.trim() || ""
  } catch {
    return ""
  }
}

/**
 * 构造严格白名单的脱敏错误指纹载荷（严禁包含原始 message、stack、正文、草稿、文件路径、ID 或 Token）。
 */
export function buildConsoleErrorReportPayload(
  error: unknown,
  scope: string,
  component?: string | null,
  routeHint?: unknown,
): ConsoleErrorReportPayload {
  const safeScope: ConsoleErrorReportScope = ALLOWED_SCOPES.has(scope as ConsoleErrorReportScope)
    ? (scope as ConsoleErrorReportScope)
    : "view"
  const moduleFailure = isModuleError(error)
  const safeType: ConsoleErrorReportType = moduleFailure
    ? "ModuleError"
    : error instanceof TypeError
      ? "TypeError"
      : "RenderError"
  const safeComponent =
    typeof component === "string" && SAFE_COMPONENT_RE.test(component) ? component : null
  const safeBuild = SAFE_BUILD_ID_RE.test(consoleBuildId) ? consoleBuildId : "dev"

  return {
    build: safeBuild,
    scope: safeScope,
    type: safeType,
    errorName: safeErrorName(error),
    code: safeErrorCode(error),
    component: safeComponent,
    resource: extractSafeResource(error),
    topFrame: extractSafeTopFrame(error instanceof Error ? error.stack : null),
    route: resolveSafeRoute(routeHint),
    count: 1,
  }
}

export function buildConsoleErrorFingerprint(payload: ConsoleErrorReportPayload): string {
  return `${payload.build}|${payload.scope}|${payload.code ?? ""}|${payload.component ?? ""}|${payload.topFrame ?? ""}`
}

export function resetConsoleErrorReporterForTest(): void {
  lastSentByFingerprint.clear()
  totalSentCount = 0
}

/**
 * 非阻塞静默上报脱敏错误指纹：
 * - 未登录态（无 token）不上报，防止匿名写爆；
 * - 支持 localStorage rcodexConsoleErrorReport=off 一键关闭；
 * - 同一指纹 60 秒内合并去重，单页生命周期上限 20 次；
 * - keepalive 发送并吞掉所有异常，绝不阻塞 UI。
 */
export function reportConsoleClientError(
  error: unknown,
  scope: string,
  component?: string | null,
  options: ConsoleErrorReporterOptions = {},
): boolean {
  try {
    if (!isConsoleErrorReportEnabled(options.storage)) return false
    const token = options.token === undefined ? defaultAuthToken(options.storage) : (options.token ?? "")
    if (!token) return false

    const now = options.now ?? Date.now()
    if (totalSentCount >= CONSOLE_ERROR_MAX_REPORTS_PER_LIFECYCLE) return false

    const payload = buildConsoleErrorReportPayload(error, scope, component, options.route)
    const fingerprint = buildConsoleErrorFingerprint(payload)
    const lastSent = lastSentByFingerprint.get(fingerprint)
    if (lastSent !== undefined && now - lastSent >= 0 && now - lastSent < CONSOLE_ERROR_DEDUP_WINDOW_MS) {
      return false
    }

    const fetchFn = options.fetchImpl ?? (typeof fetch === "function" ? fetch : null)
    if (!fetchFn) return false

    lastSentByFingerprint.set(fingerprint, now)
    totalSentCount += 1

    const endpoint = options.endpoint ?? defaultEndpoint()
    Promise.resolve(
      fetchFn(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
        keepalive: true,
      }),
    ).catch(() => {
      // 上报失败静默忽略，绝不影响错误边界降级展示。
    })
    return true
  } catch {
    return false
  }
}
