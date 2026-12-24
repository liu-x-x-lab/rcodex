import type http from "node:http"
import { isStrictDirectLoopback } from "./gateway-loopback-origin.js"
import { writeGatewayEnvValue } from "./gateway-env.js"
import type { GatewayConfig } from "./config.js"
import { resolveGatewayUserDirectories } from "./user-paths.js"

export function isLoopbackHostAndOrigin(headers: http.IncomingHttpHeaders): boolean {
  const host = headers.host?.toLowerCase()
  if (!host || !/^(?:localhost|127\.0\.0\.1|\[::1\]|\[::ffff:(?:127\.0\.0\.1|7f00:1)\])(?::\d{1,5})?$/.test(host)) return false
  if (headers["sec-fetch-site"] === "cross-site") return false
  if (headers.origin === undefined) return true
  try {
    const origin = new URL(headers.origin)
    return (origin.protocol === "http:" || origin.protocol === "https:") && origin.host.toLowerCase() === host
  } catch {
    return false
  }
}

export async function handleLocalAppOpenSettingsRoute(input: {
  req: http.IncomingMessage; res: http.ServerResponse; method: string; pathname: string
  authorized: boolean; config: GatewayConfig; readBody: () => Promise<unknown>; envPath?: string
}): Promise<boolean> {
  if (input.pathname !== "/console-api/system/local-app-open") return false
  const send = (status: number, body: unknown) => {
    input.res.setHeader("Cache-Control", "no-store")
    input.res.setHeader("Content-Type", "application/json; charset=utf-8")
    input.res.statusCode = status; input.res.end(JSON.stringify(body))
  }
  if (!input.authorized) { send(401, { error: "unauthorized", message: "缺少有效认证信息" }); return true }
  if (!isStrictDirectLoopback(input.req) || !isLoopbackHostAndOrigin(input.req.headers)) {
    send(403, { error: "local_app_open_direct_loopback_required", message: "仅允许直接连接本机 Gateway" }); return true
  }
  if (input.method === "GET") { send(200, { allowLocalAppOpen: input.config.allowLocalAppOpen }); return true }
  if (input.method !== "PUT") { send(405, { error: "method_not_allowed" }); return true }
  if (!/^application\/json(?:\s*;|$)/i.test(input.req.headers["content-type"] ?? "")) {
    send(415, { error: "local_app_open_content_type_required", message: "请求必须使用 application/json" }); return true
  }
  const body = await input.readBody().catch(() => undefined)
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof (body as Record<string, unknown>).allowLocalAppOpen !== "boolean") {
    send(400, { error: "local_app_open_invalid_request", message: "开关值不正确" }); return true
  }
  const envPath = input.envPath || process.env.RCODEX_GATEWAY_ENV?.trim() || resolveGatewayUserDirectories(process.env).envPath
  try {
    const enabled = (body as { allowLocalAppOpen: boolean }).allowLocalAppOpen
    await writeGatewayEnvValue(envPath, "GATEWAY_ALLOW_LOCAL_APP_OPEN", String(enabled))
    input.config.allowLocalAppOpen = enabled
    send(200, { ok: true, allowLocalAppOpen: enabled })
  } catch {
    send(500, { error: "local_app_open_config_failed", message: "保存本机打开权限失败，请稍后重试" })
  }
  return true
}
