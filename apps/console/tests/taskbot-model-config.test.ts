import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { normalizeTaskBotModelConfig, taskBotModelConfigEqual } from "../src/lib/taskbot-model-config.ts"
import {
  buildModelGroupPatchPayload,
  buildModelGroupSwitchPayload,
  collectExpectedSourceRevisions,
  dedupeRecentSwitches,
  filterModelGroupsByQuery,
  groupBotsByModelGroup,
  matchQuotaForProvider,
  memberSelection,
  resolveSameModelOrDefaultForProvider,
  sortModelGroupsForDeck,
  toggleMembers,
} from "../src/components/taskbot-model-group-types.ts"

test("模型四元组判等忽略选择器附带的 serviceTier", () => {
  const current = { provider: "gemini", providerConfigId: "cfg", model: "gemini-4", reasoningEffort: "medium" }
  const pickedAgain = { ...current, serviceTier: "" }
  assert.equal(taskBotModelConfigEqual(current, pickedAgain), true)
})

test("模型四元组判等会识别 provider、配置源、模型和推理强度变化", () => {
  const base = { provider: "gemini", providerConfigId: "cfg", model: "gemini-4", reasoningEffort: "medium" }
  for (const patch of [
    { provider: "openai" },
    { providerConfigId: "other" },
    { model: "gemini-4-neon" },
    { reasoningEffort: "high" },
  ]) {
    assert.equal(taskBotModelConfigEqual(base, { ...base, ...patch }), false)
  }
})

test("模型四元组规范化空值并保留可提交的稳定形状", () => {
  assert.deepEqual(normalizeTaskBotModelConfig({ provider: " gemini ", providerConfigId: null, model: undefined }), {
    provider: "gemini",
    providerConfigId: "",
    model: "",
    reasoningEffort: "",
  })
})

test("模型分组 V2 页面具备窄屏入口、全览调度台与批量换源弹窗", () => {
  const view = readFileSync(new URL("../src/views/taskbots-view.tsx", import.meta.url), "utf8")
  const panel = readFileSync(new URL("../src/components/taskbot-model-groups-panel.tsx", import.meta.url), "utf8")
  const card = readFileSync(new URL("../src/components/model-group-deck-card.tsx", import.meta.url), "utf8")
  const quickPopover = readFileSync(new URL("../src/components/model-group-quick-popover.tsx", import.meta.url), "utf8")
  const picker = readFileSync(new URL("../src/components/model-picker-popover.tsx", import.meta.url), "utf8")
  assert.match(view, /workspaceMode === "model-groups"[\s\S]*?<SidebarTrigger className="-ml-1 md:hidden" \/>/)
  assert.match(panel, /TaskBotModelGroupDialogs/)
  assert.match(panel, /ModelGroupBatchSwitchDialog/)
  assert.match(panel, /ModelGroupDeckCard/)
  assert.match(card, /React\.memo/)
  assert.match(card, /ProviderModelDualPicker/)
  assert.match(card, /ReasoningEffortSlider/)
  assert.doesNotMatch(card, /role="radiogroup"/)
  assert.match(card, /xl:grid-cols-\[minmax\(190px,1fr\)_auto_auto_auto\]/)
  assert.match(card, /w-\[5\.25rem\]/)
  assert.match(quickPopover, /ReasoningEffortSlider/)
  assert.doesNotMatch(quickPopover, /role="radiogroup"/)
  assert.match(picker, /e\.pointerType === "mouse" && e\.button !== 0/)
  assert.match(picker, /onLostPointerCapture=\{handleTrackPointerCancel\}/)
  assert.match(picker, /onKeyDown=\{handleTrackKeyDown\}/)
  assert.match(picker, /focus-visible:outline-2/)
  assert.match(picker, /tabIndex=\{-1\}/)
  assert.match(picker, /ULTRA_EFFORTS\.has\(activeEffortOption\.value\.toLowerCase\(\)\)/)
  assert.match(picker, /bg-white\/70/)
  assert.ok(panel.split("\n").length < 1000)
})

test("模型分组 V2 API 补齐增量成员、recentSwitches 与 batch-switch", () => {
  const api = readFileSync(new URL("../src/lib/gateway-api.ts", import.meta.url), "utf8")
  assert.match(api, /recentSwitches\?: TaskBotModelGroupSwitchRecord\[\]/)
  assert.match(api, /materializedFailedBotIds\?: string\[\]/)
  assert.match(api, /addBotIds\?: string\[\]/)
  assert.match(api, /removeBotIds\?: string\[\]/)
  assert.match(api, /expectedSourceRevisions\?: Record<string, number>/)
  assert.match(api, /batchSwitchTaskBotModelGroups/)
  assert.match(api, /\/taskbots\/model-groups\/batch-switch/)
})

test("模型分组仅改元信息时不携带模型字段", () => {
  assert.deepEqual(
    buildModelGroupPatchPayload({
      metaDraft: { name: "新名称", description: "新说明" },
      modelDraft: {
        provider: "openai",
        providerConfigId: "cfg",
        model: "gpt-6",
        reasoningEffort: "high",
      },
      modelChanged: false,
      expectedRevision: 7,
    }),
    { name: "新名称", description: "新说明", expectedRevision: 7 }
  )
})

test("模型分组切换模型时显式清空空模型与空推理档位", () => {
  const payload = buildModelGroupPatchPayload({
    metaDraft: { name: "组", description: "" },
    modelDraft: {
      provider: "openai",
      providerConfigId: "cfg",
      model: "",
      reasoningEffort: "",
    },
    modelChanged: true,
    expectedRevision: 8,
  })
  assert.equal(payload.model, null)
  assert.equal(payload.reasoningEffort, null)
  assert.equal(payload.provider, "openai")
  assert.equal(payload.providerConfigId, "cfg")

  const switchPayload = buildModelGroupSwitchPayload({
    spec: { provider: "openai", providerConfigId: "cfg", model: null, reasoningEffort: null },
    expectedRevision: 10,
  })
  assert.deepEqual(switchPayload, {
    expectedRevision: 10,
    provider: "openai",
    providerConfigId: "cfg",
    model: null,
    reasoningEffort: null,
  })
})

test("双栏同名直切仅精确匹配模型 ID，缺项显式返回 null 走默认规则", () => {
  const target = {
    provider: "claude-code",
    providerConfigId: "claude-b",
    label: "Claude B",
    enabled: true,
    defaultModel: "sonnet-4",
    models: [
      { id: "first-model", label: "First" },
      { id: "opus-4", label: "Opus 4", supportedReasoningEfforts: ["low", "high"] },
      { id: "no-effort-model", label: "No Effort" },
    ],
  }

  // 精确命中且支持原档位
  assert.deepEqual(resolveSameModelOrDefaultForProvider(target, "opus-4", "high"), {
    provider: "claude-code",
    providerConfigId: "claude-b",
    model: "opus-4",
    reasoningEffort: "high",
    matchedSameModel: true,
  })

  // 精确命中但目标模型不支持推理档位 -> 显式 null
  assert.deepEqual(resolveSameModelOrDefaultForProvider(target, "no-effort-model", "high"), {
    provider: "claude-code",
    providerConfigId: "claude-b",
    model: "no-effort-model",
    reasoningEffort: null,
    matchedSameModel: true,
  })

  // 未命中同名模型 -> 严禁取 models[0]，显式返回 null 走默认规则
  assert.deepEqual(resolveSameModelOrDefaultForProvider(target, "missing-model", "high"), {
    provider: "claude-code",
    providerConfigId: "claude-b",
    model: null,
    reasoningEffort: null,
    matchedSameModel: false,
  })
})

test("recentSwitches 按 from 四元组去重最多 5 条并排除当前配置", () => {
  const current = { provider: "codex", providerConfigId: "a", model: "m1", reasoningEffort: "high" }
  const records = [
    { revision: 10, switchedAt: "", from: current, to: current, affectedBotCount: 1, runningBotCount: 0 },
    { revision: 9, switchedAt: "", from: { provider: "codex", providerConfigId: "b", model: "m2", reasoningEffort: "low" }, to: current, affectedBotCount: 1, runningBotCount: 0 },
    { revision: 8, switchedAt: "", from: { provider: "codex", providerConfigId: "b", model: "m2", reasoningEffort: "low" }, to: current, affectedBotCount: 1, runningBotCount: 0 },
    { revision: 7, switchedAt: "", from: { provider: "codex", providerConfigId: "c", model: "m3", reasoningEffort: "medium" }, to: current, affectedBotCount: 1, runningBotCount: 0 },
    { revision: 6, switchedAt: "", from: { provider: "codex", providerConfigId: "d", model: "m4", reasoningEffort: "low" }, to: current, affectedBotCount: 1, runningBotCount: 0 },
    { revision: 5, switchedAt: "", from: { provider: "codex", providerConfigId: "e", model: "m5", reasoningEffort: "low" }, to: current, affectedBotCount: 1, runningBotCount: 0 },
    { revision: 4, switchedAt: "", from: { provider: "codex", providerConfigId: "f", model: "m6", reasoningEffort: "low" }, to: current, affectedBotCount: 1, runningBotCount: 0 },
    { revision: 3, switchedAt: "", from: { provider: "codex", providerConfigId: "g", model: "m7", reasoningEffort: "low" }, to: current, affectedBotCount: 1, runningBotCount: 0 },
  ]
  const result = dedupeRecentSwitches(records, current, 5)
  assert.equal(result.length, 5)
  assert.deepEqual(
    result.map((r) => r.from.providerConfigId),
    ["b", "c", "d", "e", "f"]
  )
})

test("O(B) 预分组、异常置顶、协作群置顶与 30 组/100 成员过滤", () => {
  const groups = Array.from({ length: 30 }, (_, i) => ({
    id: `g${i}`,
    name: `分组 ${i}`,
    description: "",
    provider: "codex",
    providerConfigId: i === 12 ? "broken-p" : "ok-p",
    revision: i + 1,
    createdAt: "",
    updatedAt: "",
    providerHealth: (i === 12 ? "missing_credentials" : "ready") as "ready" | "missing_credentials",
    memberBotIds: i < 20 ? [`b${i * 5}`, `b${i * 5 + 1}`, `b${i * 5 + 2}`, `b${i * 5 + 3}`, `b${i * 5 + 4}`] : [],
    memberCount: i < 20 ? 5 : 0,
    runningMemberCount: 0,
  }))
  const bots = Array.from({ length: 100 }, (_, i) => ({
    id: `b${i}`,
    name: `Bot ${i}`,
    enabled: true,
    provider: "codex",
  })) as Parameters<typeof groupBotsByModelGroup>[0]

  const { botsByGroupId, ungroupedBots } = groupBotsByModelGroup(bots, groups)
  assert.equal(botsByGroupId.get("g0")?.length, 5)
  assert.equal(ungroupedBots.length, 0)

  const ordered = sortModelGroupsForDeck(groups, new Set(["g25"]))
  assert.equal(ordered[0]?.id, "g25")
  assert.equal(ordered[1]?.id, "g12")

  assert.equal(filterModelGroupsByQuery(groups, "broken-p").length, 0)
  assert.equal(filterModelGroupsByQuery(groups, "分组 12").length, 1)
})

test("matchQuotaForProvider 仅精确匹配 providerConfigId 或官方单例源", () => {
  const catalog = [
    { provider: "codex", providerConfigId: "codex-a", providerType: "codex", label: "Codex A", enabled: true },
    { provider: "codex", providerConfigId: "codex-b", providerType: "codex", label: "Codex B", enabled: true },
    { provider: "gemini", providerConfigId: "gemini-1", providerType: "gemini", label: "Gemini", enabled: true },
  ]
  const items = [
    { providerId: "codex-a", kind: "rate-limits", isActive: true, snapshot: { windows: [{ usedPercent: 30 }] } },
    { providerId: "gemini", kind: "antigravity", isActive: true, antigravity: { groups: [{ buckets: [{ remainingPercent: 12 }] }] } },
  ]
  assert.equal(matchQuotaForProvider(items, catalog[0]!, catalog)?.remaining, 70)
  assert.equal(matchQuotaForProvider(items, catalog[1]!, catalog), null)
  assert.equal(matchQuotaForProvider(items, catalog[2]!, catalog)?.variant, "danger")
})

test("App WS reason=model-group 分流不亮未读红点且不污染 dirtyBots", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8")
  assert.match(app, /msg\.payload\.reason === "model-group"[\s\S]*?notifyModelGroupChangeFromWs\(\)[\s\S]*?return/)
  assert.match(app, /#taskbots\/model-groups/)
})

test("单智能体改已分组模型先组 PATCH 后非模型字段更新，解绑补传归属版本", () => {
  const view = readFileSync(new URL("../src/views/taskbots-view.tsx", import.meta.url), "utf8")
  const batch = readFileSync(new URL("../src/components/model-group-batch-switch-dialog.tsx", import.meta.url), "utf8")
  const popover = readFileSync(new URL("../src/components/model-group-quick-popover.tsx", import.meta.url), "utf8")
  assert.match(view, /confirmApplyToWholeGroup[\s\S]*?updateTaskBotModelGroup\([\s\S]*?expectedRevision: activeBot\.modelGroupRevision[\s\S]*?materializedFailedBotIds[\s\S]*?saveTaskBotConfig\(false, true\)/)
  assert.match(view, /expectedModelGroupId: activeBot\.modelGroupId/)
  assert.match(view, /expectedModelGroupRevision: activeBot\.modelGroupRevision/)
  assert.match(view, /仅移出并修改/)
  assert.match(view, /应用到整组/)
  assert.match(batch, /wasOpenRef/)
  assert.match(batch, /err\.details\?\.conflicts/)
  assert.match(popover, /\{open && \(\s*<QuickPopoverBody/)
})

test("只切换筛选内成员，保留其他选择并去重", () => {
  assert.deepEqual(toggleMembers(["a", "b"], ["b", "c"]), ["a", "b", "c"])
  assert.deepEqual(toggleMembers(["a", "b", "c"], ["b", "c"]), ["a"])
})

test("迁入只授权新增的外组成员，锁定目标成员，并收集来源组版本", () => {
  const bots = ["target", undefined, "old"].map((modelGroupId, i) => ({
    id: String(i),
    name: String(i),
    enabled: true,
    provider: "codex",
    modelGroupId,
  })) as Parameters<typeof memberSelection>[0]
  const target = { id: "target", revision: 3, memberBotIds: ["0"] } as Parameters<typeof memberSelection>[2]
  const groups = [
    target!,
    { id: "old", revision: 9, memberBotIds: ["2"] } as NonNullable<Parameters<typeof memberSelection>[2]>,
  ]
  const result = memberSelection(bots, ["0", "1", "2", "2"], target)
  assert.deepEqual(result.selected.map((b) => b.id), ["1", "2"])
  assert.deepEqual(result.transfers.map((b) => b.id), ["2"])
  assert.equal(result.allowTransfer, true)
  assert.deepEqual(collectExpectedSourceRevisions(bots, ["1", "2"], groups, "target"), { old: 9 })
  assert.equal(memberSelection(bots, ["0", "1"], target).allowTransfer, false)
  assert.equal(memberSelection(bots, ["0"]).allowTransfer, true)
  assert.equal(memberSelection(bots, ["missing"], target).missing, true)
})
