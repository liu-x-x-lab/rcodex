import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  isTaskBotInterruptible,
  isTaskBotQueueFullError,
  normalizeTaskBotChatRuntime,
  resolveTaskBotDeliveryReceipt,
  resolveTaskBotInterruptNotice,
  resolveTaskBotSendRuntime,
} from "../src/lib/taskbot-chat-control.ts"
import { gatewayApi } from "../src/lib/gateway-api.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

test("resolveTaskBotDeliveryReceipt 精确映射插话、运行中排队与审批中排队回执", () => {
  assert.deepEqual(
    resolveTaskBotDeliveryReceipt({ deliveryMode: "steered" }),
    {
      mode: "steered",
      text: "已实时引导",
      tone: "info",
      queuedCount: undefined,
    }
  )

  assert.deepEqual(
    resolveTaskBotDeliveryReceipt({ steered: true, thread: { id: "t1", status: "running" } }),
    {
      mode: "steered",
      text: "已实时引导",
      tone: "info",
      queuedCount: undefined,
    }
  )

  assert.deepEqual(
    resolveTaskBotDeliveryReceipt({
      deliveryMode: "queued",
      queuedCount: 2,
    }),
    {
      mode: "queued",
      text: "已排队，当前任务完成后继续",
      tone: "warning",
      queuedCount: 2,
    }
  )

  assert.deepEqual(
    resolveTaskBotDeliveryReceipt({
      deliveredMode: "queued",
      steered: false,
      queuedCount: 1,
    }),
    {
      mode: "queued",
      text: "已排队，当前任务完成后继续",
      tone: "warning",
      queuedCount: 1,
    }
  )

  assert.deepEqual(
    resolveTaskBotDeliveryReceipt(
      {
        deliveryMode: "queued_approval",
        pendingQueueCount: 1,
      },
      { threadStatus: "waiting_approval", hasPendingApproval: true }
    ),
    {
      mode: "queued_waiting_approval",
      text: "已排队，处理当前审批后继续",
      tone: "warning",
      queuedCount: 1,
    }
  )

  assert.deepEqual(
    resolveTaskBotDeliveryReceipt(
      { deliveryMode: "queued", reason: "waiting_approval" },
      { threadStatus: "running" }
    ),
    {
      mode: "queued_waiting_approval",
      text: "已排队，处理当前审批后继续",
      tone: "warning",
      queuedCount: undefined,
    }
  )

  assert.equal(resolveTaskBotDeliveryReceipt({ deliveryMode: "started" }), null)
})

test("isTaskBotQueueFullError 准确识别队列满冲突且不误伤普通错误", () => {
  assert.equal(
    isTaskBotQueueFullError({
      status: 409,
      code: "taskbot_chat_queue_full",
      message: "Queue is full",
    }),
    true
  )
  assert.equal(isTaskBotQueueFullError(new Error("HTTP 429: 排队已满，请稍后再试")), true)
  assert.equal(isTaskBotQueueFullError(new Error("Request timed out")), false)
})

test("isTaskBotInterruptible 覆盖对话、等待审批、自主任务、心跳与定时执行", () => {
  assert.equal(isTaskBotInterruptible(null, false), false)
  assert.equal(isTaskBotInterruptible(null, true), true)
  assert.equal(
    isTaskBotInterruptible({
      ok: true,
      thread: { id: "p", status: "running", messages: [] },
    }),
    true
  )
  assert.equal(
    isTaskBotInterruptible({
      ok: true,
      thread: { id: "p", status: "waiting_approval", messages: [] },
    }),
    true
  )
  assert.equal(
    isTaskBotInterruptible({
      ok: true,
      thread: { id: "p", status: "idle", messages: [] },
      activeTasks: [
        {
          id: "task-1",
          title: "巡检",
          goal: "check",
          status: "running",
        },
      ],
    }),
    true
  )
  assert.equal(
    isTaskBotInterruptible({
      ok: true,
      thread: { id: "p", status: "idle", messages: [] },
      heartbeatState: { enabled: true, running: true },
    }),
    true
  )
  assert.equal(
    isTaskBotInterruptible({
      ok: true,
      thread: { id: "p", status: "idle", messages: [] },
      scheduleSummary: { totalCount: 1, activeCount: 1, pausedCount: 0, runningCount: 1 },
    }),
    true
  )
  assert.equal(
    isTaskBotInterruptible({
      ok: true,
      thread: { id: "p", status: "idle", messages: [] },
    }),
    false
  )
})

test("resolveTaskBotInterruptNotice 区分纯对话回复与任务/定时运行收口提示", () => {
  assert.equal(resolveTaskBotInterruptNotice({ ok: true, stoppedChat: true }, false), "已停止本次回复")
  assert.equal(
    resolveTaskBotInterruptNotice(
      { ok: true, stoppedHeartbeat: true, schedulePreserved: true },
      false
    ),
    "已停止本次运行（定时规则保持启用）"
  )
  assert.equal(
    resolveTaskBotInterruptNotice({ ok: true }, true),
    "已停止本次运行（定时规则保持启用）"
  )
})

test("Console taskbots-view 已接入停止按钮、插话/排队回执与队列满保留草稿逻辑", () => {
  const gatewayApiSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/lib/gateway-api.ts"), "utf8")
  const viewSrc = fs.readFileSync(path.join(CONSOLE_ROOT, "src/views/taskbots-view.tsx"), "utf8")

  assert.match(gatewayApiSrc, /interruptTaskBotChat:\s*\(botId:\s*string\)/)
  assert.match(gatewayApiSrc, /\/taskbots\/\$\{encodeURIComponent\(botId\)\}\/chat\/interrupt/)
  assert.match(viewSrc, /gatewayApi\.interruptTaskBotChat\(activeBot\.id\)/)
  assert.match(viewSrc, /isTaskBotInterruptible\(chatData, runningHeartbeatQuick\)/)
  assert.match(viewSrc, /isTaskBotQueueFullError\(err\)/)
  assert.match(viewSrc, /setDraft\(text\)/)
  assert.match(viewSrc, /role="status"/)
  assert.match(viewSrc, /aria-label=\{t\("停止当前执行"\)\}/)
  assert.match(viewSrc, /effectiveModelRef/)
  assert.match(viewSrc, /resolveTaskBotSendRuntime\(syncedSelection,\s*activeBot\)/)
  assert.match(viewSrc, /gatewayApi\.sendTaskBotChat\(activeBot\.id,\s*text,\s*sendRuntime,\s*uploaded\)/)
})

test("resolveTaskBotSendRuntime 优先读取刚切换的生效模型并安全归一化空字段", () => {
  // 刚完成快捷切模但 activeBot 列表对象尚未刷新时，必须优先采用最新 selection
  assert.deepEqual(
    resolveTaskBotSendRuntime(
      {
        provider: "codex",
        providerConfigId: "cfg-new",
        model: "gpt-6.1-sol",
        reasoningEffort: "high",
      },
      {
        provider: "codex",
        providerConfigId: "cfg-old",
        model: "gpt-5.4",
        reasoningEffort: "medium",
      }
    ),
    {
      provider: "codex",
      providerConfigId: "cfg-new",
      model: "gpt-6.1-sol",
      reasoningEffort: "high",
    }
  )

  // 从自定义模型切回“默认模型/默认配置”时，显式输出 null 清除旧线程覆写，不得回落到旧 bot 模型
  assert.deepEqual(
    resolveTaskBotSendRuntime(
      {
        provider: "claude",
        providerConfigId: undefined,
        model: "",
        reasoningEffort: "",
      },
      {
        provider: "codex",
        providerConfigId: "cfg-old",
        model: "gpt-5.4",
        reasoningEffort: "high",
      }
    ),
    {
      provider: "claude",
      providerConfigId: null,
      model: null,
      reasoningEffort: null,
    }
  )

  // 无同步 selection 时回退到当前 bot 配置
  assert.deepEqual(
    resolveTaskBotSendRuntime(null, {
      provider: "codex",
      providerConfigId: "cfg-1",
      model: "gpt-5.4",
      reasoningEffort: "low",
    }),
    {
      provider: "codex",
      providerConfigId: "cfg-1",
      model: "gpt-5.4",
      reasoningEffort: "low",
    }
  )
})

test("normalizeTaskBotChatRuntime 与 sendTaskBotChat 请求体显式透传最新模型字段", async () => {
  assert.deepEqual(
    normalizeTaskBotChatRuntime({
      provider: " codex ",
      providerConfigId: "",
      model: " gpt-6.1-sol ",
      reasoningEffort: "  ",
    }),
    {
      provider: "codex",
      providerConfigId: null,
      model: "gpt-6.1-sol",
      reasoningEffort: null,
    }
  )

  const originalFetch = globalThis.fetch
  const captured: Array<{ url: string; body: Record<string, unknown> }> = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    captured.push({
      url: String(input),
      body: JSON.parse(String(init?.body || "{}")) as Record<string, unknown>,
    })
    return new Response(JSON.stringify({ ok: true, deliveryMode: "started" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  }) as typeof fetch

  try {
    await gatewayApi.sendTaskBotChat("bot-1", "你好", {
      provider: "codex",
      providerConfigId: null,
      model: "gpt-6.1-sol",
      reasoningEffort: "high",
    })
    assert.equal(captured.length, 1)
    assert.match(captured[0]!.url, /\/taskbots\/bot-1\/chat\/messages$/)
    assert.deepEqual(captured[0]!.body, {
      content: "你好",
      provider: "codex",
      providerConfigId: null,
      model: "gpt-6.1-sol",
      reasoningEffort: "high",
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})
