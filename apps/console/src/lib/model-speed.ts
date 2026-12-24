import {
  GatewayApiError,
  getStoredToken,
  notifyUnauthorized,
  requestJson,
  resolveGatewayUrl,
} from "./gateway-api.ts"
import { relayFetch } from "./relay-e2ee.ts"
import { getActiveRemoteNode } from "./remote-node-selection.ts"
import type { ProviderConfigItem } from "./platform-api.ts"
import type { ProviderFormDraft } from "./provider-form-utils.ts"

export interface SpeedResult {
  providerId: string
  model: string
  status: "ok" | "error" | "unsupported" | "timeout" | "cancelled"
  mode: "api_stream" | "api_non_stream" | "cli_e2e" | "unsupported"
  testedAt: string
  totalMs?: number
  startupMs?: number
  ttftMs?: number
  tokensPerSecond?: number
  generationMs?: number
  usageEstimated?: boolean
  fakeStream?: boolean
  errorCode?: string
}
export type SortKey = "default" | "ttft" | "total" | "tps"
export const bundled = (r: SpeedResult) =>
  r.fakeStream || r.mode === "api_non_stream"
export const seconds = (n?: number) =>
  n != null && n > 0 ? (n / 1000).toFixed(2) + "s" : "—"
export function metric(r: SpeedResult | undefined, key: SortKey) {
  if (!r || r.status !== "ok" || (key !== "total" && bundled(r))) return
  const n =
    key === "total" ? r.totalMs : key === "tps" ? r.tokensPerSecond : r.ttftMs
  if (key === "tps" && ((r.generationMs ?? 50) < 50 || (n ?? 0) > 2000)) return
  return n && Number.isFinite(n) && n > 0 ? n : undefined
}
export function rankModels(
  models: string[],
  key: SortKey,
  lookup: (id: string) => SpeedResult | undefined
) {
  const scores = new Map(models.map((id) => [id, metric(lookup(id), key)]))
  const valid = [...scores.values()].filter((n): n is number => n !== undefined)
  const best = key === "tps" ? Math.max(...valid) : Math.min(...valid)
  const list =
    key === "default"
      ? models
      : [...models].sort((a, b) => {
          const x = scores.get(a),
            y = scores.get(b)
          if (!x || !y) return Number(!x) - Number(!y)
          return key === "tps" ? y - x : x - y
        })
  return {
    list,
    ratio(id: string) {
      const n = scores.get(id)
      return n && valid.length > 1
        ? Math.max(0.12, key === "tps" ? n / best : best / n)
        : undefined
    },
  }
}

const reasons: Record<string, string> = {
  invalid_request: "未能识别测速参数",
  invalid_account: "请先登录",
  auth_failed: "鉴权失败",
  model_unavailable: "模型不可用",
  rate_limited: "触发限流",
  timeout: "请求超时",
  quota_exceeded: "额度不足",
  insufficient_quota: "额度不足",
  runtime_not_installed: "运行时未安装",
  not_logged_in: "请先登录",
  runtime_busy: "运行时忙，请稍后重试",
  runtime_unavailable: "运行时未就绪",
  network_error: "无法连接地址",
  speed_test_busy: "已有测速进行中",
  speed_test_batch_limit_exceeded: "超过单批测速上限",
  voucher_base_url_locked: "体验码不支持修改连接后测速",
  draft_api_key_required: "修改服务地址后，请填写新的 API Key 再测速",
  unsupported: "暂不支持测速",
  interrupted: "测速连接中断",
  cancelled: "已停止",
}
export function reason(code?: string) {
  return code && Object.hasOwn(reasons, code)
    ? reasons[code]
    : "测速失败，请重试"
}
export function errorCode(err: unknown) {
  return err instanceof GatewayApiError
    ? err.code
    : err instanceof TypeError
      ? "network_error"
      : "interrupted"
}
export function speedConfig(p: ProviderConfigItem, d: ProviderFormDraft) {
  const trial = p.voucherMeta?.mode === "trial_encrypted"
  const changed = d.baseUrl.trim() !== (p.baseUrl || "").trim()
  const key = d.apiKey.trim()
  const draft = {
    ...(changed ? { baseUrl: d.baseUrl.trim() } : {}),
    ...(key ? { apiKey: key } : {}),
    ...(d.modelApi !== (p.modelApi || "auto") ? { modelApi: d.modelApi } : {}),
  }
  const dirty = !!Object.keys(draft).length || d.clearApiKey
  const blocked =
    p.type === "deepseek-harness"
      ? reason("unsupported")
      : trial && dirty
        ? reason("voucher_base_url_locked")
        : !trial && p.type === "openai-compatible" && !d.baseUrl.trim()
          ? "请先填写服务地址"
          : d.clearApiKey
            ? "请先保存密钥更改"
            : changed && !key
              ? reason("draft_api_key_required")
              : ""
  return {
    limit: trial ? 5 : 20,
    dirty,
    blocked,
    params: !trial && dirty ? { draft } : {},
  }
}

const path = (id: string) =>
  "/providers/" + encodeURIComponent(id) + "/models/speed-test"
type Params = ReturnType<typeof speedConfig>["params"]
export const speedApi = {
  cache: (id: string, signal: AbortSignal) =>
    requestJson<{ items: SpeedResult[] }>(path(id) + "/cache", { signal }),
  single: (id: string, model: string, params: Params, signal: AbortSignal) =>
    requestJson<SpeedResult>(path(id), {
      method: "POST",
      body: JSON.stringify({ model, ...params }),
      signal,
      timeoutMs: 60000,
    }),
  async batch(
    id: string,
    models: string[],
    params: Params,
    controller: AbortController,
    accept: (r: SpeedResult) => void
  ) {
    const node = getActiveRemoteNode()
    const signal = AbortSignal.any([
      controller.signal,
      node.signal,
      AbortSignal.timeout(60000 * models.length),
    ])
    const url = path(id) + "/batch"
    const headers = new Headers({
      Accept: "text/event-stream",
      "Content-Type": "application/json",
    })
    const token = getStoredToken()
    if (token) headers.set("Authorization", "Bearer " + token)
    let batchId = ""
    // 先注册显式取消兜底，兼容中继延后关闭响应流的情况。
    const cancel = () => {
      if (batchId && !node.signal.aborted)
        void requestJson(url + "/" + encodeURIComponent(batchId), {
          method: "DELETE",
          timeoutMs: 5000,
        }).catch(() => {})
      batchId = ""
    }
    signal.addEventListener("abort", cancel, { once: true })
    let count = 0
    try {
      const response = await relayFetch(resolveGatewayUrl(url), {
        method: "POST",
        headers,
        signal,
        body: JSON.stringify({ models, ...params }),
      })
      if (!response.ok) {
        if (
          response.status === 401 &&
          response.headers.get("x-rcodex-remote-response") !== "1"
        )
          notifyUnauthorized()
        const body = await response.json().catch(() => ({}))
        throw new GatewayApiError("", response.status, body.error || body.code)
      }
      if (!response.body) throw new Error()
      for await (const { event, data } of speedEvents(response.body)) {
        signal.throwIfAborted()
        if (
          event === "start" &&
          data.providerId === id &&
          typeof data.batchId === "string" &&
          /^[a-zA-Z0-9_-]+$/.test(data.batchId)
        )
          batchId = data.batchId
        else if (!batchId || data.batchId !== batchId) throw new Error()
        else if (event === "item") {
          const result: SpeedResult = data.result
          if (result.providerId !== id || result.model !== models[count])
            throw new Error()
          count++
          accept(result)
        } else if (event === "done") {
          if (count !== models.length || data.cancelled) throw new Error()
          return
        }
      }
      throw new Error()
    } catch (error) {
      controller.abort()
      cancel()
      throw error
    } finally {
      signal.removeEventListener("abort", cancel)
    }
  },
}

// 以空行分帧，保留分片中的 UTF-8 字符和跨包 CRLF。
export async function* speedEvents(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const frames = buffer.split(/\r?\n\r?\n/)
      buffer = frames.pop()!
      if (buffer.length > 65536) throw new Error()
      for (const frame of frames) {
        const lines = frame.split(/\r?\n/)
        const event = lines
          .find((l) => l.startsWith("event:"))
          ?.slice(6)
          .trim()
        if (event)
          yield {
            event,
            data: JSON.parse(
              lines
                .filter((l) => l.startsWith("data:"))
                .map((l) => l.slice(5))
                .join("\n")
            ),
          }
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
