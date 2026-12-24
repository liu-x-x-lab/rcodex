import test from "node:test"
import assert from "node:assert/strict"
import {
  publishable,
  additions,
  type Scan,
  type Permissions,
} from "../src/components/market/bundle.ts"
import type { PluginView } from "../src/lib/plugins-api.ts"
const permissions: Permissions = {
  executionProfile: "worker",
  capabilities: ["workspace:read", "network:egress"],
  egressDomains: ["https://old.test", "https://new.test"],
  hasScriptHooks: true,
  hasStdioMcp: false,
  fingerprint: "a".repeat(16),
}
const scan: Scan = {
  bundleSha256: "b".repeat(64),
  bundleBytes: 128,
  canPublish: true,
  fileTree: [{ path: "SKILL.md", bytes: 5, isText: true }],
  sanitizeReport: { warnings: [], riskFlags: [] },
}
test("体检阻断、未脱敏与权限指纹缺失均不可发布", () => {
  assert.ok(publishable("skill", scan))
  assert.ok(!publishable("skill", { ...scan, canPublish: false }))
  assert.ok(!publishable("skill", { ...scan, bundleSha256: "" }))
  assert.ok(!publishable("plugin", scan))
  assert.ok(publishable("plugin", { ...scan, permissions }))
  assert.ok(
    !publishable("skill", {
      ...scan,
      sanitizeReport: {
        warnings: [{ file: "a.js", line: 1, redacted: false }],
        riskFlags: [],
      },
    })
  )
})
test("升级识别新增权限与外网目标，既有路径归一为来源", () => {
  assert.deepEqual(
    additions(permissions, {
      declaredCapabilities: ["workspace:read"],
      networkEgressAllowlist: ["https://old.test/api"],
    } as PluginView),
    ["network:egress", "https://new.test"]
  )
})
