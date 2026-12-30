import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import test from "node:test";
import {
  WorkspaceGitStatusService,
  parseWorkspaceGitPorcelain,
} from "./workspace-git-status.js";
import {
  runWorkspaceGitCommand,
  workspaceGitEnvironment,
} from "./workspace-git-command.js";
import { handleWorkspaceGitRoute } from "./workspace-git-route.js";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-c", "commit.gpgSign=false", ...args], {
    cwd, encoding: "utf8", env: workspaceGitEnvironment(),
  });
}

// Windows 文件名不允许 LF，使用 Unicode 行分隔符，原始 LF 另由 porcelain 解析用例覆盖。
const spacedFile = process.platform === "win32" ? "space name\u2028file.txt" : "space name\nfile.txt";

async function fixture(t: test.TestContext, committed = true): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-git-insights-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  git(directory, ["init", "-b", "main"]);
  git(directory, ["config", "user.email", "test@example.invalid"]);
  git(directory, ["config", "user.name", "测试"]);
  if (committed) {
    for (const name of ["tracked.txt", "rename old.txt", spacedFile]) {
      await fs.writeFile(path.join(directory, name), "initial\n");
    }
    git(directory, ["add", "."]);
    git(directory, ["commit", "-m", "初始提交"]);
  }
  return directory;
}

test("真实仓库保留空格/换行/重命名并分别统计暂存、未暂存和未跟踪", async (t) => {
  const directory = await fixture(t);
  await fs.writeFile(path.join(directory, "tracked.txt"), "changed\n");
  await fs.writeFile(path.join(directory, spacedFile), "changed\n");
  await fs.writeFile(path.join(directory, "staged.txt"), "staged\n");
  await fs.writeFile(path.join(directory, "untracked.txt"), "untracked\n");
  git(directory, ["add", "staged.txt"]);
  git(directory, ["mv", "rename old.txt", "rename new.txt"]);
  const beforeIndex = await fs.readFile(path.join(directory, ".git/index"));
  const service = new WorkspaceGitStatusService([directory]);
  const page = await service.load({ workspacePath: directory, limit: 999 });
  assert.equal(page.state, "repository");
  assert.equal(page.branch, "main");
  assert.equal(page.detached, false);
  assert.equal(page.commit?.subject, "初始提交");
  assert.equal(page.limit, 50);
  assert.deepEqual(page.counts, { staged: 2, unstaged: 2, untracked: 1 });
  assert.equal(page.entries.find((item) => item.path === "rename new.txt")?.originalPath, "rename old.txt");
  assert.ok(page.entries.some((item) => item.path === spacedFile));
  assert.deepEqual(await fs.readFile(path.join(directory, ".git/index")), beforeIndex);
});

test("热追加真实根立即生效并保留旧快照，不重新解析旧根 symlink", async (t) => {
  const original = await fixture(t);
  const added = await fixture(t);
  const outside = await fixture(t);
  const service = new WorkspaceGitStatusService([original]);
  const first = await service.load({ workspacePath: original });
  await assert.rejects(service.load({ workspacePath: added }), /workspace_not_allowed/);
  service.addAllowedFilesystemRoot(await fs.realpath(added));
  service.addAllowedFilesystemRoot(await fs.realpath(added));
  assert.equal((await service.load({ workspacePath: added })).state, "repository");
  const cached = await service.load({ workspacePath: original });
  assert.equal(cached.cached, true); assert.equal(cached.snapshotId, first.snapshotId);
  const moved = original + "-moved";
  t.after(() => fs.rm(moved, { recursive: true, force: true }));
  await fs.rename(original, moved); await fs.symlink(outside, original, "dir");
  service.addAllowedFilesystemRoot(added);
  await assert.rejects(service.load({ workspacePath: original }), /workspace_not_allowed/);
  await assert.rejects(service.load({ workspacePath: outside }), /workspace_not_allowed/);
});

test("正确区分游离 HEAD 与尚无提交的仓库", async (t) => {
  const directory = await fixture(t);
  git(directory, ["checkout", "--detach"]);
  const detached = await new WorkspaceGitStatusService([directory]).load({ workspacePath: directory });
  assert.equal(detached.detached, true);
  assert.equal(detached.branch, null);
  assert.ok(detached.commit?.hash);
  const empty = await fixture(t, false);
  const unborn = await new WorkspaceGitStatusService([empty]).load({ workspacePath: empty });
  assert.equal(unborn.branch, "main");
  assert.equal(unborn.commit, null);
});

test("非仓库不执行 Git，越权路径、工作区和元数据符号链接逃逸被拒绝", async (t) => {
  const allowed = await fixture(t, false);
  const outside = await fixture(t, false);
  const plain = path.join(allowed, "plain");
  await fs.mkdir(plain);
  // 父级仓库在授权范围内，子目录仍展示同一个仓库快照。
  const nested = await new WorkspaceGitStatusService([allowed]).load({ workspacePath: plain });
  assert.equal(nested.repositoryRoot, allowed);
  let calls = 0;
  const service = new WorkspaceGitStatusService([plain], { runner: async () => {
    calls++;
    throw new Error("不应执行");
  } });
  assert.equal((await service.load({ workspacePath: plain })).state, "not-repository");
  assert.equal(calls, 0);
  await assert.rejects(() => service.load({ workspacePath: outside }), /workspace_not_allowed/);
  const link = path.join(plain, "outside");
  await fs.symlink(outside, link, "dir");
  await assert.rejects(() => service.load({ workspacePath: link }), /workspace_not_allowed/);
  await fs.symlink(path.join(outside, ".git"), path.join(plain, ".git"), "dir");
  await assert.rejects(() => service.load({ workspacePath: plain }), /workspace_not_allowed/);
});

test("linked worktree 的 gitdir/commondir 必须处于授权范围", async (t) => {
  const directory = await fixture(t);
  const linked = path.join(directory, "linked");
  git(directory, ["worktree", "add", "--detach", linked]);
  const page = await new WorkspaceGitStatusService([directory]).load({ workspacePath: linked });
  assert.equal(page.state, "repository");
  assert.equal(page.detached, true);
  await assert.rejects(() => new WorkspaceGitStatusService([linked]).load({ workspacePath: linked }),
    /workspace_not_allowed/);
});

test("过滤 GIT 环境覆盖，禁用仓库 fsmonitor/clean filter，拒绝越权 include", async (t) => {
  const env = workspaceGitEnvironment({
    PATH: process.env.PATH,
    GIT_DIR: "/outside", GIT_WORK_TREE: "/outside", GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "evil",
    GIT_OBJECT_DIRECTORY: "/outside",
  });
  assert.equal(env.GIT_DIR, undefined);
  assert.equal(env.GIT_CONFIG_KEY_0, undefined);
  assert.equal(env.GIT_OBJECT_DIRECTORY, undefined);
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
  const directory = await fixture(t);
  const marker = path.join(directory, "unexpected-marker");
  git(directory, ["config", "core.fsmonitor", "touch " + marker]);
  await new WorkspaceGitStatusService([directory]).load({ workspacePath: directory });
  await assert.rejects(() => fs.stat(marker), { code: "ENOENT" });
  git(directory, ["config", "filter.unsafe.clean", "touch " + marker]);
  await fs.writeFile(path.join(directory, ".gitattributes"), "tracked.txt filter=unsafe\n");
  await fs.writeFile(path.join(directory, "tracked.txt"), "changed\n");
  await assert.rejects(() => new WorkspaceGitStatusService([directory]).load({ workspacePath: directory }),
    /workspace_git_unsafe_config/);
  await assert.rejects(() => fs.stat(marker), { code: "ENOENT" });
  const outside = await fixture(t, false);
  const externalConfig = path.join(outside, "external.cfg");
  await fs.writeFile(externalConfig, "[core]\nfsmonitor = unsafe\n");
  git(directory, ["config", "include.path", externalConfig.split(path.sep).join("/")]);
  await assert.rejects(() => new WorkspaceGitStatusService([directory]).load({ workspacePath: directory }),
    /workspace_not_allowed/);
});

test("porcelain NUL 顺序为新路径/旧路径，不吞掉尾部不完整改名", () => {
  const parsed = parseWorkspaceGitPorcelain(Buffer.from("## main\0R  new name\0old name\0?? a\nb\0R  incomplete\0"));
  assert.deepEqual(parsed.entries.map((entry) => [entry.path, entry.originalPath]), [
    ["new name", "old name"], ["a\nb", undefined],
  ]);
  assert.equal(parsed.truncated, true);
});

test("超过2000条仍可按50项分页完整读取", async (t) => {
  const directory = await fixture(t);
  const service = new WorkspaceGitStatusService([directory], {
    runner: async (request) => request.args.includes("status")
      ? { stdout: Buffer.from("## main\0" + Array.from({ length: 2100 }, (_, i) => "?? f" + i + "\0").join("")),
        exitCode: 0, truncated: false }
      : runWorkspaceGitCommand(request),
  });
  const page = await service.load({ workspacePath: directory, offset: 50, limit: 50 });
  assert.equal(page.entries.length, 50);
  assert.equal(page.readEntryCount, 2100);
  assert.equal(page.counts.untracked, 2100);
  assert.equal(page.truncated, false);
  assert.equal(page.nextOffset, 100);
  const last = await service.load({ workspacePath: directory, offset: 2050 });
  assert.equal(last.entries.length, 50); assert.equal(last.hasMore, false);
});

test("10 秒 TTL 命中缓存、同请求合并，并发最多两个", async (t) => {
  const first = await fixture(t);
  const second = await fixture(t);
  const third = await fixture(t);
  let statusCalls = 0;
  let started = 0;
  let signalStarted!: () => void;
  const bothStarted = new Promise<void>((resolve) => { signalStarted = resolve; });
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  let clock = Date.now();
  const service = new WorkspaceGitStatusService([first, second, third], {
    now: () => clock,
    runner: async (request) => {
      if (request.args.includes("status")) {
        statusCalls++;
        if (++started === 2) signalStarted();
        await blocked;
      }
      return runWorkspaceGitCommand(request);
    },
  });
  const a = service.load({ workspacePath: first });
  const duplicate = service.load({ workspacePath: first });
  const b = service.load({ workspacePath: second });
  await bothStarted;
  await assert.rejects(() => service.load({ workspacePath: third }), /workspace_git_busy/);
  release();
  await Promise.all([a, duplicate, b]);
  assert.equal(statusCalls, 2);
  assert.equal((await service.load({ workspacePath: first })).cached, true);
  assert.equal(statusCalls, 2);
  clock += 10001;
  await service.load({ workspacePath: first });
  assert.equal(statusCalls, 3);
});

test("进程输出与截止时间受限，缓存最多保留 32 个仓库", async (t) => {
  await assert.rejects(() => runWorkspaceGitCommand({
    cwd: os.tmpdir(), args: ["--version"], env: workspaceGitEnvironment(),
    budget: { deadline: Date.now() - 1, remainingBytes: 1024 },
  }), /workspace_git_timeout/);
  const bounded = await runWorkspaceGitCommand({
    cwd: os.tmpdir(), args: ["--version"], env: workspaceGitEnvironment(),
    budget: { deadline: Date.now() + 5000, remainingBytes: 4 },
  });
  assert.equal(bounded.truncated, true);
  assert.ok(bounded.stdout.length <= 4);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-git-lru-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const service = new WorkspaceGitStatusService([root]);
  const watch = performance.now();
  for (let i = 0; i < 33; i++) {
    const directory = path.join(root, String(i));
    await fs.mkdir(directory);
    git(directory, ["init", "-b", "main"]);
    await service.load({ workspacePath: directory });
  }
  assert.equal(service.cacheSize, 32);
  console.info("[workspace-git-performance] 33 repositories bounded to 32 cache entries, ms=" +
    (performance.now() - watch).toFixed(2));
});

test("Git 路由认证、参数及错误响应不泄漏原始异常", async (t) => {
  const directory = await fixture(t);
  const service = new WorkspaceGitStatusService([directory]);
  const input = { method: "GET", pathname: "/filesystem/workspace/git-status",
    searchParams: new URLSearchParams({ workspacePath: directory }), authorized: false };
  assert.equal((await handleWorkspaceGitRoute(input, service))?.statusCode, 401);
  const page = await handleWorkspaceGitRoute({ ...input, authorized: true }, service);
  assert.equal(page?.statusCode, 200);
  assert.equal((await handleWorkspaceGitRoute({ ...input, authorized: true,
    searchParams: new URLSearchParams({ workspacePath: directory, offset: "-1" }),
  }, service))?.statusCode, 400);
  const failed = new WorkspaceGitStatusService([directory], { runner: async () => {
    throw new Error("http://secret-key:private /private/path");
  } });
  const failure = await handleWorkspaceGitRoute({ ...input, authorized: true }, failed);
  assert.equal(failure?.statusCode, 503);
  assert.doesNotMatch(JSON.stringify(failure), /secret|private/);
});

test("真实2100长路径文件完整采集并按50项分页", async (t) => {
  const directory = await fixture(t);
  const nested = path.join(directory, ...Array.from({ length: 4 }, () => "d".repeat(180)));
  await fs.mkdir(nested, { recursive: true });
  for (let start = 0; start < 2100; start += 32) {
    await Promise.all(Array.from({ length: Math.min(32, 2100 - start) }, (_, index) =>
      fs.writeFile(path.join(nested, "file-" + (start + index) + "-" + "x".repeat(220)), "")));
  }
  const service = new WorkspaceGitStatusService([directory]);
  const before = performance.now();
  const page = await service.load({ workspacePath: directory });
  const scanMs = performance.now() - before;
  const cachedBefore = performance.now();
  const next = await service.load({ workspacePath: directory, offset: 50 });
  const cacheMs = performance.now() - cachedBefore;
  assert.equal(page.truncated, false);
  assert.equal(page.readEntryCount, 2100);
  assert.equal(page.counts.untracked, page.readEntryCount);
  assert.equal(page.entries.length, 50);
  assert.equal(next.cached, true);
  assert.ok(scanMs < 6000);
  console.info("[workspace-git-performance] 2100 long-path files, read=" + page.readEntryCount
    + ", scanMs=" + scanMs.toFixed(2) + ", cachedPageMs=" + cacheMs.toFixed(2));
});

test("partial clone 缺失对象不触发自动 fetch，失败不暴露配置正文", async (t) => {
  const directory = await fixture(t);
  const hash = git(directory, ["rev-parse", "HEAD"]).trim();
  const marker = path.join(directory, "unexpected-fetch");
  git(directory, ["config", "remote.origin.promisor", "true"]);
  git(directory, ["config", "remote.origin.url", "ext::sh -c 'touch " + marker + "'"]);
  git(directory, ["config", "protocol.ext.allow", "always"]);
  git(directory, ["config", "extensions.partialClone", "origin"]);
  await fs.unlink(path.join(directory, ".git/objects", hash.slice(0, 2), hash.slice(2)));
  await assert.rejects(() => new WorkspaceGitStatusService([directory]).load({ workspacePath: directory }),
    /workspace_git_failed/);
  await assert.rejects(() => fs.stat(marker), { code: "ENOENT" });
});

test("不能把禁用内容过滤器后产生的伪修改当成准确 Git 状态", async (t) => {
  const directory = await fixture(t);
  git(directory, ["config", "filter.fold.clean", "printf 'initial\\n'"]);
  await fs.writeFile(path.join(directory, ".gitattributes"), "tracked.txt filter=fold\n");
  await fs.writeFile(path.join(directory, "tracked.txt"), "changed\n");
  const native = git(directory, ["--no-optional-locks", "status", "--porcelain=v1", "-z"]);
  assert.equal(native.includes("tracked.txt"), false);
  await assert.rejects(() => new WorkspaceGitStatusService([directory]).load({ workspacePath: directory }),
    /workspace_git_unsafe_config/);
});

test("授权根被替换为符号链接后不能自动扩大可访问范围", async (t) => {
  const directory = await fixture(t);
  const outside = await fixture(t);
  const service = new WorkspaceGitStatusService([directory]);
  const preserved = directory + "-preserved";
  t.after(() => fs.rm(preserved, { recursive: true, force: true }));
  await fs.rename(directory, preserved);
  await fs.symlink(outside, directory, "dir");
  await assert.rejects(() => service.load({ workspacePath: directory }), /workspace_not_allowed/);
});
