import assert from "node:assert/strict"
import test from "node:test"
import { GatewayApiError, type TaskBot } from "../src/lib/gateway-api.ts"
import {
  buildDetachMemberModelPatch,
  buildStandaloneBotModelPatch,
  executeSwitchGroupMemberModelAndDetach,
  executeSwitchStandaloneBotModel,
  type SingleBotToastPayload,
} from "../src/lib/taskbot-model-group-single-bot.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"

function makeBot(overrides: Partial<TaskBot> = {}): TaskBot {
  return {
    id: "bot-dev-1",
    name: "铁血战马",
    description: "研发",
    provider: "codex",
    providerConfigId: "codex-main",
    model: "gpt-5.4",
    reasoningEffort: "high",
    enabled: true,
    createdAt: "2026-12-25T00:00:00.000Z",
    updatedAt: "2026-12-25T00:00:00.000Z",
    ...overrides,
  } as TaskBot
}

function translateToEn(text: string): string {
  return translateConsoleText(text, "en")
}

test("载荷构造：组内成员携带 detach 与版本锁，独立智能体不带 detach，均显式传 null 清除旧模型/档位", () => {
  const detachPatch = buildDetachMemberModelPatch({
    group: { id: "mg_1", revision: 7 },
    next: {
      provider: "antigravity",
      providerConfigId: "agy-1",
      model: null,
      reasoningEffort: undefined,
    },
  })
  assert.deepEqual(detachPatch, {
    provider: "antigravity",
    providerConfigId: "agy-1",
    model: null,
    reasoningEffort: null,
    detachFromModelGroup: true,
    expectedModelGroupId: "mg_1",
    expectedModelGroupRevision: 7,
  })
  assert.equal("model" in detachPatch && detachPatch.model === null, true)
  assert.equal("reasoningEffort" in detachPatch && detachPatch.reasoningEffort === null, true)

  const standalonePatch = buildStandaloneBotModelPatch({
    provider: "codex",
    providerConfigId: "codex-backup",
    model: "",
    reasoningEffort: "",
  })
  assert.deepEqual(standalonePatch, {
    provider: "codex",
    providerConfigId: "codex-backup",
    model: null,
    reasoningEffort: null,
  })
  assert.equal("detachFromModelGroup" in standalonePatch, false)
})

test("组内成员改模型：成功调用 PUT 脱离分组、并行刷新 groups 与 bots、区分运行中/空闲 Toast", async () => {
  const calls: Array<{ botId: string; patch: Record<string, unknown> }> = []
  const toasts: SingleBotToastPayload[] = []
  let refreshGroupsCount = 0
  let refreshBotsSilentCount = 0

  const idleRes = await executeSwitchGroupMemberModelAndDetach({
    group: { id: "mg_core", name: "研发主力", revision: 3, providerDisplayName: "Antigravity" },
    bot: makeBot(),
    nextSpec: {
      provider: "codex",
      providerConfigId: "codex-2",
      model: "gpt-5.4-mini",
      reasoningEffort: null,
    },
    targetLabel: "Codex · gpt-5.4-mini",
    t: (s) => s,
    deps: {
      updateTaskBot: async (botId, patch) => {
        calls.push({ botId, patch })
        return { ok: true, bot: makeBot({ model: "gpt-5.4-mini", reasoningEffort: undefined }) }
      },
      refreshGroups: async (force) => {
        if (force) refreshGroupsCount += 1
      },
      refreshBots: async (opts) => {
        if (opts?.silent) refreshBotsSilentCount += 1
      },
      notify: { add: (payload) => toasts.push(payload) },
    },
  })

  assert.equal(idleRes.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0]!.botId, "bot-dev-1")
  assert.equal(calls[0]!.patch.detachFromModelGroup, true)
  assert.equal(calls[0]!.patch.expectedModelGroupId, "mg_core")
  assert.equal(calls[0]!.patch.expectedModelGroupRevision, 3)
  assert.equal(calls[0]!.patch.reasoningEffort, null)
  assert.equal(refreshGroupsCount, 1)
  assert.equal(refreshBotsSilentCount, 1)
  assert.equal(toasts[0]?.type, "success")
  assert.match(toasts[0]?.title ?? "", /铁血战马/)
  assert.match(toasts[0]?.description ?? "", /独立智能体/)

  // 运行中成员切换应明确提示下轮生效
  const runningBot = makeBot({
    id: "bot-running",
    name: "水牛",
    stats: { runningChatCount: 1 } as TaskBot["stats"],
  })
  const runningToasts: SingleBotToastPayload[] = []
  const runRes = await executeSwitchGroupMemberModelAndDetach({
    group: { id: "mg_core", name: "研发主力", revision: 4 },
    bot: runningBot,
    nextSpec: {
      provider: "codex",
      providerConfigId: "codex-2",
      model: null,
      reasoningEffort: null,
    },
    t: (s) => s,
    deps: {
      updateTaskBot: async () => ({ ok: true, bot: runningBot }),
      refreshGroups: async () => undefined,
      refreshBots: async () => undefined,
      notify: { add: (payload) => runningToasts.push(payload) },
    },
  })
  assert.equal(runRes.ok, true)
  assert.match(runningToasts[0]?.description ?? "", /下轮生效/)
})

test("组内成员改模型：409 冲突自动刷新分组与列表并给出冲突提示；网络错误不吞报错", async () => {
  const toasts: SingleBotToastPayload[] = []
  let refreshGroupsCount = 0
  let refreshBotsCount = 0

  const conflictRes = await executeSwitchGroupMemberModelAndDetach({
    group: { id: "mg_core", name: "研发主力", revision: 3 },
    bot: makeBot(),
    nextSpec: {
      provider: "codex",
      providerConfigId: "codex-2",
      model: "gpt-5.4",
      reasoningEffort: "medium",
    },
    t: (s) => s,
    deps: {
      updateTaskBot: async () => {
        throw new GatewayApiError("revision mismatch", 409, "model_group_revision_conflict")
      },
      refreshGroups: async () => {
        refreshGroupsCount += 1
      },
      refreshBots: async () => {
        refreshBotsCount += 1
      },
      notify: { add: (payload) => toasts.push(payload) },
    },
  })

  assert.equal(conflictRes.ok, false)
  assert.equal(conflictRes.conflict, true)
  assert.equal(refreshGroupsCount, 1)
  assert.equal(refreshBotsCount, 1)
  assert.equal(toasts[0]?.type, "error")
  assert.equal(toasts[0]?.description, "分组或成员归属已变化，请刷新后重试")

  const netToasts: SingleBotToastPayload[] = []
  const netRes = await executeSwitchGroupMemberModelAndDetach({
    group: { id: "mg_core", name: "研发主力", revision: 4 },
    bot: makeBot(),
    nextSpec: {
      provider: "codex",
      providerConfigId: "codex-2",
      model: "gpt-5.4",
      reasoningEffort: null,
    },
    t: (s) => s,
    deps: {
      updateTaskBot: async () => {
        throw new Error("网络连接中断")
      },
      refreshGroups: async () => undefined,
      refreshBots: async () => undefined,
      notify: { add: (payload) => netToasts.push(payload) },
    },
  })
  assert.equal(netRes.ok, false)
  assert.equal(netRes.conflict, false)
  assert.equal(netToasts[0]?.type, "error")
  assert.equal(netToasts[0]?.description, "网络连接中断")
})

test("独立智能体改模型：不传 detach 字段、静默刷新 bots、409 时双刷新恢复", async () => {
  const calls: Array<Record<string, unknown>> = []
  const toasts: SingleBotToastPayload[] = []
  let refreshBotsCount = 0
  let refreshGroupsCount = 0

  const okRes = await executeSwitchStandaloneBotModel({
    bot: makeBot({ id: "solo-1", name: "测试小伙", modelGroupId: undefined }),
    nextSpec: {
      provider: "antigravity",
      providerConfigId: "agy-main",
      model: "gemini-4-neon",
      reasoningEffort: "high",
    },
    targetLabel: "Antigravity · Gemini 4 Neon",
    t: (s) => s,
    deps: {
      updateTaskBot: async (_id, patch) => {
        calls.push(patch)
        return { ok: true, bot: makeBot({ id: "solo-1" }) }
      },
      refreshGroups: async () => {
        refreshGroupsCount += 1
      },
      refreshBots: async (opts) => {
        if (opts?.silent) refreshBotsCount += 1
      },
      notify: { add: (payload) => toasts.push(payload) },
    },
  })

  assert.equal(okRes.ok, true)
  assert.equal("detachFromModelGroup" in calls[0]!, false)
  assert.equal(refreshBotsCount, 1)
  assert.equal(refreshGroupsCount, 0)
  assert.equal(toasts[0]?.type, "success")
  assert.equal(toasts[0]?.title, "已将「测试小伙」切至 Antigravity · Gemini 4 Neon")

  // 409（期间被并发归入分组）自动刷新 groups + bots
  const conflictToasts: SingleBotToastPayload[] = []
  const conflictRes = await executeSwitchStandaloneBotModel({
    bot: makeBot({ id: "solo-1", name: "测试小伙" }),
    nextSpec: {
      provider: "codex",
      providerConfigId: "codex-1",
      model: null,
      reasoningEffort: null,
    },
    t: (s) => s,
    deps: {
      updateTaskBot: async () => {
        throw new GatewayApiError("bot belongs to group", 409, "model_group_member_managed")
      },
      refreshGroups: async () => {
        refreshGroupsCount += 1
      },
      refreshBots: async () => {
        refreshBotsCount += 1
      },
      notify: { add: (payload) => conflictToasts.push(payload) },
    },
  })
  assert.equal(conflictRes.ok, false)
  assert.equal(conflictRes.conflict, true)
  assert.equal(refreshGroupsCount, 1)
  assert.equal(refreshBotsCount, 2)
  assert.equal(conflictToasts[0]?.description, "分组或成员归属已变化，请刷新后重试")
})

test("中英双语映射：新增单智能体切换文案在英文环境下零中文残留", () => {
  const samples = [
    "修改后移出分组，当前运行中将在下轮生效",
    "修改后自动移出分组转为独立智能体",
    "已移至「独立智能体」，当前运行中将在下轮生效",
    "已自动移出分组并转入「独立智能体」",
    "当前运行中，新模型将在下一轮生效",
    "仅更新当前智能体模型",
    "已将「Bot A」切至 Codex · gpt-5.4",
  ]
  for (const zh of samples) {
    const en = translateToEn(zh)
    assert.notEqual(en, zh, `未翻译词条: ${zh}`)
    assert.doesNotMatch(en, /[\u4e00-\u9fa5]/, `英文翻译含中文残留: ${zh} -> ${en}`)
  }
})
