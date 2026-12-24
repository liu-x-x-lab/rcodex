import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  extractTaskBotToken,
  generateTaskBotToken,
  signTaskBotWebhook,
  TaskBotRateLimiter,
  validateWebhookUrl,
  verifyTaskBotToken,
  verifyTaskBotWebhookSignature,
} from "./taskbot-auth.js";
import { TaskBotStore } from "./taskbot-store.js";
import { TASKBOT_MAX_MEMORY_BYTES, TASKBOT_MAX_SOUL_BYTES } from "./taskbot-types.js";

async function withTempStore(fn: (store: TaskBotStore, tempDir: string) => Promise<void>): Promise<void> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-taskbot-store-"));
  const store = new TaskBotStore(tempDir);
  try {
    await fn(store, tempDir);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

test("TaskBot auth: token generation, verification, webhook HMAC and rate limit", () => {
  const generated = generateTaskBotToken();
  assert.ok(generated.token.startsWith("tbk_"));
  assert.equal(generated.prefix, generated.token.slice(0, 12));
  assert.equal(verifyTaskBotToken(generated.token, generated.hash), true);
  assert.equal(verifyTaskBotToken(`${generated.token}x`, generated.hash), false);

  assert.equal(
    extractTaskBotToken({ authorization: `Bearer ${generated.token}` }),
    generated.token,
  );
  assert.equal(
    extractTaskBotToken({ "x-taskbot-token": generated.token }),
    generated.token,
  );

  const signature = signTaskBotWebhook("my-secret", "1700000000", '{"ok":true}');
  assert.equal(verifyTaskBotWebhookSignature("my-secret", "1700000000", '{"ok":true}', signature), true);
  assert.equal(verifyTaskBotWebhookSignature("wrong", "1700000000", '{"ok":true}', signature), false);

  assert.equal(validateWebhookUrl("https://example.com/hook"), "https://example.com/hook");
  assert.throws(() => validateWebhookUrl("file:///etc/passwd"), /仅支持 http 或 https/);

  let now = 1_000;
  const limiter = new TaskBotRateLimiter(2, 10_000, () => now);
  assert.equal(limiter.allow("bot-a"), true);
  assert.equal(limiter.allow("bot-a"), true);
  assert.equal(limiter.allow("bot-a"), false);
  now += 10_001;
  assert.equal(limiter.allow("bot-a"), true);
});

test("TaskBotStore: creates Orca-style directory layout, hides secrets, and enforces file boundaries", async () => {
  await withTempStore(async (store, tempDir) => {
    const { bot, hookToken } = await store.createBot({
      id: "rcodex-dev",
      name: "rCodex 研发小助手",
      template: "dev-assistant",
      executionMode: "plan-then-execute",
      webhook: { enabled: true, url: "https://fulcrum.local/hooks/rcodex" },
      webhookSecret: "sec_123456",
    });

    assert.equal(bot.id, "rcodex-dev");
    assert.equal(bot.hasHookToken, true);
    assert.equal(bot.hasWebhookSecret, true);
    assert.equal(bot.hookTokenPrefix, hookToken.slice(0, 12));
    assert.equal(bot.stats.knowledgeFileCount, 1); // README.md

    // 验证物理文件全部落盘且 secrets 不包含明文 hookToken
    const botDir = path.join(tempDir, "taskbots", "rcodex-dev");
    const secretsRaw = await fs.readFile(path.join(botDir, "secrets.json"), "utf8");
    assert.equal(secretsRaw.includes(hookToken), false);
    const secrets = await store.getSecrets("rcodex-dev");
    assert.equal(verifyTaskBotToken(hookToken, secrets.hookTokenHash), true);

    const files = await store.readCoreFiles("rcodex-dev");
    assert.match(files.soul, /rCodex 研发小助手/);
    assert.match(files.memory, /长期记忆/);

    // 超过字节上限时拒绝写入
    await assert.rejects(
      () => store.writeCoreFiles("rcodex-dev", { soul: "a".repeat(TASKBOT_MAX_SOUL_BYTES + 1) }),
      /SOUL\.md 大小不能超过/,
    );
    await assert.rejects(
      () => store.writeCoreFiles("rcodex-dev", { memory: "b".repeat(TASKBOT_MAX_MEMORY_BYTES + 1) }),
      /MEMORY\.md 大小不能超过/,
    );

    // 轮换 Token 后旧 Token 立即失效
    const rotated = await store.rotateHookToken("rcodex-dev");
    assert.notEqual(rotated.token.token, hookToken);
    const nextSecrets = await store.getSecrets("rcodex-dev");
    assert.equal(verifyTaskBotToken(hookToken, nextSecrets.hookTokenHash), false);
    assert.equal(verifyTaskBotToken(rotated.token.token, nextSecrets.hookTokenHash), true);
  });
});

test("TaskBotStore: knowledge CRUD blocks path traversal and unsupported extensions", async () => {
  await withTempStore(async (store) => {
    await store.createBot({ id: "ops-bot", name: "运维助手", template: "qa-analyst" });

    const created = await store.writeKnowledgeFile("ops-bot", "runbooks/deploy.md", "# 发布手册\n先备份再升级");
    assert.equal(created.path, "runbooks/deploy.md");
    assert.equal(created.title, "发布手册");

    const listed = await store.listKnowledgeFiles("ops-bot");
    assert.equal(listed.some((item) => item.path === "runbooks/deploy.md"), true);

    const read = await store.readKnowledgeFile("ops-bot", "runbooks/deploy.md");
    assert.match(read.content, /先备份再升级/);

    await assert.rejects(() => store.writeKnowledgeFile("ops-bot", "../SOUL.md", "hack"), /上级跳转|越界/);
    await assert.rejects(() => store.writeKnowledgeFile("ops-bot", ".hidden/a.md", "hack"), /隐藏目录/);
    await assert.rejects(() => store.writeKnowledgeFile("ops-bot", "bin/run.sh", "rm -rf"), /仅支持/);

    await store.deleteKnowledgeFile("ops-bot", "runbooks/deploy.md");
    await assert.rejects(() => store.readKnowledgeFile("ops-bot", "runbooks/deploy.md"), /找不到指定的知识库文档/);
  });
});

test("TaskBotStore: task pagination, idempotency lookup, and restart recovery", async () => {
  await withTempStore(async (store) => {
    await store.createBot({ id: "dev-bot", name: "研发助手" });
    const t1 = await store.createTask(
      "dev-bot",
      {
        title: "修复登录态失效",
        status: "analyzing",
        executionMode: "plan-then-execute",
        stage: "analyze",
        trigger: "hook",
        idempotencyKey: "fulcrum-req-001",
        changedFiles: [],
        confirmations: [],
        revisionCount: 0,
      },
      "修复登录态失效",
    );
    const t2 = await store.createTask(
      "dev-bot",
      {
        title: "支持导出 CSV",
        status: "awaiting_confirmation",
        executionMode: "plan-then-execute",
        stage: "analyze",
        trigger: "console",
        changedFiles: [],
        confirmations: [],
        revisionCount: 0,
      },
      "支持导出 CSV",
    );

    const deduped = await store.findTaskByIdempotencyKey("dev-bot", "fulcrum-req-001");
    assert.equal(deduped?.id, t1.id);

    const page = await store.listTasks("dev-bot", { limit: 1, offset: 0 });
    assert.equal(page.total, 2);
    assert.equal(page.items[0]?.id, t2.id);

    // 模拟重启恢复：analyzing 被标记 failed，awaiting_confirmation 保持等待
    const recovered = await store.recoverInterruptedTasks();
    assert.equal(recovered, 1);
    assert.equal((await store.getTask("dev-bot", t1.id))?.status, "failed");
    assert.equal((await store.getTask("dev-bot", t2.id))?.status, "awaiting_confirmation");
  });
});

test("TaskBotStore.getBotPublicView 冷启动列表预览、附件兜底、运行摘要与缓存回溯控制 I/O", async () => {
  await withTempStore(async (store) => {
    await store.createBot({ id: "preview-bot", name: "预览助手" });
    await store.getOrCreatePrimaryChatThread("preview-bot");

    // 1. 纯图片附件兜底 [图片] + user 角色 + lastMessageAt
    await store.updateChatThread("preview-bot", "primary", (cur) => ({
      ...cur,
      messages: [
        {
          id: "m1",
          role: "user",
          content: "   ",
          attachments: [
            {
              id: "att-1",
              originalName: "screen.png",
              mimeType: "image/png",
              size: 1200,
              kind: "image",
              relativePath: "attachments/screen.png",
              absolutePath: "/tmp/screen.png",
            },
          ],
          createdAt: "2026-12-09T10:00:00.000Z",
        },
      ],
    }));

    let getChatCalls = 0;
    const origGetChatThread = store.getChatThread.bind(store);
    store.getChatThread = async (botId, threadId) => {
      getChatCalls += 1;
      return origGetChatThread(botId, threadId);
    };

    const viewImg = await store.getBotPublicView("preview-bot");
    assert.equal(getChatCalls, 0, "新格式 chat/index.json 不应回读 primary.json");
    assert.equal(viewImg?.lastMessagePreview, "[图片]");
    assert.equal(viewImg?.lastMessageRole, "user");
    assert.equal(viewImg?.lastMessageAt, "2026-12-09T10:00:00.000Z");
    assert.equal(viewImg?.stats.runningScheduleCount, 0);

    // 2. 非图片附件兜底 [文件] + assistant 文本清洗
    await store.updateChatThread("preview-bot", "primary", (cur) => ({
      ...cur,
      messages: [
        ...cur.messages,
        {
          id: "m2",
          role: "assistant",
          content: "",
          attachments: [
            {
              id: "att-2",
              originalName: "report.pdf",
              mimeType: "application/pdf",
              size: 2048,
              kind: "file",
              relativePath: "attachments/report.pdf",
              absolutePath: "/tmp/report.pdf",
            },
          ],
          createdAt: "2026-12-09T10:01:00.000Z",
        },
      ],
    }));
    const viewFile = await store.getBotPublicView("preview-bot");
    assert.equal(viewFile?.lastMessagePreview, "[文件]");
    assert.equal(viewFile?.lastMessageRole, "assistant");
    assert.equal(viewFile?.lastMessageAt, "2026-12-09T10:01:00.000Z");

    // 3. 历史旧格式 chat/index.json（缺少 lastMessageRole/lastMessageAt）：仅冷启动回读一次 primary.json 并缓存
    const indexPath = path.join(store.chatDir("preview-bot"), "index.json");
    const rawIdx = JSON.parse(await fs.readFile(indexPath, "utf8")) as Array<Record<string, unknown>>;
    delete rawIdx[0]!.lastMessageRole;
    delete rawIdx[0]!.lastMessageAt;
    rawIdx[0]!.lastMessagePreview = "[附件] report.pdf";
    await fs.writeFile(indexPath, `${JSON.stringify(rawIdx, null, 2)}\n`, "utf8");

    getChatCalls = 0;
    const backfilled1 = await store.getBotPublicView("preview-bot");
    const backfilled2 = await store.getBotPublicView("preview-bot");
    assert.equal(getChatCalls, 1, "历史格式应只读取一次 primary.json 并命中缓存");
    assert.equal(backfilled1?.lastMessagePreview, "[文件]");
    assert.equal(backfilled1?.lastMessageRole, "assistant");
    assert.equal(backfilled2?.lastMessageAt, "2026-12-09T10:01:00.000Z");

    // 4. 运行中摘要 activeSummary 与待确认摘要 pendingConfirmSummary
    await store.createTask(
      "preview-bot",
      {
        title: "修复鉴权缓存",
        status: "analyzing",
        executionMode: "plan-then-execute",
        stage: "analyze",
        trigger: "console",
        changedFiles: [],
        confirmations: [],
        revisionCount: 0,
      },
      "修复鉴权缓存",
    );
    await store.createTask(
      "preview-bot",
      {
        title: "重构账单模块",
        status: "awaiting_confirmation",
        executionMode: "plan-then-execute",
        stage: "analyze",
        trigger: "console",
        planSummary: "计划拆分账单聚合表并补充索引",
        changedFiles: [],
        confirmations: [],
        revisionCount: 0,
      },
      "重构账单模块",
    );
    const listed = await store.listBots();
    assert.equal(listed.length, 1);
    assert.equal(listed[0]?.activeSummary, "分析中：修复鉴权缓存");
    assert.equal(listed[0]?.pendingConfirmSummary, "计划拆分账单聚合表并补充索引");
    assert.equal(listed[0]?.stats.activeTasks, 1);
    assert.equal(listed[0]?.stats.awaitingConfirmation, 1);
    assert.equal(listed[0]?.stats.runningScheduleCount, 0);
    assert.equal(listed[0]?.stats.runningChatCount, 0);
    assert.equal(listed[0]?.stats.pendingApprovalCount, 0);

    // 5. stats.runningChatCount 与 stats.pendingApprovalCount 覆盖主对话与任务 waiting_approval
    await store.updateChatThread("preview-bot", "primary", (current) => ({
      ...current,
      status: "running",
    }));
    const runningChatView = await store.getBotPublicView("preview-bot");
    assert.equal(runningChatView?.stats.runningChatCount, 1);
    assert.equal(runningChatView?.stats.pendingApprovalCount, 0);

    await store.createTask(
      "preview-bot",
      {
        title: "待审批任务",
        status: "waiting_approval",
        executionMode: "direct",
        stage: "execute",
        trigger: "console",
        changedFiles: [],
        confirmations: [],
        revisionCount: 0,
      },
      "待审批任务",
    );
    await store.updateChatThread("preview-bot", "primary", (current) => ({
      ...current,
      status: "waiting_approval",
    }));
    const approvalView = await store.getBotPublicView("preview-bot");
    assert.equal(approvalView?.stats.runningChatCount, 0);
    assert.equal(approvalView?.stats.pendingApprovalCount, 2);
  });
});

test("置顶仅在状态变化时写盘与通知，重启和取消置顶保留创建顺序", async () => {
  await withTempStore(async (_, root) => {
    let now = Date.parse("2026-12-17T01:00:00Z");
    const store = new TaskBotStore(root, () => new Date(now));
    const { bot: old } = await store.createBot({ id: "old", name: "较早" });
    now += 1000;
    await store.createBot({ id: "recent", name: "最近" });
    now += 1000;
    await store.createBot({ id: "active", name: "活跃" });
    const ids = async (target = store) => (await target.listBots()).map(b => b.id);
    assert.deepEqual(await ids(), ["active", "recent", "old"]);
    assert.equal(old.pinned, false);
    const notices: string[] = [];
    store.onChange(n => notices.push(n.reason));
    const file = path.join(store.botDir(old.id), "bot.json");
    now += 1000;
    const first = await store.setBotPinned(old.id, true);
    assert.equal(first.pinnedAt, new Date(now).toISOString());
    assert.equal(first.updatedAt, old.updatedAt);
    assert.deepEqual(await ids(), ["old", "active", "recent"]);
    const version = await fs.stat(file, { bigint: true });
    now += 1000;
    const repeated = await Promise.all([store.setBotPinned(old.id, true), store.updateBot(old.id, { pinned: true })]);
    assert.ok(repeated.every(bot => bot.pinnedAt === first.pinnedAt));
    assert.equal((await fs.stat(file, { bigint: true })).ctimeNs, version.ctimeNs);
    assert.deepEqual(notices, ["pin"]);
    await store.setBotPinned("recent", true);
    now += 1000;
    await store.updateBot("active", { name: "最新活跃" });
    const restarted = new TaskBotStore(root);
    assert.deepEqual(await ids(restarted), ["recent", "old", "active"]);
    assert.equal((await restarted.requireBot(old.id)).pinnedAt, first.pinnedAt);
    const unpinned = await store.setBotPinned(old.id, false);
    assert.equal(unpinned.updatedAt, old.updatedAt);
    assert.equal(unpinned.pinned, false);
    assert.ok(!("pinnedAt" in JSON.parse(await fs.readFile(file, "utf8"))));
    await store.setBotPinned(old.id, false);
    assert.deepEqual(notices, ["pin", "pin", "bot", "pin"]);
    assert.deepEqual(await ids(), ["recent", "active", "old"]);
    await store.updateBot("recent", { enabled: false });
    assert.equal((await store.getBotPublicView("recent"))?.pinned, true);
    assert.deepEqual(await ids(), ["recent", "active", "old"]);
    assert.equal((await store.setBotPinned("recent", false)).enabled, false);
  });
});

test("旧置顶字段容错、同刻置顶且无私聊按创建时间回退，人设与置顶串行保存", async () => {
  await withTempStore(async (_, root) => {
    let now = Date.parse("2026-12-17T01:00:00Z");
    const store = new TaskBotStore(root, () => new Date(now));
    await store.createBot({ id: "first", name: "甲" });
    const file = path.join(store.botDir("first"), "bot.json");
    const initial = JSON.parse(await fs.readFile(file, "utf8"));
    for (const pinnedAt of ["", "not-a-date", "123", 123, null]) {
      await fs.writeFile(file, JSON.stringify({ ...initial, pinnedAt }));
      const view = await store.getBotPublicView("first");
      assert.equal(view?.pinnedAt, undefined);
      assert.equal(view?.pinned, false);
    }
    now += 1000;
    await store.createBot({ id: "second", name: "乙" });
    now += 1000;
    await Promise.all(["first", "second"].map(id => store.setBotPinned(id, true)));
    assert.deepEqual((await store.listBots()).map(b => b.id), ["second", "first"]);
    await Promise.all([
      store.writeCoreFiles("first", { memory: "更新记忆" }),
      store.setBotPinned("first", false),
      store.updateBot("first", { description: "同步修改" }),
    ]);
    const current = await store.requireBot("first");
    assert.equal(current.pinnedAt, undefined);
    assert.equal(current.description, "同步修改");
    assert.equal((await store.readCoreFiles("first")).memory, "更新记忆");
  });
});

test("列表按置顶、私聊、创建时间和 ID 排序，群回传进入私聊才前移", async () => {
  await withTempStore(async (_, root) => {
    let now = Date.parse("2026-12-17T01:00:00Z");
    const store = new TaskBotStore(root, () => new Date(now));
    const ids = async () => (await store.listBots()).map(bot => bot.id);
    for (const id of ["bb", "aa"]) await store.createBot({ id, name: id });
    now += 1000;
    await store.createBot({ id: "cc", name: "cc" });
    now += 1000;
    await store.updateBot("bb", { name: "改名", enabled: false });
    assert.deepEqual(await ids(), ["cc", "aa", "bb"]);
    const send = async (id: string, callback = false) => {
      const thread = await store.getOrCreatePrimaryChatThread(id);
      await store.updateChatThread(id, thread.id, current => ({
        ...current,
        messages: [...current.messages, {
          id: String(now), role: callback ? "assistant" : "user",
          content: callback ? "群回传" : "私聊", createdAt: new Date(now).toISOString(),
          ...(callback ? { groupCallback: {
            dispatchId: "dispatch", groupId: "group", groupName: "测试群", rootMessageSeq: 1,
            finalMessageSeq: 2, status: "completed", mode: "auto", wokeSourceBot: false,
            deliveredMode: "silent", callbackDepth: 1,
          } as const } : {}),
        }],
      }));
    };
    await send("bb");
    assert.deepEqual(await ids(), ["bb", "cc", "aa"]);
    await send("aa");
    assert.deepEqual(await ids(), ["aa", "bb", "cc"]);
    now += 1000;
    await send("bb", true);
    assert.deepEqual(await ids(), ["bb", "aa", "cc"]);
    const view = await store.getBotPublicView("bb");
    assert.equal(view?.lastMessageAt, new Date(now).toISOString());
    assert.equal(view?.lastMessagePreview, "群回传");
    now += 1000;
    await store.updateBot("aa", { tags: ["测试"] });
    assert.deepEqual(await ids(), ["bb", "aa", "cc"]);
    await store.setBotPinned("cc", true);
    assert.deepEqual(await ids(), ["cc", "bb", "aa"]);
    await store.setBotPinned("cc", false);
    await store.clearPrimaryChatThread("bb");
    assert.equal((await store.getBotPublicView("bb"))?.lastMessageAt, undefined);
    assert.deepEqual(await ids(), ["aa", "cc", "bb"]);
    await store.deleteChatThread("aa", "primary");
    assert.equal((await store.getBotPublicView("aa"))?.lastMessageAt, undefined);
    assert.deepEqual(await ids(), ["cc", "aa", "bb"]);
  });
});

test("旧索引回填缓存随清空和删除失效，空线程不借用更新时间", async () => {
  await withTempStore(async (_, root) => {
    const store = new TaskBotStore(root, () => new Date("2026-12-17T01:00:00Z"));
    const id = "legacy";
    await store.createBot({ id, name: "旧助手" });
    const index = path.join(store.chatDir(id), "index.json");
    for (const action of ["clear", "delete"]) {
      await store.getOrCreatePrimaryChatThread(id);
      await store.updateChatThread(id, "primary", current => ({
        ...current, messages: [{ id: action, content: action, role: "user", createdAt: current.createdAt }],
      }));
      const [summary] = JSON.parse(await fs.readFile(index, "utf8"));
      delete summary.lastMessageAt;
      await fs.writeFile(index, JSON.stringify([summary]));
      assert.equal((await store.getBotPublicView(id))?.lastMessagePreview, action);
      if (action === "clear") await store.clearPrimaryChatThread(id);
      else await store.deleteChatThread(id, "primary");
      assert.equal(store["chatMetaBackfillCache"].has(id), false);
      assert.equal((await store.getBotPublicView(id))?.lastMessageAt, undefined);
      // 模拟历史索引计数残留但末条消息不存在。
      await fs.writeFile(index, JSON.stringify([summary]));
      assert.equal((await store.getBotPublicView(id))?.lastMessageAt, undefined);
    }
  });
});
