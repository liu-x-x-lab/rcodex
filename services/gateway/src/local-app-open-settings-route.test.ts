import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { handleLocalAppOpenSettingsRoute } from "./local-app-open-settings-route.js"
import type { GatewayConfig } from "./config.js"

function fixtureConfig(allowLocalAppOpen = false): GatewayConfig {
  return { allowLocalAppOpen } as GatewayConfig
}

function request(remoteAddress = "127.0.0.1", headers: Record<string, string> = { host: "127.0.0.1:8787" }) {
  return { socket: { remoteAddress, remotePort: 43210 }, headers } as never
}

function response() {
  const headers = new Map<string, string>()
  return {
    headers,
    setHeader(name: string, value: string) { headers.set(name, value) },
    statusCode: 0,
    body: "",
    end(value?: string) { this.body = value || "" },
  } as never as { headers: Map<string, string>; statusCode: number; body: string }
}

test("本机设置接口实时更新配置并持久化环境变量", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rcodex-local-app-open-"))
  const envPath = path.join(dir, "gateway.env")
  await writeFile(envPath, "# keep\nGATEWAY_PORT=8787\nGATEWAY_ALLOW_LOCAL_APP_OPEN=false\n")
  try {
    const config = fixtureConfig(false)
    const get = response()
    await handleLocalAppOpenSettingsRoute({ req: request(), res: get as never, method: "GET", pathname: "/console-api/system/local-app-open", authorized: true, config, readBody: async () => undefined, envPath })
    assert.equal(JSON.parse(get.body).allowLocalAppOpen, false)
    const put = response()
    await handleLocalAppOpenSettingsRoute({ req: request("127.0.0.1", { host: "127.0.0.1:8787", "content-type": "application/json" }), res: put as never, method: "PUT", pathname: "/console-api/system/local-app-open", authorized: true, config, readBody: async () => ({ allowLocalAppOpen: true }), envPath })
    assert.equal(config.allowLocalAppOpen, true)
    assert.equal(JSON.parse(put.body).allowLocalAppOpen, true)
    const saved = await readFile(envPath, "utf8")
    assert.match(saved, /GATEWAY_PORT=8787/)
    assert.match(saved, /GATEWAY_ALLOW_LOCAL_APP_OPEN=true/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test("本机打开权限接口拒绝未认证和远程请求", async () => {
  const config = fixtureConfig(false)
  const unauthorized = response()
  await handleLocalAppOpenSettingsRoute({ req: request(), res: unauthorized as never, method: "GET", pathname: "/console-api/system/local-app-open", authorized: false, config, readBody: async () => undefined })
  assert.equal(unauthorized.statusCode, 401)
  const remote = response()
  await handleLocalAppOpenSettingsRoute({ req: request("192.168.1.20"), res: remote as never, method: "PUT", pathname: "/console-api/system/local-app-open", authorized: true, config, readBody: async () => ({ allowLocalAppOpen: true }) })
  assert.equal(remote.statusCode, 403)
  assert.equal(config.allowLocalAppOpen, false)
})

test("本机设置接口拒绝伪造 Host、跨站 Origin、Fetch 元数据和非 JSON PUT", async () => {
  for (const headers of [
    { host: "gateway.example" },
    { host: "127.0.0.1:8787", origin: "https://evil.example" },
    { host: "127.0.0.1:8787", "sec-fetch-site": "cross-site" },
    { host: "127.0.0.1:8787", "content-type": "text/plain" },
  ]) {
    const result = response()
    await handleLocalAppOpenSettingsRoute({ req: request("127.0.0.1", headers), res: result as never, method: "PUT", pathname: "/console-api/system/local-app-open", authorized: true, config: fixtureConfig(), readBody: async () => ({ allowLocalAppOpen: true }) })
    assert.notEqual(result.statusCode, 200)
  }
})
