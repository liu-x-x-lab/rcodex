import fs from "node:fs"
import path from "node:path"
import assert from "node:assert/strict"
import test from "node:test"
import {
  buildTaskBotLiveStatsPatch,
  deriveConsolePetSignals,
  isPluginPetActiveState,
  isPluginPetUrgentState,
  pluginPetAriaLabel,
  pluginPetTransitionDelayMs,
  resolvePluginPetState,
} from "../src/lib/plugin-pet-state.ts"
import {
  anchorToPetPosition,
  isPluginWidgetAnchor,
  isPluginWidgetSize,
  petSizeLabel,
  resolveRenderedPetSize,
} from "../src/lib/plugin-pet-preferences.ts"
import {
  resolveBotGroupRailBadge,
  summarizeBotGroupLiveWorkers,
} from "../src/lib/botgroup-list-rail.ts"

const base = {
  disconnected: false,
  pendingApprovalCount: 0,
  runningCount: 0,
  queuedCount: 0,
  failureActive: false,
  completionActive: false,
  sleepReady: false,
}

test("状态优先级：断线/失败 > 审批 > 并发 > 单任务 > 排队 > 完成 > 休眠 > 待机", () => {
  assert.equal(resolvePluginPetState({ ...base, disconnected: true, pendingApprovalCount: 3 }), "failed")
  assert.equal(resolvePluginPetState({ ...base, failureActive: true, pendingApprovalCount: 3 }), "failed")
  assert.equal(resolvePluginPetState({ ...base, pendingApprovalCount: 1, runningCount: 2 }), "approval")
  assert.equal(resolvePluginPetState({ ...base, runningCount: 2, queuedCount: 1 }), "burst")
  assert.equal(resolvePluginPetState({ ...base, runningCount: 1, queuedCount: 1 }), "running")
  assert.equal(resolvePluginPetState({ ...base, queuedCount: 1, completionActive: true }), "thinking")
  assert.equal(resolvePluginPetState({ ...base, completionActive: true, sleepReady: true }), "completed")
  assert.equal(resolvePluginPetState({ ...base, sleepReady: true }), "sleep")
  assert.equal(resolvePluginPetState(base), "idle")
})

test("非法或负数计数按 0 处理，不产生异常态", () => {
  assert.equal(
    resolvePluginPetState({ ...base, runningCount: Number.NaN, queuedCount: -3 }),
    "idle"
  )
  assert.equal(
    resolvePluginPetState({ ...base, runningCount: 2.9, pendingApprovalCount: -1 }),
    "burst"
  )
})

test("P0 紧急态 0ms 抢占，P2 进入需 300ms 防抖并满足 1.5s 最短驻留", () => {
  assert.equal(pluginPetTransitionDelayMs("idle", "approval", Date.now()), 0)
  assert.equal(pluginPetTransitionDelayMs("running", "failed", Date.now()), 0)
  assert.equal(pluginPetTransitionDelayMs("idle", "thinking", 0), 300)
  const enteredAt = 10_000
  // 刚进入 running 400ms，切到 thinking 需补足最短驻留
  assert.equal(pluginPetTransitionDelayMs("running", "thinking", enteredAt, enteredAt + 400), 1_100)
  // 已驻留超过 1.5s，仅保留 300ms 防抖
  assert.equal(pluginPetTransitionDelayMs("running", "burst", enteredAt, enteredAt + 2_000), 300)
  // 休眠中被任务唤醒无需等待
  assert.equal(pluginPetTransitionDelayMs("sleep", "running", Date.now()), 0)
  // 同态不重复切换
  assert.equal(pluginPetTransitionDelayMs("idle", "idle", Date.now()), Number.POSITIVE_INFINITY)
})

test("状态分组与无障碍标签覆盖紧急/活跃/休眠三类", () => {
  assert.equal(isPluginPetUrgentState("failed"), true)
  assert.equal(isPluginPetUrgentState("approval"), true)
  assert.equal(isPluginPetActiveState("running"), true)
  assert.equal(isPluginPetActiveState("idle"), false)
  assert.match(pluginPetAriaLabel("approval", { ...base, pendingApprovalCount: 2 }), /2 项待确认/)
  assert.match(pluginPetAriaLabel("sleep", base), /唤醒/)
})

test("停靠角映射与窄屏尺寸降档", () => {
  assert.deepEqual(anchorToPetPosition("bottom-left"), { dockSide: "left", verticalRatio: 0.92 })
  assert.deepEqual(anchorToPetPosition("top-right"), { dockSide: "right", verticalRatio: 0.08 })
  assert.equal(isPluginWidgetAnchor("bottom-right"), true)
  assert.equal(isPluginWidgetAnchor("center"), false)
  assert.equal(isPluginWidgetSize("md"), true)
  assert.equal(isPluginWidgetSize("xl"), false)
  assert.equal(resolveRenderedPetSize("lg", 1_600), "lg")
  assert.equal(resolveRenderedPetSize("lg", 1_200), "md")
  assert.equal(resolveRenderedPetSize("md", 1_100), "sm")
  assert.equal(resolveRenderedPetSize("sm", 900), "sm")
  assert.equal(petSizeLabel("sm"), "小")
  assert.equal(petSizeLabel("lg"), "大")
})

test("桌宠信号聚合：汇总普通会话、协作群与智能体的运行/排队/待确认态", () => {
  const aggregated = deriveConsolePetSignals({
    disconnected: false,
    sessionRunningCount: 1,
    sessionQueuedCount: 1,
    pendingSessionApprovalCount: 0,
    pendingMemoryApprovalCount: 1,
    bots: [
      { stats: { activeTasks: 1, awaitingConfirmation: 2 }, scheduleSummary: { runningCount: 1 } },
    ],
    groups: [
      {
        stats: {
          activeWorkerCount: 3,
          runningWorkerCount: 2,
          queuedWorkerCount: 1,
          pendingApprovalCount: 1,
          pendingAsk: true,
          pendingAskCount: 1,
        },
        scheduleSummary: { runningCount: 1 },
      },
      {
        // runningWorkerCount=0 时不应回退成 activeWorkerCount，仅计入排队态
        stats: { activeWorkerCount: 2, runningWorkerCount: 0, queuedWorkerCount: 2 },
      },
      {
        // 缺少 runningWorkerCount 时兼容旧快照的 activeWorkerCount
        stats: { activeWorkerCount: 1 },
      },
    ],
    failurePulse: 0,
  })

  assert.equal(aggregated.runningCount, 1 + (2 + 1) + 0 + 1 + (1 + 1))
  assert.equal(aggregated.queuedCount, 1 + 1 + 2)
  assert.equal(aggregated.pendingApprovalCount, 0 + 1 + 2 + (1 + 1))
  assert.equal(aggregated.approvalTargetView, "botgroups")

  const memoryOnly = deriveConsolePetSignals({
    disconnected: false,
    sessionRunningCount: 0,
    sessionQueuedCount: 0,
    pendingSessionApprovalCount: 0,
    pendingMemoryApprovalCount: 2,
    bots: [],
    groups: [],
    failurePulse: 0,
  })
  assert.equal(memoryOnly.approvalTargetView, "memory")

  const taskbotOnly = deriveConsolePetSignals({
    disconnected: false,
    sessionRunningCount: 0,
    sessionQueuedCount: 0,
    pendingSessionApprovalCount: 0,
    pendingMemoryApprovalCount: 0,
    bots: [{ stats: { awaitingConfirmation: 1 } }],
    groups: [],
    failurePulse: 0,
  })
  assert.equal(taskbotOnly.approvalTargetView, "taskbots")
})

test("桌宠宿主保持单层 img 切换，不再存在导致双动图叠加的 outgoingSrc 状态", () => {
  const hostPath = path.resolve(
    import.meta.dirname,
    "../src/components/plugins/plugin-floating-pet-host.tsx"
  )
  const hostSrc = fs.readFileSync(hostPath, "utf8")
  assert.doesNotMatch(hostSrc, /outgoingSrc/)
  assert.equal(hostSrc.match(/<img\b/g)?.length, 1)
})

test("智能体对话、巡检、定时与待审批运行态聚合与旧后端 activeSummary 兜底", () => {
  const newBackend = deriveConsolePetSignals({
    disconnected: false,
    sessionRunningCount: 0,
    sessionQueuedCount: 0,
    pendingSessionApprovalCount: 0,
    pendingMemoryApprovalCount: 0,
    bots: [
      {
        activeSummary: "正在思考与回复…",
        heartbeatState: { running: true },
        scheduleSummary: { runningCount: 1 },
        stats: {
          activeTasks: 0,
          runningChatCount: 1,
          runningScheduleCount: 1,
          awaitingConfirmation: 0,
          pendingApprovalCount: 2,
        },
      },
    ],
    groups: [],
    failurePulse: 0,
  })
  // 1(runningChat) + 1(heartbeat) + max(1,1)(schedule) = 3，不重复累加 scheduleSummary 与 runningScheduleCount
  assert.equal(newBackend.runningCount, 3)
  assert.equal(newBackend.pendingApprovalCount, 2)
  assert.equal(newBackend.approvalTargetView, "taskbots")

  const legacyChatOnly = deriveConsolePetSignals({
    disconnected: false,
    sessionRunningCount: 0,
    sessionQueuedCount: 0,
    pendingSessionApprovalCount: 0,
    pendingMemoryApprovalCount: 0,
    bots: [{ activeSummary: "正在思考与回复…", stats: { activeTasks: 0 } }],
    groups: [],
    failurePulse: 0,
  })
  assert.equal(legacyChatOnly.runningCount, 1)

  const legacyWaitingApproval = deriveConsolePetSignals({
    disconnected: false,
    sessionRunningCount: 0,
    sessionQueuedCount: 0,
    pendingSessionApprovalCount: 0,
    pendingMemoryApprovalCount: 0,
    bots: [{ activeSummary: "等待权限审批…", stats: { activeTasks: 0 } }],
    groups: [],
    failurePulse: 0,
  })
  assert.equal(legacyWaitingApproval.runningCount, 0)

  const legacyTaskWithSummary = deriveConsolePetSignals({
    disconnected: false,
    sessionRunningCount: 0,
    sessionQueuedCount: 0,
    pendingSessionApprovalCount: 0,
    pendingMemoryApprovalCount: 0,
    bots: [{ activeSummary: "执行中：代码审查", stats: { activeTasks: 1 } }],
    groups: [],
    failurePulse: 0,
  })
  assert.equal(legacyTaskWithSummary.runningCount, 1)
})

test("buildTaskBotLiveStatsPatch 精确映射发送中、对话运行与审批阻塞状态", () => {
  const sendingPatch = buildTaskBotLiveStatsPatch({
    chatData: { thread: { status: "idle" }, activeTasks: [] },
    sending: true,
  })
  assert.equal(sendingPatch.stats.runningChatCount, 1)
  assert.equal(sendingPatch.activeSummary, "正在思考与回复…")

  const approvalPatch = buildTaskBotLiveStatsPatch({
    chatData: {
      thread: { status: "waiting_approval" },
      activeTasks: [{ status: "awaiting_confirmation" }],
      heartbeatState: { running: false },
      scheduleSummary: { runningCount: 0 },
    },
    sending: false,
    waitingApprovalsCount: 1,
  })
  assert.equal(approvalPatch.stats.runningChatCount, 0)
  assert.equal(approvalPatch.stats.pendingApprovalCount, 1)
  assert.equal(approvalPatch.stats.awaitingConfirmation, 1)

  const runningPatch = buildTaskBotLiveStatsPatch({
    chatData: {
      thread: { status: "running" },
      liveActivity: { kind: "chat", status: "running", label: "调用模型中" },
      heartbeatState: { running: true },
      scheduleSummary: { runningCount: 1 },
    },
  })
  assert.equal(runningPatch.stats.runningChatCount, 1)
  assert.equal(runningPatch.heartbeatRunning, true)
  assert.equal(runningPatch.stats.runningScheduleCount, 1)
  assert.equal(runningPatch.activeSummary, "调用模型中")

  const inputPatch = buildTaskBotLiveStatsPatch({
    chatData: {
      thread: { status: "waiting_input", pendingInput: { status: "pending" } },
      activeTasks: [],
      liveActivity: { kind: "chat", status: "waiting_input", label: "等待你回答" },
    },
    waitingInputsCount: 1,
  })
  assert.equal(inputPatch.stats.runningChatCount, 0)
  assert.equal(inputPatch.stats.pendingInputCount, 1)
  assert.equal(inputPatch.activeSummary, "等待你回答问题…")

  const groupLive = summarizeBotGroupLiveWorkers([
    {
      botId: "b1",
      botName: "前端",
      status: "waiting_input",
      pendingInput: { id: "inp-1", status: "pending", summary: "请选择部署环境" },
    },
  ])
  assert.equal(groupLive.pendingInputCount, 1)
  assert.equal(groupLive.pendingApprovalCount, 0)
  assert.equal(groupLive.activeWorkerSummary, "等待你回答：请选择部署环境")

  const railBadge = resolveBotGroupRailBadge({
    askUserCount: 0,
    waitingApprovalCount: 0,
    waitingInputCount: 1,
    runningCount: 1,
  })
  assert.equal(railBadge.kind, "attention")
  assert.equal(railBadge.count, 1)

  const petSignals = deriveConsolePetSignals({
    disconnected: false,
    sessionRunningCount: 0,
    sessionQueuedCount: 0,
    pendingSessionApprovalCount: 0,
    pendingMemoryApprovalCount: 0,
    bots: [{ stats: { pendingInputCount: 1 } }],
    groups: [{ stats: { pendingInputCount: 1 } }],
    failurePulse: 0,
  })
  assert.equal(petSignals.pendingApprovalCount, 2)
  assert.equal(petSignals.approvalTargetView, "botgroups")
})
