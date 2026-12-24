import assert from "node:assert/strict"
import test from "node:test"
import {
  BotGroupFeedCache,
  resolveBotGroupReturnSyncMode,
  trimMessagesForCache,
} from "../src/lib/botgroup-feed-cache.ts"
import type { BotGroupMessage } from "../src/lib/gateway-api.ts"

function makeMsg(seq: number): BotGroupMessage {
  return {
    id: `m-${seq}`,
    seq,
    groupId: "g-1",
    senderType: "bot",
    senderId: "b-1",
    senderName: "Dev",
    content: `msg-${seq}`,
    createdAt: "2026-12-09T10:00:00.000Z",
  }
}

test("BotGroupFeedCache 按 LRU 淘汰超限群且刷新命中群访问序", () => {
  const cache = new BotGroupFeedCache(3, 5)
  cache.set("g1", {
    groupId: "g1",
    messages: [makeMsg(1)],
    liveActivities: [],
    latestSeq: 1,
    initialMaxSeq: 1,
    hasMoreMessages: false,
    loadedOlderMessages: false,
    updatedAtMs: 100,
  })
  cache.set("g2", {
    groupId: "g2",
    messages: [makeMsg(2)],
    liveActivities: [],
    latestSeq: 2,
    initialMaxSeq: 2,
    hasMoreMessages: false,
    loadedOlderMessages: false,
    updatedAtMs: 200,
  })
  cache.set("g3", {
    groupId: "g3",
    messages: [makeMsg(3)],
    liveActivities: [],
    latestSeq: 3,
    initialMaxSeq: 3,
    hasMoreMessages: false,
    loadedOlderMessages: false,
    updatedAtMs: 300,
  })

  // 访问 g1 使其成为最新，随后写入 g4 应淘汰 g2
  assert.equal(cache.get("g1")?.latestSeq, 1)
  cache.set("g4", {
    groupId: "g4",
    messages: [makeMsg(4)],
    liveActivities: [],
    latestSeq: 4,
    initialMaxSeq: 4,
    hasMoreMessages: false,
    loadedOlderMessages: false,
    updatedAtMs: 400,
  })

  assert.equal(cache.size, 3)
  assert.equal(cache.peek("g2"), undefined)
  assert.deepEqual(cache.keys(), ["g3", "g1", "g4"])
})

test("BotGroupFeedCache 截断超长历史消息并自动保留 hasMoreMessages", () => {
  const msgs = Array.from({ length: 8 }, (_, idx) => makeMsg(idx + 1))
  const trimmed = trimMessagesForCache(msgs, 5)
  assert.equal(trimmed.truncatedHead, true)
  assert.deepEqual(
    trimmed.messages.map((m) => m.seq),
    [4, 5, 6, 7, 8]
  )

  const cache = new BotGroupFeedCache(5, 5)
  cache.set("g1", {
    groupId: "g1",
    messages: msgs,
    liveActivities: [],
    latestSeq: 8,
    initialMaxSeq: 8,
    hasMoreMessages: false,
    loadedOlderMessages: false,
    updatedAtMs: 100,
  })
  const stored = cache.get("g1")!
  assert.equal(stored.messages.length, 5)
  assert.equal(stored.hasMoreMessages, true)
})

test("BotGroupFeedCache dirty 标记与切回增量决策", () => {
  const cache = new BotGroupFeedCache(4, 20)
  cache.set("g1", {
    groupId: "g1",
    messages: [makeMsg(10)],
    liveActivities: [],
    latestSeq: 10,
    initialMaxSeq: 10,
    hasMoreMessages: false,
    loadedOlderMessages: false,
    updatedAtMs: 100,
  })
  cache.set("g2", {
    groupId: "g2",
    messages: [makeMsg(5)],
    liveActivities: [],
    latestSeq: 5,
    initialMaxSeq: 5,
    hasMoreMessages: false,
    loadedOlderMessages: false,
    updatedAtMs: 100,
  })

  assert.equal(
    resolveBotGroupReturnSyncMode({
      cached: cache.peek("g1"),
      isDirty: cache.isDirty("g1"),
      summaryLatestSeq: 10,
    }),
    "cache-hit"
  )

  cache.markDirty("g1")
  assert.equal(cache.isDirty("g1"), true)
  assert.equal(cache.isDirty("g2"), false)
  assert.equal(
    resolveBotGroupReturnSyncMode({
      cached: cache.peek("g1"),
      isDirty: cache.isDirty("g1"),
      summaryLatestSeq: 10,
    }),
    "incremental"
  )
  assert.equal(cache.consumeDirty("g1"), true)
  assert.equal(cache.consumeDirty("g1"), false)

  // 即使未标 dirty，summaryLatestSeq 超前也走 incremental
  assert.equal(
    resolveBotGroupReturnSyncMode({
      cached: cache.peek("g2"),
      isDirty: false,
      summaryLatestSeq: 8,
    }),
    "incremental"
  )

  // 无缓存走 full
  assert.equal(
    resolveBotGroupReturnSyncMode({
      cached: undefined,
      isDirty: false,
    }),
    "full"
  )
})

test("BotGroupFeedCache 跨群 groupId 原子门禁拒绝错群写入并隔离脏缓存", () => {
  const cache = new BotGroupFeedCache(4, 20)
  cache.set("g1", {
    groupId: "g2",
    messages: [makeMsg(99)],
    liveActivities: [],
    latestSeq: 99,
    initialMaxSeq: 99,
    hasMoreMessages: false,
    loadedOlderMessages: false,
    updatedAtMs: 100,
  })
  assert.equal(cache.peek("g1"), undefined)
  assert.equal(cache.get("g1"), undefined)
  assert.equal(cache.size, 0)
})
