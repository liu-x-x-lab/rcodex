import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { AcpRuntimeSettingsStore } from "./acp-runtime-settings-store.js";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import {
  consumeDeployPendingOnStartup,
  loadRuntimeBuildStamp,
  readDeployPending,
  writeDeployPending,
} from "./deploy-handoff.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import { TaskBotStore } from "./taskbot-store.js";

const execFileAsync = promisify(execFile);

test("构建印章解析与启动期内存冻结（改写磁盘不影响已加载印章）", async () => {
  const distDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-stamp-"));
  try {
    assert.equal(loadRuntimeBuildStamp(distDir), undefined);

    await fs.writeFile(
      path.join(distDir, ".build-stamp.json"),
      JSON.stringify({
        gitCommit: "18ae4411aaabbbcccdddeeefff00011122233344",
        shortCommit: "18ae4411",
        consoleV2Hash: "hash123",
        builtAt: "2026-12-04T12:11:05.000Z",
        gatewayVersion: "1.5.52",
      }),
      "utf8",
    );

    const frozen = loadRuntimeBuildStamp(distDir);
    assert.ok(frozen);
    assert.equal(frozen.shortCommit, "18ae4411");
    assert.equal(frozen.consoleV2Hash, "hash123");
    assert.equal(Object.isFrozen(frozen), true);

    // 模拟重编译覆盖磁盘 .build-stamp.json，内存冻结值应保持不变
    await fs.writeFile(
      path.join(distDir, ".build-stamp.json"),
      JSON.stringify({ gitCommit: "99999999000", shortCommit: "99999999", builtAt: "later" }),
      "utf8",
    );
    assert.equal(frozen.shortCommit, "18ae4411");
  } finally {
    await fs.rm(distDir, { recursive: true, force: true });
  }
});

test("deploy-pending.json 消费、推进 Ops lastSeenSeq、防重放单次只读核验与原子清理", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-handoff-"));
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-handoff-repo-"));
  try {
    const taskBotStore = new TaskBotStore(dataDir);
    await taskBotStore.ensureRoot();
    const { bot: leadBot } = await taskBotStore.createBot({
      name: "产品经理 · PM",
      provider: "codex",
      workspacePath: repoDir,
    });
    const { bot: opsBot } = await taskBotStore.createBot({
      name: "运维发布 · Ops",
      provider: "codex",
      workspacePath: repoDir,
    });

    const groupStore = new BotGroupStore(dataDir);
    await groupStore.ensureRoot();
    const group = await groupStore.createGroup({
      name: "设计研发群",
      workspacePath: repoDir,
      worktreeMode: "direct",
      members: [
        { botId: leadBot.id, role: "lead", handle: "lead" },
        { botId: opsBot.id, role: "ops", handle: "ops" },
      ],
      orchestration: { taskIsolationMode: "legacy" },
    });

    // 模拟管理员第 240 条批准消息，且旧 Ops 会话停留在 lastSeenSeq=238
    await groupStore.saveMemberSession(group.id, {
      botId: opsBot.id,
      sessionId: "old-ops-sess",
      provider: "codex",
      bootstrapHash: "old-hash",
      lastSeenSeq: 238,
      turnCount: 3,
      updatedAt: new Date().toISOString(),
    });

    const promptsSeen: string[] = [];
    const fakeSessions = {
      startSession: async (input: { prompt: string; title?: string; workspacePath: string }) => {
        promptsSeen.push(input.prompt);
        const id = `verify_sess_${promptsSeen.length}`;
        const session = {
          id,
          sessionType: "development",
          title: input.title ?? id,
          status: "completed",
          provider: "codex",
          workspacePath: input.workspacePath,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          events: [],
          approvals: [],
        } as unknown as RemoteSession;
        return session;
      },
      getSessionById: () => undefined,
      waitForSessionTerminal: async (id: string) => ({ id, status: "completed" } as unknown as RemoteSession),
      listRecentSessionEvents: (id: string) => [
        {
          seq: 1,
          message: {
            type: "session-output",
            sessionId: id,
            payload: {
              eventType: "item/completed",
              jsonPayload: {
                item: { type: "agentMessage", phase: "final_answer", text: "只读核验通过，PID 运行正常。" },
              },
            },
          },
        } as unknown as SessionTimelineEntry,
      ],
      interruptSession: async () => undefined,
      resolveApproval: async () => undefined,
      onSessionEvent: (_l: (m: ServerMessage) => void) => () => {},
    };

    const bgService = new BotGroupService({
      store: groupStore,
      taskBotStore,
      sessions: fakeSessions,
    });

    const nowMs = Date.parse("2026-12-04T12:11:00.000Z");
    await writeDeployPending(dataDir, {
      version: 1,
      handoffId: "dp_test_1",
      targetCommit: "18ae4411aaabbb",
      groupId: group.id,
      sourceSeq: 240,
      opsBotId: opsBot.id,
      phase: "restarting",
      requestedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + 300_000).toISOString(),
    });

    const first = await consumeDeployPendingOnStartup({
      dataDirectoryPath: dataDir,
      runningCommit: "18ae4411",
      currentPid: 998877,
      now: () => new Date(nowMs + 5_000),
      onVerified: async (rec, meta) => {
        await bgService.handleDeployPendingCompleted(rec, meta);
      },
    });
    assert.equal(first.consumed, true);
    assert.equal(first.reason, "completed");

    await bgService.waitForIdle();

    // 验证 deploy-pending.json 已原子清理，且二次消费零副作用
    assert.equal(await readDeployPending(dataDir), null);
    const second = await consumeDeployPendingOnStartup({
      dataDirectoryPath: dataDir,
      runningCommit: "18ae4411",
      now: () => new Date(nowMs + 10_000),
      onVerified: async () => {
        throw new Error("should not be called twice");
      },
    });
    assert.equal(second.consumed, false);
    assert.equal(second.reason, "none");

    // 验证 Ops lastSeenSeq 已推进 >= 240，公屏有重启回执且验收回合含只读硬护栏
    const updatedSessions = await groupStore.getMemberSessions(group.id);
    assert.ok((updatedSessions[opsBot.id]?.lastSeenSeq ?? 0) >= 240);
    const feed = await groupStore.queryMessages(group.id, { limit: 20 });
    assert.equal(
      feed.messages.some((m) => m.kind === "stage_event" && m.content.includes("计划内重启完成")),
      true,
    );
    assert.equal(promptsSeen.length, 1);
    assert.match(promptsSeen[0]!, /\[SYSTEM: DEPLOY_HANDOFF_VERIFIED\]/);
    assert.match(promptsSeen[0]!, /严禁再次执行 git merge \/ git push \/ build \/ restart/);

    // 验证超过 5 分钟 TTL 的过期记录自动清理且不发送消息
    await writeDeployPending(dataDir, {
      version: 1,
      handoffId: "dp_expired_1",
      targetCommit: "18ae4411",
      groupId: group.id,
      phase: "restarting",
      requestedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + 10_000).toISOString(),
    });
    const expiredRes = await consumeDeployPendingOnStartup({
      dataDirectoryPath: dataDir,
      runningCommit: "18ae4411",
      now: () => new Date(nowMs + 400_000),
      onVerified: async () => {
        throw new Error("expired handoff must not trigger onVerified");
      },
    });
    assert.equal(expiredRes.consumed, false);
    assert.equal(expiredRes.reason, "expired");
    assert.equal(await readDeployPending(dataDir), null);

    bgService.dispose();
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(repoDir, { recursive: true, force: true });
  }
});

test("gateway_service.sh check-idempotent 与 restart --async 同 Commit 快速幂等短路", async () => {
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sh-repo-"));
  const dataDir = path.join(repoDir, "services", "gateway", "data");
  await fs.mkdir(dataDir, { recursive: true });
  await execFileAsync("git", ["init"], { cwd: repoDir });
  await execFileAsync("git", ["config", "user.name", "Test"], { cwd: repoDir });
  await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
  await fs.writeFile(path.join(repoDir, "README.md"), "hello\n", "utf8");
  await execFileAsync("git", ["add", "README.md"], { cwd: repoDir });
  await execFileAsync("git", ["commit", "-m", "init"], { cwd: repoDir });
  const { stdout: headOut } = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: repoDir });
  const headCommit = headOut.trim();
  const shortCommit = headCommit.slice(0, 8);

  const mockServer = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        ok: true,
        gatewayName: "Test",
        gatewayVersion: "1.5.52",
        runningCommit: shortCommit,
        startedAt: new Date().toISOString(),
      }),
    );
  });
  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", () => resolve()));

  try {
    const addr = mockServer.address();
    assert.ok(addr && typeof addr === "object");
    const healthUrl = `http://127.0.0.1:${addr.port}/healthz`;
    const scriptPath = path.resolve(process.cwd(), "../../scripts/gateway_service.sh");
    // 兼容从仓库根或 services/gateway 执行测试时的路径解析
    const resolvedScript = await fs
      .stat(scriptPath)
      .then(() => scriptPath)
      .catch(() => path.resolve(process.cwd(), "scripts/gateway_service.sh"));

    const commonEnv = {
      ...process.env,
      RCODEX_ROOT_DIR: repoDir,
      GATEWAY_DATA_DIR: dataDir,
      RCODEX_HEALTH_URL: healthUrl,
      RCODEX_SKIP_BUILD: "true",
    };

    // 1. /healthz runningCommit 与 targetCommit 一致时 <2s 返回 ALREADY_DEPLOYED
    const startMs = Date.now();
    const checkRes = await execFileAsync(
      "bash",
      [resolvedScript, "check-idempotent", headCommit],
      { env: commonEnv, timeout: 5000 },
    );
    assert.match(checkRes.stdout, /ALREADY_DEPLOYED/);
    assert.ok(Date.now() - startMs < 2000);

    // 2. restart --async --target-commit 同 commit 直接幂等短路返回 ALREADY_DEPLOYED（0 构建、0 重启）
    const restartShort = await execFileAsync(
      "bash",
      [resolvedScript, "restart", "--async", "--target-commit", shortCommit],
      { env: commonEnv, timeout: 5000 },
    );
    assert.match(restartShort.stdout, /ALREADY_DEPLOYED/);

    // 3. 即使无健康端口，未过期 deploy-pending.json restarting 锁也会在 <2s 内短路返回 DEPLOY_IN_PROGRESS
    await writeDeployPending(dataDir, {
      version: 1,
      handoffId: "dp_lock_test",
      targetCommit: headCommit,
      phase: "restarting",
      requestedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 180_000).toISOString(),
    });
    const lockShort = await execFileAsync(
      "bash",
      [resolvedScript, "check-idempotent", headCommit],
      { env: { ...commonEnv, RCODEX_HEALTH_URL: "http://127.0.0.1:9/healthz" }, timeout: 5000 },
    );
    assert.match(lockShort.stdout, /DEPLOY_IN_PROGRESS/);
  } finally {
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    await fs.rm(repoDir, { recursive: true, force: true });
  }
});

test("gateway_service.sh 在隔离 HOME 下回退 getent passwd 宿主目录定位 gateway.env 并透传给 restart worker", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sh-home-"));
  const isolatedHome = path.join(tmpDir, "antigravity-profiles", "acct-test");
  const realHome = path.join(tmpDir, "real-home");
  const customHome = path.join(tmpDir, "custom-home");
  const fakeBin = path.join(tmpDir, "bin");
  const workerArgsFile = path.join(tmpDir, "worker-args.txt");

  try {
    await fs.mkdir(isolatedHome, { recursive: true });
    await fs.mkdir(path.join(realHome, ".rcodex", "gateway"), { recursive: true });
    await fs.mkdir(path.join(realHome, ".claude"), { recursive: true });
    await fs.mkdir(path.join(customHome, ".rcodex", "gateway"), { recursive: true });
    await fs.mkdir(path.join(customHome, ".claude"), { recursive: true });
    await fs.mkdir(fakeBin, { recursive: true });

    await fs.writeFile(
      path.join(realHome, ".rcodex", "gateway", "gateway.env"),
      "GATEWAY_PORT=19787\n",
      "utf8",
    );
    await fs.writeFile(
      path.join(realHome, ".claude", "rcodex-provider.env"),
      "TEST_PROVIDER_TAG=real_home_loaded\n",
      "utf8",
    );
    await fs.writeFile(
      path.join(customHome, ".rcodex", "gateway", "gateway.env"),
      "GATEWAY_PORT=19888\n",
      "utf8",
    );

    const writeExe = async (name: string, body: string) => {
      const p = path.join(fakeBin, name);
      await fs.writeFile(p, body, "utf8");
      await fs.chmod(p, 0o755);
    };
    await writeExe(
      "getent",
      `#!/usr/bin/env bash\necho "tester:x:$(id -u):$(id -g)::${realHome}:/bin/bash"\n`,
    );
    await writeExe("systemctl", "#!/usr/bin/env bash\nexit 1\n");
    await writeExe(
      "setsid",
      `#!/usr/bin/env bash\nshift\nprintf '%s\\n' "$@" > "${workerArgsFile}"\n`,
    );

    const scriptPath = path.resolve(process.cwd(), "../../scripts/gateway_service.sh");
    const resolvedScript = await fs
      .stat(scriptPath)
      .then(() => scriptPath)
      .catch(() => path.resolve(process.cwd(), "scripts/gateway_service.sh"));

    const cleanBaseEnv: NodeJS.ProcessEnv = {
      PATH: `${fakeBin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
      RCODEX_GATEWAY_SERVICE_LIBRARY_ONLY: "true",
      GATEWAY_RESTART_LOG_FILE: path.join(tmpDir, "restart.log"),
    };

    // 1. 隔离 HOME 无 gateway.env -> 自动回退到 getent passwd 返回的 realHome，清理漂移 XDG_* 并向 worker 透传干净环境
    const driftedProfileDir = path.join(tmpDir, "antigravity-profiles", "acct-drifted");
    const resIsolated = await execFileAsync(
      "bash",
      [
        "-c",
        `source "${resolvedScript}"; launch_restart_worker "${tmpDir}/ack" "${tmpDir}/status"; printf '%s|%s|%s|%s|%s|%s|%s|%s|%s' "$USER_HOME" "$HOME" "$GATEWAY_ENV_FILE" "$PORT" "$CLAUDE_HOME" "\${TEST_PROVIDER_TAG:-}" "\${XDG_CONFIG_HOME:-}" "\${XDG_DATA_HOME:-}" "\${XDG_RUNTIME_DIR:-}"`,
      ],
      {
        env: {
          ...cleanBaseEnv,
          HOME: isolatedHome,
          USERPROFILE: driftedProfileDir,
          XDG_CONFIG_HOME: path.join(driftedProfileDir, ".config"),
          XDG_DATA_HOME: path.join(driftedProfileDir, ".local", "share"),
          XDG_CACHE_HOME: path.join(driftedProfileDir, ".cache"),
          XDG_STATE_HOME: path.join(driftedProfileDir, ".local", "state"),
          XDG_RUNTIME_DIR: path.join(driftedProfileDir, "run"),
        },
        timeout: 5000,
      },
    );
    const [outUserHome, outHome, outEnvFile, outPort, outClaudeHome, outTag, outXdgConfig, outXdgData, outXdgRuntime] =
      resIsolated.stdout.split("|");
    assert.equal(outUserHome, realHome);
    assert.equal(outHome, realHome);
    assert.equal(outEnvFile, `${realHome}/.rcodex/gateway/gateway.env`);
    assert.equal(outPort, "19787");
    assert.equal(outClaudeHome, `${realHome}/.claude`);
    assert.equal(outTag, "real_home_loaded");
    assert.equal(outXdgConfig, "");
    assert.equal(outXdgData, "");
    assert.equal(outXdgRuntime?.includes("antigravity-profiles"), false);
    const workerArgs = await fs.readFile(workerArgsFile, "utf8");
    assert.match(workerArgs, new RegExp(`^HOME=${realHome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    assert.match(workerArgs, /^XDG_CONFIG_HOME$/m);
    assert.doesNotMatch(workerArgs, /antigravity-profiles/);

    // 1b. 即便 HOME 已是 realHome，只要继承了 antigravity-profiles 的 XDG_* 也必须一并清理
    const resDriftedXdgOnly = await execFileAsync(
      "bash",
      [
        "-c",
        `source "${resolvedScript}"; printf '%s|%s|%s|%s' "\${XDG_CONFIG_HOME:-}" "\${XDG_DATA_HOME:-}" "\${USERPROFILE:-}" "\${XDG_RUNTIME_DIR:-}"`,
      ],
      {
        env: {
          ...cleanBaseEnv,
          HOME: realHome,
          USERPROFILE: driftedProfileDir,
          XDG_CONFIG_HOME: path.join(driftedProfileDir, ".config"),
          XDG_DATA_HOME: path.join(driftedProfileDir, ".local", "share"),
          XDG_RUNTIME_DIR: path.join(driftedProfileDir, "run"),
        },
        timeout: 5000,
      },
    );
    const [dxConfig, dxData, dxUserProfile, dxRuntime] = resDriftedXdgOnly.stdout.split("|");
    assert.equal(dxConfig, "");
    assert.equal(dxData, "");
    assert.equal(dxUserProfile, "");
    assert.equal(dxRuntime?.includes("antigravity-profiles"), false);

    // 2. HOME 下自带 gateway.env -> 保留该 HOME 不误覆盖
    const resCustom = await execFileAsync(
      "bash",
      [
        "-c",
        `source "${resolvedScript}"; printf '%s|%s|%s|%s' "$USER_HOME" "$HOME" "$GATEWAY_ENV_FILE" "$PORT"`,
      ],
      { env: { ...cleanBaseEnv, HOME: customHome }, timeout: 5000 },
    );
    assert.equal(
      resCustom.stdout,
      `${customHome}|${customHome}|${customHome}/.rcodex/gateway/gateway.env|19888`,
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("验收链按创建时上限接力，自动路由与显式委派一致，普通群聊独立", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-verify-hops-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const settings = new AcpRuntimeSettingsStore(path.join(dir, "runtime.json"));
  const taskBotStore = new TaskBotStore(dir);
  const store = new BotGroupStore(dir);
  await taskBotStore.ensureRoot();
  await store.ensureRoot();
  const { bot: ops } = await taskBotStore.createBot({ name: "Ops", provider: "codex" });
  const { bot: lead } = await taskBotStore.createBot({ name: "Lead", provider: "codex" });
  const group = await store.createGroup({
    name: "验收测试群",
    members: [{ botId: ops.id, role: "ops", handle: "ops" }, { botId: lead.id, role: "lead", handle: "lead" }],
    orchestration: {
      taskIsolationMode: "legacy",
      autonomousEnabled: true, maxAutonomousHops: 1, autoRouteProviderConfigId: "fake", autoRouteModel: "router",
    },
  });
  const prompts: string[] = [];
  const decisions: string[] = [];
  const answers = new Map<string, string>();
  let auto = false;
  const service = new BotGroupService({
    store, taskBotStore,
    getDeployVerificationMaxHops: () => settings.snapshot().deployVerificationMaxHops,
    providers: {
      list: () => [],
      get: () => ({ id: "fake", type: "openai-compatible", enabled: true, displayName: "Fake",
        baseUrl: "https://example.invalid/v1", apiKey: "fixture", defaultModel: "router" } as never),
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      decisions.push(body.messages.find((m: { role: string }) => m.role === "user").content);
      const content = JSON.stringify({ handoffs: [{ botId: ops.id, task: "复查健康状态" }] });
      return Response.json({ choices: [{ message: { content } }] });
    },
    sessions: {
      startSession: async input => {
        prompts.push(input.prompt);
        const id = "verify_" + answers.size;
        if (auto && prompts.length === 1) settings.update({ deployVerificationMaxHops: 1 });
        const to = input.title?.includes("Ops") ? "lead" : "ops";
        const action = JSON.stringify({ action: "delegate", handoffs: [{ to, task: "复核本次运行状态" }] });
        answers.set(id, auto && prompts.length === 2 ? "初验已完成，需要运维复查健康状态。"
          : "状态已核对。\n```botgroup-action\n" + action + "\n```");
        return { id, status: "completed", provider: "codex" } as RemoteSession;
      },
      getSessionById: () => undefined,
      waitForSessionTerminal: async id => ({ id, status: "completed" }) as RemoteSession,
      listRecentSessionEvents: id => [{
        message: {
          type: "session-output", sessionId: id, timestamp: new Date().toISOString(),
          payload: {
            sessionId: id, stream: "event", eventType: "item/completed",
            jsonPayload: { item: { type: "agentMessage", phase: "final_answer", text: answers.get(id) } },
          },
        },
      }],
      interruptSession: async () => undefined, resolveApproval: async () => undefined, onSessionEvent: () => () => {},
    },
  });
  t.after(() => service.dispose());
  const verify = async (limit: number) => {
    prompts.length = 0;
    await service.handleDeployPendingCompleted({
      version: 1, handoffId: "dp_" + limit, targetCommit: "18ae4411", groupId: group.id, opsBotId: ops.id,
      phase: "verifying", requestedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 300000).toISOString(),
    }, { commitMatched: true, runningCommit: "18ae4411", newPid: 101 });
    await service.waitForIdle();
    assert.equal(prompts.length, limit);
    for (const prompt of prompts) assert.match(prompt, /严禁再次执行 git merge \/ git push \/ build \/ restart/);
    const feed = await store.queryMessages(group.id, { limit: 50 });
    const guard = feed.messages.filter(m => m.meta?.autonomousGuard === "max_hops").at(-1);
    assert.ok(guard?.content.includes(`（${limit} 步）`));
  };
  await verify(2);
  settings.update({ deployVerificationMaxHops: 6 });
  auto = true;
  await verify(6);
  assert.ok(decisions.some(text => text.includes("当前接力步数：2/6")));
  auto = false;
  await verify(1);
  settings.update({ deployVerificationMaxHops: 6 });
  prompts.length = 0;
  await service.sendGroupMessage(group.id, { content: "@ops 核对普通任务" });
  await service.waitForIdle();
  assert.equal(prompts.length, 1);
});
