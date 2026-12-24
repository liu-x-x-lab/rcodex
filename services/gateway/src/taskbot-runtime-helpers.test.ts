import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { verifyTaskBotWebhookSignature } from "./taskbot-auth.js";
import { buildTaskBotPrompt, summarizeMarkdown } from "./taskbot-prompt.js";
import { TaskBotStore } from "./taskbot-store.js";
import { TaskBotWebhookDispatcher } from "./taskbot-webhook.js";
import {
  captureWorkspaceBaseline,
  hasValidGitHead,
  inspectWorkspaceChanges,
  isPathWithinOrEqual,
  pathComparisonKey,
  prepareTaskWorktree,
  removeTaskWorktree,
} from "./taskbot-worktree.js";

const execFileAsync = promisify(execFile);

test("taskbot-prompt: builds analyze & execute prompts with SOUL, MEMORY, knowledge index and confirmations", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-taskbot-prompt-"));
  const store = new TaskBotStore(tempDir);
  try {
    const { bot } = await store.createBot({
      id: "dev-bot",
      name: "研发助手",
      template: "dev-assistant",
      repoKnowledgePaths: ["docs/arch.md"],
    });
    await store.writeKnowledgeFile("dev-bot", "guide/release.md", "# 发版检查清单\n务必先跑单测");
    const coreFiles = await store.readCoreFiles("dev-bot");
    const knowledgeFiles = await store.listKnowledgeFiles("dev-bot");

    const analyzePrompt = buildTaskBotPrompt({
      bot,
      botHomeDir: store.botDir("dev-bot"),
      coreFiles,
      knowledgeFiles,
      stage: "analyze",
      taskId: "tb_1",
      inputMarkdown: "汇总群里反馈的 2 个 bug",
      source: { platform: "fulcrum", conversationTitle: "核心研发群", senderName: "管理员A" },
    });
    assert.match(analyzePrompt, /严格禁止修改任何代码文件/);
    assert.match(analyzePrompt, /guide\/release\.md/);
    assert.match(analyzePrompt, /docs\/arch\.md/);
    assert.match(analyzePrompt, /核心研发群/);
    const expectedOutputsDir = `${path.join(store.botDir("dev-bot"), "outputs")}${path.sep}`;
    assert.ok(analyzePrompt.includes(`默认交付目录: ${expectedOutputsDir}`));
    assert.ok(analyzePrompt.includes("严禁写入 `/tmp` 或污染绑定代码仓库根目录"));
    assert.ok(analyzePrompt.includes("file://"));

    const executePrompt = buildTaskBotPrompt({
      bot,
      botHomeDir: store.botDir("dev-bot"),
      coreFiles,
      knowledgeFiles,
      stage: "execute",
      taskId: "tb_1",
      inputMarkdown: "汇总群里反馈的 2 个 bug",
      planMarkdown: "## 优先级\n- P0: 修复登录超时",
      confirmations: [{ action: "confirm", note: "只做 P0", operator: "管理员A", at: "2026-12-01T08:00:00Z" }],
      worktreeBranch: "taskbot/dev-bot/tb_1",
    });
    assert.match(executePrompt, /管理员已确认，开始正式执行/);
    assert.match(executePrompt, /taskbot\/dev-bot\/tb_1/);
    assert.match(executePrompt, /只做 P0/);
    assert.match(executePrompt, /修复登录超时/);

    const summary = summarizeMarkdown("# 标题\n\n```ts\nconst a = 1;\n```\n修复了[登录问题](https://example.com)。", 40);
    assert.equal(summary, "标题 [代码块] 修复了登录问题。");
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("taskbot-worktree: 只读任务排除历史提交与既有脏文件", async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "taskbot-delta-"));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileAsync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", ...args], { cwd });
  const write = (name: string, content: string) => fs.writeFile(path.join(cwd, name), content);
  await git("init");
  await write("tracked", "initial");
  await git("add", ".");
  await git("commit", "-m", "init");
  await write("history", "old");
  await git("add", ".");
  await git("commit", "-m", "history");
  await write("tracked", "dirty");
  await write("草稿 文件", "old");
  await write("staged", "existing");
  await git("add", "staged");
  const before = await captureWorkspaceBaseline(cwd);
  assert.ok(before);
  assert.deepEqual(await inspectWorkspaceChanges(cwd, before), []);
  await write("tracked", "other");
  await write("草稿 文件", "new");
  await write("新增 file", "new");
  assert.deepEqual((await inspectWorkspaceChanges(cwd, before)).sort(), ["tracked", "新增 file", "草稿 文件"]);
  assert.deepEqual(await inspectWorkspaceChanges(cwd, undefined), []);

  const preCommit = await captureWorkspaceBaseline(cwd);
  for (const name of ["one", "two"]) {
    await write(name, "committed");
    await git("add", name);
    await git("commit", "-m", name, "--", name);
  }
  assert.deepEqual(await inspectWorkspaceChanges(cwd, preCommit), ["one", "two"]);

  // 旧脏文件超过展示上限时，仍应定位排在末尾的新文件。
  await Promise.all(Array.from({ length: 205 }, (_, i) => write("a" + i, "old")));
  const crowded = await captureWorkspaceBaseline(cwd);
  await write("z-last", "new");
  assert.deepEqual(await inspectWorkspaceChanges(cwd, crowded), ["z-last"]);
});

test("taskbot-worktree: creates isolated git worktree, inspects changes, and falls back for non-git dir", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-taskbot-wt-"));
  const repoDir = path.join(tempDir, "repo");
  const plainDir = path.join(tempDir, "plain");
  const wtRoot = path.join(tempDir, "_worktrees");
  try {
    await fs.mkdir(repoDir, { recursive: true });
    await fs.mkdir(plainDir, { recursive: true });
    await execFileAsync("git", ["init"], { cwd: repoDir });
    await execFileAsync("git", ["config", "user.name", "Test Bot"], { cwd: repoDir });
    await execFileAsync("git", ["config", "user.email", "bot@example.com"], { cwd: repoDir });
    await fs.writeFile(path.join(repoDir, "README.md"), "# Demo\n");
    await execFileAsync("git", ["add", "."], { cwd: repoDir });
    await execFileAsync("git", ["commit", "-m", "init"], { cwd: repoDir });

    const prepared = await prepareTaskWorktree({
      repoWorkspacePath: repoDir,
      worktreesRoot: wtRoot,
      botId: "dev-bot",
      taskId: "tb_wt1",
    });
    assert.equal(prepared.usedWorktree, true);
    assert.equal(prepared.gitBranch, "taskbot/dev-bot/tb_wt1");
    assert.ok(prepared.workspacePath.startsWith(wtRoot));

    const baseline = await captureWorkspaceBaseline(prepared.workspacePath);
    await fs.writeFile(path.join(prepared.workspacePath, "feature.txt"), "hello\n");
    const changed = await inspectWorkspaceChanges(prepared.workspacePath, baseline);
    assert.ok(changed.includes("feature.txt"));

    // 原仓库保持干净
    const origStatus = (await execFileAsync("git", ["status", "--porcelain"], { cwd: repoDir })).stdout.trim();
    assert.equal(origStatus, "");

    await removeTaskWorktree(prepared.repoRoot!, prepared.workspacePath);

    // 非 Git 目录自动安全降级
    const fallback = await prepareTaskWorktree({
      repoWorkspacePath: plainDir,
      worktreesRoot: wtRoot,
      botId: "dev-bot",
      taskId: "tb_wt2",
    });
    assert.equal(fallback.usedWorktree, false);
    assert.equal(fallback.workspacePath, plainDir);
    assert.equal(fallback.fallbackReason, "not_a_git_repository");
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("taskbot-worktree: 空仓库回退原目录，并识别 Windows 路径大小写与 junction 边界", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-taskbot-wt-edge-"));
  const emptyRepo = path.join(tempDir, "empty-repo");
  const worktreesRoot = path.join(tempDir, "_worktrees");
  const outside = path.join(tempDir, "outside");
  try {
    await fs.mkdir(emptyRepo, { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(outside, "keep.txt"), "keep\n", "utf8");
    await execFileAsync("git", ["init"], { cwd: emptyRepo });

    assert.equal(await hasValidGitHead(emptyRepo), false);
    const fallback = await prepareTaskWorktree({
      repoWorkspacePath: emptyRepo,
      worktreesRoot,
      botId: "dev-bot",
      taskId: "tb_empty",
    });
    assert.equal(fallback.usedWorktree, false);
    assert.equal(fallback.workspacePath, emptyRepo);
    assert.equal(fallback.fallbackReason, "git_head_unavailable");

    assert.equal(isPathWithinOrEqual("C:\\Repo", "c:\\repo\\apps", "win32"), true);
    assert.equal(isPathWithinOrEqual("C:\\Repo", "c:\\repo-other", "win32"), false);
    assert.equal(pathComparisonKey("C:\\Repo", "win32"), pathComparisonKey("c:\\repo", "win32"));
    assert.equal(isPathWithinOrEqual("C:\\", "c:\\repo", "win32"), true);
    assert.equal(isPathWithinOrEqual("C:\\", "d:\\repo", "win32"), false);
    assert.equal(isPathWithinOrEqual("/", "/repo", "linux"), true);

    const linkedWorktree = path.join(worktreesRoot, "dev-bot-tb_link");
    await fs.mkdir(worktreesRoot, { recursive: true });
    await fs.symlink(outside, linkedWorktree, process.platform === "win32" ? "junction" : "dir");
    await removeTaskWorktree(tempDir, linkedWorktree);
    assert.equal(await fs.lstat(linkedWorktree).then(() => true).catch(() => false), false);
    assert.equal(await fs.readFile(path.join(outside, "keep.txt"), "utf8"), "keep\n");
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("taskbot-worktree: 清除悬空链接后可以创建任务工作树", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-taskbot-wt-dangling-"));
  const repoDir = path.join(tempDir, "repo");
  const worktreesRoot = path.join(tempDir, "_worktrees");
  const outside = path.join(tempDir, "removed-target");
  const targetDir = path.join(worktreesRoot, "dev-bot-tb_dangling");
  try {
    await fs.mkdir(repoDir);
    await fs.mkdir(worktreesRoot);
    await fs.mkdir(outside);
    await fs.symlink(outside, targetDir, process.platform === "win32" ? "junction" : "dir");
    await fs.rmdir(outside);
    assert.equal((await fs.lstat(targetDir)).isSymbolicLink(), true);
    await assert.rejects(fs.stat(targetDir), { code: "ENOENT" });
    await execFileAsync("git", ["init", "-b", "main"], { cwd: repoDir });
    await execFileAsync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "init"], { cwd: repoDir });

    const prepared = await prepareTaskWorktree({ repoWorkspacePath: repoDir, worktreesRoot, botId: "dev-bot", taskId: "tb_dangling" });
    assert.equal(prepared.usedWorktree, true);
    assert.equal(prepared.workspacePath, targetDir);
    assert.equal((await fs.lstat(targetDir)).isDirectory(), true);
    await assert.rejects(fs.lstat(outside), { code: "ENOENT" });
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("taskbot-webhook: signs payloads with HMAC, retries 5xx, does not retry 400, and logs hooks.jsonl", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-taskbot-hook-"));
  const store = new TaskBotStore(tempDir);
  try {
    const { bot } = await store.createBot({
      id: "hook-bot",
      name: "Webhook 测试助手",
      webhook: { enabled: true, url: "https://fulcrum.example/callback" },
      webhookSecret: "top-secret-key",
    });
    const secrets = await store.getSecrets("hook-bot");
    const task = await store.createTask(
      "hook-bot",
      {
        title: "测试回调",
        status: "awaiting_confirmation",
        executionMode: "plan-then-execute",
        stage: "analyze",
        trigger: "hook",
        changedFiles: [],
        confirmations: [],
        revisionCount: 0,
      },
      "测试输入",
    );

    let callCount = 0;
    let verifiedSignature = false;
    const dispatcher = new TaskBotWebhookDispatcher({
      store,
      sleepImpl: async () => undefined,
      fetchImpl: async (_url, init) => {
        callCount += 1;
        const headers = init?.headers as Record<string, string>;
        const rawBody = String(init?.body ?? "");
        verifiedSignature = verifyTaskBotWebhookSignature(
          "top-secret-key",
          headers["X-TaskBot-Timestamp"]!,
          rawBody,
          headers["X-TaskBot-Signature"],
        );
        if (callCount === 1) {
          return new Response("upstream error", { status: 502 });
        }
        return new Response("ok", { status: 200 });
      },
    });

    const record = await dispatcher.deliver({
      bot,
      secrets,
      taskId: task.id,
      event: "task.plan_ready",
      payload: { taskId: task.id, planSummary: "P0 修复" },
    });
    assert.equal(record?.ok, true);
    assert.equal(record?.attempts, 2);
    assert.equal(verifiedSignature, true);

    const logs = await store.readHookDeliveries("hook-bot", task.id);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.event, "task.plan_ready");

    // 400 客户端错误不重复重试
    let badReqCalls = 0;
    const badDispatcher = new TaskBotWebhookDispatcher({
      store,
      sleepImpl: async () => undefined,
      fetchImpl: async () => {
        badReqCalls += 1;
        return new Response("bad request", { status: 400 });
      },
    });
    const badRecord = await badDispatcher.deliver({
      bot,
      secrets,
      taskId: task.id,
      event: "task.failed",
      payload: { taskId: task.id },
    });
    assert.equal(badRecord?.ok, false);
    assert.equal(badRecord?.attempts, 1);
    assert.equal(badReqCalls, 1);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
