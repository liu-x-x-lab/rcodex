import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createWorktreeReclaimer } from "./storage-worktree-reclaim.js";

test("仅回收闲置、无会话、干净且本地和远端主干均已包含的工作树", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "reclaim-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, "trees", "demo");
  const git = (cwd: string, ...args: string[]) => execFileSync("git",
    ["-c", "user.name=test", "-c", "user.email=test@example.org", ...args], { cwd, stdio: "pipe" });
  git(dir, "init", "-b", "main");
  await fs.writeFile(path.join(dir, ".gitignore"), ".env\n");
  git(dir, "add", ".gitignore");
  git(dir, "commit", "-m", "base");
  git(dir, "remote", "add", "origin", dir);
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(dir, "worktree", "add", "-b", "feature", root);
  let busy = false;
  const reclaim = createWorktreeReclaimer({
    store: {
      listGroups: async () => [{ id: "demo", workspacePath: dir, updatedAt: new Date(0).toISOString() }],
      worktreesDirForGroup: () => path.dirname(root),
      getMessageIndex: async () => ({ totalCount: 0, updatedAt: new Date(0).toISOString() }),
      getMemberSessions: async () => ({ bot: { sessionId: "s" } }),
    } as unknown as Parameters<typeof createWorktreeReclaimer>[0]["store"],
    sessionBusy: () => busy,
    groups: { withIdleWorktree: async (_, work) => work() },
    undo: { withIdleWorkspace: async (_, __, work) => work() },
  });
  const sweep = async () => { await fs.utimes(root, 1, 1); return reclaim(7); };
  assert.equal(await reclaim(7), 0);
  busy = true;
  assert.equal(await sweep(), 0);
  busy = false;
  for (const name of ["untracked", ".env"]) {
    await fs.writeFile(path.join(root, name), "local");
    assert.equal(await sweep(), 0);
    await fs.unlink(path.join(root, name));
  }
  await fs.writeFile(path.join(root, ".gitignore"), "local");
  assert.equal(await sweep(), 0);
  git(root, "commit", "-am", "unmerged");
  assert.equal(await sweep(), 0);
  git(dir, "merge", "--ff-only", "feature");
  assert.equal(await sweep(), 0);
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  assert.equal(await sweep(), 1);
  await assert.rejects(fs.stat(root), { code: "ENOENT" });
  git(dir, "rev-parse", "--verify", "feature");
});
