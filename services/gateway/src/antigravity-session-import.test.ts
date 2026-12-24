import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pathToFileURL, fileURLToPath } from "node:url";
import { AntigravityRuntimeClient } from "./antigravity-runtime-client.js";
import { AntigravitySessionImportService } from "./antigravity-session-import.js";
import { ApprovalStore } from "./approval-store.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { buildImportableThreadGroups } from "./importable-thread-groups.js";
import { InputRequestStore } from "./input-request-store.js";
import { GatewayPersistence } from "./persistence.js";
import { parseSessionProvider } from "./routes/gateway-http-utils.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionImportJobService } from "./session-import-job.js";
import { SessionProviderResolver } from "./session-provider-resolver.js";
import { SessionStore } from "./session-store.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

const acpFixture = fileURLToPath(
  new URL("../test-fixtures/antigravity-acp.mjs", import.meta.url),
);

function createSummariesDb(
  dbPath: string,
  rows: Array<{
    conversationId: string;
    title?: string;
    preview?: string;
    lastModifiedTime?: string;
    workspaceUris?: string[];
    parentConversationId?: string;
    nestingDepth?: number;
  }>,
): void {
  fsSync.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id text PRIMARY KEY,
        title text NOT NULL DEFAULT "",
        preview text NOT NULL DEFAULT "",
        step_count integer NOT NULL DEFAULT 0,
        last_modified_time datetime NOT NULL,
        workspace_uris text NOT NULL,
        status text NOT NULL DEFAULT "",
        source text NOT NULL DEFAULT "",
        project_id text NOT NULL DEFAULT "",
        agent_name text NOT NULL DEFAULT "",
        parent_conversation_id text NOT NULL DEFAULT "",
        nesting_depth integer NOT NULL DEFAULT 0
      );
    `);
    const insert = db.prepare(`
      INSERT INTO conversation_summaries (
        conversation_id, title, preview, step_count, last_modified_time,
        workspace_uris, parent_conversation_id, nesting_depth
      ) VALUES (?, ?, ?, 1, ?, ?, ?, ?)
    `);
    for (const row of rows) {
      insert.run(
        row.conversationId,
        row.title ?? "",
        row.preview ?? "",
        row.lastModifiedTime ?? "2026-12-10 09:41:49.142924739+00:00",
        JSON.stringify(row.workspaceUris ?? []),
        row.parentConversationId ?? "",
        row.nestingDepth ?? 0,
      );
    }
  } finally {
    db.close();
  }
}

async function writeTranscript(
  agyHome: string,
  conversationId: string,
  lines: Array<Record<string, unknown>>,
  fileName: "transcript.jsonl" | "transcript_full.jsonl" = "transcript.jsonl",
): Promise<void> {
  const logsDir = path.join(agyHome, "brain", conversationId, ".system_generated", "logs");
  await fs.mkdir(logsDir, { recursive: true });
  await fs.writeFile(
    path.join(logsDir, fileName),
    `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
    "utf-8",
  );
}

test("AntigravitySessionImportService 仅扫描默认目录并过滤子代理与已有会话，支持完整回放与五轮裁剪", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agy-import-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const agyHome = path.join(root, ".gemini", "antigravity-cli");
  await fs.mkdir(path.join(agyHome, "annotations"), { recursive: true });
  // 模拟隔离账号目录（不得被扫描）。
  await writeTranscript(
    path.join(root, "antigravity-profiles", "acct-2", ".gemini", "antigravity-cli"),
    "isolated-only-conv",
    [
      { type: "USER_INPUT", created_at: "2026-12-10T10:00:00Z", content: "隔离账号会话" },
    ],
  );

  const mainId = "conv-main-001";
  const subId = "conv-sub-002";
  const noDbId = "conv-nodb-003";
  const skippedId = "conv-already-004";
  const workspaceDir = path.join(root, "workspace-alpha");

  createSummariesDb(path.join(agyHome, "conversation_summaries.db"), [
    {
      conversationId: mainId,
      title: "DB 标题：构建测试",
      preview: "第一轮摘要",
      lastModifiedTime: "2026-12-10 09:41:49.142924739+00:00",
      workspaceUris: [pathToFileURL(workspaceDir).toString(), pathToFileURL(root).toString()],
    },
    {
      conversationId: subId,
      title: "子智能体",
      parentConversationId: mainId,
      nestingDepth: 1,
      workspaceUris: [pathToFileURL(workspaceDir).toString()],
    },
    {
      conversationId: skippedId,
      title: "已存在会话",
      workspaceUris: [pathToFileURL(workspaceDir).toString()],
    },
  ]);

  await fs.writeFile(
    path.join(agyHome, "annotations", `${noDbId}.pbtxt`),
    'title:"注解标题：回放恢复"\n',
    "utf-8",
  );
  await fs.writeFile(
    path.join(agyHome, "history.jsonl"),
    `${JSON.stringify({ conversationId: noDbId, workspace: "/data/fallback-ws" })}\n`,
    "utf-8",
  );

  await writeTranscript(agyHome, mainId, [
    { type: "USER_INPUT", created_at: "2026-12-10T09:00:00Z", content: "截断首轮…" },
  ], "transcript.jsonl");
  await writeTranscript(agyHome, mainId, [
    { type: "USER_INPUT", created_at: "2026-12-10T09:00:00Z", content: "第 1 轮" },
    { type: "PLANNER_RESPONSE", created_at: "2026-12-10T09:00:01Z", model: "gemini-4-neon-high", content: "答 1" },
    { type: "USER_INPUT", created_at: "2026-12-10T09:01:00Z", content: "第 2 轮" },
    { type: "SYSTEM_MESSAGE", created_at: "2026-12-10T09:01:01Z", content: "系统注入忽略" },
    {
      type: "PLANNER_RESPONSE",
      created_at: "2026-12-10T09:01:02Z",
      model: "gemini-4-neon-high",
      thinking: "先跑测试",
      tool_calls: [{ name: "run_command", args: { CommandLine: '"npm test"' } }],
    },
    { type: "GENERIC", created_at: "2026-12-10T09:01:03Z", content: "Command exited with code 2\nfailed" },
    { type: "PLANNER_RESPONSE", created_at: "2026-12-10T09:01:04Z", model: "gemini-4-neon-high", content: "答 2" },
    { type: "USER_INPUT", created_at: "2026-12-10T09:02:00Z", content: "第 3 轮" },
    { type: "PLANNER_RESPONSE", created_at: "2026-12-10T09:02:01Z", content: "答 3" },
    { type: "USER_INPUT", created_at: "2026-12-10T09:03:00Z", content: "第 4 轮" },
    { type: "PLANNER_RESPONSE", created_at: "2026-12-10T09:03:01Z", content: "答 4" },
    { type: "USER_INPUT", created_at: "2026-12-10T09:04:00Z", content: "第 5 轮" },
    { type: "PLANNER_RESPONSE", created_at: "2026-12-10T09:04:01Z", content: "答 5" },
    { type: "USER_INPUT", created_at: "2026-12-10T09:05:00Z", content: "第 6 轮" },
    { type: "PLANNER_RESPONSE", created_at: "2026-12-10T09:05:01Z", model: "gemini-4-hydrogen-high", content: "答 6" },
  ], "transcript_full.jsonl");

  await writeTranscript(agyHome, subId, [
    { type: "USER_INPUT", created_at: "2026-12-10T09:30:00Z", content: "子代理任务" },
  ]);
  await writeTranscript(agyHome, skippedId, [
    { type: "USER_INPUT", created_at: "2026-12-10T09:35:00Z", content: "已在网关存在" },
  ]);
  await writeTranscript(agyHome, noDbId, [
    { type: "USER_INPUT", created_at: "2026-12-10T08:00:00Z", content: "无 DB 兜底会话" },
    { type: "PLANNER_RESPONSE", created_at: "2026-12-10T08:00:05Z", model: "gemini-4-neon-high", content: "已回复" },
  ]);

  const service = new AntigravitySessionImportService(agyHome);
  const summaries = await service.listImportableThreads(new Set([skippedId]));

  assert.deepEqual(
    summaries.map((item) => item.id),
    [mainId, noDbId],
  );
  assert.equal(summaries[0]?.provider, "antigravity");
  assert.equal(summaries[0]?.title, "DB 标题：构建测试");
  assert.equal(summaries[0]?.workspacePath, workspaceDir);
  assert.equal(summaries[0]?.updatedAt, "2026-12-10T09:41:49.142Z");
  assert.equal(summaries[1]?.title, "注解标题：回放恢复");
  assert.equal(summaries[1]?.workspacePath, "/data/fallback-ws");

  // 验证命中摘要缓存且路径穿越拒绝。
  const cachedSummaries = await service.listImportableThreads(new Set([skippedId]));
  assert.equal(cachedSummaries.length, 2);
  assert.equal(await service.loadReplayByConversationId("../etc/passwd"), undefined);

  const replay = await service.loadReplayByConversationId(mainId);
  assert.ok(replay);
  assert.equal(replay?.prompt, "第 1 轮");
  assert.equal(replay?.latestPrompt, "第 6 轮");
  assert.equal(replay?.workspacePath, workspaceDir);
  assert.equal(replay?.modelLabel, "gemini-4-hydrogen-high");
  assert.equal(replay?.modelProvider, "Antigravity");

  const userPrompts = replay!.events
    .filter((event) => event.type === "session-user-input")
    .map((event) => (event.payload as { prompt: string }).prompt);
  assert.deepEqual(userPrompts, ["第 2 轮", "第 3 轮", "第 4 轮", "第 5 轮", "第 6 轮"]);

  const outputs = replay!.events.filter((event) => event.type === "session-output");
  assert.ok(outputs.some((event) => {
    const item = event.payload.jsonPayload?.item as Record<string, unknown> | undefined;
    return item?.type === "reasoning" && Array.isArray(item.summary) && item.summary[0] === "先跑测试";
  }));
  assert.ok(outputs.some((event) => {
    const item = event.payload.jsonPayload?.item as Record<string, unknown> | undefined;
    return item?.type === "commandExecution" && item.command === "npm test" && item.exitCode === 2;
  }));
  assert.equal(outputs.some((event) => JSON.stringify(event).includes("系统注入忽略")), false);
  assert.equal(replay!.events.at(-1)?.type, "session-finished");
});

test("导入 agy cli 会话绑定 default 槽位：有明确工作区在切号后仍可按 default 续聊，无工作区降级只读回放", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agy-mgr-"));
  const closers: Array<() => Promise<void>> = [];
  t.after(async () => {
    for (const close of closers) await close();
    await fs.rm(root, { recursive: true, force: true });
  });

  const hostHome = path.join(root, "host-home");
  const isolatedHome = path.join(root, "isolated-acct-2");
  const agyHome = path.join(hostHome, ".gemini", "antigravity-cli");
  const workspaceDir = await fs.realpath(await fs.mkdtemp(path.join(root, "ws-")));
  const dataDir = path.join(root, "data");

  const resumableConvId = "agy-resumable-001";
  const readonlyConvId = "agy-readonly-002";

  createSummariesDb(path.join(agyHome, "conversation_summaries.db"), [
    {
      conversationId: resumableConvId,
      title: "可续聊的 agy 会话",
      workspaceUris: [pathToFileURL(workspaceDir).toString()],
    },
    {
      conversationId: readonlyConvId,
      title: "无工作区 agy 会话",
      workspaceUris: [],
    },
  ]);
  await writeTranscript(agyHome, resumableConvId, [
    { type: "USER_INPUT", created_at: "2026-12-10T10:00:00Z", content: "先分析问题" },
    { type: "PLANNER_RESPONSE", created_at: "2026-12-10T10:00:05Z", model: "gemini-4-neon-high", content: "分析完成" },
  ], "transcript_full.jsonl");
  await writeTranscript(agyHome, readonlyConvId, [
    { type: "USER_INPUT", created_at: "2026-12-10T09:00:00Z", content: "纯问答" },
    { type: "PLANNER_RESPONSE", created_at: "2026-12-10T09:00:02Z", model: "gemini-4-neon-high", content: "纯回答" },
  ], "transcript_full.jsonl");

  // 预置 ACP fixture 需要的会话创建 trace，模拟终端 agy cli 此前创建的原生会话。
  await fs.writeFile(
    path.join(workspaceDir, "acp-trace.jsonl"),
    `${JSON.stringify({ pid: 999999, method: "session/new", params: { cwd: workspaceDir, sessionId: resumableConvId } })}\n`,
    "utf-8",
  );

  let activeAccountId = "acct-2";
  const spawnedHomes: string[] = [];
  const children: ChildProcess[] = [];

  const runtime = new AntigravityRuntimeClient({
    resolveActiveAccountId: () => activeAccountId,
    resolveAccountEnvOverrides: (accountId) => ({
      HOME: accountId === "default" ? hostHome : isolatedHome,
    }),
    spawn: (_command, args, options) => {
      spawnedHomes.push(String(options.env?.HOME ?? ""));
      const child = spawn(process.execPath, [acpFixture, ...args, "resume"], options);
      children.push(child);
      return child;
    },
  });
  const disk = new GatewayPersistence(dataDir);
  const sessions = new SessionStore(disk.loadSessions(), (list) => disk.saveSessions(list));
  const history = new SessionHistoryStore({
    loadSessionHistorySnapshot: (id, limit, cursor) => disk.loadSessionHistorySnapshot(id, limit, cursor),
    flushSessionHistory: (id) => disk.flushSessionHistory(id),
    deleteSessionHistory: (id) => disk.deleteSessionHistory(id),
  }, (id, entry) => disk.appendSessionHistory(id, entry));
  const providers = new UnifiedProviderConfigService(disk);
  const agyProvider = providers.create({ type: "antigravity", displayName: "Antigravity CLI" });

  const config = {
    ...loadGatewayConfig({}),
    dataDir,
    antigravityHomePath: agyHome,
    allowedFilesystemRoots: [path.dirname(workspaceDir)],
  };
  const manager = new CodexSessionManager(
    config,
    sessions,
    new ApprovalStore(),
    new InputRequestStore(),
    history,
    {
      onNotification() {},
      onServerRequest() {},
      listThreads: async () => [],
    } as never,
    undefined,
    undefined,
    undefined,
    { listLocalArchiveThreads: async () => [], listImportableThreads: async () => [] } as never,
    { listImportableThreads: async () => [] } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      antigravityClient: runtime,
      antigravityImportService: new AntigravitySessionImportService(agyHome),
      providerResolver: new SessionProviderResolver(providers),
    },
  );
  closers.push(async () => {
    const exits = children.map((child) =>
      child.exitCode !== null || child.signalCode !== null
        ? Promise.resolve()
        : new Promise<void>((resolve) => child.once("exit", () => resolve())),
    );
    await runtime.shutdown();
    await Promise.all(exits);
    await Promise.all([
      manager.flushAgentPersistence(),
      disk.flushSessions(),
      disk.flushSessionHistory(),
    ]);
  });

  // 1. 验证可导入分组与 sources 状态。
  const groups = await manager.listImportableThreadGroups(providers.getAllProviders(), true);
  assert.equal(groups.groups.length, 2);
  const agySource = groups.sources.find((item) => item.provider === "antigravity");
  assert.deepEqual(agySource, {
    provider: "antigravity",
    enabled: true,
    supported: true,
    status: "available",
    itemCount: 2,
  });

  // 2. 导入无工作区会话 -> 强制降级只读回放且 workspacePath 为空。
  const readonlySession = await manager.importSession({
    threadId: readonlyConvId,
    provider: "antigravity",
  });
  assert.ok(readonlySession);
  assert.equal(readonlySession?.provider, "antigravity");
  assert.equal(readonlySession?.antigravityAccountId, "default");
  assert.equal(readonlySession?.workspacePath, "");
  assert.equal(readonlySession?.canResume, false);
  assert.equal(readonlySession?.resumeStatus, "history-only");
  await assert.rejects(
    () => manager.continueSession({ sessionId: readonlySession!.id, prompt: "尝试续聊" }),
    /历史/,
  );

  // 3. 导入有工作区会话 -> 绑定 default 槽位且支持续聊，重复导入幂等，且列表排除已导入会话。
  const resumableSession = await manager.importSession({
    threadId: resumableConvId,
    provider: "antigravity",
  });
  assert.ok(resumableSession);
  assert.equal(resumableSession?.provider, "antigravity");
  assert.equal(resumableSession?.providerSessionId, resumableConvId);
  assert.equal(resumableSession?.providerConfigId, agyProvider.id);
  assert.equal(resumableSession?.antigravityAccountId, "default");
  assert.equal(resumableSession?.workspacePath, workspaceDir);
  assert.equal(resumableSession?.canResume, true);
  assert.equal(resumableSession?.resumeStatus, "resumable");

  const duplicate = await manager.importSession({
    threadId: resumableConvId,
    provider: "antigravity",
  });
  assert.equal(duplicate?.id, resumableSession?.id);
  assert.deepEqual(await manager.listImportableThreads(), []);

  // 4. 当前激活账号是 acct-2，续聊导入会话仍精准路由至 default 槽位（hostHome）。
  const finished = new Promise<void>((resolve) => {
    const unsubscribe = manager.onSessionEvent((event) => {
      if (event.type === "session-finished" && event.sessionId === resumableSession!.id) {
        unsubscribe();
        resolve();
      }
    });
  });
  await manager.continueSession({
    sessionId: resumableSession!.id,
    prompt: "继续执行",
  });
  await finished;

  assert.deepEqual(spawnedHomes, [hostHome]);
  assert.equal(runtime.getSessionAccountId(resumableSession!.id), "default");
  assert.equal(manager.getSessionById(resumableSession!.id)?.status, "completed");

  // 5. Gateway 重启恢复后，canResume 与 antigravityAccountId="default" 保持不变。
  await manager.restorePersistedSessions();
  assert.equal(manager.getSessionById(resumableSession!.id)?.canResume, true);
  assert.equal(manager.getSessionById(resumableSession!.id)?.antigravityAccountId, "default");
  assert.equal(manager.getSessionById(readonlySession!.id)?.canResume, false);
});

test("无启用 Antigravity Provider 配置时导入仍保留历史并降级只读回放，路由与异步导入任务接受 antigravity", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agy-no-provider-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const agyHome = path.join(root, ".gemini", "antigravity-cli");
  const workspaceDir = path.join(root, "ws");
  const convId = "agy-noprovider-001";
  createSummariesDb(path.join(agyHome, "conversation_summaries.db"), [
    {
      conversationId: convId,
      title: "无配置回放",
      workspaceUris: [pathToFileURL(workspaceDir).toString()],
    },
  ]);
  await writeTranscript(agyHome, convId, [
    { type: "USER_INPUT", created_at: "2026-12-10T10:00:00Z", content: "问题" },
    { type: "PLANNER_RESPONSE", created_at: "2026-12-10T10:00:02Z", content: "回答" },
  ]);

  assert.equal(parseSessionProvider("antigravity"), "antigravity");

  const disk = new GatewayPersistence(path.join(root, "data"));
  const providers = new UnifiedProviderConfigService(disk);
  const manager = new CodexSessionManager(
    { ...loadGatewayConfig({}), dataDir: path.join(root, "data"), antigravityHomePath: agyHome },
    new SessionStore([]),
    new ApprovalStore(),
    new InputRequestStore(),
    new SessionHistoryStore(),
    { onNotification() {}, onServerRequest() {}, listThreads: async () => [] } as never,
    undefined,
    undefined,
    undefined,
    { listLocalArchiveThreads: async () => [], listImportableThreads: async () => [] } as never,
    { listImportableThreads: async () => [] } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      antigravityImportService: new AntigravitySessionImportService(agyHome),
      providerResolver: new SessionProviderResolver(providers),
    },
  );

  const jobService = new SessionImportJobService((input) => manager.importSession(input));
  const job = jobService.create({ threadId: convId, provider: "antigravity" });
  await jobService.waitForIdle();
  const completedJob = jobService.get(job.id);

  assert.equal(completedJob?.status, "completed");
  assert.equal(completedJob?.session?.provider, "antigravity");
  assert.equal(completedJob?.session?.antigravityAccountId, "default");
  assert.equal(completedJob?.session?.canResume, false);
  assert.equal(completedJob?.session?.resumeStatus, "history-only");
});

test("AntigravitySessionImportService 支持大规模历史目录列表扫描与缓存复用", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-agy-scale-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const agyHome = path.join(root, ".gemini", "antigravity-cli");
  const dbRows = [];
  for (let i = 0; i < 220; i += 1) {
    const id = `conv-scale-${String(i).padStart(4, "0")}`;
    dbRows.push({
      conversationId: id,
      title: `会话 ${i}`,
      workspaceUris: [pathToFileURL(path.join(root, "ws")).toString()],
      lastModifiedTime: new Date(Date.UTC(2026, 11, 10, 0, 0, i)).toISOString(),
    });
    await writeTranscript(agyHome, id, [
      { type: "USER_INPUT", created_at: new Date(Date.UTC(2026, 11, 10, 0, 0, i)).toISOString(), content: `问题 ${i}` },
    ]);
  }
  createSummariesDb(path.join(agyHome, "conversation_summaries.db"), dbRows);

  const service = new AntigravitySessionImportService(agyHome);
  const coldStart = performance.now();
  const coldList = await service.listImportableThreads(new Set());
  const coldMs = performance.now() - coldStart;

  const warmStart = performance.now();
  const warmList = await service.listImportableThreads(new Set());
  const warmMs = performance.now() - warmStart;

  assert.equal(coldList.length, 220);
  assert.equal(warmList.length, 220);
  assert.equal((await service.listImportableThreads(new Set(), { limit: 15 })).length, 15);
  console.info(`[antigravity-import-bench] count=220 coldMs=${coldMs.toFixed(1)} warmMs=${warmMs.toFixed(1)}`);
});
