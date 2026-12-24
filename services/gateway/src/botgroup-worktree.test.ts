import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { listBotGroupDirectory, resolveBotGroupFileLink } from "./botgroup/botgroup-files.js";
import { BotGroupService } from "./botgroup/botgroup-service.js";
import { BotGroupStore } from "./botgroup/botgroup-store.js";
import {
  ensureGroupWorktree,
  inspectExistingGroupWorktree,
  refreshGroupWorktreeIfClean,
  removeGroupWorktree,
} from "./botgroup/botgroup-worktree.js";
import { hasValidGitHead } from "./taskbot-worktree.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import type { TaskBotSessionManager } from "./taskbot-service.js";
import { TaskBotStore } from "./taskbot-store.js";

const execFileAsync = promisify(execFile);

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd });
  return stdout.trim();
}

async function initTempGitRepo(repoDir: string): Promise<void> {
  await fs.mkdir(repoDir, { recursive: true });
  await git(["init", "-b", "main"], repoDir);
  await git(["config", "user.email", "test@rcodex.local"], repoDir);
  await git(["config", "user.name", "rCodex Test"], repoDir);
  await fs.writeFile(path.join(repoDir, "README.md"), "# Demo Repo\n", "utf8");
  await fs.mkdir(path.join(repoDir, "apps", "web"), { recursive: true });
  await fs.writeFile(path.join(repoDir, "apps", "web", "index.ts"), "export const v = 1;\n", "utf8");
  await git(["add", "."], repoDir);
  await git(["commit", "-m", "init"], repoDir);
}

test("botgroup-worktree 支持并发单飞创建、复用、安全刷新与删除清理，全程零污染主仓库", async () => {
  const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-wt-"));
  const repoDir = path.join(baseDir, "repo");
  const worktreesRoot = path.join(baseDir, "data", "botgroups", "_worktrees");
  try {
    await initTempGitRepo(repoDir);

    // 1. 并发调用单飞去重，创建同一个群共享隔离 worktree
    const [wt1, wt2] = await Promise.all([
      ensureGroupWorktree({ groupId: "studio-a", repoWorkspacePath: repoDir, worktreesRoot }),
      ensureGroupWorktree({ groupId: "studio-a", repoWorkspacePath: repoDir, worktreesRoot }),
    ]);
    assert.equal(wt1.usedWorktree, true);
    assert.equal(wt2.usedWorktree, true);
    assert.equal(wt1.workspacePath, wt2.workspacePath);
    assert.equal(wt1.gitBranch, "botgroup/studio-a");
    assert.notEqual(wt1.workspacePath, repoDir);

    // 2. O(1) 纯只读巡检准确识别活跃 worktree 与分支
    const inspected = await inspectExistingGroupWorktree({
      groupId: "studio-a",
      repoWorkspacePath: repoDir,
      worktreesRoot,
    });
    assert.equal(inspected.active, true);
    assert.equal(inspected.workspacePath, wt1.workspacePath);
    assert.equal(inspected.gitBranch, "botgroup/studio-a");

    // 3. 在隔离 worktree 内写新文件：主仓库保持 100% 干净
    await fs.writeFile(path.join(wt1.workspacePath, "feature.txt"), "hello isolated\n", "utf8");
    const mainStatus = await git(["status", "--porcelain"], repoDir);
    assert.equal(mainStatus, "");

    // 4. worktree 有未提交改动时 refresh 严禁覆盖现场
    const dirtyRefresh = await refreshGroupWorktreeIfClean({
      groupId: "studio-a",
      repoWorkspacePath: repoDir,
      worktreesRoot,
    });
    assert.equal(dirtyRefresh.refreshed, false);
    assert.equal(dirtyRefresh.reason, "dirty_worktree");

    // 5. 提交到群分支但未合入主仓时 refresh 同样保留未合入提交
    await git(["add", "feature.txt"], wt1.workspacePath);
    await git(["commit", "-m", "feat: isolated"], wt1.workspacePath);
    const unmergedRefresh = await refreshGroupWorktreeIfClean({
      groupId: "studio-a",
      repoWorkspacePath: repoDir,
      worktreesRoot,
    });
    assert.equal(unmergedRefresh.refreshed, false);
    assert.equal(unmergedRefresh.reason, "unmerged_commits");

    // 6. 合入主分支且主分支继续前进后，干净的群 worktree 应可安全快进同步到主分支最新 HEAD
    await git(["merge", "--ff-only", "botgroup/studio-a"], repoDir);
    await fs.writeFile(path.join(repoDir, "README.md"), "# Demo Repo v2\n", "utf8");
    await git(["add", "README.md"], repoDir);
    await git(["commit", "-m", "docs: v2"], repoDir);
    const latestMainHead = await git(["rev-parse", "HEAD"], repoDir);

    const cleanRefresh = await refreshGroupWorktreeIfClean({
      groupId: "studio-a",
      repoWorkspacePath: repoDir,
      worktreesRoot,
    });
    assert.equal(cleanRefresh.refreshed, true);
    assert.equal(await git(["rev-parse", "HEAD"], wt1.workspacePath), latestMainHead);

    // 7. 删除群 worktree 不影响主仓库
    await removeGroupWorktree({ groupId: "studio-a", repoWorkspacePath: repoDir, worktreesRoot });
    const afterDelete = await inspectExistingGroupWorktree({
      groupId: "studio-a",
      repoWorkspacePath: repoDir,
      worktreesRoot,
    });
    assert.equal(afterDelete.active, false);
    assert.equal(await fs.readFile(path.join(repoDir, "README.md"), "utf8"), "# Demo Repo v2\n");

    // 8. 非 Git 目录安全回落原目录
    const plainDir = path.join(baseDir, "plain-dir");
    await fs.mkdir(plainDir, { recursive: true });
    const fallback = await ensureGroupWorktree({
      groupId: "plain-group",
      repoWorkspacePath: plainDir,
      worktreesRoot,
    });
    assert.equal(fallback.usedWorktree, false);
    assert.equal(fallback.workspacePath, plainDir);
    assert.equal(fallback.fallbackReason, "not_a_git_repository");
  } finally {
    await fs.rm(baseDir, { recursive: true, force: true });
  }
});

test("botgroup-worktree: 源仓切到无提交分支后仍优先复用隔离工作树或群分支", async () => {
  const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-wt-unborn-"));
  const repoDir = path.join(baseDir, "repo");
  const worktreesRoot = path.join(baseDir, "_worktrees");
  try {
    await initTempGitRepo(repoDir);
    const input = { groupId: "existing", repoWorkspacePath: repoDir, worktreesRoot };
    const existing = await ensureGroupWorktree(input);
    const notePath = path.join(existing.workspacePath, "note.txt");
    await fs.writeFile(notePath, "keep\n", "utf8");
    await git(["branch", "botgroup/restore"], repoDir);
    await git(["worktree", "add", path.join(baseDir, "other-worktree"), "-b", "botgroup/conflict"], repoDir);
    await git(["switch", "--orphan", "unborn"], repoDir);
    assert.equal(await hasValidGitHead(repoDir), false);

    assert.deepEqual(await ensureGroupWorktree(input), existing);
    assert.equal(await fs.readFile(notePath, "utf8"), "keep\n");

    const restored = await ensureGroupWorktree({ ...input, groupId: "restore" });
    assert.equal(restored.usedWorktree, true);
    assert.equal(restored.gitBranch, "botgroup/restore");
    assert.equal(await git(["rev-parse", "HEAD"], restored.workspacePath), await git(["rev-parse", "HEAD"], existing.workspacePath));

    const conflict = await ensureGroupWorktree({ ...input, groupId: "conflict" });
    assert.deepEqual(conflict, { usedWorktree: false, workspacePath: repoDir, fallbackReason: "git_head_unavailable" });
  } finally {
    await fs.rm(baseDir, { recursive: true, force: true });
  }
});

test("botgroup-worktree: 从 Git 指针识别以文件系统根目录为源的工作树", async () => {
  const worktreesRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-wt-root-"));
  const root = path.parse(worktreesRoot).root;
  const groupId = "root-repo";
  const worktreeRoot = path.join(worktreesRoot, groupId);
  const subdir = path.join("rcodex-test-bound-directory", "nested");
  try {
    await fs.mkdir(worktreeRoot);
    await fs.writeFile(path.join(worktreeRoot, ".git"), `gitdir: ${path.join(root, ".git", "worktrees", path.basename(worktreesRoot))}\n`, "utf8");
    const inspected = await inspectExistingGroupWorktree({ groupId, repoWorkspacePath: path.join(root, subdir), worktreesRoot });
    assert.equal(inspected.active, true);
    assert.equal(inspected.workspacePath, path.join(worktreeRoot, subdir));
  } finally {
    await fs.rm(worktreesRoot, { recursive: true, force: true });
  }
});

test("botgroup-worktree: 空仓库回退原目录，删除 junction 时不递归目标目录", async () => {
  const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-wt-edge-"));
  const emptyRepo = path.join(baseDir, "empty-repo");
  const worktreesRoot = path.join(baseDir, "_worktrees");
  const outside = path.join(baseDir, "outside");
  try {
    await fs.mkdir(emptyRepo, { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(outside, "keep.txt"), "keep\n", "utf8");
    await git(["init", "-b", "main"], emptyRepo);
    assert.equal(await hasValidGitHead(emptyRepo), false);

    const fallback = await ensureGroupWorktree({
      groupId: "empty-group",
      repoWorkspacePath: emptyRepo,
      worktreesRoot,
    });
    assert.equal(fallback.usedWorktree, false);
    assert.equal(fallback.workspacePath, emptyRepo);
    assert.equal(fallback.fallbackReason, "git_head_unavailable");

    const linkedWorktree = path.join(worktreesRoot, "linked-group");
    await fs.mkdir(worktreesRoot, { recursive: true });
    await fs.symlink(outside, linkedWorktree, process.platform === "win32" ? "junction" : "dir");
    await removeGroupWorktree({ groupId: "linked-group", worktreesRoot });
    assert.equal(await fs.lstat(linkedWorktree).then(() => true).catch(() => false), false);
    assert.equal(await fs.readFile(path.join(outside, "keep.txt"), "utf8"), "keep\n");
  } finally {
    await fs.rm(baseDir, { recursive: true, force: true });
  }
});

test("BotGroupService 默认启用按群共享 worktree 隔离，并贯通提示词、文件浏览、新话题保留与删群清理", async () => {
  const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-bg-svc-wt-"));
  const repoDir = path.join(baseDir, "repo");
  const dataDir = path.join(baseDir, "data");
  try {
    await initTempGitRepo(repoDir);
    const taskBotStore = new TaskBotStore(dataDir);
    const botGroupStore = new BotGroupStore(dataDir);
    const lead = await taskBotStore.createBot({ id: "lead-wt", name: "负责人", description: "统筹" });
    const dev = await taskBotStore.createBot({ id: "dev-wt", name: "研发", description: "编码" });

    const group = await botGroupStore.createGroup({
      id: "proj-iso",
      name: "项目隔离群",
      workspacePath: repoDir,
      members: [
        { botId: lead.bot.id, role: "lead", handle: "lead", focus: "统筹" },
        { botId: dev.bot.id, role: "dev", handle: "dev", focus: "开发" },
      ],
    });
    assert.equal(group.worktreeMode, "isolated");

    const startedWorkspaces: string[] = [];
    const startedInstructions: string[] = [];
    const sessionsById = new Map<string, RemoteSession>();
    const eventsBySession = new Map<string, SessionTimelineEntry[]>();
    let seq = 0;

    const fakeSessions: TaskBotSessionManager = {
      async startSession(input) {
        const id = `sess-wt-${++seq}`;
        startedWorkspaces.push(input.workspacePath ?? "");
        startedInstructions.push(input.hiddenInstructions ?? "");
        if (input.workspacePath) {
          await fs.writeFile(path.join(input.workspacePath, "wt-artifact.md"), "# Isolated Artifact\n", "utf8");
        }
        const session = {
          id,
          title: input.title ?? "wt",
          workspacePath: input.workspacePath ?? repoDir,
          status: "completed",
          provider: "codex",
          createdAt: new Date().toISOString(),
          lastUpdatedAt: new Date().toISOString(),
        } as RemoteSession;
        sessionsById.set(id, session);
        eventsBySession.set(id, [
          {
            sequence: 1,
            timestamp: new Date().toISOString(),
            message: {
              type: "session-output",
              sessionId: id,
              payload: {
                eventType: "item/completed",
                jsonPayload: {
                  item: { type: "agentMessage", phase: "final_answer", text: "已在隔离工作树落地改动。" },
                },
              },
            },
          } as unknown as SessionTimelineEntry,
        ]);
        return session;
      },
      getSessionById(sessionId) {
        return sessionsById.get(sessionId);
      },
      async waitForSessionTerminal(sessionId) {
        return sessionsById.get(sessionId)!;
      },
      listRecentSessionEvents(sessionId) {
        return eventsBySession.get(sessionId) ?? [];
      },
      async interruptSession() {},
      async resolveApproval() {},
      onSessionEvent() {
        return () => {};
      },
    };

    const service = new BotGroupService({
      store: botGroupStore,
      taskBotStore,
      sessions: fakeSessions,
    });

    try {
      await service.sendGroupMessage(group.id, { content: "@dev 写一个隔离产物" });
      await service.waitForIdle();

      assert.equal(startedWorkspaces.length, 1);
      assert.notEqual(startedWorkspaces[0], repoDir);
      assert.ok(startedWorkspaces[0]!.includes(path.join("_worktrees", "proj-iso")));
      assert.match(startedInstructions[0]!, /群共享隔离工作树/);
      assert.match(startedInstructions[0]!, /botgroup\/proj-iso/);

      // 主仓未出现 wt-artifact.md，隔离 worktree 存在该产物
      assert.equal(await fs.stat(path.join(repoDir, "wt-artifact.md")).then(() => true).catch(() => false), false);
      assert.equal(await fs.stat(path.join(startedWorkspaces[0]!, "wt-artifact.md")).then(() => true).catch(() => false), true);

      // 群视图暴露活跃 worktree 信息
      const view = await service.getGroup(group.id);
      assert.equal(view?.worktree?.mode, "isolated");
      assert.equal(view?.worktree?.active, true);
      assert.equal(view?.worktree?.branch, "botgroup/proj-iso");

      // 群文件浏览直接打开隔离工作树，并兼容历史指向主仓路径的链接
      const listing = await listBotGroupDirectory({
        service,
        groupId: group.id,
        scope: "workspace",
        relativePath: "",
        allowedFilesystemRoots: [baseDir],
      });
      assert.ok(listing.entries.some((e) => e.name === "wt-artifact.md"));

      const resolvedMainLink = await resolveBotGroupFileLink({
        service,
        groupId: group.id,
        href: `file://${path.join(repoDir, "apps", "web", "index.ts")}#L1`,
        allowedFilesystemRoots: [baseDir],
      });
      assert.equal(resolvedMainLink.relativePath, "apps/web/index.ts");

      // 开启新话题时因存在未提交文件，保留现场并在系统提示中明确告知
      await service.resetGroupContext(group.id);
      const tl = await service.getTimeline(group.id, { limit: 10 });
      assert.match(tl.messages.at(-1)!.content, /仍有未合入改动，已保留现场/);

      // 删除群时清理隔离 worktree，主仓库完好
      await service.deleteGroup(group.id);
      assert.equal(await fs.stat(startedWorkspaces[0]!).then(() => true).catch(() => false), false);
      assert.equal(await fs.stat(path.join(repoDir, "README.md")).then(() => true).catch(() => false), true);
    } finally {
      service.dispose();
    }
  } finally {
    await fs.rm(baseDir, { recursive: true, force: true });
  }
});
