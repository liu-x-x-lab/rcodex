import * as React from "react"

declare const __CONSOLE_BUILD_ID__: string
export const consoleBuildId = typeof __CONSOLE_BUILD_ID__ === "string" ? __CONSOLE_BUILD_ID__ : "dev"

export function markConsoleReady() {
  document.documentElement.dataset.rcodexConsoleReady = "true"
  window.dispatchEvent(new Event("rcodex:console-ready"))
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : typeof error === "string" ? error : ""
}

const SAFE_ERROR_NAMES = new Set([
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
  "AggregateError",
  "DOMException",
])

const SAFE_DOM_EXCEPTION_NAMES = new Set([
  "IndexSizeError",
  "DOMStringSizeError",
  "HierarchyRequestError",
  "WrongDocumentError",
  "InvalidCharacterError",
  "NoModificationAllowedError",
  "NotFoundError",
  "NotSupportedError",
  "InUseAttributeError",
  "InvalidStateError",
  "SyntaxError",
  "InvalidModificationError",
  "NamespaceError",
  "TypeMismatchError",
  "SecurityError",
  "NetworkError",
  "AbortError",
  "URLMismatchError",
  "QuotaExceededError",
  "TimeoutError",
  "InvalidNodeTypeError",
  "DataCloneError",
  "EncodingError",
  "NotReadableError",
  "UnknownError",
  "ConstraintError",
  "TransactionInactiveError",
  "ReadOnlyError",
  "VersionError",
  "OperationError",
  "NotAllowedError",
  "DataError",
])

function constructorName(error: unknown): string | null {
  if (!error || (typeof error !== "object" && typeof error !== "function")) return null
  const ctor = (error as { constructor?: unknown }).constructor
  if (typeof ctor !== "function") return null
  const name = (ctor as { name?: unknown }).name
  return typeof name === "string" ? name : null
}

export function safeErrorName(error: unknown): string | null {
  const name = constructorName(error)
  return name && SAFE_ERROR_NAMES.has(name) ? name : null
}

export function safeErrorCode(error: unknown): string | null {
  const reactCode = errorText(error).match(/Minified React error #(\d+)/i)?.[1]
  if (reactCode) return `R${reactCode}`
  if (safeErrorName(error) !== "DOMException") return null
  const name = error && typeof error === "object" && typeof (error as { name?: unknown }).name === "string"
    ? (error as { name: string }).name
    : ""
  return SAFE_DOM_EXCEPTION_NAMES.has(name) ? name : null
}

const SAFE_COMPONENT_RE = /^[A-Z][A-Za-z0-9_]{0,63}$/

function safeComponentName(value: unknown): string | null {
  return typeof value === "string" && SAFE_COMPONENT_RE.test(value) ? value : null
}

export function extractComponentName(componentStack: unknown): string | null {
  if (typeof componentStack !== "string") return null
  for (const line of componentStack.split(/\r?\n/)) {
    const name = line.match(/^\s*at\s+([A-Z][A-Za-z0-9_]{0,63})(?=\s|$)/)?.[1]
    const safe = safeComponentName(name)
    if (safe) return safe
  }
  return null
}

function isModuleFailure(error: unknown) {
  return (error instanceof Error && error.name === "ChunkLoadError") ||
    /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading (?:CSS )?chunk .+ failed|Unable to preload CSS|Failed to load module script/i.test(errorText(error))
}

// 不读取编辑内容用于诊断；已关闭 inert 容器内的控件不计入未保存草稿。
export function hasConsoleDraft() {
  return Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'textarea,input:not([type=hidden],[type=button],[type=submit],[type=reset],[type=checkbox],[type=radio],[type=range],[type=color])'
  )).some((field) => !field.closest?.("[inert]") && field.value.length > 0) ||
    Array.from(document.querySelectorAll('[contenteditable]:not([contenteditable="false"])')).some(
      (editor) => !editor.closest?.("[inert]") && Boolean(editor.textContent)
    ) || Boolean(document.querySelector('[data-unsaved="true"]'))
}

// sessionStorage 不可用时宁可手动恢复；成功挂载也不清除标记，避免切页再次循环。
export function recoverModule(error: unknown, reload = () => window.location.reload()) {
  if (!isModuleFailure(error)) return
  try {
    const key = "rcodex:console-reload:" + consoleBuildId
    if (sessionStorage.getItem(key) || hasConsoleDraft()) return
    sessionStorage.setItem(key, "1")
    if (sessionStorage.getItem(key) === "1") reload()
  } catch {
    // 保留原始拒绝，交给对应页面的错误边界。
  }
}

// Vite 会先同步派发 preloadError，再拒绝 import。让当前加载器优先处理同一个错误。
const handled = new WeakSet<Error>()
let pendingLoads = 0

export async function loadWithBackoff<T>(load: () => Promise<T>) {
  for (const delay of [0, 400, 1200]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    pendingLoads++
    try {
      return await load()
    } catch (error) {
      if (!isModuleFailure(error)) throw error
      if (error instanceof Error) handled.add(error)
      if (delay === 1200) throw error
    } finally {
      pendingLoads--
    }
  }
  throw new Error("Import failed")
}

export function installPreloadRecovery(reload?: () => void) {
  // 不 preventDefault：Vite 必须继续拒绝 import，才能进入视图恢复页。
  const listener = (event: Event) => {
    const error = (event as Event & { payload?: unknown }).payload
    if (pendingLoads && error instanceof Error) {
      setTimeout(() => {
        if (!handled.has(error)) recoverModule(error, reload)
      }, 0)
    } else recoverModule(error, reload)
  }
  window.addEventListener("vite:preloadError", listener)
  return () => window.removeEventListener("vite:preloadError", listener)
}

// React.lazy 会记住失败的 Promise。仅在用户点重试时重建失败的加载器，保留其他视图实例。
const failedImports = new WeakMap<Error, () => void>()
export function retryImport(error: unknown) {
  if (error instanceof Error) failedImports.get(error)?.()
}

export function lazyWithRecovery<T extends Exclude<React.ElementType, string>>(
  load: () => Promise<{ default: T }>
) {
  function createLazy() {
    return React.lazy(async () => {
      try {
        return await loadWithBackoff(load)
      } catch (error) {
        recoverModule(error)
        const failure = error instanceof Error ? error : new Error("Import failed")
        failedImports.set(failure, () => { Component = createLazy() })
        throw failure
      }
    })
  }
  let Component = createLazy()
  return function RecoverableView(props: React.ComponentProps<T>) {
    return React.createElement(Component, props)
  }
}

export type ConsoleRecoveryScope = "root" | "view" | "chrome" | "panel" | "composer" | "item"

/**
 * 浅比较错误边界 resetKeys 数组（使用 Object.is），用于切换群/会话/抽屉对象时自动复位。
 */
export function areResetKeysEqual(
  prev?: readonly unknown[],
  next?: readonly unknown[]
): boolean {
  if (prev === next) return true
  const prevLen = prev?.length ?? 0
  const nextLen = next?.length ?? 0
  if (prevLen !== nextLen) return false
  for (let i = 0; i < prevLen; i += 1) {
    if (!Object.is(prev![i], next![i])) return false
  }
  return true
}

/**
 * 记录重试时间戳并判断时间窗内是否已连续失败达到收敛阈值（默认 5 秒内 2 次）。
 */
export function trackRetryAttempt(
  prevTimestamps: readonly number[],
  now: number,
  windowMs = 5000,
  threshold = 2
): { timestamps: number[]; repeatedFailure: boolean } {
  const timestamps = [
    ...prevTimestamps.filter((ts) => now - ts >= 0 && now - ts <= windowMs),
    now,
  ]
  return {
    timestamps,
    repeatedFailure: timestamps.length >= threshold,
  }
}

export function recoverySummary(error: unknown, scope: ConsoleRecoveryScope, component?: string | null) {
  const moduleFailure = isModuleFailure(error)
  // 只输出固定分类和构建生成的资源名，不传递原始异常、堆栈、路由或查询参数。
  const asset = moduleFailure
    ? errorText(error).split(/[?#]/, 1)[0]?.match(/\/assets\/[A-Za-z0-9_-]{1,96}-[\w-]{8}\.(?:js|css)(?=\s|$|['")])/i)?.[0]
    : undefined
  return JSON.stringify({
    build: consoleBuildId, time: new Date().toISOString(), scope,
    type: moduleFailure ? "ModuleError" : error instanceof TypeError ? "TypeError" : "RenderError",
    message: moduleFailure ? "Module load failed" : "Render failed",
    errorName: safeErrorName(error),
    code: safeErrorCode(error),
    component: safeComponentName(component),
    resource: asset ?? null,
  }, null, 2)
}
