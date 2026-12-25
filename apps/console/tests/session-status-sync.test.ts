import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  extractConsoleSnapshotSessions,
  extractSessionStateFromReconciledEvents,
  isActiveConsoleSessionStatus,
} from "../src/lib/session-status-sync.ts"
import type { RawSessionEventEntry } from "../src/lib/sessions-api.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SESSIONS_VIEW_PATH = path.resolve(__dirname, "../src/views/sessions-view.tsx")

test("extractConsoleSnapshotSessions 兼容数组与 { items } 形态并过滤无效条目", () => {
  const fromArray = extractConsoleSnapshotSessions([
    { id: "s1", provider: "antigravity", status: "completed" },
    null,
    { id: "   ", provider: "codex", status: "running" },
  ])
  assert.equal(fromArray.length, 1)
  assert.equal(fromArray[0]?.id, "s1")
  assert.equal(fromArray[0]?.status, "completed")

  const fromItems = extractConsoleSnapshotSessions({
    items: [
      { id: "s2", provider: "codex", status: "running" },
      { id: "s3", provider: "antigravity", status: "failed" },
    ],
  })
  assert.deepEqual(
    fromItems.map((item) => `${item.id}:${item.status}`),
    ["s2:running", "s3:failed"]
  )

  assert.deepEqual(extractConsoleSnapshotSessions(undefined), [])
  assert.deepEqual(extractConsoleSnapshotSessions({}), [])
})

test("extractSessionStateFromReconciledEvents 从增量事件中收口 running -> completed 状态", () => {
  const events: RawSessionEventEntry[] = [
    {
      message: {
        type: "session-status",
        sessionId: "s-qdii",
        timestamp: "2026-12-25T03:22:00.865Z",
        payload: {
          sessionId: "s-qdii",
          status: "running",
          session: { id: "s-qdii", provider: "antigravity", status: "running" },
        },
      },
    },
    {
      message: {
        type: "session-output",
        sessionId: "s-qdii",
        timestamp: "2026-12-25T03:22:55.393Z",
        payload: {
          sessionId: "s-qdii",
          eventType: "turn/completed",
          jsonPayload: { turn: { status: "completed" } },
        },
      },
    },
    {
      message: {
        type: "session-status",
        sessionId: "s-qdii",
        timestamp: "2026-12-25T03:22:55.393Z",
        payload: {
          sessionId: "s-qdii",
          status: "completed",
          session: {
            id: "s-qdii",
            provider: "antigravity",
            status: "completed",
            lastUpdatedAt: "2026-12-25T03:22:55.393Z",
          },
        },
      },
    },
    {
      message: {
        type: "session-finished",
        sessionId: "s-qdii",
        timestamp: "2026-12-25T03:22:55.394Z",
        payload: {
          sessionId: "s-qdii",
          status: "completed",
        },
      },
    },
  ]

  const result = extractSessionStateFromReconciledEvents("s-qdii", events)
  assert.equal(result.needsMetaRefresh, true)
  assert.equal(result.sessionPatch?.status, "completed")
  assert.equal(result.sessionPatch?.lastUpdatedAt, "2026-12-25T03:22:55.394Z")
  assert.equal(isActiveConsoleSessionStatus(result.sessionPatch?.status), false)
})

test("extractSessionStateFromReconciledEvents 忽略其他会话事件并在 turn/completed 时触发元信息刷新", () => {
  const onlyOtherSession = extractSessionStateFromReconciledEvents("s-target", [
    {
      message: {
        type: "session-finished",
        sessionId: "s-other",
        timestamp: "2026-12-25T03:22:55.394Z",
        payload: { sessionId: "s-other", status: "completed" },
      },
    },
  ])
  assert.equal(onlyOtherSession.sessionPatch, null)
  assert.equal(onlyOtherSession.needsMetaRefresh, false)

  const turnCompletedOnly = extractSessionStateFromReconciledEvents("s-target", [
    {
      message: {
        type: "session-output",
        sessionId: "s-target",
        timestamp: "2026-12-25T03:22:55.393Z",
        payload: {
          sessionId: "s-target",
          eventType: "turn/completed",
        },
      },
    },
  ])
  assert.equal(turnCompletedOnly.sessionPatch, null)
  assert.equal(turnCompletedOnly.needsMetaRefresh, true)
})

test("sessions-view 已接入 console-snapshot、增量对账状态收敛与活跃态校准", () => {
  const src = readFileSync(SESSIONS_VIEW_PATH, "utf8")
  assert.match(src, /msg\.type === "console-snapshot"/)
  assert.match(src, /extractConsoleSnapshotSessions\(msg\.payload\.sessions\)/)
  assert.match(src, /extractSessionStateFromReconciledEvents\(id, incoming\)/)
  assert.match(src, /isActiveConsoleSessionStatus\(currentStatus\)/)
  assert.match(src, /tabSnapshotCacheRef\.current\.get\(tabId\)/)
})
