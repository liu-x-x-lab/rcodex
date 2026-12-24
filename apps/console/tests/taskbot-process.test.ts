import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  TaskBotProcessBook,
  hasProcessRowIntrinsicOverflow,
  publicRows,
  splitProcessStepTitle,
  type ProcessPage,
} from "../src/lib/taskbot-process.ts"
import {
  sameTaskBotChatMeta,
  mergeTaskBotTailMessages,
} from "../src/lib/taskbot-chat-window.ts"

test("超过两页的说明和步骤按首次位置保序，断线重放不重复，正式终答仅保留一次", async () => {
  const long = "保留完整说明\n".repeat(2000)
  const events: ProcessPage["events"] = [
    {
      seq: 1,
      itemId: "a",
      kind: "text",
      op: "append",
      text: long,
      phase: "commentary",
    },
    ...Array.from({ length: 210 }, (_, i) => ({
      seq: i + 2,
      kind: "tool" as const,
      itemId: String(i),
      title: "步骤" + i,
      status: "running",
    })),
    {
      seq: 212,
      itemId: "a",
      kind: "text",
      op: "append",
      text: "末尾",
      phase: "commentary",
    },
    { seq: 213, itemId: "0", kind: "tool", title: "步骤0", status: "failed" },
    {
      seq: 214,
      itemId: "b",
      kind: "text",
      op: "append",
      text: "草稿",
      phase: "unknown",
    },
    {
      seq: 215,
      itemId: "b",
      kind: "text",
      op: "replace",
      text: "终答",
      phase: "final_answer",
    },
  ]
  const reads: number[] = []
  const book = new TaskBotProcessBook(async (turnId, after) => {
    reads.push(after)
    if (reads.length === 2) throw Error()
    const nextCursor = Math.min(after + 100, events.length)
    return {
      turnId,
      events: events.slice(Math.max(0, after - 1), nextCursor),
      nextCursor,
      hasMore: nextCursor < events.length,
    }
  })
  const turn = book.turn("a")
  await turn.refresh()
  assert.equal(turn.getSnapshot().failed, true)
  assert.equal(turn.getSnapshot().rows.length, 100)
  await turn.refresh()
  const { rows } = turn.getSnapshot()
  assert.deepEqual(reads, [0, 100, 100, 200])
  assert.equal(rows.length, 212)
  assert.equal(rows[0].kind === "text" && rows[0].text, long + "末尾")
  assert.equal(rows[1].kind === "tool" && rows[1].status, "failed")
  assert.equal(rows.at(-1)?.itemId, "b")
  assert.equal(publicRows(rows, "终答").length, 211)
  assert.equal(publicRows(rows, "其他").length, 212)
})

test("跨轮重置丢弃迟到结果，游标停滞不死循环，同长度快照对齐新轮次", async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const book = new TaskBotProcessBook(async (turnId, after) => {
    await gate
    return { turnId, nextCursor: after, events: [], hasMore: true }
  })
  const first = book.turn("one")
  const pending = first.refresh()
  book.reset()
  release()
  await pending
  assert.equal(first.getSnapshot().failed, false)
  const next = book.turn("two")
  await next.refresh()
  assert.equal(next.getSnapshot().failed, true)
  assert.equal(
    sameTaskBotChatMeta(
      { ok: true, liveActivity: { processTurnId: "a" } },
      { ok: true, liveActivity: { processTurnId: "b" } }
    ),
    false
  )
  const m = { id: "1", role: "assistant" as const, content: "终答" }
  assert.equal(
    mergeTaskBotTailMessages([m], [{ ...m, processTurnId: "a" }])[0]
      .processTurnId,
    "a"
  )
})

test("相同的公开说明与早先回复保留，历史并发读取最多三个，迟到终答续读", async () => {
  const text = {
    itemId: "a",
    kind: "text" as const,
    text: "相同",
    phase: "commentary" as const,
  }
  assert.deepEqual(publicRows([text], "相同"), [text])
  const final = { ...text, phase: "final_answer" as const }
  assert.deepEqual(publicRows([final, { ...final, itemId: "b" }], "相同"), [
    final,
  ])
  let active = 0,
    peak = 0
  const cursors: number[] = []
  const book = new TaskBotProcessBook(async (turnId, after) => {
    if (turnId === "0") cursors.push(after)
    peak = Math.max(peak, ++active)
    await new Promise((resolve) => setTimeout(resolve, 2))
    active--
    return {
      turnId,
      events: [{ ...text, itemId: String(after), seq: after + 1 }],
      hasMore: false,
      nextCursor: after + 1,
    }
  })
  const loads = Array.from({ length: 10 }, (_, i) =>
    book.turn(String(i)).refresh()
  )
  void book.turn("0").refresh()
  await Promise.all(loads)
  assert.equal(peak, 3)
  assert.deepEqual(cursors, [0, 1])
})

test("合并同一 itemId 后续事件时保留首次 at 时间，并兼容旧数据无 at 字段", async () => {
  const events: ProcessPage["events"] = [
    {
      seq: 1,
      itemId: "txt-1",
      kind: "text",
      op: "append",
      text: "第一段",
      phase: "commentary",
      at: "2026-12-15T04:00:01.000Z",
    },
    {
      seq: 2,
      itemId: "txt-1",
      kind: "text",
      op: "append",
      text: "第二段",
      phase: "commentary",
      at: "2026-12-15T04:00:09.000Z",
    },
    {
      seq: 3,
      itemId: "cmd-1",
      kind: "command",
      title: "run_command git status",
      status: "running",
      at: "2026-12-15T04:00:02.000Z",
    },
    {
      seq: 4,
      itemId: "cmd-1",
      kind: "command",
      title: "run_command git status",
      status: "completed",
      at: "2026-12-15T04:00:15.000Z",
    },
    {
      seq: 5,
      itemId: "legacy-1",
      kind: "tool",
      title: "read_file README.md",
      status: "completed",
    },
  ]
  const book = new TaskBotProcessBook(async (turnId) => ({
    turnId,
    events,
    nextCursor: events.length,
    hasMore: false,
  }))
  const turn = book.turn("t-at")
  await turn.refresh()
  const { rows } = turn.getSnapshot()
  assert.equal(rows[0].at, "2026-12-15T04:00:01.000Z")
  assert.equal(rows[0].kind === "text" && rows[0].text, "第一段第二段")
  assert.equal(rows[1].at, "2026-12-15T04:00:02.000Z")
  assert.equal(rows[1].kind === "command" && rows[1].status, "completed")
  assert.equal(rows[2].at, undefined)
})

test("splitProcessStepTitle 保留真实工具名与首行摘要，hasProcessRowIntrinsicOverflow 准确判定固有折叠条件", () => {
  assert.deepEqual(splitProcessStepTitle("read_file apps/console/src/lib/taskbot-process.ts"), {
    toolName: "read_file",
    summary: "apps/console/src/lib/taskbot-process.ts",
    firstLine: "read_file apps/console/src/lib/taskbot-process.ts",
  })
  assert.deepEqual(splitProcessStepTitle("default_api:edit_file src/app.ts\nsecond line"), {
    toolName: "default_api:edit_file",
    summary: "src/app.ts",
    firstLine: "default_api:edit_file src/app.ts",
  })
  assert.deepEqual(splitProcessStepTitle("README.md"), {
    toolName: "",
    summary: "README.md",
    firstLine: "README.md",
  })
  assert.deepEqual(splitProcessStepTitle("Search"), {
    toolName: "Search",
    summary: "",
    firstLine: "Search",
  })

  assert.equal(
    hasProcessRowIntrinsicOverflow({
      itemId: "1",
      kind: "tool",
      title: "read_file README.md",
      status: "completed",
    }),
    false
  )
  assert.equal(
    hasProcessRowIntrinsicOverflow({
      itemId: "2",
      kind: "command",
      title: "run_command echo 1\necho 2",
      status: "completed",
    }),
    true
  )
  assert.equal(
    hasProcessRowIntrinsicOverflow({
      itemId: "3",
      kind: "tool",
      title: "read_file README.md",
      status: "completed",
      detail: "extra",
    }),
    true
  )
  assert.equal(
    hasProcessRowIntrinsicOverflow({
      itemId: "4",
      kind: "text",
      phase: "commentary",
      text: "单行说明",
    }),
    false
  )
  assert.equal(
    hasProcessRowIntrinsicOverflow({
      itemId: "5",
      kind: "text",
      phase: "commentary",
      text: "第一行\n第二行",
    }),
    true
  )
})

test("TaskBotProcessBook 按 turnId 有界记忆折叠展开态，reset 时清理防泄漏", () => {
  const book = new TaskBotProcessBook(async (turnId) => ({
    turnId,
    events: [],
    nextCursor: 0,
    hasMore: false,
  }))
  assert.equal(book.isTurnOpen("turn-1"), false)
  book.setTurnOpen("turn-1", true)
  assert.equal(book.isTurnOpen("turn-1"), true)

  for (let i = 0; i < 210; i += 1) {
    book.setTurnOpen(`turn-extra-${i}`, true)
  }
  assert.equal(book.isTurnOpen("turn-1"), false)
  assert.equal(book.isTurnOpen("turn-extra-209"), true)

  book.reset()
  assert.equal(book.isTurnOpen("turn-extra-209"), false)
})

test("TaskBotProcessView 对齐 SessionTraceBlock 外层折叠胶囊且仅在运行态轮询计时", () => {
  const src = fs.readFileSync(
    path.resolve(import.meta.dirname, "../src/components/taskbot-process.tsx"),
    "utf8"
  )
  assert.match(src, /rounded-full bg-muted\/35 px-3 py-1\.5 text-xs transition-colors hover:bg-muted\/55/)
  assert.match(src, /book\.isTurnOpen\(turnId\)/)
  assert.match(src, /book\.setTurnOpen\(turnId, nextOpen\)/)
  assert.match(src, /formatTraceElapsed\(startedAt, endedAt, hasRunning, nowMs\)/)
  assert.match(src, /if \(!hasRunning\) return/)
})

test("TaskBotProcess 执行步骤行共享单例 ResizeObserver 并经单帧 rAF 批处理测量", () => {
  const src = fs.readFileSync(
    path.resolve(import.meta.dirname, "../src/components/taskbot-process.tsx"),
    "utf8"
  )
  assert.match(src, /const processRowResizeCallbacks = new WeakMap<Element, \(\) => void>\(\)/)
  assert.match(src, /let sharedProcessRowObserver: ResizeObserver \| null = null/)
  assert.match(src, /window\.requestAnimationFrame\(flushProcessRowMeasurements\)/)
  assert.match(src, /typeof ResizeObserver !== "function"/)
  assert.match(src, /observeProcessRowElement\(summaryRef\.current, measure\)/)
})
