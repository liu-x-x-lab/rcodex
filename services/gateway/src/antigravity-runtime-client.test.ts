import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { AcpProcess } from "./acp/acp-process.js";
import { runAcpTurn } from "./acp/acp-turn-executor.js";
import { AntigravityRuntimeClient, type AntigravityRuntimeEvent } from "./antigravity-runtime-client.js";
import type { PlatformSpawn } from "./platform-command.js";

const fixture = fileURLToPath(new URL("../test-fixtures/antigravity-acp.mjs", import.meta.url));
const fakeSpawn = (mode: string): PlatformSpawn => (_command, args, options) =>
  spawn(process.execPath, [fixture, ...args, mode], options);

async function harness(t: TestContext) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "antigravity-acp-"));
  const runtimeClients: AntigravityRuntimeClient[] = [];
  t.after(async () => {
    await Promise.all(runtimeClients.map((runtime) => runtime.shutdown()));
    await rm(cwd, { recursive: true, force: true });
  });
  function runtime(mode = "resume", options: Partial<ConstructorParameters<typeof AntigravityRuntimeClient>[0]> = {}) {
    const instance = new AntigravityRuntimeClient({ spawn: fakeSpawn(mode), ...options });
    runtimeClients.push(instance);
    return instance;
  }
  return {
    cwd, runtime, trace: async () => (await readFile(path.join(cwd, "acp-trace.jsonl"), "utf8")).trim().split("\n").map(JSON.parse),
  };
}

function observe(runtime: AntigravityRuntimeClient) {
  const events: AntigravityRuntimeEvent[] = [];
  runtime.onEvent((event) => events.push(event));
  return {
    events,
    next<K extends AntigravityRuntimeEvent["type"]>(type: K): Promise<Extract<AntigravityRuntimeEvent, { type: K }>> {
      return new Promise((resolve) => runtime.onEvent((event) => {
        if (event.type === type) resolve(event as Extract<AntigravityRuntimeEvent, { type: K }>);
      }));
    },
  };
}

const input = (cwd: string, prompt: string, providerSessionId?: string, extra: Record<string, unknown> = {}) => ({
  cwd, prompt, providerSessionId, sessionId: "session", providerConfigId: "provider", onReady: () => {}, ...extra,
});

test("CLI 握手通过不代表已登录，明确区分未安装、版本错误和认证", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const auth = h.runtime("auth");
  assert.match((await auth.testConfig()).message!, /首次会话/);
  await assert.rejects(auth.startTurn(input(h.cwd, "hello")), { code: "auth" });
  assert.equal((await h.runtime("wrong-version").testConfig()).ok, false);
  const missing = new AntigravityRuntimeClient({ command: path.join(h.cwd, "missing-agy") });
  assert.match((await missing.testConfig()).message!, /找不到/);
});

test("跨进程续聊只传原生 ID 和新指令；支持 load 时过滤旧回放", { timeout: 5000 }, async (t) => {
  for (const mode of ["resume", "load"]) {
    await t.test(mode, async (t) => {
      const h = await harness(t);
      const original = h.runtime(mode);
      const finished = observe(original).next("finished");
      await original.startTurn(input(h.cwd, "first"));
      const first = await finished;
      assert.equal(first.status, "completed");
      await original.shutdown();
      const next = h.runtime(mode);
      const o = observe(next);
      const done = o.next("finished");
      await next.startTurn(input(h.cwd, "second", first.providerSessionId));
      assert.equal((await done).providerSessionId, first.providerSessionId);
      assert.equal(o.events.flatMap((e) => e.type === "output" ? [e.output.chunk] : []).join(""), "reply second");
      const trace = await h.trace();
      assert.deepEqual(trace.map((e) => e.method), ["session/new", "session/prompt", `session/${mode}`, "session/prompt"]);
      assert.notEqual(trace[0].pid, trace[2].pid);
      assert.deepEqual(trace[2].params, { cwd: h.cwd, mcpServers: [], sessionId: first.providerSessionId });
      assert.equal(trace[3].params.prompt[0].text, "second");
    });
  }
});

test("恢复不支持或请求失败时不尝试 load、新建或重发", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const original = h.runtime();
  const done = observe(original).next("finished");
  await original.startTurn(input(h.cwd, "first"));
  const { providerSessionId } = await done;
  await original.shutdown();
  for (const mode of ["none", "resume-fail"]) {
    await assert.rejects(h.runtime(mode).startTurn(input(h.cwd, "second", providerSessionId)), { code: "resume" });
  }
  assert.deepEqual((await h.trace()).map((e) => e.method), ["session/new", "session/prompt", "session/resume"]);
});

test("仅允许单次审批；拒绝工具后仍接收后续文本和终态", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime();
  const o = observe(runtime);
  let nativeId: string | undefined;
  for (const [prompt, decision, expected] of [
    ["approval-allow", "approved", "local-allow"],
    ["approval-no-title", "approved", "local-allow"],
    ["approval-deny", "rejected", "local-deny"],
    ["approval-unsafe", "rejected", "local-deny"],
  ] as const) {
    const permission = o.next("approval");
    const finished = o.next("finished");
    await runtime.startTurn(input(h.cwd, prompt, nativeId));
    const p = await permission;
    assert.equal(p.canApprove, prompt !== "approval-unsafe");
    assert.equal(runtime.resolvePermission(p.sessionId, "stale", p.requestId, "approved"), false);
    if (!p.canApprove) assert.equal(runtime.resolvePermission(p.sessionId, p.turnId, p.requestId, "approved"), false);
    assert.equal(runtime.resolvePermission(p.sessionId, p.turnId, p.requestId, decision), true);
    assert.equal(runtime.resolvePermission(p.sessionId, p.turnId, p.requestId, decision), false);
    const turn = await finished;
    assert.equal(turn.status, "completed");
    nativeId = turn.providerSessionId;
    const events = o.events.filter((e) => e.turnId === turn.turnId && e.type === "output");
    assert.ok(events.some((e) => e.type === "output" && e.output.eventType === "item/started"));
    assert.ok(events.some((e) => e.type === "output" && e.output.chunk === (decision === "approved" ? "allowed" : "continued after denial")));
    assert.equal((await h.trace()).filter((e) => e.method === "permission-result").at(-1).params.outcome.optionId, expected);
  }
});

test("停止先废弃旧审批，CLI 未响应 cancel 时收回子进程", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  let exit: Promise<unknown> | undefined;
  const runtime = h.runtime("ignore-cancel", { interruptMs: 100, spawn: (...args) => {
    const child = fakeSpawn("ignore-cancel")(...args);
    exit = once(child, "exit");
    return child;
  } });
  const o = observe(runtime);
  const permission = o.next("approval");
  const expired = o.next("approval-expired");
  const finished = o.next("finished");
  await runtime.startTurn(input(h.cwd, "approval-hold"));
  const p = await permission;
  await runtime.interruptSession(p.sessionId);
  assert.equal((await finished).status, "cancelled");
  assert.equal((await expired).requestId, p.requestId);
  assert.equal(runtime.resolvePermission(p.sessionId, p.turnId, p.requestId, "approved"), false);
  await exit;
  assert.equal((await h.trace()).filter((e) => e.method === "session/cancel").length, 1);
});

test("断线只报告未确认；进程空闲回收和容量限制不丢绑定", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  let exit: Promise<unknown> | undefined;
  const runtime = h.runtime("resume", { maxProcesses: 1, idleMs: 50, spawn: (...args) => {
    const child = fakeSpawn("resume")(...args);
    exit = once(child, "exit");
    return child;
  } });
  const o = observe(runtime);
  let finished = o.next("finished");
  await runtime.startTurn(input(h.cwd, "hang"));
  await assert.rejects(runtime.startTurn(input(h.cwd, "another")), { code: "busy" });
  assert.equal((await runtime.testConfig()).ok, false);
  await runtime.interruptSession("session");
  const interrupted = await finished;
  assert.equal(interrupted.status, "cancelled");
  await exit;
  finished = o.next("finished");
  await runtime.startTurn(input(h.cwd, "disconnect", interrupted.providerSessionId));
  const failed = await finished;
  assert.equal(failed.status, "failed");
  assert.match(failed.error!, /无法确认/);
  assert.equal(failed.providerSessionId, interrupted.providerSessionId);
});

test("ACP 等待审批超过空闲时限也不回收，回合完成后才关闭进程", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  let exit: Promise<unknown> | undefined;
  const idleMs = 50;
  const runtime = h.runtime("resume", { idleMs, spawn: (...args) => {
    const child = fakeSpawn("resume")(...args);
    exit = once(child, "exit");
    return child;
  } });
  const observer = observe(runtime);
  const approval = observer.next("approval");
  const finished = observer.next("finished");
  await runtime.startTurn(input(h.cwd, "approval"));
  const pending = await approval;
  await delay(3 * idleMs);
  assert.equal(observer.events.some((event) => event.type === "finished"), false);
  assert.equal(runtime.resolvePermission(pending.sessionId, pending.turnId, pending.requestId, "approved"), true);
  assert.equal((await finished).status, "completed");
  assert.ok(exit);
  await exit;
});

test("ACP 限制单条消息大小和单轮更新数量", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  for (const prompt of ["oversize", "too-many-updates"]) {
    const runtime = h.runtime();
    const o = observe(runtime);
    const done = o.next("finished");
    await runtime.startTurn(input(h.cwd, prompt));
    assert.equal((await done).status, "failed");
    assert.ok(o.events.length <= 8194);
  }
});


test("模型发现只创建配置会话并关闭；中止探测释放进程容量", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime("models", { cwd: h.cwd });
  const models = await runtime.discoverModels(new AbortController().signal);
  assert.deepEqual(models.map(model => model.id), ["model-a", "model-b"]);
  assert.deepEqual((await h.trace()).map(e => e.method), ["session/new", "session/close"]);
  const slow = h.runtime("models-hang-new", { cwd: h.cwd, maxProcesses: 1 });
  await assert.rejects(slow.discoverModels(AbortSignal.timeout(100)));
  assert.equal((await slow.testConfig()).ok, true);
});

test("指定模型在 prompt 前生效，同进程续聊复用，跨进程恢复重新设置", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  let runtime = h.runtime("models");
  let observer = observe(runtime);
  let done = observer.next("finished");
  await runtime.startTurn({ ...input(h.cwd, "first"), model: "model-b" });
  const first = await done;
  assert.equal(runtime.labelForModel("model-b"), "Model B");
  done = observer.next("finished");
  await runtime.startTurn({ ...input(h.cwd, "second", first.providerSessionId), model: "model-b" });
  await done;
  await runtime.shutdown();
  runtime = h.runtime("models"); observer = observe(runtime); done = observer.next("finished");
  await runtime.startTurn({ ...input(h.cwd, "third", first.providerSessionId), model: "model-b" });
  await done;
  const trace = await h.trace();
  assert.deepEqual(trace.map(e => e.method), ["session/new", "session/set_config_option", "session/prompt",
    "session/prompt", "session/resume", "session/set_config_option", "session/prompt"]);
  assert.equal(trace[1].params.value, "model-b");
});

test("不支持、无效或拒绝的模型不发送 prompt，回包未确认也失败", { timeout: 5000 }, async (t) => {
  for (const mode of ["resume", "models-reject", "models-unconfirmed", "models"]) {
    const h = await harness(t);
    const runtime = h.runtime(mode);
    await assert.rejects(runtime.startTurn({ ...input(h.cwd, "must-not-send"), model: mode === "models" ? "unknown" : "model-b" }));
    assert.ok(!(await h.trace()).some(e => e.method === "session/prompt"));
  }
});

test("模型切换在途与活动轮次期间都拒绝并发新轮，空闲后切换生效", { timeout: 5000 }, async (t) => {
  const h = await harness(t); const runtime = h.runtime("models-delay");
  const o = observe(runtime); let done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "first")); const first = await done;
  done = o.next("finished");
  const switching = runtime.startTurn({ ...input(h.cwd, "second", first.providerSessionId), model: "model-b" });
  await assert.rejects(runtime.startTurn(input(h.cwd, "racing", first.providerSessionId)), { code: "busy" });
  await switching;
  await done;
  const trace = await h.trace();
  assert.ok(trace.some((entry) => entry.method === "session/set_config_option" && entry.params.value === "model-b"));
  done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "hang", first.providerSessionId));
  await assert.rejects(runtime.startTurn({ ...input(h.cwd, "concurrent", first.providerSessionId), model: "model-a" }), { code: "busy" });
  await runtime.interruptSession("session"); await done;
});

test("CLI 配置通知刷新实际模型且跟随对应会话", { timeout: 5000 }, async (t) => {
  const h = await harness(t); const runtime = h.runtime("models"); const o = observe(runtime);
  const changed = o.next("model"); const done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "model-update"));
  assert.equal((await changed).model, "model-b"); await done;
});

test("agy 1.5.30 自动推进兼容 accept-edits，切换与恢复不重复创建", { timeout: 10000 }, async (t) => {
  const h = await harness(t);
  let runtime = h.runtime("permissions-1.5.30");
  let id: string | undefined;
  for (const permissionMode of ["auto", "auto", "ask", "auto", "full", "auto"]) {
    const done = observe(runtime).next("finished");
    await runtime.startTurn(input(h.cwd, "hello", id, { permissionMode }));
    const result = await done;
    assert.equal(result.status, "completed");
    id ??= result.providerSessionId;
    assert.equal(result.providerSessionId, id);
  }
  await runtime.shutdown();
  runtime = h.runtime("permissions-both");
  const done = observe(runtime).next("finished");
  await runtime.startTurn(input(h.cwd, "resume", id, { permissionMode: "auto" }));
  assert.equal((await done).providerSessionId, id);
  const trace = await h.trace();
  assert.equal(trace.filter(e => e.method === "session/new").length, 1);
  assert.deepEqual(trace.filter(e => e.method === "session/prompt").map(e => e.full),
    [false, false, false, false, true, false, false]);
  assert.deepEqual(trace.filter(e => e.params.configId === "mode").map(e => e.params.value),
    ["accept-edits", "default", "accept-edits", "accept-edits", "auto"]);
});

test("权限没有安全候选时禁止自动选择 plan 或 full", async (t) => {
  const h = await harness(t);
  const runtime = h.runtime("permissions-unsupported");
  await assert.rejects(runtime.startTurn(input(h.cwd, "hello", undefined, { permissionMode: "auto" })), { code: "failed" });
  assert.deepEqual((await h.trace()).map(e => e.method), ["session/new"]);
});

test("权限模式、原生思考档位和附件在同一 ACP 轮次生效", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const imagePath = path.join(h.cwd, "upload.png");
  await writeFile(imagePath, Buffer.from("png-data"));
  const runtime = h.runtime("permissions");
  const o = observe(runtime);
  const done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "first", undefined, {
    model: "model-b", reasoningEffort: "medium", permissionMode: "auto",
    attachments: [{ id: "image", originalName: "upload.png", mimeType: "image/png", size: 8,
      kind: "image", relativePath: "upload.png", absolutePath: imagePath }],
  }));
  await done;
  const prompt = (await h.trace()).find((entry) => entry.method === "session/prompt");
  assert.equal(prompt?.params.prompt[1]?.type, "image");
  assert.ok((await h.trace()).some((entry) => entry.method === "session/set_config_option"
    && entry.params.configId === "engine" && entry.params.value === "model-b"));
  assert.ok((await h.trace()).some((entry) => entry.method === "session/set_config_option"
    && entry.params.configId === "thought_level" && entry.params.value === "medium"));
  assert.ok((await h.trace()).some((entry) => entry.method === "session/set_config_option"
    && entry.params.configId === "mode" && entry.params.value === "auto"));
});

test("ACP 图片附件 mimeType 为 application/octet-stream 时按魔数归一化，HEIF 伪装图与非法格式回退为 resource_link", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const jpegPath = path.join(h.cwd, "shot.jpg");
  const heifPath = path.join(h.cwd, "fake.png");
  const unknownPath = path.join(h.cwd, "raw.bin");
  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const heifBytes = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
    0x6d, 0x69, 0x66, 0x31, 0x00, 0x00, 0x00, 0x00,
  ]);
  const unknownBytes = Buffer.from("not-an-image");
  await writeFile(jpegPath, jpegBytes);
  await writeFile(heifPath, heifBytes);
  await writeFile(unknownPath, unknownBytes);

  const runtime = h.runtime("permissions");
  const o = observe(runtime);
  const done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "check-images", undefined, {
    attachments: [
      { id: "img1", originalName: "shot.jpg", mimeType: "application/octet-stream", size: jpegBytes.length, kind: "image", relativePath: "shot.jpg", absolutePath: jpegPath },
      { id: "img2", originalName: "fake.png", mimeType: "application/octet-stream", size: heifBytes.length, kind: "image", relativePath: "fake.png", absolutePath: heifPath },
      { id: "img3", originalName: "raw.bin", mimeType: "application/octet-stream", size: unknownBytes.length, kind: "image", relativePath: "raw.bin", absolutePath: unknownPath },
    ],
  }));
  await done;

  const prompt = (await h.trace()).find((entry) => entry.method === "session/prompt");
  assert.equal(prompt?.params.prompt[1]?.type, "image");
  assert.equal(prompt?.params.prompt[1]?.mimeType, "image/jpeg");
  assert.equal(prompt?.params.prompt[2]?.type, "resource_link");
  assert.equal(prompt?.params.prompt[2]?.mimeType, "image/heif");
  assert.equal(prompt?.params.prompt[3]?.type, "resource_link");
});

test("full 权限启动参数和明确 stopReason 错误", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime("permissions");
  const o = observe(runtime);
  const done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "stop-max-tokens", undefined, { permissionMode: "full" }));
  const finished = await done;
  assert.equal(finished.status, "failed");
  assert.match(finished.error!, /最大输出长度/);
});

test("超长命令授权标题按 UTF-8 有界截断，不再静默取消轮次", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime();
  const o = observe(runtime);
  const permission = o.next("approval");
  const finished = o.next("finished");
  await runtime.startTurn(input(h.cwd, "approval-long-title"));
  const p = await permission;
  assert.equal(p.toolKind, "execute");
  assert.equal(p.canApprove, true);
  assert.ok(Buffer.byteLength(p.summary, "utf8") <= 1024);
  assert.ok(p.summary.endsWith("..."));
  assert.ok(p.command && p.command.includes("very-long-module-file-44.ts"));
  assert.ok(Buffer.byteLength(p.command!, "utf8") <= 4000);
  assert.equal(runtime.resolvePermission(p.sessionId, p.turnId, p.requestId, "approved"), true);
  const turn = await finished;
  assert.equal(turn.status, "completed");
  assert.equal((await h.trace()).filter((e) => e.method === "permission-result").at(-1).params.outcome.optionId, "local-allow");
});


test("normalizeAntigravityTurnTokenUsage 正确归一化单轮增量与缓存命中输入并兼容 UsageLedger", async () => {
  const { normalizeAntigravityTurnTokenUsage } = await import("./antigravity-runtime-client.js");
  const { UsageLedgerStore } = await import("./usage-ledger.js");

  const turn1 = normalizeAntigravityTurnTokenUsage({
    inputTokens: 10285,
    outputTokens: 20,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    thoughtTokens: 18,
    totalTokens: 10305,
  }, 1048576, 10285);
  const turn2 = normalizeAntigravityTurnTokenUsage({
    inputTokens: 2153,
    outputTokens: 21,
    cachedReadTokens: 8228,
    cachedWriteTokens: 0,
    thoughtTokens: 19,
    totalTokens: 10402,
  }, 1048576, 10381);

  assert.ok(turn1 && turn2);
  assert.equal(turn1.mode, "delta");
  assert.equal((turn2.turnUsage as { inputTokens: number }).inputTokens, 2153 + 8228);
  assert.equal((turn2.turnUsage as { cachedInputTokens: number }).cachedInputTokens, 8228);
  assert.equal((turn2.turnUsage as { reasoningOutputTokens: number }).reasoningOutputTokens, 19);
  assert.equal((turn2.last as { totalTokens: number }).totalTokens, 10381);
  assert.equal((turn2.last as { outputTokens: number }).outputTokens, 0);

  const ledger = new UsageLedgerStore();
  ledger.recordTimelineEntry({
    sequence: 1,
    message: {
      type: "session-output",
      sessionId: "s-agy",
      timestamp: "2026-11-26T08:50:00.000Z",
      payload: {
        sessionId: "s-agy",
        stream: "stdout",
        chunk: "",
        eventType: "thread/tokenUsage/updated",
        jsonPayload: { sourceProvider: "antigravity", turnId: "t1", tokenUsage: turn1 },
      },
    },
  });
  ledger.recordTimelineEntry({
    sequence: 2,
    message: {
      type: "session-output",
      sessionId: "s-agy",
      timestamp: "2026-11-26T08:51:00.000Z",
      payload: {
        sessionId: "s-agy",
        stream: "stdout",
        chunk: "",
        eventType: "thread/tokenUsage/updated",
        jsonPayload: { sourceProvider: "antigravity", turnId: "t2", tokenUsage: turn2 },
      },
    },
  });

  const snap = ledger.toSnapshot(true);
  const session = snap.sessions["s-agy"];
  assert.ok(session);
  // 首轮有效 10305 + 次轮有效 (2153 + 21 = 2174) = 12479；总消耗 10305 + 10402 = 20707
  assert.equal(session.totalTokens, 12479);
  assert.equal(session.rawTotalTokens, 20707);
});

test("空闲槽位超过 maxIdleSlots 自动淘汰，且探测可淘汰空闲/热待机让出容量", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const exits: Array<Promise<unknown>> = [];
  const runtime = h.runtime("models", {
    cwd: h.cwd,
    maxProcesses: 2,
    maxIdleSlots: 1,
    idleMs: 60_000,
    spawn: (...args) => {
      const child = fakeSpawn("models")(...args);
      exits.push(once(child, "exit"));
      return child;
    },
  });
  const o = observe(runtime);

  let done = o.next("finished");
  await runtime.startTurn({ ...input(h.cwd, "first"), sessionId: "s-1" });
  await done;

  // 第二个会话结束后，maxIdleSlots=1 应立即淘汰较早空闲的 s-1 进程，而非一直占用到 idleMs。
  done = o.next("finished");
  await runtime.startTurn({ ...input(h.cwd, "second"), sessionId: "s-2" });
  await done;
  await exits[0];

  // 单进程上限下，如果仅由空闲会话占满槽位，probeAuthStatus 与 discoverModels 也应淘汰空闲槽位成功执行。
  const tight = h.runtime("models", { cwd: h.cwd, maxProcesses: 1, idleMs: 60_000 });
  const oTight = observe(tight);
  const tightDone = oTight.next("finished");
  await tight.startTurn({ ...input(h.cwd, "idle"), sessionId: "s-tight" });
  await tightDone;
  const auth = await tight.probeAuthStatus();
  assert.equal(auth.loggedIn, true);
  const models = await tight.discoverModels(new AbortController().signal);
  assert.deepEqual(models.map((m) => m.id), ["model-a", "model-b"]);

  // 默认策略不人为截断 3 个以上空闲会话缓存：4 个会话在 maxProcesses=16 内均直接复用同进程不重连。
  const warmRuntime = h.runtime("models", { cwd: h.cwd, idleMs: 60_000 });
  const oWarm = observe(warmRuntime);
  let w1ProviderSessionId: string | undefined;
  for (const sid of ["w-1", "w-2", "w-3", "w-4"]) {
    const wDone = oWarm.next("finished");
    await warmRuntime.startTurn({ ...input(h.cwd, "first"), sessionId: sid });
    const finished = await wDone;
    if (sid === "w-1") w1ProviderSessionId = finished.providerSessionId;
  }
  const replay = oWarm.next("finished");
  await warmRuntime.startTurn({ ...input(h.cwd, "second", w1ProviderSessionId), sessionId: "w-1" });
  await replay;
  const traceMethods = (await h.trace()).map((e) => e.method);
  assert.equal(traceMethods.filter((m) => m === "session/resume" || m === "session/load").length, 0);
});

test("ACP 默认并发上限为 16，支持热调高/调低不中断运行中会话并在满载提示当前上限", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const defaultRuntime = h.runtime("models");
  assert.equal(defaultRuntime.getMaxProcesses(), 16);

  const runtime = h.runtime("resume", { cwd: h.cwd, maxProcesses: 1, idleMs: 60_000 });
  const o = observe(runtime);
  await runtime.startTurn({ ...input(h.cwd, "hang"), sessionId: "s-active" });

  // 1 路满载时应携带当前上限值与系统设置引导。
  await assert.rejects(
    runtime.startTurn({ ...input(h.cwd, "hang"), sessionId: "s-blocked" }),
    (err: unknown) =>
      err instanceof Error
      && (err as { code?: string }).code === "busy"
      && err.message.includes("1 路")
      && err.message.includes("CLI 并发上限"),
  );

  // 热调高至 2 路后无需重启即可发起第 2 路并发。
  runtime.setMaxProcesses(2);
  assert.equal(runtime.getMaxProcesses(), 2);
  await runtime.startTurn({ ...input(h.cwd, "hang"), sessionId: "s-second" });

  // 热调低回 1 路时不能强杀正在执行的 2 个会话。
  runtime.setMaxProcesses(1);
  assert.equal(runtime.getMaxProcesses(), 1);
  await assert.rejects(
    runtime.startTurn({ ...input(h.cwd, "hang"), sessionId: "s-third" }),
    { code: "busy" },
  );

  const done1 = o.next("finished");
  await runtime.interruptSession("s-active");
  await done1;
  const done2 = o.next("finished");
  await runtime.interruptSession("s-second");
  await done2;
});

test("ACP 轮次结束的 3M 整轮累计不会覆盖 usage_update 记录的当前上下文占用", { timeout: 5000 }, async (t) => {
  const h = await harness(t);
  const runtime = h.runtime();
  const o = observe(runtime);
  const done = o.next("finished");
  await runtime.startTurn(input(h.cwd, "context-vs-turn-usage"));
  assert.equal((await done).status, "completed");

  const tokenEvent = o.events.find(
    (event): event is Extract<AntigravityRuntimeEvent, { type: "output" }> =>
      event.type === "output" && event.output.eventType === "thread/tokenUsage/updated",
  );
  assert.ok(tokenEvent);
  const tokenUsage = tokenEvent.output.jsonPayload.tokenUsage as Record<string, any>;
  assert.equal(tokenUsage.modelContextWindow, 1_000_000);
  assert.equal(tokenUsage.last.totalTokens, 180_000);
  assert.equal(tokenUsage.turnUsage.totalTokens, 3_000_000);
  assert.equal(tokenUsage.total.totalTokens, 3_000_000);
});

test("ACP session/prompt 放开 60 分钟硬超时（timeout=0 不误杀）；普通控制调用仍保留超时保护", { timeout: 5000 }, async (t) => {
  const timeouts: Array<number | undefined> = [];
  let settled = false;
  const fakeSlot = {
    providerSessionId: "p-1",
    active: undefined as unknown,
    process: {
      call: async (_fn: (agent: unknown) => Promise<unknown>, timeout?: number) => {
        timeouts.push(timeout);
        await delay(20);
        return { stopReason: "end_turn" };
      },
    },
  };
  const fakeActive = {
    ready: { sessionId: "s-1", turnId: "t-1", providerSessionId: "p-1" },
    cancelled: false,
    steered: false,
    approvals: new Map(),
    elicitations: new Map(),
    output: { finish: () => {} },
    settle: () => { settled = true; },
  };
  fakeSlot.active = fakeActive;
  const events: Array<{ type: string; status?: string }> = [];
  await runAcpTurn(
    {
      profile: {
        provider: "antigravity",
        displayName: "Antigravity",
        buildSpawnArgs: () => [],
      } as never,
      idleMs: 1000,
      emit: (event) => events.push({ type: event.type, status: "status" in event ? event.status : undefined }),
      isCurrentSlot: () => true,
      onTurnSettled: () => {},
    },
    fakeSlot as never,
    fakeActive as never,
    [{ type: "text", text: "hi" }],
  );
  assert.deepEqual(timeouts, [0]);
  assert.equal(settled, true);
  assert.equal(events.at(-1)?.status, "completed");

  // 直接验证真实 AcpProcess.call(..., 0) 不启动 0ms 定时强杀。
  const proc = new AcpProcess(
    {
      provider: "antigravity",
      label: "Antigravity",
      buildSpawnArgs: () => [],
    } as never,
    "node",
    os.tmpdir(),
    { update: () => {}, permission: async () => ({ outcome: { outcome: "cancelled" } }), close: () => {} },
    (_cmd, _args, options) => spawn(process.execPath, ["-e", "setTimeout(()=>{}, 2000)"], options),
  );
  t.after(() => proc.close());
  const unboundedResult = await proc.call(async () => {
    await delay(25);
    return "ok";
  }, 0);
  assert.equal(unboundedResult, "ok");
  assert.equal(proc.alive, true);
  // 验证控制调用仍保留超时保护：真实 RPC 超时后 reject 并关闭子进程。
  await assert.rejects(
    proc.call((agent) => agent.request("ping", {}), 20),
    (err: unknown) => Boolean(err && typeof err === "object" && "code" in err && (err as { code?: string }).code === "timeout"),
  );
  assert.equal(proc.alive, false);
});
