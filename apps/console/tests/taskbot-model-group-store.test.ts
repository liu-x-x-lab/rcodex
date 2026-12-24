import assert from "node:assert/strict"
import test from "node:test"
import { createTaskBotModelGroupStore } from "../src/lib/taskbot-model-group-store.ts"
import type { TaskBotModelGroup } from "../src/lib/gateway-api.ts"

function makeGroup(overrides: Partial<TaskBotModelGroup> = {}): TaskBotModelGroup {
  return {
    id: "mg_1",
    name: "核心研发",
    description: "",
    provider: "codex",
    providerConfigId: "codex-a",
    model: "gpt-5",
    reasoningEffort: "low",
    revision: 1,
    createdAt: "2026-12-23T00:00:00.000Z",
    updatedAt: "2026-12-23T00:00:00.000Z",
    providerHealth: "ready",
    memberBotIds: ["b1", "b2"],
    memberCount: 2,
    runningMemberCount: 0,
    ...overrides,
  }
}

function createNodeStub(initialEpoch = 1) {
  let epoch = initialEpoch
  const listeners = new Set<() => void>()
  return {
    getActiveRemoteNode: () => ({ id: `node-${epoch}`, epoch }),
    subscribeRemoteNodeSelection: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    switchNode: () => {
      epoch += 1
      for (const l of listeners) l()
    },
  }
}

test("单组串行 + latest-intent coalescing：快速连点 Low -> Med -> High 仅续发最后意向", async () => {
  const node = createNodeStub()
  const calls: Array<{ expectedRevision?: number; reasoningEffort?: string | null }> = []
  const resolvers: Array<() => void> = []
  let group = makeGroup({ revision: 1, reasoningEffort: "low" })

  const store = createTaskBotModelGroupStore({
    ...node,
    listGroups: async () => ({ ok: true, groups: [group] }),
    patchGroup: async (_id, input) => {
      calls.push({ expectedRevision: input.expectedRevision, reasoningEffort: input.reasoningEffort })
      await new Promise<void>((resolve) => resolvers.push(resolve))
      group = makeGroup({
        ...group,
        revision: (input.expectedRevision ?? 0) + 1,
        reasoningEffort: input.reasoningEffort ?? null,
      })
      return {
        ok: true,
        group,
        updatedBotIds: ["b1", "b2"],
        deferredRunningBotIds: [],
        skippedOverrideBotIds: [],
        materializedFailedBotIds: [],
      }
    },
  })

  await store.fetchGroups(true)

  const p1 = store.enqueueModelSwitch("mg_1", {
    provider: "codex",
    providerConfigId: "codex-a",
    model: "gpt-5",
    reasoningEffort: "medium",
  })
  // 飞行中连续点击 high -> xhigh：medium 正在飞，high 必须被 xhigh 合并丢弃
  const p2 = store.enqueueModelSwitch("mg_1", {
    provider: "codex",
    providerConfigId: "codex-a",
    model: "gpt-5",
    reasoningEffort: "high",
  })
  const p3 = store.enqueueModelSwitch("mg_1", {
    provider: "codex",
    providerConfigId: "codex-a",
    model: "gpt-5",
    reasoningEffort: "xhigh",
  })

  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], { expectedRevision: 1, reasoningEffort: "medium" })

  // 释放第一条请求，队列必须以新 revision=2 仅续发 xhigh
  resolvers.shift()!()
  await new Promise((r) => setImmediate(r))
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1], { expectedRevision: 2, reasoningEffort: "xhigh" })

  resolvers.shift()!()
  const [r1, r2, r3] = await Promise.all([p1, p2, p3])
  // 中间态（medium、high）全部标 stale 不弹孤儿 Toast，仅最后一次（xhigh）触发 Toast 且撤销回到初始 low
  assert.equal(r1.ok, true)
  assert.equal(r1.stale, true)
  assert.equal(r2.stale, true)
  assert.equal(r3.ok, true)
  assert.equal(r3.stale, undefined)
  assert.equal(store.getSnapshot().groupsById.get("mg_1")?.reasoningEffort, "xhigh")
  assert.equal(store.getSnapshot().groupsById.get("mg_1")?.revision, 3)

  // 验证撤销回到最初的 low（而非中间态 medium）
  const undoResPromise = store.undoLastSwitch("mg_1", r3.undoToken!)
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(calls[2], { expectedRevision: 3, reasoningEffort: "low" })
  resolvers.shift()!()
  const undoRes = await undoResPromise
  assert.equal(undoRes.ok, true)
  assert.equal(store.getSnapshot().groupsById.get("mg_1")?.reasoningEffort, "low")
  store.dispose()
})

test("撤销纳入同组串行队列互斥：撤销飞行中再点档位不自踩 409", async () => {
  const node = createNodeStub()
  const calls: Array<{ expectedRevision?: number; reasoningEffort?: string | null }> = []
  const resolvers: Array<() => void> = []
  let group = makeGroup({ revision: 1, reasoningEffort: "low" })

  const store = createTaskBotModelGroupStore({
    ...node,
    listGroups: async () => ({ ok: true, groups: [group] }),
    patchGroup: async (_id, input) => {
      calls.push({ expectedRevision: input.expectedRevision, reasoningEffort: input.reasoningEffort })
      await new Promise<void>((resolve) => resolvers.push(resolve))
      group = makeGroup({
        ...group,
        revision: (input.expectedRevision ?? 0) + 1,
        reasoningEffort: input.reasoningEffort ?? null,
      })
      return {
        ok: true,
        group,
        updatedBotIds: [],
        deferredRunningBotIds: [],
        skippedOverrideBotIds: [],
        materializedFailedBotIds: [],
      }
    },
  })

  store.upsertGroups([group])
  const swP = store.enqueueModelSwitch("mg_1", {
    provider: "codex",
    providerConfigId: "codex-a",
    model: "gpt-5",
    reasoningEffort: "high",
  })
  resolvers.shift()!()
  const sw = await swP
  assert.equal(sw.group?.revision, 2)

  // 发起撤销（rev 2 -> 3），撤销飞行中立即再点 xhigh（必须等撤销完成后用 rev 3 发送）
  const undoP = store.undoLastSwitch("mg_1", sw.undoToken!)
  const nextP = store.enqueueModelSwitch("mg_1", {
    provider: "codex",
    providerConfigId: "codex-a",
    model: "gpt-5",
    reasoningEffort: "xhigh",
  })
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1], { expectedRevision: 2, reasoningEffort: "low" })

  resolvers.shift()!()
  await new Promise((r) => setImmediate(r))
  assert.equal(calls.length, 3)
  assert.deepEqual(calls[2], { expectedRevision: 3, reasoningEffort: "xhigh" })

  resolvers.shift()!()
  const [undoR, nextR] = await Promise.all([undoP, nextP])
  assert.equal(undoR.ok, true)
  assert.equal(nextR.ok, true)
  assert.equal(store.getSnapshot().groupsById.get("mg_1")?.reasoningEffort, "xhigh")
  assert.equal(store.getSnapshot().groupsById.get("mg_1")?.revision, 4)
  store.dispose()
})

test("WS 回声 250ms 合并防抖且队列运行中延后拉取", async () => {
  const node = createNodeStub()
  let listCount = 0
  let releasePatch: (() => void) | undefined
  const store = createTaskBotModelGroupStore({
    ...node,
    wsDebounceMs: 25,
    listGroups: async () => {
      listCount += 1
      return { ok: true, groups: [makeGroup({ revision: 2 })] }
    },
    patchGroup: async (_id, input) => {
      await new Promise<void>((resolve) => { releasePatch = resolve })
      return {
        ok: true,
        group: makeGroup({ revision: (input.expectedRevision ?? 0) + 1 }),
        updatedBotIds: [],
        deferredRunningBotIds: [],
        skippedOverrideBotIds: [],
        materializedFailedBotIds: [],
      }
    },
  })

  store.upsertGroups([makeGroup({ revision: 1 })])
  const swP = store.enqueueModelSwitch("mg_1", {
    provider: "codex",
    providerConfigId: "codex-a",
    model: "gpt-5",
    reasoningEffort: "high",
  })

  // 飞行期间连续收到 3 次 WS 回声，必须合并且延后至队列清空后执行
  store.markDirtyFromWs()
  store.markDirtyFromWs()
  store.markDirtyFromWs()
  await new Promise((r) => setTimeout(r, 45))
  assert.equal(listCount, 0)

  releasePatch!()
  await swP
  await new Promise((r) => setTimeout(r, 15))
  assert.equal(listCount, 1)
  store.dispose()
})

test("5s 撤销：同组新切换关闭旧 Toast，撤销携带最新 expectedRevision 且显式传 null", async () => {
  const node = createNodeStub()
  const closedToasts: string[] = []
  const patchCalls: Array<Record<string, unknown>> = []
  let group = makeGroup({ revision: 5, model: null as unknown as string, reasoningEffort: null })

  const store = createTaskBotModelGroupStore({
    ...node,
    toastController: { close: (id) => id && closedToasts.push(id) },
    listGroups: async () => ({ ok: true, groups: [group] }),
    patchGroup: async (_id, input) => {
      patchCalls.push({ ...input })
      group = makeGroup({
        ...group,
        revision: (input.expectedRevision ?? 0) + 1,
        model: (input.model ?? undefined) as string | undefined,
        reasoningEffort: input.reasoningEffort ?? null,
      })
      return {
        ok: true,
        group,
        updatedBotIds: ["b1"],
        deferredRunningBotIds: [],
        skippedOverrideBotIds: [],
        materializedFailedBotIds: [],
      }
    },
  })

  await store.fetchGroups(true)
  const first = await store.enqueueModelSwitch("mg_1", {
    provider: "codex",
    providerConfigId: "codex-a",
    model: "gpt-5",
    reasoningEffort: "high",
  })
  store.attachUndoToastId("mg_1", first.undoToken!, "toast-1")

  const second = await store.enqueueModelSwitch("mg_1", {
    provider: "codex",
    providerConfigId: "codex-a",
    model: "gpt-5",
    reasoningEffort: "xhigh",
  })
  assert.deepEqual(closedToasts, ["toast-1"])
  assert.equal(second.group?.revision, 7)

  const undoRes = await store.undoLastSwitch("mg_1", second.undoToken!)
  assert.equal(undoRes.ok, true)
  const undoPayload = patchCalls[patchCalls.length - 1]!
  assert.equal(undoPayload.expectedRevision, 7)
  assert.equal(undoPayload.reasoningEffort, "high")
  store.dispose()
})

test("5s 撤销遇 409 时报错并刷新最新版本，禁止无版本盲覆盖", async () => {
  const node = createNodeStub()
  let listCount = 0
  let group = makeGroup({ revision: 10 })

  const store = createTaskBotModelGroupStore({
    ...node,
    listGroups: async () => {
      listCount += 1
      return { ok: true, groups: [makeGroup({ revision: 15, reasoningEffort: "max" })] }
    },
    patchGroup: async (_id, input) => {
      if (input.expectedRevision === 10) {
        group = makeGroup({ ...group, revision: 11, reasoningEffort: "high" })
        return {
          ok: true,
          group,
          updatedBotIds: [],
          deferredRunningBotIds: [],
          skippedOverrideBotIds: [],
          materializedFailedBotIds: [],
        }
      }
      const err = Object.assign(new Error("conflict"), { status: 409 })
      throw err
    },
  })

  store.upsertGroups([group])
  const sw = await store.enqueueModelSwitch("mg_1", {
    provider: "codex",
    providerConfigId: "codex-a",
    model: "gpt-5",
    reasoningEffort: "high",
  })
  const undoRes = await store.undoLastSwitch("mg_1", sw.undoToken!)
  await new Promise((r) => setImmediate(r))
  assert.equal(undoRes.ok, false)
  assert.equal(undoRes.conflict, true)
  assert.ok(listCount >= 1)
  assert.equal(store.getSnapshot().groupsById.get("mg_1")?.revision, 15)
  store.dispose()
})

test("切节点后旧撤销立即失效拦截且清空旧快照", async () => {
  const node = createNodeStub(1)
  let patchCount = 0
  const store = createTaskBotModelGroupStore({
    ...node,
    listGroups: async () => ({ ok: true, groups: [] }),
    patchGroup: async (_id, input) => {
      patchCount += 1
      return {
        ok: true,
        group: makeGroup({ revision: (input.expectedRevision ?? 0) + 1 }),
        updatedBotIds: [],
        deferredRunningBotIds: [],
        skippedOverrideBotIds: [],
        materializedFailedBotIds: [],
      }
    },
  })

  store.upsertGroups([makeGroup({ revision: 2 })])
  const sw = await store.enqueueModelSwitch("mg_1", {
    provider: "codex",
    providerConfigId: "codex-a",
    model: "gpt-5",
    reasoningEffort: "high",
  })
  assert.equal(patchCount, 1)

  node.switchNode()
  assert.equal(store.getSnapshot().groups.length, 0)

  const undoRes = await store.undoLastSwitch("mg_1", sw.undoToken!)
  assert.equal(undoRes.ok, false)
  assert.equal(undoRes.stale, true)
  assert.equal(patchCount, 1)
  store.dispose()
})

test("移出成员撤销强制使用增量 addBotIds 且 transferFromOtherGroups=false", async () => {
  const node = createNodeStub()
  const memberCalls: Array<Record<string, unknown>> = []
  const store = createTaskBotModelGroupStore({
    ...node,
    listGroups: async () => ({ ok: true, groups: [makeGroup()] }),
    updateMembers: async (_groupId, input) => {
      memberCalls.push({ ...input })
      const group = makeGroup({ revision: 4 })
      return {
        ok: true,
        group,
        groups: [group],
        transferredBotIds: [],
        transferredFrom: [],
        affectedGroups: [],
        deferredRunningBotIds: [],
        addedBotIds: ["b1"],
        removedBotIds: [],
      }
    },
  })

  const token = store.registerRemoveUndo({
    groupId: "mg_1",
    botId: "b1",
    expectedRevision: 3,
  })
  const res = await store.undoRemoveMember("mg_1", "b1", token)
  assert.equal(res.ok, true)
  assert.deepEqual(memberCalls[0], {
    addBotIds: ["b1"],
    allowTransfer: false,
    transferFromOtherGroups: false,
    expectedRevision: 3,
  })
  store.dispose()
})
