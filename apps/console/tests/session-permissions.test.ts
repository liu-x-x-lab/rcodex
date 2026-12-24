import assert from "node:assert/strict"
import test from "node:test"
import {
  getSessionPermissionOptions,
  resolveSessionPermissionMode,
} from "../src/lib/session-permissions.ts"

const catalog = [
  { provider: "codex", providerConfigId: "codex-default", capabilities: { runtimeConfig: { permissionModes: ["ask", "auto", "full"] } } },
  { provider: "codex", providerConfigId: "codex-limited", capabilities: { runtimeConfig: { permissionModes: ["ask"] } } },
  { provider: "claude-code", capabilities: { runtimeConfig: { permissionModes: [] } } },
  { provider: "pi-agent", capabilities: { runtimeConfig: { permissionModes: [] } } },
  { provider: "deepseek-harness", capabilities: { runtimeConfig: { permissionModes: ["ask", "full"] } } },
  { provider: "legacy" },
]

test("权限选项以选中的 Provider 配置为准，旧会话可按引擎匹配", () => {
  const modes = (target: Parameters<typeof getSessionPermissionOptions>[1]) =>
    getSessionPermissionOptions(catalog, target).map((option) => option.value)
  assert.deepEqual(modes({ provider: "codex" }), ["ask", "auto", "full"])
  assert.deepEqual(modes({ provider: "codex", providerConfigId: "codex-limited" }), ["ask"])
  assert.deepEqual(modes({ provider: "codex", providerConfigId: "missing" }), [])
  assert.deepEqual(modes({ provider: "deepseek-harness" }), ["ask", "full"])
})

test("无权限选项或固定权限的会话创建请求省略 permissionMode", () => {
  for (const target of [
    null,
    { provider: "claude-code" },
    { provider: "pi-agent" },
    { provider: "legacy" },
    { provider: "codex", sessionType: "assistant" },
  ]) {
    const options = getSessionPermissionOptions(catalog, target)
    assert.deepEqual(options, [])
    assert.equal(JSON.stringify({ permissionMode: resolveSessionPermissionMode(options, "auto") }), "{}")
  }
})

test("换模型源后提交目标引擎支持的选项，仍可保留受支持的选择", () => {
  const options = getSessionPermissionOptions(catalog, { provider: "deepseek-harness" })
  assert.equal(resolveSessionPermissionMode(options, "auto"), "ask")
  assert.equal(resolveSessionPermissionMode(options, "full"), "full")
})
