import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { groupWorktreeRootDir, inspectExistingGroupWorktree } from "./botgroup/botgroup-worktree.js";
import type { BotGroupStore } from "./botgroup/botgroup-store.js";
import type { BotGroupService } from "./botgroup/botgroup-service.js";
import type { TurnFileUndoService } from "./turn-file-undo-service.js";

const execute = promisify(execFile);
async function git(cwd: string, ...args: string[]) {
  const { stdout } = await execute("git", ["--no-replace-objects", ...args], {
    cwd, timeout: 20_000, maxBuffer: 256 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
  });
  return stdout.trim();
}

type Context = {
  store: Pick<BotGroupStore, "listGroups" | "getMessageIndex" | "worktreesDirForGroup" | "getMemberSessions">;
  groups: Pick<BotGroupService, "withIdleWorktree">;
  undo: Pick<TurnFileUndoService, "withIdleWorkspace">;
  sessionBusy: (id: string, cutoff: number) => boolean;
};

async function mergedAndClean(root: string) {
  // 不跟随当前分支的同名 upstream。推送到 feature 分支不能证明已合入主干。
  const refs = (await git(root, "for-each-ref", "--format=%(refname)", "refs/heads/main", "refs/remotes/origin/main")).split("\n");
  if (!refs.includes("refs/heads/main")) return false;
  if (await git(root, "remote") && !refs.includes("refs/remotes/origin/main")) return false;
  const head = await git(root, "rev-parse", "--verify", "HEAD");
  for (const ref of refs) {
    if (await git(root, "merge-base", head, ref) !== head) return false;
  }
  // Git 默认会删除被忽略的本地配置，自动回收额外保护这些文件。
  if (await git(root, "status", "--porcelain", "--untracked-files=normal", "--ignored", "--ignore-submodules=none")) return false;
  return await git(root, "rev-parse", "--verify", "HEAD") === head;
}

export function createWorktreeReclaimer(ctx: Context) {
  let offset = 0;
  return async (days: number) => {
    const cutoff = Date.now() - days * 86400000;
    const groups = await ctx.store.listGroups();
    let removed = 0;
    // 每轮串行检查至多 12 群，轮转避免排在前面的脏树长期占用预算。
    for (let i = 0; i < Math.min(12, groups.length); i++) {
      const group = groups[offset++ % groups.length];
      const repo = group.workspacePath;
      if (!repo || group.worktreeMode === "direct" || !(Date.parse(group.updatedAt) <= cutoff)) continue;
      try {
        const worktreesRoot = ctx.store.worktreesDirForGroup(group.id);
        const root = groupWorktreeRootDir(worktreesRoot, group.id);
        const info = await inspectExistingGroupWorktree({ worktreesRoot, groupId: group.id, repoWorkspacePath: repo });
        if (!info.active || await fs.realpath(root) !== path.resolve(root)) continue;
        if ((await fs.lstat(root)).mtimeMs > cutoff || await git(root, "rev-parse", "--show-toplevel") !== root) continue;
        if (await git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir") !==
            await git(root, "rev-parse", "--path-format=absolute", "--git-common-dir")) continue;
        if (!await mergedAndClean(root)) continue;
        await ctx.groups.withIdleWorktree(group.id, async () => {
          const index = await ctx.store.getMessageIndex(group.id);
          if (!(Date.parse(index.updatedAt) <= cutoff) || index.pendingAsk || index.pendingAsks?.length ||
              (index.totalCount && !(Date.parse(index.lastMessageAt ?? "") <= cutoff))) return;
          const bindings = Object.values(await ctx.store.getMemberSessions(group.id));
          await ctx.undo.withIdleWorkspace(root, cutoff, async () => {
            if (bindings.some(b => b?.sessionId && ctx.sessionBusy(b.sessionId, cutoff))) return;
            // 终检期间持有群和工作区互斥，Git 再次拒绝脏树和锁定树。保留分支，禁止强删兜底。
            if (await fs.realpath(root) !== root || (await fs.lstat(root)).mtimeMs > cutoff || !await mergedAndClean(root)) return;
            if (bindings.some(b => b?.sessionId && ctx.sessionBusy(b.sessionId, cutoff))) return;
            await git(repo, "worktree", "remove", "--", root);
            removed++;
          });
        });
      } catch (error) {
        console.warn("[storage] 跳过工作树", group.id, (error as NodeJS.ErrnoException).code);
      }
    }
    return removed;
  };
}
