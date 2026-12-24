import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  AI_DRAFT_HIGH_REASONING_REQUEST_TIMEOUT_MS,
  AI_DRAFT_REQUEST_TIMEOUT_MS,
  BOTGROUP_MAX_MEMBERS,
  buildAiDraftModelPayload,
  buildCommitBotGroupAiMembersPayload,
  createAiCommitRequestId,
  formatAiDraftErrorMessage,
  hydrateBotGroupAiDraft,
  parseBotGroupAiCommitError,
  pickDefaultAiModelValue,
  resolveAiDraftRequestTimeoutMs,
  type BotGroupAiDraft,
} from "../src/lib/ai-draft-helpers.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")

test("pickDefaultAiModelValue 与 buildAiDraftModelPayload 正确挑选默认模型并透传模型参数", () => {
  const picked = pickDefaultAiModelValue([
    { provider: "disabled", providerConfigId: "p0", enabled: false, defaultModel: "m0" },
    {
      provider: "openai",
      providerConfigId: "p1",
      enabled: true,
      defaultModel: "gpt-5",
      models: [{ id: "gpt-5" }],
    },
  ])
  assert.deepEqual(picked, {
    provider: "openai",
    providerConfigId: "p1",
    model: "gpt-5",
    reasoningEffort: "",
  })

  const payload = buildAiDraftModelPayload({
    provider: "openai",
    providerConfigId: "p1",
    model: "gpt-5",
    reasoningEffort: "high",
  })
  assert.deepEqual(payload, {
    provider: "openai",
    providerConfigId: "p1",
    model: "gpt-5",
    reasoningEffort: "high",
  })

  const emptyPayload = buildAiDraftModelPayload({ provider: " ", model: "" })
  assert.deepEqual(emptyPayload, {})

  const pickedWithDefaultEffort = pickDefaultAiModelValue([
    {
      provider: "openai",
      providerConfigId: "p2",
      enabled: true,
      defaultModel: "gpt-5.3-codex",
      models: [
        { id: "gpt-4o" },
        {
          id: "gpt-5.3-codex",
          supportedReasoningEfforts: ["low", "medium", "high"],
          reasoning: { defaultEffort: "high" },
        },
      ],
    },
  ])
  assert.deepEqual(pickedWithDefaultEffort, {
    provider: "openai",
    providerConfigId: "p2",
    model: "gpt-5.3-codex",
    reasoningEffort: "high",
  })

  assert.equal(AI_DRAFT_HIGH_REASONING_REQUEST_TIMEOUT_MS, 105_000)
  for (const effort of ["high", "xhigh", "ultra", "max", " HIGH "]) {
    assert.equal(resolveAiDraftRequestTimeoutMs(effort), 105_000)
  }
  for (const effort of ["minimal", "low", "medium", "", undefined, null]) {
    assert.equal(resolveAiDraftRequestTimeoutMs(effort), AI_DRAFT_REQUEST_TIMEOUT_MS)
  }
})

test("createAiCommitRequestId 生成唯一幂等请求 ID", () => {
  const a = createAiCommitRequestId()
  const b = createAiCommitRequestId()
  assert.ok(a.length >= 8)
  assert.notEqual(a, b)
})

test("hydrateBotGroupAiDraft 过滤幻觉成员 ID、保证负责人唯一并去重 handle", () => {
  const existingBots = [
    { id: "pm-bot", name: "PM", description: "产品定义与需求拆解" },
    { id: "fe-bot", name: "Frontend", description: "前端实现" },
  ]
  const draft: BotGroupAiDraft = {
    name: "体验升级群",
    description: "负责前端体验迭代",
    worktreeMode: "isolated",
    guidelines: "先确认交互再写代码",
    members: [
      { mode: "reuse", existingBotId: "ghost-id", role: "lead", handle: "ghost", focus: "幻觉成员" },
      { mode: "reuse", existingBotId: "pm-bot", role: "lead", handle: "pm", focus: "产品统筹" },
      { mode: "reuse", existingBotId: "pm-bot", role: "specialist", handle: "pm", focus: "重复成员" },
      {
        mode: "create",
        role: "dev",
        handle: "pm",
        focus: "前端研发",
        newBotDraft: {
          name: "前端研发",
          description: "React 前端实现",
          identity: "资深前端工程师",
          soul: "严谨自验",
          template: "dev-assistant",
          executionMode: "direct",
        },
      },
      {
        mode: "create",
        role: "lead",
        handle: "qa",
        focus: "质量验收",
        newBotDraft: {
          name: "质量验收",
          description: "测试把关",
        },
      },
    ],
  }

  const hydrated = hydrateBotGroupAiDraft(draft, existingBots, "/repo/app")
  assert.equal(hydrated.reusedMembers.length, 1)
  assert.equal(hydrated.reusedMembers[0]?.botId, "pm-bot")
  assert.equal(hydrated.reusedMembers[0]?.role, "lead")

  assert.equal(hydrated.pendingNewBots.length, 2)
  assert.equal(hydrated.pendingNewBots[0]?.role, "dev")
  assert.equal(hydrated.pendingNewBots[0]?.handle, "pm-2")
  assert.equal(hydrated.pendingNewBots[1]?.role, "specialist")
  assert.ok(hydrated.localWarnings.some((w) => w.includes("ghost-id")))
})

test("hydrateBotGroupAiDraft 限制总成员不超过 12 且在无 lead 时自动提升首位", () => {
  const existingBots = [{ id: "b1", name: "B1" }]
  const members: BotGroupAiDraft["members"] = Array.from({ length: 15 }, (_, idx) => ({
    mode: "create" as const,
    role: "specialist",
    handle: `bot-${idx + 1}`,
    focus: `分工 ${idx + 1}`,
    newBotDraft: { name: `成员 ${idx + 1}` },
  }))
  const hydrated = hydrateBotGroupAiDraft(
    { name: "大团队", members },
    existingBots,
    ""
  )
  assert.equal(hydrated.pendingNewBots.length, BOTGROUP_MAX_MEMBERS)
  assert.equal(hydrated.pendingNewBots[0]?.role, "lead")
  assert.ok(hydrated.localWarnings.length >= 1)
})

test("buildCommitBotGroupAiMembersPayload 支持勾选过滤、统一默认执行模型与单人模型覆盖", () => {
  const payload = buildCommitBotGroupAiMembersPayload({
    reusedMembers: [{ botId: "pm-bot", role: "lead", handle: "pm", focus: "产品统筹" }],
    pendingNewBots: [
      {
        tempId: "t1",
        included: true,
        role: "dev",
        handle: "fe",
        focus: "前端研发",
        bot: {
          name: "前端专家",
          description: "UI 落地",
          identity: "IDENTITY",
          soul: "SOUL",
          template: "dev-assistant",
          executionMode: "direct",
        },
      },
      {
        tempId: "t2",
        included: true,
        role: "specialist",
        handle: "qa",
        focus: "回归测试",
        modelOverride: {
          provider: "anthropic",
          providerConfigId: "p-ant",
          model: "claude-sonnet",
          reasoningEffort: "medium",
        },
        bot: { name: "QA 专家" },
      },
      {
        tempId: "t3",
        included: false,
        role: "specialist",
        handle: "skip",
        focus: "未勾选",
        bot: { name: "忽略成员" },
      },
    ],
    defaultNewBotModel: {
      provider: "openai",
      providerConfigId: "p-oai",
      model: "gpt-5",
      reasoningEffort: "high",
    },
    workspacePath: "/data/project",
  })

  assert.equal(payload.length, 3)
  assert.deepEqual(payload[0], {
    mode: "reuse",
    botId: "pm-bot",
    role: "lead",
    handle: "pm",
    focus: "产品统筹",
  })
  assert.equal(payload[1]?.mode, "create")
  if (payload[1]?.mode === "create") {
    assert.equal(payload[1].bot.model, "gpt-5")
    assert.equal(payload[1].bot.providerConfigId, "p-oai")
    assert.equal(payload[1].bot.workspacePath, "/data/project")
    assert.equal(payload[1].bot.identity, "IDENTITY")
    assert.equal(payload[1].bot.soul, "SOUL")
  }
  if (payload[2]?.mode === "create") {
    assert.equal(payload[2].bot.model, "claude-sonnet")
    assert.equal(payload[2].bot.providerConfigId, "p-ant")
    assert.equal(payload[2].bot.reasoningEffort, "medium")
  }
})

test("错误解析兼容 AI 生成故障码与 Saga 回滚详情", () => {
  assert.match(
    formatAiDraftErrorMessage({ status: 422, code: "ai_draft_provider_unavailable" }),
    /切换其他模型/
  )
  assert.match(formatAiDraftErrorMessage({ status: 408, code: "timeout" }), /超时/)
  assert.match(formatAiDraftErrorMessage({ status: 504 }), /超时/)
  assert.match(formatAiDraftErrorMessage({ code: "ai_draft_timeout" }), /超时/)

  const rolledBackErr = parseBotGroupAiCommitError({
    message: "成员标识冲突",
    details: { code: "handle_conflict", rolledBack: true, rollbackWarnings: [] },
  })
  assert.equal(rolledBackErr.code, "handle_conflict")
  assert.equal(rolledBackErr.rolledBack, true)
  assert.match(rolledBackErr.message, /已自动回滚/)

  const partialErr = parseBotGroupAiCommitError({
    message: "建群失败",
    details: {
      code: "group_create_failed",
      rolledBack: false,
      partialCreatedBotIds: ["b1"],
      rollbackWarnings: ["删除 b1 失败"],
    },
  })
  assert.equal(partialErr.rolledBack, false)
  assert.deepEqual(partialErr.partialCreatedBotIds, ["b1"])
  assert.match(partialErr.message, /未能自动回滚.*删除 b1 失败/)

  const codeWithMsgErr = parseBotGroupAiCommitError({
    message: "botgroup_ai_commit_failed",
    details: {
      error: "botgroup_ai_commit_failed",
      code: "botgroup_ai_commit_failed",
      message: "联动建群失败",
      rolledBack: true,
    },
  })
  assert.equal(codeWithMsgErr.code, "botgroup_ai_commit_failed")
  assert.equal(codeWithMsgErr.rolledBack, true)
  assert.match(codeWithMsgErr.message, /^联动建群失败（已自动回滚/)
  assert.doesNotMatch(codeWithMsgErr.message, /botgroup_ai_commit_failed/)
})

test("前后端契约接入、侧栏替代弹窗及 UI 防术语泄漏检查", () => {
  const gatewayApiSource = fs.readFileSync(path.join(SRC_ROOT, "lib/gateway-api.ts"), "utf8")
  assert.match(gatewayApiSource, /"\/taskbots\/ai-draft"/)
  assert.match(gatewayApiSource, /"\/botgroups\/ai-draft"/)
  assert.match(gatewayApiSource, /"\/botgroups\/ai-commit"/)
  assert.match(gatewayApiSource, /signal,/)
  assert.match(
    gatewayApiSource,
    /timeoutMs:\s*resolveAiDraftRequestTimeoutMs\(input\.reasoningEffort\)/
  )

  const taskbotsViewSource = fs.readFileSync(path.join(SRC_ROOT, "views/taskbots-view.tsx"), "utf8")
  assert.match(taskbotsViewSource, /<TaskBotCreateDrawer/)
  assert.doesNotMatch(taskbotsViewSource, /<Dialog open=\{createOpen\}/)

  const aiCardSource = fs.readFileSync(
    path.join(SRC_ROOT, "components/ai-draft-generator-card.tsx"),
    "utf8"
  )
  assert.match(aiCardSource, /showRuntimeControls=\{true\}/)
  assert.match(aiCardSource, /showServiceTier=\{false\}/)
  assert.match(aiCardSource, /hideActionButton/)
  assert.match(aiCardSource, /extraFields/)
  assert.match(aiCardSource, /textareaRows/)
  assert.match(aiCardSource, /modelLabel/)
  assert.doesNotMatch(aiCardSource, /手动填写/)
  assert.match(aiCardSource, /手动创建/)

  const taskbotDrawerSource = fs.readFileSync(
    path.join(SRC_ROOT, "components/taskbot-create-drawer.tsx"),
    "utf8"
  )
  assert.match(taskbotDrawerSource, /"idle"\s*\|\s*"generating"\s*\|\s*"creating"\s*\|\s*"commit_failed"/)
  assert.match(taskbotDrawerSource, /selectedModel/)
  assert.doesNotMatch(taskbotDrawerSource, /aiGenModel|execModel/)
  assert.match(taskbotDrawerSource, /createMode === "ai" \?/)
  assert.match(taskbotDrawerSource, /生成配置/)
  assert.match(taskbotDrawerSource, /创建并进入对话/)
  assert.match(taskbotDrawerSource, /重试创建/)
  assert.match(taskbotDrawerSource, /转手动编辑/)
  assert.match(taskbotDrawerSource, /修改需求重新生成/)
  assert.match(taskbotDrawerSource, /showRuntimeControls=\{true\}/)
  assert.match(taskbotDrawerSource, /showServiceTier=\{false\}/)

  const newBotsSectionSource = fs.readFileSync(
    path.join(SRC_ROOT, "components/botgroup-ai-new-bots-section.tsx"),
    "utf8"
  )
  assert.match(newBotsSectionSource, /embedded/)
  assert.match(newBotsSectionSource, /onExpandedIdChange/)
  assert.doesNotMatch(newBotsSectionSource, /勾选后随群一并创建/)
  assert.equal((newBotsSectionSource.match(/showRuntimeControls=\{true\}/g) ?? []).length, 2)
  assert.equal((newBotsSectionSource.match(/showServiceTier=\{false\}/g) ?? []).length, 2)

  const groupDrawerSource = fs.readFileSync(
    path.join(SRC_ROOT, "components/botgroup-settings-drawer.tsx"),
    "utf8"
  )
  assert.match(groupDrawerSource, /defaultNewBotModelTouched/)
  assert.match(groupDrawerSource, /isAiCreateFlow/)
  assert.match(groupDrawerSource, /生成编队方案/)
  assert.match(groupDrawerSource, /复用已有成员/)
  assert.match(groupDrawerSource, /至少保留 1 位成员后才能创建群/)
  assert.match(groupDrawerSource, /转手动编辑/)
  // P1: 撤销条位于复用成员条件块之外，确保移出最后一位复用成员后仍可撤销
  const layer2Idx = groupDrawerSource.indexOf("{/* Layer 2: 复用已有成员区 */}")
  const undoIdx = groupDrawerSource.lastIndexOf("{removedUndo && (", layer2Idx)
  assert.ok(layer2Idx > 0 && undoIdx > 0 && undoIdx < layer2Idx)
  // P2: handleUndoRemove 校验唯一负责人约束避免双 lead
  assert.match(groupDrawerSource, /const hasLeadAlready =[\s\S]*?pendingNewBots[\s\S]*?member\.role === "lead" && hasLeadAlready/)

  for (const src of [aiCardSource, taskbotDrawerSource, newBotsSectionSource, groupDrawerSource]) {
    assert.doesNotMatch(src, /\b(lightweight|Saga|Dry-Run)\b/i)
  }
})
