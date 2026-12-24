import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"
import { platformApi, type ManagedWorkspaceRootSnapshot } from "../src/lib/platform-api.ts"
import {
  canSaveManagedWorkspaceRoot,
  extractManagedWorkspaceError,
  formatDiskBytes,
  formatDiskSpaceLabel,
} from "../src/lib/managed-workspace-root.ts"

const SRC_ROOT = resolve(import.meta.dirname, "../src")

function makeSnapshot(
  overrides: Partial<ManagedWorkspaceRootSnapshot> = {}
): ManagedWorkspaceRootSnapshot {
  return {
    ok: true,
    managedWorkspaceRoot: null,
    defaultDataDir: "/data/gateway",
    effectiveRoot: "/data/gateway",
    isDefault: true,
    writable: true,
    disk: {
      freeBytes: Math.round(198.5 * 1024 * 1024 * 1024),
      totalBytes: 500 * 1024 * 1024 * 1024,
    },
    historicalRoots: [],
    updatedAt: null,
    ...overrides,
  }
}

test("platformApi getManagedWorkspaceRoot 与 updateManagedWorkspaceRoot 契约对齐", async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; body?: string }> = []

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString()
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? init.body : undefined,
    })
    return new Response(
      JSON.stringify(
        makeSnapshot({
          managedWorkspaceRoot: "/mnt/d/rCodex",
          effectiveRoot: "/mnt/d/rCodex",
          isDefault: false,
          historicalRoots: ["/mnt/d/rCodex"],
          addedToAllowedRoots: true,
        })
      ),
      { status: 200, headers: { "content-type": "application/json" } }
    )
  }) as typeof fetch

  try {
    const fetched = await platformApi.getManagedWorkspaceRoot()
    assert.equal(fetched.effectiveRoot, "/mnt/d/rCodex")
    assert.equal(calls[0]!.method, "GET")
    assert.match(calls[0]!.url, /\/console-api\/system\/managed-workspace-root$/)

    const updated = await platformApi.updateManagedWorkspaceRoot("/mnt/d/rCodex")
    assert.equal(updated.addedToAllowedRoots, true)
    assert.equal(calls[1]!.method, "PUT")
    assert.equal(calls[1]!.body, JSON.stringify({ managedWorkspaceRoot: "/mnt/d/rCodex" }))

    await platformApi.updateManagedWorkspaceRoot(null)
    assert.equal(calls[2]!.method, "PUT")
    assert.equal(calls[2]!.body, JSON.stringify({ managedWorkspaceRoot: null }))
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("managed-workspace-root 磁盘容量格式化、保存门禁与错误提取准确", () => {
  assert.equal(formatDiskBytes(500 * 1024 * 1024 * 1024), "500 GB")
  assert.equal(formatDiskBytes(Math.round(1.5 * 1024 * 1024 * 1024 * 1024)), "1.5 TB")
  assert.equal(
    formatDiskSpaceLabel({
      freeBytes: Math.round(198.5 * 1024 * 1024 * 1024),
      totalBytes: 500 * 1024 * 1024 * 1024,
    }),
    "可用 198.5 GB / 500 GB"
  )
  assert.equal(formatDiskSpaceLabel(undefined), "")
  assert.equal(formatDiskSpaceLabel({ freeBytes: -1, totalBytes: 100 }), "")

  const defSnap = makeSnapshot()
  assert.equal(
    canSaveManagedWorkspaceRoot({
      draftPath: "",
      snapshot: defSnap,
      loading: false,
      saving: false,
      restoring: false,
    }),
    false
  )
  assert.equal(
    canSaveManagedWorkspaceRoot({
      draftPath: "  D:\\rCodex  ",
      snapshot: defSnap,
      loading: false,
      saving: false,
      restoring: false,
    }),
    true
  )

  const customSnap = makeSnapshot({
    managedWorkspaceRoot: "D:\\rCodex",
    effectiveRoot: "D:\\rCodex",
    isDefault: false,
  })
  assert.equal(
    canSaveManagedWorkspaceRoot({
      draftPath: "D:\\rCodex",
      snapshot: customSnap,
      loading: false,
      saving: false,
      restoring: false,
    }),
    false
  )
  assert.equal(
    canSaveManagedWorkspaceRoot({
      draftPath: "D:\\Other",
      snapshot: customSnap,
      loading: false,
      saving: true,
      restoring: false,
    }),
    false
  )

  assert.equal(
    extractManagedWorkspaceError(new Error("禁止选择系统目录"), "fallback"),
    "禁止选择系统目录"
  )
  assert.equal(extractManagedWorkspaceError(null, "fallback"), "fallback")
})

test("SystemManagedWorkspaceCard 与 SystemSecurityPanel 接入、联动刷新及零废话文案", () => {
  const cardSrc = readFileSync(
    resolve(SRC_ROOT, "components/system-managed-workspace-card.tsx"),
    "utf8"
  )
  const securityPanelSrc = readFileSync(
    resolve(SRC_ROOT, "components/system-security-panel.tsx"),
    "utf8"
  )
  const pickerSrc = readFileSync(
    resolve(SRC_ROOT, "components/workspace-directory-picker.tsx"),
    "utf8"
  )

  assert.match(cardSrc, /默认工作空间根目录/)
  assert.match(cardSrc, /仅对新建协作群、智能体与对话生效，历史数据保持原位。/)
  assert.match(cardSrc, /WorkspaceDirectoryPicker/)
  assert.match(cardSrc, /authorizeOnSelect=\{false\}/)
  assert.match(cardSrc, /!snapshot\.isDefault/)
  assert.match(cardSrc, /恢复默认/)
  assert.match(cardSrc, /已保存，新建任务将使用该目录/)
  assert.match(cardSrc, /onSaved\?\.\(\)/)

  assert.match(pickerSrc, /authorizeOnSelect = true/)
  assert.match(securityPanelSrc, /<SystemManagedWorkspaceCard/)
  assert.match(securityPanelSrc, /onSaved=\{loadSecurity\}/)
})
