import assert from "node:assert/strict"
import { register } from "node:module"
import test from "node:test"
import {
  areSessionEventStreamsEquivalent,
  buildPromptAuditKey,
  isPendingGroupSession,
  isSessionLive,
  resolveGroupSessionSelection,
  retainPromptAuditSession,
  sessionStatusLabel,
  setPromptAuditExpandField,
  summarizeBotGroupSessions,
} from "../src/lib/botgroup-session-state.ts"
import type { BotGroupSessionItem } from "../src/lib/gateway-api.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"
import type { RawSessionEventEntry } from "../src/lib/sessions-api.ts"

const gatewayStub =
  "export const DIFF_READ_TIMEOUT_MS = 1000; export function requestBlob(){} export function requestFormData(){} export function requestJson(){}"
const resolveHook = `export function resolve(specifier, ctx, next) {
  if (specifier === "@/lib/gateway-api") {
    return { url: "data:text/javascript,${encodeURIComponent(gatewayStub)}", shortCircuit: true };
  }
  return next(specifier, ctx);
}`
register(`data:text/javascript,${encodeURIComponent(resolveHook)}`, import.meta.url)

const { buildSessionTimeline } = await import("../src/lib/sessions-api.ts")

const queued: BotGroupSessionItem = {
  sessionId: "queued:qa", botId: "qa", botName: "审核员", status: "queued",
  isPendingSession: true, isCurrentBinding: true, queuedTaskCount: 2, turnCount: 0,
}
const running: BotGroupSessionItem = {
  sessionId: "session-dev", botId: "dev", botName: "开发", status: "running",
  isCurrentBinding: true, queuedTaskCount: 1, turnCount: 2,
}

test("会话审计覆盖排队、执行、审批与终态，并分开累计运行和排队数", () => {
  for (const status of ["running", "starting", "queued", "waiting_approval", "waiting-approval"]) {
    assert.equal(isSessionLive(status), true)
  }
  for (const status of ["cancelled", "completed", "failed"]) assert.equal(isSessionLive(status), false)
  assert.deepEqual(sessionStatusLabel("queued"), { label: "排队中", variant: "secondary" })
  assert.deepEqual(sessionStatusLabel("running"), { label: "运行中", variant: "info" })
  assert.deepEqual(sessionStatusLabel("waiting_approval"), { label: "待审批", variant: "warning" })
  assert.equal(sessionStatusLabel("cancelled").label, "已中断")
  assert.equal(sessionStatusLabel("completed").label, "已完成")
  assert.deepEqual(summarizeBotGroupSessions([queued, running]), { runningCount: 1, queuedCount: 3 })
  assert.deepEqual(summarizeBotGroupSessions([{ ...queued, queuedTaskCount: undefined }]), { runningCount: 0, queuedCount: 1 })
  assert.equal(translateConsoleText("排队中 3", "en"), "3 queued")
  assert.equal(translateConsoleText("开发 · 排队等待执行…", "en"), "开发 · Queued")
})

test("无底层会话的排队项不能拉流水，转正后保持选中同一成员", () => {
  assert.equal(isPendingGroupSession(queued.sessionId), true)
  assert.equal(isPendingGroupSession("opaque-id", true), true)
  assert.equal(isPendingGroupSession(running.sessionId, false), false)
  assert.equal(resolveGroupSessionSelection([running, queued], queued.sessionId), queued.sessionId)
  const started = { ...queued, sessionId: "session-qa", isPendingSession: false, status: "running" }
  assert.equal(resolveGroupSessionSelection([running, started], queued.sessionId), started.sessionId)
  assert.equal(resolveGroupSessionSelection([running], queued.sessionId), running.sessionId)
})

test("轮询滑窗截断与新增事件后，历史 Prompt 节点 ID 严格稳定且不漂移", () => {
  const makePromptEvent = (idx: number, ts: string): RawSessionEventEntry => ({
    message: {
      type: "session-user-input",
      timestamp: ts,
      payload: {
        prompt: `## 本轮触发你的协作任务\n第 ${idx} 轮排查任务：${"详细上下文内容".repeat(40)}`,
      },
    },
  })

  const makeToolEvent = (idx: number, ts: string): RawSessionEventEntry => ({
    message: {
      type: "session-output",
      timestamp: ts,
      payload: {
        eventType: "item/completed",
        jsonPayload: {
          item: {
            id: `cmd-${idx}`,
            type: "commandExecution",
            command: `echo step-${idx}`,
            status: "completed",
          },
        },
      },
    },
  })

  const baseEvents: RawSessionEventEntry[] = []
  for (let i = 0; i < 210; i++) {
    const sec = String(i % 60).padStart(2, "0")
    const min = String(Math.floor(i / 60)).padStart(2, "0")
    const ts = `2026-12-08T06:${min}:${sec}.000Z`
    if (i === 5 || i === 45 || i === 120) {
      baseEvents.push(makePromptEvent(i, ts))
    } else {
      baseEvents.push(makeToolEvent(i, ts))
    }
  }

  const initialPrompts = buildSessionTimeline(baseEvents.slice(-200), {
    sessionStatus: "running",
  }).items.filter((item) => item.kind === "user")

  assert.equal(initialPrompts.length, 2)
  assert.ok(!initialPrompts.some((item) => /^u-\d+$/.test(item.id)), "不得使用滑窗下标生成 Prompt ID")

  // 尾部持续涌入新事件并触发 200 条滑窗前移，模拟 3 秒静默轮询刷新
  const nextEvents = [
    ...baseEvents,
    makeToolEvent(210, "2026-12-08T06:04:01.000Z"),
    makeToolEvent(211, "2026-12-08T06:04:02.000Z"),
    {
      message: {
        type: "session-output",
        timestamp: "2026-12-08T06:04:03.000Z",
        payload: {
          eventType: "item/agentMessage/delta",
          jsonPayload: { itemId: "reply-1", delta: "正在补充新回复" },
        },
      },
    },
  ]

  const refreshedPrompts = buildSessionTimeline(nextEvents.slice(-200), {
    sessionStatus: "running",
  }).items.filter((item) => item.kind === "user")

  assert.deepEqual(
    refreshedPrompts.map((item) => item.id),
    initialPrompts.map((item) => item.id),
  )
})

test("Prompt 展开态在父级按会话稳定键保留，并在切换会话时清理；等价轮询跳过更新", () => {
  const sessionA = "sess-a"
  const sessionB = "sess-b"
  const promptId = "u-2026-12-08T06:02:00.000Z|560|abc123"

  let state = setPromptAuditExpandField({}, sessionA, promptId, "expanded", true)
  state = setPromptAuditExpandField(state, sessionA, promptId, "memoryExpanded", true)

  const keyA = buildPromptAuditKey(sessionA, promptId)
  assert.equal(state[keyA]?.expanded, true)
  assert.equal(state[keyA]?.memoryExpanded, true)

  // 同会话轮询/筛选保持原展开态不被覆盖
  assert.equal(retainPromptAuditSession(state, sessionA)[keyA]?.expanded, true)
  // 切换会话或关闭抽屉时仅保留目标会话或清空
  assert.deepEqual(retainPromptAuditSession(state, sessionB), {})
  assert.deepEqual(retainPromptAuditSession(state, ""), {})

  const poll1: RawSessionEventEntry[] = [
    {
      sequence: 12,
      message: { type: "session-user-input", timestamp: "2026-12-08T06:00:00.000Z", payload: { prompt: "hi" } },
    },
  ]
  const poll2Same: RawSessionEventEntry[] = [
    {
      sequence: 12,
      message: { type: "session-user-input", timestamp: "2026-12-08T06:00:00.000Z", payload: { prompt: "hi" } },
    },
  ]
  const poll3Changed: RawSessionEventEntry[] = [
    ...poll2Same,
    {
      sequence: 13,
      message: { type: "session-output", timestamp: "2026-12-08T06:00:01.000Z", payload: { chunk: "done" } },
    },
  ]
  assert.equal(areSessionEventStreamsEquivalent(poll1, poll2Same), true)
  assert.equal(areSessionEventStreamsEquivalent(poll1, poll3Changed), false)
})
