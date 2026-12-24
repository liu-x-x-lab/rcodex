import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  DEFAULT_TASKBOT_WEBHOOK_EVENTS,
  TASKBOT_WEBHOOK_EVENTS,
  TASKBOT_WEBHOOK_EVENT_META,
  buildHookCurlSample,
  buildHookEndpointUrl,
  buildWebhookUpdatePatch,
  canReplayTaskWebhook,
  normalizeTaskBotWebhookEvents,
} from "../src/lib/taskbot-webhook-helpers.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")
const GATEWAY_SRC_ROOT = path.resolve(__dirname, "../../../services/gateway/src")

test("Console Webhook 事件枚举与 Gateway taskbot-types.ts 严格一致", () => {
  const backendSource = fs.readFileSync(
    path.join(GATEWAY_SRC_ROOT, "taskbot-types.ts"),
    "utf8"
  )
  const match = backendSource.match(
    /export const TASKBOT_WEBHOOK_EVENTS = \[([\s\S]*?)\] as const/
  )
  assert.ok(match, "应能读取后端 TASKBOT_WEBHOOK_EVENTS")
  const backendEvents = Array.from(match[1].matchAll(/"([^"]+)"/g)).map((m) => m[1])
  assert.deepEqual([...TASKBOT_WEBHOOK_EVENTS], backendEvents)
  for (const evt of TASKBOT_WEBHOOK_EVENTS) {
    assert.ok(TASKBOT_WEBHOOK_EVENT_META[evt]?.label)
  }
  assert.deepEqual(normalizeTaskBotWebhookEvents(undefined), DEFAULT_TASKBOT_WEBHOOK_EVENTS)
  assert.deepEqual(
    normalizeTaskBotWebhookEvents(["task.completed", "unknown.event" as never, "task.completed"]),
    ["task.completed"]
  )
})

test("buildHookEndpointUrl 与 buildHookCurlSample 构造标准入站端点与示例", () => {
  assert.equal(
    buildHookEndpointUrl("pm-bot", "https://gw.example.com/"),
    "https://gw.example.com/hooks/taskbots/pm-bot"
  )
  const curl = buildHookCurlSample("pm-bot", "https://gw.example.com")
  assert.match(curl, /https:\/\/gw\.example\.com\/hooks\/taskbots\/pm-bot\/tasks/)
  assert.match(curl, /Authorization: Bearer <BOT_HOOK_TOKEN>/)
})

test("buildWebhookUpdatePatch 正确处理 URL 校验、留空保留原密钥、覆盖及清空语义", () => {
  // 1. 启用但无 URL 时拦截
  const missingUrl = buildWebhookUpdatePatch({
    enabled: true,
    url: "   ",
    events: DEFAULT_TASKBOT_WEBHOOK_EVENTS,
    secretDraft: "",
    clearExistingSecret: false,
  })
  assert.equal(missingUrl.ok, false)

  // 2. 非 http/https 协议拦截
  const badProto = buildWebhookUpdatePatch({
    enabled: true,
    url: "ftp://example.com/hook",
    events: DEFAULT_TASKBOT_WEBHOOK_EVENTS,
    secretDraft: "",
    clearExistingSecret: false,
  })
  assert.equal(badProto.ok, false)

  // 3. 已配置密钥时留空保存：不传 webhookSecret，保留原密钥
  const keepSecret = buildWebhookUpdatePatch({
    enabled: true,
    url: "https://fulcrum.example/hooks/rcodex",
    events: ["task.completed", "taskbot.test"],
    secretDraft: "   ",
    clearExistingSecret: false,
  })
  assert.equal(keepSecret.ok, true)
  if (keepSecret.ok) {
    assert.equal("webhookSecret" in keepSecret.patch, false)
    assert.deepEqual(keepSecret.patch.webhook, {
      enabled: true,
      url: "https://fulcrum.example/hooks/rcodex",
      events: ["task.completed", "taskbot.test"],
    })
  }

  // 4. 输入新密钥时携带新 webhookSecret
  const updateSecret = buildWebhookUpdatePatch({
    enabled: true,
    url: "https://fulcrum.example/hooks/rcodex",
    events: ["task.completed"],
    secretDraft: "  new-secret-123  ",
    clearExistingSecret: true,
  })
  assert.equal(updateSecret.ok, true)
  if (updateSecret.ok) {
    assert.equal(updateSecret.patch.webhookSecret, "new-secret-123")
  }

  // 5. 显式清空密钥时携带空串
  const clearSecret = buildWebhookUpdatePatch({
    enabled: false,
    url: "",
    events: [],
    secretDraft: "",
    clearExistingSecret: true,
  })
  assert.equal(clearSecret.ok, true)
  if (clearSecret.ok) {
    assert.equal(clearSecret.patch.webhookSecret, "")
    assert.deepEqual(clearSecret.patch.webhook, {
      enabled: false,
      url: "",
      events: [],
    })
  }
})

test("canReplayTaskWebhook 在任务具备 callbackUrl 或智能体配置出站 URL 时允许重放", () => {
  assert.equal(
    canReplayTaskWebhook({ webhook: { enabled: false, events: [] } }, { callbackUrl: "" }),
    false
  )
  assert.equal(
    canReplayTaskWebhook(
      { webhook: { enabled: false, events: [] } },
      { callbackUrl: "https://fulcrum.example/cb" }
    ),
    true
  )
  assert.equal(
    canReplayTaskWebhook(
      { webhook: { enabled: true, url: "https://fulcrum.example/cb", events: [] } },
      { trigger: "console" }
    ),
    true
  )
})

test("TaskBotWebhookPanel 接入 TaskBotsView 且切换 Bot 自动清除一次性 Token", () => {
  const panelSource = fs.readFileSync(
    path.join(SRC_ROOT, "components/taskbot-webhook-panel.tsx"),
    "utf8"
  )
  const viewSource = fs.readFileSync(path.join(SRC_ROOT, "views/taskbots-view.tsx"), "utf8")

  assert.match(viewSource, /<TaskBotWebhookPanel[\s\S]*bot=\{activeBot\}/)
  assert.match(panelSource, /if \(botChanged\)[\s\S]*setFreshHookToken\(""\)/)
  assert.match(panelSource, /rotateTaskBotHookToken/)
  assert.match(panelSource, /testTaskBotWebhook/)
  assert.match(panelSource, /replayTaskBotWebhook/)
  assert.match(panelSource, /data-testid="taskbot-fresh-hook-token"/)
})
