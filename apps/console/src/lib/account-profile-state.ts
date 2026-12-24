import * as React from "react"
import {
  gatewayApi,
  GatewayApiError,
  getStoredToken,
  type AccountAvatarMode,
  type AccountProfile,
  type TaskBotPresetAvatar,
} from "./gateway-api.ts"
import { platformApi } from "./platform-api.ts"
import { getActiveRemoteNode, subscribeRemoteNodeSelection } from "./remote-node-selection.ts"

export const DEFAULT_ACCOUNT_DISPLAY_NAME = "管理员"
export const MAX_ACCOUNT_DISPLAY_NAME_LENGTH = 24
export const MAX_ACCOUNT_AVATAR_BYTES = 2 * 1024 * 1024
const PROFILE_STORAGE_PREFIX = "rcodexConsoleAccountProfile"

const ALLOWED_AVATAR_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
])
const ALLOWED_AVATAR_EXT_RE = /\.(png|jpe?g|webp)$/i
const EMPTY_PRESETS: TaskBotPresetAvatar[] = []

export interface AccountProfileSnapshot {
  profile: AccountProfile | null
  loading: boolean
  loaded: boolean
  supported: boolean
  error: string
}

function getProfileStorageKey(): string {
  try {
    const origin =
      typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null"
        ? window.location.origin
        : "unknown-origin"
    const nodeId = getActiveRemoteNode().id
    return `${PROFILE_STORAGE_PREFIX}:${origin}:${nodeId}`
  } catch {
    return `${PROFILE_STORAGE_PREFIX}:default`
  }
}

function readPersistedProfile(): AccountProfile | null {
  try {
    if (typeof window === "undefined" || !window.localStorage || !getStoredToken()) {
      return null
    }
    const raw = window.localStorage.getItem(getProfileStorageKey())
    if (!raw) return null
    return normalizeAccountProfile(JSON.parse(raw))
  } catch {
    return null
  }
}

function persistProfile(profile: AccountProfile | null): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return
    const key = getProfileStorageKey()
    if (profile) {
      window.localStorage.setItem(key, JSON.stringify(profile))
    } else {
      window.localStorage.removeItem(key)
    }
  } catch {
    // 隐私模式或禁用存储时忽略
  }
}

const INITIAL_SNAPSHOT: AccountProfileSnapshot = {
  profile: null,
  loading: false,
  loaded: false,
  supported: true,
  error: "",
}

let snapshot: AccountProfileSnapshot = {
  ...INITIAL_SNAPSHOT,
  profile: readPersistedProfile(),
}
const listeners = new Set<() => void>()
let inFlightProfilePromise: Promise<AccountProfile | null> | null = null
let activeEpoch = 0

let cachedPresets: TaskBotPresetAvatar[] | null = null
let inFlightPresetsPromise: Promise<TaskBotPresetAvatar[]> | null = null
const presetListeners = new Set<() => void>()

function emitSnapshot(): void {
  for (const listener of listeners) {
    listener()
  }
}

function emitPresets(): void {
  for (const listener of presetListeners) {
    listener()
  }
}

function setSnapshot(patch: Partial<AccountProfileSnapshot>): void {
  snapshot = { ...snapshot, ...patch }
  emitSnapshot()
}

function isSupportedMode(raw: unknown): raw is AccountAvatarMode {
  return raw === "default" || raw === "preset" || raw === "custom"
}

/** 规范化后端返回的个人资料对象，异常字段安全兜底。 */
export function normalizeAccountProfile(raw: unknown): AccountProfile | null {
  if (!raw || typeof raw !== "object") return null
  const record = raw as Record<string, unknown>
  const username = typeof record.username === "string" ? record.username.trim() : ""
  if (!username) return null
  const rawName = typeof record.displayName === "string" ? record.displayName.replace(/[\r\n]+/g, " ").trim() : ""
  const displayName = rawName || DEFAULT_ACCOUNT_DISPLAY_NAME
  const avatarMode: AccountAvatarMode = isSupportedMode(record.avatarMode) ? record.avatarMode : "default"
  const avatarPresetId =
    typeof record.avatarPresetId === "string" && record.avatarPresetId.trim()
      ? record.avatarPresetId.trim()
      : undefined
  const avatarUrl =
    typeof record.avatarUrl === "string" && record.avatarUrl.trim()
      ? record.avatarUrl.trim()
      : undefined
  const avatarVersion =
    typeof record.avatarVersion === "number" && Number.isFinite(record.avatarVersion) && record.avatarVersion >= 0
      ? Math.floor(record.avatarVersion)
      : 0
  const updatedAt =
    typeof record.updatedAt === "string" && record.updatedAt.trim() ? record.updatedAt.trim() : undefined

  return {
    username,
    displayName,
    avatarMode,
    ...(avatarPresetId ? { avatarPresetId } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    avatarVersion,
    ...(updatedAt ? { updatedAt } : {}),
  }
}

/** 校验用户昵称：去除首尾空白后须为单行 1~24 字。 */
export function validateDisplayName(
  input: string
): { ok: true; value: string } | { ok: false; message: string } {
  if (/[\r\n]/.test(input)) {
    return { ok: false, message: "昵称仅支持单行文本" }
  }
  const trimmed = input.trim()
  if (!trimmed) {
    return { ok: false, message: "昵称不能为空" }
  }
  if (Array.from(trimmed).length > MAX_ACCOUNT_DISPLAY_NAME_LENGTH) {
    return { ok: false, message: `昵称最多 ${MAX_ACCOUNT_DISPLAY_NAME_LENGTH} 个字符` }
  }
  return { ok: true, value: trimmed }
}

/** 校验自定义上传头像文件格式（PNG/JPG/WebP）与体积上限（≤ 2MB）。 */
export function validateAvatarFile(file: {
  type?: string
  name?: string
  size: number
}): { ok: true } | { ok: false; message: string } {
  const mime = (file.type || "").trim().toLowerCase()
  const name = (file.name || "").trim()
  const mimeAllowed = mime ? ALLOWED_AVATAR_MIME_TYPES.has(mime) : false
  const extAllowed = name ? ALLOWED_AVATAR_EXT_RE.test(name) : false
  if (!mimeAllowed && !extAllowed) {
    return { ok: false, message: "仅支持 PNG、JPG 或 WebP 图片" }
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, message: "请选择有效的图片文件" }
  }
  if (file.size > MAX_ACCOUNT_AVATAR_BYTES) {
    return { ok: false, message: "头像图片大小不能超过 2 MB" }
  }
  return { ok: true }
}

/** 生成带版本参数缓存破坏的鉴权相对路径，避免更换头像后浏览器命中旧缓存。 */
export function resolveAccountAvatarMediaUrl(profile?: AccountProfile | null): string {
  if (!profile) return ""
  const rawUrl = profile.avatarUrl?.trim() || ""
  if (!rawUrl) return ""
  if (rawUrl.startsWith("/account/avatar/") && !/[?&]v=/.test(rawUrl)) {
    const sep = rawUrl.includes("?") ? "&" : "?"
    return `${rawUrl}${sep}v=${profile.avatarVersion}`
  }
  return rawUrl
}

export function getEffectiveDisplayName(profile?: AccountProfile | null): string {
  const trimmed = profile?.displayName?.trim()
  return trimmed || DEFAULT_ACCOUNT_DISPLAY_NAME
}

export function getAccountProfileSnapshot(): AccountProfileSnapshot {
  return snapshot
}

export function subscribeAccountProfile(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setGlobalAccountProfile(profile: AccountProfile | null): void {
  const normalized = normalizeAccountProfile(profile)
  activeEpoch += 1
  inFlightProfilePromise = null
  persistProfile(normalized)
  if (normalized?.avatarMode === "preset") {
    void preloadAccountPresetAvatars()
  }
  setSnapshot({
    profile: normalized,
    loading: false,
    loaded: true,
    supported: true,
    error: "",
  })
}

export function resetGlobalAccountProfile(): void {
  activeEpoch += 1
  inFlightProfilePromise = null
  cachedPresets = null
  inFlightPresetsPromise = null
  persistProfile(null)
  setSnapshot({ ...INITIAL_SNAPSHOT })
  emitPresets()
}

export function markAccountProfileUnsupported(): void {
  activeEpoch += 1
  inFlightProfilePromise = null
  setSnapshot({
    loading: false,
    loaded: true,
    supported: false,
    error: "",
  })
}

/** 拉取当前账号个人资料；若旧版 Gateway 返回 404 则静默降级为不支持，避免影响主流程。 */
export async function refreshGlobalAccountProfile(options?: {
  silent?: boolean
  force?: boolean
}): Promise<AccountProfile | null> {
  if (!options?.force && inFlightProfilePromise) {
    return inFlightProfilePromise
  }
  const epochAtStart = activeEpoch
  const nodeSignal = getActiveRemoteNode().signal
  if (!options?.silent) {
    setSnapshot({ loading: true, error: "" })
  }

  const request = platformApi
    .getAccountProfile(nodeSignal)
    .then((resp) => {
      if (epochAtStart !== activeEpoch) return snapshot.profile
      const normalized = normalizeAccountProfile(resp?.profile)
      if (normalized) {
        persistProfile(normalized)
        if (normalized.avatarMode === "preset") {
          void preloadAccountPresetAvatars()
        }
      }
      setSnapshot({
        profile: normalized ?? snapshot.profile,
        loading: false,
        loaded: true,
        supported: true,
        error: "",
      })
      return normalized ?? snapshot.profile
    })
    .catch((err) => {
      if (epochAtStart !== activeEpoch) return snapshot.profile
      if (err instanceof GatewayApiError && err.status === 404) {
        setSnapshot({
          loading: false,
          loaded: true,
          supported: false,
          error: "",
        })
        return null
      }
      if (err instanceof Error && err.name === "AbortError") {
        setSnapshot({ loading: false })
        return snapshot.profile
      }
      setSnapshot({
        loading: false,
        loaded: true,
        error: err instanceof Error ? err.message : "加载个人资料失败",
      })
      return snapshot.profile
    })
    .finally(() => {
      if (inFlightProfilePromise === request) {
        inFlightProfilePromise = null
      }
    })

  inFlightProfilePromise = request
  return request
}

export function useAccountProfile(): AccountProfileSnapshot & { displayName: string } {
  const snap = React.useSyncExternalStore(
    subscribeAccountProfile,
    getAccountProfileSnapshot,
    getAccountProfileSnapshot
  )
  return {
    ...snap,
    displayName: getEffectiveDisplayName(snap.profile),
  }
}

export function preloadAccountPresetAvatars(): Promise<TaskBotPresetAvatar[]> {
  if (cachedPresets) return Promise.resolve(cachedPresets)
  if (inFlightPresetsPromise) return inFlightPresetsPromise
  const req = gatewayApi
    .listTaskBotPresetAvatars()
    .then((resp) => {
      const list = Array.isArray(resp?.avatars) ? resp.avatars : []
      cachedPresets = list
      emitPresets()
      return list
    })
    .catch(() => [])
    .finally(() => {
      if (inFlightPresetsPromise === req) {
        inFlightPresetsPromise = null
      }
    })
  inFlightPresetsPromise = req
  return req
}

export function getPresetAvatarsSnapshot(): TaskBotPresetAvatar[] {
  return cachedPresets ?? EMPTY_PRESETS
}

export function subscribePresetAvatars(listener: () => void): () => void {
  presetListeners.add(listener)
  return () => {
    presetListeners.delete(listener)
  }
}

export function useAccountPresetAvatars(enabled = true): {
  presets: TaskBotPresetAvatar[]
  loading: boolean
} {
  const presets = React.useSyncExternalStore(
    subscribePresetAvatars,
    getPresetAvatarsSnapshot,
    getPresetAvatarsSnapshot
  )
  const [loading, setLoading] = React.useState(false)

  React.useEffect(() => {
    if (!enabled || cachedPresets !== null) return
    let active = true
    setLoading(true)
    void preloadAccountPresetAvatars().finally(() => {
      if (active) setLoading(false)
    })
    return () => {
      active = false
    }
  }, [enabled])

  return { presets, loading }
}

subscribeRemoteNodeSelection(() => {
  resetGlobalAccountProfile()
})
