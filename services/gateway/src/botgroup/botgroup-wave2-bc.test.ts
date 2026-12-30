import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { handleBotGroupRoute } from "./botgroup-route.js";
import { BotGroupService } from "./botgroup-service.js";
import { BotGroupStore } from "./botgroup-store.js";
import { BotGroupTaskLedger } from "./botgroup-task-ledger.js";
import type { BotGroupDispatchedFromMeta } from "./botgroup-types.js";
import type { TaskBotSessionManager } from "../taskbot-service.js";
import { TaskBotStore } from "../taskbot-store.js";

function createTestSessionManager(): TaskBotSessionManager {
  let seq = 0;
  return {
    async startSession(input) {
      seq += 1;
      const now = new Date().toISOString();
      return {
        id: `s-${seq}`,
        sessionType: "development",
        title: input.title || "test",
        provider: input.provider || "codex",
        status: "completed",
        createdAt: now,
        updatedAt: now,
        events: [],
        approvals: [],
      };
    },
    getSessionById: () => undefined,
    async waitForSessionTerminal(sessionId) {
      const now = new Date().toISOString();
      return {
        id: sessionId,
        sessionType: "development",
        title: "test",
        provider: "codex",
        status: "completed",
        createdAt: now,
        updatedAt: now,
        events: [],
        approvals: [],
      };
    },
    listRecentSessionEvents: () => [
      {
        seq: 1,
        message: {
          type: "session-output",
          sessionId: "s-1",
          payload: {
            eventType: "item/completed",
            jsonPayload: {
              item: { type: "agentMessage", phase: "final_answer", text: "跨群任务已完成验收。" },
            },
          },
        },
      } as never,
    ],
    interruptSession: async () => undefined,
    resolveApproval: async () => undefined,
    onSessionEvent: () => () => undefined,
  };
}

function makeReq(method: string, pathname: string, body?: unknown, query?: Record<string, string>) {
  return {
    method,
    pathname,
    searchParams: new URLSearchParams(query ?? {}),
    authorized: true,
    readBody: async () => body ?? {},
  };
}

async function setupEnv() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-wave2-bc-"));
  const taskBotStore = new TaskBotStore(dataDir);
  await taskBotStore.ensureRoot();
  await taskBotStore.createBot({ id: "lead-a", name: "产品经理", provider: "codex" });
  await taskBotStore.createBot({ id: "dev-b", name: "后端开发", provider: "codex" });

  const store = new BotGroupStore(dataDir);
  await store.ensureRoot();
  const service = new BotGroupService({
    store,
    taskBotStore,
    sessions: createTestSessionManager(),
  });
  const srcGroup = await service.createGroup({
    name: "设计源群",
    members: [{ botId: "lead-a", role: "lead", handle: "pm" }],
    orchestration: { autonomousEnabled: false },
  });
  const dstGroup = await service.createGroup({
    name: "研发目标群",
    members: [{ botId: "dev-b", role: "lead", handle: "backend" }],
    orchestration: { autonomousEnabled: false },
  });
  return { dataDir, store, service, srcGroup, dstGroup };
}

test("C1: 跨群转单防自转、sourceSeq校验、交付物提取、60s幂等与防循环单向回传", async () => {
  const { dataDir, store, service, srcGroup, dstGroup } = await setupEnv();
  try {
    // 1. 严禁自转（400）
    const selfResp = await handleBotGroupRoute(
      makeReq("POST", `/botgroups/${srcGroup.id}/transfer`, {
        targetGroupId: srcGroup.id,
        content: "不能转给自己",
      }),
      service,
    );
    assert.equal(selfResp?.status, 400);
    assert.equal((selfResp?.body as { error: string }).error, "botgroup_transfer_same_group");

    // 2. 无效 sourceSeq 返回 404
    const missingSeq = await handleBotGroupRoute(
      makeReq("POST", `/api/botgroups/${srcGroup.id}/transfer`, {
        targetGroupId: dstGroup.id,
        sourceSeq: 9999,
        content: "引用不存在的源消息",
      }),
      service,
    );
    assert.equal(missingSeq?.status, 404);
    assert.equal((missingSeq?.body as { error: string }).error, "botgroup_source_message_not_found");

    // 3. 写入带交付物路径的源消息
    const srcMsg = await service.appendAndBroadcastMessage(srcGroup.id, {
      senderType: "bot",
      senderBotId: "lead-a",
      senderName: "产品经理",
      kind: "chat",
      content: "PRD 定稿：workspace/prd-wave2.md，补充 [契约](file:///tmp/arch.md)",
    });

    // 4. 成功转单（支持 botId mention + clientTransferId 幂等）
    const first = await handleBotGroupRoute(
      makeReq("POST", `/botgroups/${srcGroup.id}/transfer`, {
        targetGroupId: dstGroup.id,
        sourceSeq: srcMsg.seq,
        content: "请按定稿落地后端接口",
        mentions: ["dev-b"],
        autoCallback: true,
        includeArtifacts: true,
        clientTransferId: "tx-idemp-001",
      }),
      service,
    );
    assert.equal(first?.status, 201);
    const firstBody = first?.body as {
      ok: true;
      dispatchId: string;
      targetGroupId: string;
      targetMessageSeq: number;
      routedBotIds: string[];
      autoCallback: boolean;
    };
    assert.equal(firstBody.ok, true);
    assert.equal(firstBody.targetGroupId, dstGroup.id);
    assert.equal(firstBody.autoCallback, true);
    assert.deepEqual(firstBody.routedBotIds, ["dev-b"]);

    // 验证目标群根消息携带完整跨群溯源元信息
    const dstTimeline = await store.queryMessages(dstGroup.id, { aroundSeq: firstBody.targetMessageSeq, limit: 1 });
    const rootMsg = dstTimeline.messages.find((m) => m.seq === firstBody.targetMessageSeq)!;
    const dispatchedFrom = rootMsg.meta?.dispatchedFrom as BotGroupDispatchedFromMeta;
    assert.equal(dispatchedFrom.sourceKind, "botgroup");
    assert.equal(dispatchedFrom.sourceGroupId, srcGroup.id);
    assert.equal(dispatchedFrom.sourceGroupName, "设计源群");
    assert.equal(dispatchedFrom.sourceMessageSeq, srcMsg.seq);
    assert.equal(dispatchedFrom.wakeSourceBot, false);
    assert.equal(dispatchedFrom.callbackDepth, 0);
    assert.ok(dispatchedFrom.artifactPaths?.includes("workspace/prd-wave2.md"));
    assert.ok(dispatchedFrom.artifactPaths?.includes("/tmp/arch.md"));

    // 5. 60s 幂等重试返回 200 idempotent: true 且不重复写入消息
    const retry = await handleBotGroupRoute(
      makeReq("POST", `/botgroups/${srcGroup.id}/transfer`, {
        targetGroupId: dstGroup.id,
        sourceSeq: srcMsg.seq,
        content: "请按定稿落地后端接口",
        clientTransferId: "tx-idemp-001",
      }),
      service,
    );
    assert.equal(retry?.status, 200);
    assert.equal((retry?.body as { idempotent?: boolean; dispatchId: string }).idempotent, true);
    assert.equal((retry?.body as { dispatchId: string }).dispatchId, firstBody.dispatchId);

    // 6. 模拟目标群任务终态回传 -> 源群仅收到 system stage_event（callbackDepth=1），0 bot 唤醒
    const taskId = `${dstGroup.id}:${firstBody.targetMessageSeq}` as const;
    const resultMsg = await service.appendAndBroadcastMessage(dstGroup.id, {
      senderType: "bot",
      senderBotId: "dev-b",
      senderName: "后端开发",
      kind: "chat",
      content: "已完成所有接口与单测。",
      meta: { taskId },
    });
    const ledger = new BotGroupTaskLedger(store.groupDir(dstGroup.id), dstGroup.id);
    if (await ledger.exists()) {
      await ledger.write((f) => {
        const task = f.tasks[taskId];
        if (!task) return;
        task.status = "completed";
        task.finalResultSeq = resultMsg.seq;
        if (!task.resultMessageSeqs.includes(resultMsg.seq)) task.resultMessageSeqs.push(resultMsg.seq);
        if (task.intents[0]) {
          task.intents[0].status = "completed";
          task.intents[0].resultMessageSeq = resultMsg.seq;
        }
        task.pendingAskSeqs = [];
        for (const w of Object.values(task.waves)) w.synthesisState = "settled";
        if (task.callback) {
          task.callback.status = "pending_delivery";
          task.callback.finalMessageSeq = resultMsg.seq;
          task.callback.finalStatus = "completed";
          delete task.callback.resolvedThreadId;
          delete task.callback.receiverEpoch;
        }
        task.revision += 1;
      });
      const receipt = await service.taskCallbacks.notifyTask(dstGroup.id, taskId);
      assert.ok(receipt, "应成功投递跨群终态摘要回传");
      assert.equal(receipt.callback.wokeSourceBot, false);
      assert.equal(receipt.callback.deliveredMode, "silent");

      const srcPage = await store.queryMessages(srcGroup.id, { limit: 10 });
      const cbMsg = srcPage.messages.find((m) => m.meta?.crossGroupCallback?.dispatchId === firstBody.dispatchId);
      assert.ok(cbMsg, "源群应收到 system 回传消息");
      assert.equal(cbMsg.senderType, "system");
      assert.equal(cbMsg.kind, "stage_event");
      assert.equal(cbMsg.meta?.crossGroupCallback?.callbackDepth, 1);
      assert.equal(srcPage.messages.filter((m) => m.senderType === "bot").length, 1, "严禁唤醒源群 Bot");

      // 7. 从该回传消息再次跨群转单时，必须强制关闭 autoCallback 防止链式死循环
      const chained = await handleBotGroupRoute(
        makeReq("POST", `/botgroups/${srcGroup.id}/transfer`, {
          targetGroupId: dstGroup.id,
          sourceSeq: cbMsg.seq,
          content: "继续跟进回传结果",
          autoCallback: true,
        }),
        service,
      );
      assert.equal(chained?.status, 201);
      assert.equal((chained?.body as { autoCallback: boolean }).autoCallback, false, "callbackDepth>=1 必须强关 autoCallback");

      // 8. 即使强行把 depth=1 写进台账，notifyTask 也必须硬拦截（防循环保底）
      const chainedBody = chained?.body as { targetMessageSeq: number; dispatchId: string };
      const chainedTaskId = `${dstGroup.id}:${chainedBody.targetMessageSeq}` as const;
      const chainedResult = await service.appendAndBroadcastMessage(dstGroup.id, {
        senderType: "bot",
        senderBotId: "dev-b",
        senderName: "后端开发",
        kind: "chat",
        content: "模拟链式终态",
        meta: { taskId: chainedTaskId },
      });
      await ledger.write((f) => {
        const task = f.tasks[chainedTaskId];
        if (!task) return;
        task.status = "completed";
        task.finalResultSeq = chainedResult.seq;
        if (!task.resultMessageSeqs.includes(chainedResult.seq)) task.resultMessageSeqs.push(chainedResult.seq);
        if (task.intents[0]) {
          task.intents[0].status = "completed";
          task.intents[0].resultMessageSeq = chainedResult.seq;
        }
        task.pendingAskSeqs = [];
        for (const w of Object.values(task.waves)) w.synthesisState = "settled";
        task.callback = {
          dispatchId: chainedBody.dispatchId,
          sourceBotId: srcGroup.id,
          sourceThreadId: String(cbMsg.seq),
          sourceMessageId: cbMsg.id,
          autoCallback: true,
          wakeSourceBot: false,
          status: "pending_delivery",
          finalMessageSeq: chainedResult.seq,
          finalStatus: "completed",
          attempts: 0,
        };
        task.revision += 1;
      });
      await assert.rejects(
        () => service.taskCallbacks.notifyTask(dstGroup.id, chainedTaskId),
        { code: "botgroup_callback_depth_exceeded" },
      );
    }
  } finally {
    service.dispose();
    await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("C2: GET /botgroups/pending-asks 跨群聚合排序与跨端幂等拍板/忽略闭环", async () => {
  const { dataDir, service, srcGroup, dstGroup } = await setupEnv();
  try {
    const ask1 = await service.appendAndBroadcastMessage(srcGroup.id, {
      senderType: "bot",
      senderBotId: "lead-a",
      senderName: "产品经理",
      kind: "chat",
      content: "请拍板方案 A 还是 B？",
      meta: {
        askUser: true,
        askUserStatus: "pending",
        askUserQuestion: "请选择首版发布范围",
        askUserOptions: ["方案A", "方案B"],
      },
      createdAt: "2026-12-27T01:00:00.000Z",
    });
    const ask2 = await service.appendAndBroadcastMessage(dstGroup.id, {
      senderType: "bot",
      senderBotId: "dev-b",
      senderName: "后端开发",
      kind: "chat",
      content: "请确认上限阈值",
      meta: {
        askUser: true,
        askUserStatus: "pending",
        askUserQuestion: "批处理上限设为 50 还是 100？",
      },
      createdAt: "2026-12-27T02:00:00.000Z",
    });

    // 默认 oldest 排序（等待最久优先）+ /api/ 前缀兼容
    const oldest = await handleBotGroupRoute(
      makeReq("GET", "/api/botgroups/pending-asks"),
      service,
    );
    assert.equal(oldest?.status, 200);
    const oldestBody = oldest?.body as {
      ok: true;
      totalCount: number;
      groupCount: number;
      items: Array<{ groupId: string; askId: string; seq: number; options: string[]; waitingMs: number }>;
    };
    assert.equal(oldestBody.ok, true);
    assert.equal(oldestBody.totalCount, 2);
    assert.equal(oldestBody.groupCount, 2);
    assert.deepEqual(oldestBody.items.map((i) => i.askId), [ask1.id, ask2.id]);
    assert.deepEqual(oldestBody.items[0]?.options, ["方案A", "方案B"]);
    assert.deepEqual(oldestBody.items[1]?.options, []);
    assert.ok(oldestBody.items[0]!.waitingMs >= oldestBody.items[1]!.waitingMs);

    // newest 排序
    const newest = await handleBotGroupRoute(
      makeReq("GET", "/botgroups/pending-asks", undefined, { sort: "newest" }),
      service,
    );
    assert.equal(newest?.status, 200);
    assert.deepEqual((newest?.body as { items: Array<{ askId: string }> }).items.map((i) => i.askId), [ask2.id, ask1.id]);

    // 跨端幂等拍板：首次 201，重复 200 alreadyResolved: true
    const reply1 = await handleBotGroupRoute(
      makeReq("POST", `/botgroups/${srcGroup.id}/messages`, {
        content: "选择方案A",
        replyToAskSeq: ask1.seq,
        replyToAskId: ask1.id,
      }),
      service,
    );
    assert.equal(reply1?.status, 201);

    const reply2 = await handleBotGroupRoute(
      makeReq("POST", `/botgroups/${srcGroup.id}/messages`, {
        content: "另一端重复点选方案B",
        replyToAskSeq: ask1.seq,
        replyToAskId: ask1.id,
      }),
      service,
    );
    assert.equal(reply2?.status, 200);
    assert.equal((reply2?.body as { alreadyResolved?: boolean }).alreadyResolved, true);

    // dismiss 忽略第二条
    const dismissed = await handleBotGroupRoute(
      makeReq("POST", `/botgroups/${dstGroup.id}/asks/${ask2.id}/dismiss`, { reason: "暂缓" }),
      service,
    );
    assert.equal(dismissed?.status, 200);

    // 再次拉取 pending-asks 应清零
    const empty = await handleBotGroupRoute(
      makeReq("GET", "/botgroups/pending-asks"),
      service,
    );
    assert.equal(empty?.status, 200);
    assert.equal((empty?.body as { totalCount: number; groupCount: number }).totalCount, 0);
    assert.equal((empty?.body as { groupCount: number }).groupCount, 0);

    // 非法 sort 参数拦截 400
    const badSort = await handleBotGroupRoute(
      makeReq("GET", "/botgroups/pending-asks", undefined, { sort: "invalid" }),
      service,
    );
    assert.equal(badSort?.status, 400);
  } finally {
    service.dispose();
    await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
