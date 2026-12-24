import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  createProviderCatalogStore,
  PROVIDER_CATALOG_CHANNEL_NAME,
  PROVIDER_CATALOG_FOCUS_THROTTLE_MS,
  PROVIDER_CATALOG_TTL_MS,
  type BroadcastChannelLike,
  type DocumentVisibilityLike,
  type EventTargetLike,
} from "../src/lib/provider-catalog-store.ts"
import type { ProviderConfigItem } from "../src/lib/platform-api.ts"
import type { SessionModelCatalogProvider } from "../src/lib/session-model-selection.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

function makeCatalogItem(id: string, modelId: string): SessionModelCatalogProvider {
  return {
    provider: "codex",
    providerConfigId: id,
    providerType: "openai-compatible",
    label: `Provider ${id}`,
    enabled: true,
    models: [{ id: modelId, label: modelId }],
  }
}

function makeProviderConfig(id: string, enabled = true): ProviderConfigItem {
  return {
    id,
    type: "openai-compatible",
    displayName: `Provider ${id}`,
    enabled,
    models: ["gpt-5.4"],
  }
}

function createFakeEventTargets() {
  const winListeners = new Map<string, Set<() => void>>()
  const docListeners = new Map<string, Set<() => void>>()
  let visibilityState = "visible"

  const windowTarget: EventTargetLike & { emit: (type: string) => void } = {
    addEventListener(type, listener) {
      let set = winListeners.get(type)
      if (!set) {
        set = new Set()
        winListeners.set(type, set)
      }
      set.add(listener)
    },
    removeEventListener(type, listener) {
      winListeners.get(type)?.delete(listener)
    },
    emit(type) {
      winListeners.get(type)?.forEach((fn) => fn())
    },
  }

  const documentTarget: DocumentVisibilityLike & {
    emit: (type: string) => void
    setVisibility: (next: string) => void
  } = {
    get visibilityState() {
      return visibilityState
    },
    setVisibility(next) {
      visibilityState = next
    },
    addEventListener(type, listener) {
      let set = docListeners.get(type)
      if (!set) {
        set = new Set()
        docListeners.set(type, set)
      }
      set.add(listener)
    },
    removeEventListener(type, listener) {
      docListeners.get(type)?.delete(listener)
    },
    emit(type) {
      docListeners.get(type)?.forEach((fn) => fn())
    },
  }

  return { windowTarget, documentTarget }
}

test("单飞并发去重与 15s TTL 缓存生效，超期或 force 时自动重拉", async () => {
  let nowMs = 1_000
  let catalogCalls = 0
  let providerCalls = 0

  const store = createProviderCatalogStore({
    now: () => nowMs,
    fetchCatalog: async () => {
      catalogCalls += 1
      await new Promise((r) => setTimeout(r, 10))
      return [makeCatalogItem(`c${catalogCalls}`, `m-${catalogCalls}`)]
    },
    fetchProviders: async () => {
      providerCalls += 1
      await new Promise((r) => setTimeout(r, 10))
      return [makeProviderConfig(`p${providerCalls}`, true)]
    },
    windowTarget: null,
    documentTarget: null,
    createChannel: () => null,
  })

  try {
    const [c1, c2] = await Promise.all([store.fetchModelCatalog(), store.fetchModelCatalog()])
    const [p1, p2] = await Promise.all([store.fetchProviderList(), store.fetchProviderList()])
    assert.equal(catalogCalls, 1)
    assert.equal(providerCalls, 1)
    assert.equal(c1[0].providerConfigId, "c1")
    assert.equal(c2[0].providerConfigId, "c1")
    assert.equal(p1[0].id, "p1")
    assert.equal(p2[0].id, "p1")

    // TTL 内直接命中缓存
    nowMs += PROVIDER_CATALOG_TTL_MS - 1
    const cCached = await store.fetchModelCatalog()
    const pCached = await store.fetchProviderList()
    assert.equal(catalogCalls, 1)
    assert.equal(providerCalls, 1)
    assert.equal(cCached[0].providerConfigId, "c1")
    assert.equal(pCached[0].id, "p1")

    // 超过 15s TTL 自动刷新
    nowMs += 1
    const cExpired = await store.fetchModelCatalog()
    const pExpired = await store.fetchProviderList()
    assert.equal(catalogCalls, 2)
    assert.equal(providerCalls, 2)
    assert.equal(cExpired[0].providerConfigId, "c2")
    assert.equal(pExpired[0].id, "p2")

    // force=true 强制绕过缓存
    const cForced = await store.fetchModelCatalog(true)
    assert.equal(catalogCalls, 3)
    assert.equal(cForced[0].providerConfigId, "c3")
  } finally {
    store.dispose()
  }
})

test("invalidateProviderCatalog 标脏、同步 keep-alive 订阅者并拦截飞行中旧请求防串写", async () => {
  const nowMs = 5_000
  let catalogCalls = 0
  let resolveSlowFirst!: (items: SessionModelCatalogProvider[]) => void
  const posted: unknown[] = []

  const fakeChannel: BroadcastChannelLike = {
    onmessage: null,
    postMessage(msg) {
      posted.push(msg)
    },
    close() {},
  }

  const store = createProviderCatalogStore({
    now: () => nowMs,
    getActiveRemoteNode: () => ({ id: "local", epoch: 0 }),
    subscribeRemoteNodeSelection: () => () => {},
    createChannel: (name) => {
      assert.equal(name, PROVIDER_CATALOG_CHANNEL_NAME)
      return fakeChannel
    },
    windowTarget: null,
    documentTarget: null,
    fetchCatalog: async () => {
      catalogCalls += 1
      if (catalogCalls === 1) {
        return new Promise((resolve) => {
          resolveSlowFirst = resolve
        })
      }
      return [makeCatalogItem("fresh", "model-fresh")]
    },
    fetchProviders: async () => [makeProviderConfig("fresh-p", true)],
  })

  try {
    const notifications: string[] = []
    const unsub = store.subscribeModelCatalog(() => {
      const snap = store.getModelCatalogState()
      notifications.push(`${snap.loaded}:${snap.dirty}:${snap.catalog[0]?.providerConfigId ?? ""}`)
    })

    // 先发起慢请求 #1
    const slowFirstPromise = store.fetchModelCatalog()
    assert.equal(catalogCalls, 1)

    // 慢请求未返回时发生写入失效 -> 立刻标脏、跨页签广播，且因存在活跃订阅者而发起静默重拉 #2
    store.invalidateProviderCatalog()
    assert.equal(posted.length, 1)
    assert.equal(catalogCalls, 2)

    // 先等待 #2 完成，再让慢请求 #1 延迟返回，验证旧响应不会覆盖 fresh 数据
    await new Promise((r) => setTimeout(r, 15))
    assert.equal(store.getModelCatalogState().catalog[0]?.providerConfigId, "fresh")
    assert.equal(store.getModelCatalogState().dirty, false)

    resolveSlowFirst([makeCatalogItem("stale", "model-stale")])
    await slowFirstPromise
    assert.equal(store.getModelCatalogState().catalog[0]?.providerConfigId, "fresh")
    assert.equal(store.getModelCatalogState().dirty, false)
    assert.ok(notifications.some((n) => n.startsWith("true:false:fresh")))

    unsub()
  } finally {
    store.dispose()
  }
})

test("节点切换清空双切片缓存并丢弃旧节点在途响应；跨页签 BroadcastChannel 可触发标脏重拉", async () => {
  let activeNode = { id: "local", epoch: 0, signal: new AbortController().signal }
  let controller = new AbortController()
  activeNode = { id: "local", epoch: 0, signal: controller.signal }
  const nodeListeners = new Set<() => void>()
  let resolveOldCatalog!: (items: SessionModelCatalogProvider[]) => void
  let catalogCalls = 0
  let providerCalls = 0
  let channelRef: BroadcastChannelLike | null = null

  const store = createProviderCatalogStore({
    getActiveRemoteNode: () => activeNode,
    subscribeRemoteNodeSelection: (fn) => {
      nodeListeners.add(fn)
      return () => nodeListeners.delete(fn)
    },
    createChannel: () => {
      channelRef = {
        onmessage: null,
        postMessage() {},
        close() {},
      }
      return channelRef
    },
    windowTarget: null,
    documentTarget: null,
    fetchCatalog: async () => {
      catalogCalls += 1
      if (catalogCalls === 1) {
        return new Promise((resolve) => {
          resolveOldCatalog = resolve
        })
      }
      return [makeCatalogItem(`node-${activeNode.id}`, `m-${catalogCalls}`)]
    },
    fetchProviders: async () => {
      providerCalls += 1
      return [makeProviderConfig(`prov-${activeNode.id}-${providerCalls}`, true)]
    },
  })

  try {
    const unsubCat = store.subscribeModelCatalog(() => {})
    const unsubProv = store.subscribeProviderList(() => {})

    const firstCatPromise = store.fetchModelCatalog()
    await store.fetchProviderList()
    assert.equal(store.getProviderListState().providers[0]?.id, "prov-local-1")

    // 切换远端节点
    controller.abort()
    controller = new AbortController()
    activeNode = { id: "node-b", epoch: 1, signal: controller.signal }
    nodeListeners.forEach((fn) => fn())

    // 节点切换时旧缓存被立即清空，且为有订阅者的切片拉取新节点数据
    await new Promise((r) => setTimeout(r, 15))
    assert.equal(store.getModelCatalogState().catalog[0]?.providerConfigId, "node-node-b")
    assert.equal(store.getProviderListState().providers[0]?.id, "prov-node-b-2")

    // 旧节点在途响应姗姗来迟，不得污染新节点缓存
    resolveOldCatalog([makeCatalogItem("stale-local", "old-model")])
    await firstCatPromise
    assert.equal(store.getModelCatalogState().catalog[0]?.providerConfigId, "node-node-b")

    // 来自其他标签页的 BroadcastChannel 消息应触发失效刷新
    assert.ok(channelRef?.onmessage)
    channelRef.onmessage({
      data: { type: "invalidate", nodeId: "node-b", senderId: "other-tab-id" },
    })
    await new Promise((r) => setTimeout(r, 15))
    assert.equal(catalogCalls, 3)
    assert.equal(providerCalls, 3)

    // 非当前节点的跨页签广播应被忽略
    channelRef.onmessage({
      data: { type: "invalidate", nodeId: "local", senderId: "other-tab-id" },
    })
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(catalogCalls, 3)

    unsubCat()
    unsubProv()
  } finally {
    store.dispose()
  }
})

test("window focus 与 visibilitychange 按节流后台刷新，hidden 与节流窗内不重复请求", async () => {
  let nowMs = 10_000
  let catalogCalls = 0
  let providerCalls = 0
  const { windowTarget, documentTarget } = createFakeEventTargets()

  const store = createProviderCatalogStore({
    now: () => nowMs,
    windowTarget,
    documentTarget,
    createChannel: () => null,
    fetchCatalog: async () => {
      catalogCalls += 1
      return [makeCatalogItem(`c-${catalogCalls}`, "m")]
    },
    fetchProviders: async () => {
      providerCalls += 1
      return [makeProviderConfig(`p-${providerCalls}`, true)]
    },
  })

  try {
    const unsub = store.subscribeModelCatalog(() => {})
    await store.fetchModelCatalog()
    assert.equal(catalogCalls, 1)

    // 刚加载 500ms 内 focus 不重复刷新
    nowMs += 500
    windowTarget.emit("focus")
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(catalogCalls, 1)

    // 超过节流间隔后 focus 触发后台刷新（仅刷新有活跃订阅者的 catalog，未订阅的 providers 不盲刷）
    nowMs += PROVIDER_CATALOG_FOCUS_THROTTLE_MS
    windowTarget.emit("focus")
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(catalogCalls, 2)
    assert.equal(providerCalls, 0)

    // 紧接着 visibilitychange 处于节流窗内，不重复刷新
    nowMs += 100
    documentTarget.emit("visibilitychange")
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(catalogCalls, 2)

    // hidden 时不触发刷新
    nowMs += PROVIDER_CATALOG_FOCUS_THROTTLE_MS + 1_000
    documentTarget.setVisibility("hidden")
    documentTarget.emit("visibilitychange")
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(catalogCalls, 2)

    // 恢复 visible 后触发一次后台刷新
    documentTarget.setVisibility("visible")
    documentTarget.emit("visibilitychange")
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(catalogCalls, 3)

    unsub()
  } finally {
    store.dispose()
  }
})

test("写后自动失效、弹层 SWR 与共享 Provider 订阅已接入 Console 关键入口", () => {
  const platformApiSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/lib/platform-api.ts"),
    "utf8"
  )
  for (const methodName of [
    "upgradeVoucherToPersonalKey",
    "createProvider",
    "updateProvider",
    "deleteProvider",
    "refreshProviderModels",
    "createDshUpstreamProvider",
    "updateDshUpstreamProvider",
    "deleteDshUpstreamProvider",
    "syncDshUpstreamProvider",
    "confirmCodexImport",
  ]) {
    const idx = platformApiSource.indexOf(`${methodName}:`)
    assert.notEqual(idx, -1, `platform-api.ts 应包含 ${methodName}`)
    const snippet = platformApiSource.slice(idx, idx + 320)
    assert.ok(
      snippet.includes("invalidateCatalogAfterMutation("),
      `${methodName} 必须在成功后触发 invalidateProviderCatalog()`
    )
  }

  const popoverSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/model-picker-popover.tsx"),
    "utf8"
  )
  assert.ok(popoverSource.includes("refreshModelCatalogIfStale"))
  assert.ok(popoverSource.includes("@/lib/provider-catalog-store"))

  const botgroupsSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/botgroups-view.tsx"),
    "utf8"
  )
  assert.ok(botgroupsSource.includes("useProviderList()"))
  assert.ok(!botgroupsSource.includes("useState<ProviderConfigItem[]>([])"))

  const systemSource = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/views/system-view.tsx"),
    "utf8"
  )
  assert.ok(systemSource.includes("useProviderList()"))
  assert.ok(!systemSource.includes("useState<ProviderConfigItem[]>([])"))
})
