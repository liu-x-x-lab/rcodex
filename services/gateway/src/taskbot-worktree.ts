import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 20_000;
const MAX_CHANGED_FILES = 200;

export interface PreparedTaskWorktree {
  usedWorktree: boolean;
  workspacePath: string;
  repoRoot?: string;
  gitBranch?: string;
  fallbackReason?: string;
}

async function runGit(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 2 * 1024 * 1024,
  });
  // NUL 分隔的 Git 输出必须保留路径首尾空白以及状态列。
  return args.includes("-z") ? stdout : stdout.trim();
}

/** Windows 路径按不区分大小写比较，其他平台保持逐字符比较。 */
export function pathComparisonKey(value: string, platform = process.platform): string {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const resolved = pathApi.resolve(value);
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function isPathWithinOrEqual(
  parent: string,
  candidate: string,
  platform = process.platform,
): boolean {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const relative = pathApi.relative(pathComparisonKey(parent, platform), pathComparisonKey(candidate, platform));
  return relative !== ".."
    && !relative.startsWith(`..${pathApi.sep}`)
    && !pathApi.isAbsolute(relative);
}

/** Git 仓库可能尚未产生首个提交；worktree 必须以有效 HEAD 为基线。 */
export async function hasValidGitHead(repoRoot: string): Promise<boolean> {
  try {
    await runGit(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], repoRoot);
    return true;
  } catch {
    return false;
  }
}

/** 删除 worktree 残留时只移除入口本身，绝不能沿 junction/symlink 进入目标目录。 */
export async function removePathEntrySafely(targetPath: string): Promise<void> {
  try {
    const stat = await fs.lstat(targetPath);
    if (stat.isSymbolicLink()) {
      await fs.unlink(targetPath).catch(async (error: NodeJS.ErrnoException) => {
        if (process.platform !== "win32" || !["EPERM", "EACCES", "EISDIR"].includes(error.code ?? "")) {
          throw error;
        }
        await fs.rmdir(targetPath);
      });
      return;
    }
    await fs.rm(targetPath, { recursive: stat.isDirectory(), force: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export async function resolveGitRepoRoot(workspacePath: string): Promise<string | undefined> {
  try {
    const root = await runGit(["rev-parse", "--show-toplevel"], workspacePath);
    if (!root) return undefined;
    const resolved = path.resolve(root);
    return await fs.realpath(resolved).catch(() => resolved);
  } catch {
    return undefined;
  }
}

/**
 * 为研发写任务创建独立 Git worktree 与专属分支，避免并发任务或自动化写操作污染主工作区。
 * 若绑定目录不是 Git 仓库，则安全降级回原目录运行并标明原因。
 */
export async function prepareTaskWorktree(input: {
  repoWorkspacePath: string;
  worktreesRoot: string;
  botId: string;
  taskId: string;
}): Promise<PreparedTaskWorktree> {
  const repoRoot = await resolveGitRepoRoot(input.repoWorkspacePath);
  if (!repoRoot) {
    return {
      usedWorktree: false,
      workspacePath: input.repoWorkspacePath,
      fallbackReason: "not_a_git_repository",
    };
  }
  if (!await hasValidGitHead(repoRoot)) {
    return {
      usedWorktree: false,
      workspacePath: input.repoWorkspacePath,
      fallbackReason: "git_head_unavailable",
    };
  }

  const branchName = `taskbot/${input.botId}/${input.taskId}`;
  const targetDir = path.join(input.worktreesRoot, `${input.botId}-${input.taskId}`);
  await fs.mkdir(input.worktreesRoot, { recursive: true });

  // 若先前因异常留下残留目录，先尝试安全摘除再重建。
  const exists = await fs.lstat(targetDir).then(() => true).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return false;
  });
  if (exists) {
    await runGit(["worktree", "remove", "--force", targetDir], repoRoot).catch(() => undefined);
    await removePathEntrySafely(targetDir);
    await runGit(["worktree", "prune"], repoRoot).catch(() => undefined);
  }

  await runGit(["worktree", "add", "-b", branchName, targetDir, "HEAD"], repoRoot);
  return {
    usedWorktree: true,
    workspacePath: targetDir,
    repoRoot,
    gitBranch: branchName,
  };
}

interface DirtyEntry {
  status: string;
  stamp: string;
  hash?: string;
}

export interface WorkspaceBaseline {
  root: string;
  head: string;
  dirty: Map<string, DirtyEntry>;
}

const MAX_SNAPSHOT_FILES = 10_000;
const MAX_HASH_BYTES = 32 * 1024 * 1024;

/** 仅对脏文件取指纹。超出读取预算时用纳秒级文件元数据比较，避免大文件拖慢任务。 */
async function fingerprint(file: string, status: string, budget: { bytes: number }): Promise<DirtyEntry> {
  try {
    const stat = await fs.lstat(file, { bigint: true });
    const stamp = [stat.mode, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
    if (!stat.isFile() || stat.size > 1024 * 1024 || stat.size > budget.bytes) return { status, stamp };
    const size = Number(stat.size);
    budget.bytes -= size;
    // 不沿工作区符号链接读取文件，且即使文件并发增长也不突破预算。
    const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const data = Buffer.alloc(size);
      const { bytesRead } = await handle.read(data);
      if (bytesRead !== size) return { status, stamp };
      return { status, stamp, hash: createHash("sha256").update(data).digest("hex") };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status, stamp: "missing" };
    throw error;
  }
}

export async function captureWorkspaceBaseline(workspacePath: string): Promise<WorkspaceBaseline | undefined> {
  const root = await resolveGitRepoRoot(workspacePath);
  if (!root) return undefined;
  try {
    // 一次读取 HEAD 与工作区状态。禁用重命名折叠，保留源路径删除与目标路径新增。
    const raw = await runGit(["--no-optional-locks", "status", "--porcelain=v2", "--branch",
      "--no-ahead-behind", "--no-renames", "--untracked-files=all", "-z"], root);
    const entries = raw.split("\0");
    const head = entries.find(line => line.startsWith("# branch.oid "))?.slice(13);
    if (!head || (head !== "(initial)" && !/^[0-9a-f]{40,64}$/.test(head))) return undefined;
    const dirty = new Map<string, DirtyEntry>();
    const budget = { bytes: MAX_HASH_BYTES };
    const pending: Array<() => Promise<void>> = [];
    for (const line of entries) {
      if (!line || line.startsWith("# ")) continue;
      // porcelain v2 的普通、冲突、未跟踪记录分别有 8、10、1 个前置字段。
      const count = line.startsWith("1 ") ? 8 : line.startsWith("u ") ? 10 : line.startsWith("? ") ? 1 : 0;
      if (!count) return undefined;
      const status = line.split(" ", count).join(" ");
      const name = line.slice(status.length + 1);
      const file = path.resolve(root, name);
      if (!name || !isPathWithinOrEqual(root, file) || dirty.size >= MAX_SNAPSHOT_FILES) return undefined;
      dirty.set(name, { status, stamp: "" });
      pending.push(async () => { dirty.set(name, await fingerprint(file, status, budget)); });
      if (pending.length === 8) await Promise.all(pending.splice(0).map(run => run()));
    }
    await Promise.all(pending.map(run => run()));
    return { root, head, dirty };
  } catch (error) {
    console.warn("任务工作区快照不可用", (error as NodeJS.ErrnoException).code);
    return undefined;
  }
}

/** 基线仅在当前执行轮次内存中保留。缺少任一快照时不能将全库状态归因给本轮。 */
export async function inspectWorkspaceChanges(workspacePath: string, before: WorkspaceBaseline | undefined): Promise<string[]> {
  if (!before) return [];
  const after = await captureWorkspaceBaseline(workspacePath);
  if (!after || after.root !== before.root) return [];
  const files = new Set<string>();
  for (const [name, current] of after.dirty) {
    const old = before.dirty.get(name);
    if (!old || old.status !== current.status || (old.hash && current.hash
      ? old.hash !== current.hash : old.stamp !== current.stamp)) files.add(name);
    if (files.size >= MAX_CHANGED_FILES) return [...files];
  }
  // 原有脏文件被还原或删除也属于本轮变更。
  for (const name of before.dirty.keys()) {
    if (!after.dirty.has(name)) files.add(name);
    if (files.size >= MAX_CHANGED_FILES) return [...files];
  }
  if (before.head !== after.head && after.head !== "(initial)") {
    try {
      const args = before.head === "(initial)"
        ? ["ls-tree", "-r", "--name-only", "-z", after.head]
        : ["diff", "--name-only", "--no-renames", "-z", before.head, after.head, "--"];
      for (const name of (await runGit(args, after.root)).split("\0")) {
        if (name) files.add(name);
        if (files.size >= MAX_CHANGED_FILES) break;
      }
    } catch (error) {
      console.warn("任务提交差异不可用", (error as NodeJS.ErrnoException).code);
    }
  }
  return [...files];
}

export async function removeTaskWorktree(repoRoot: string, worktreePath: string): Promise<void> {
  await runGit(["worktree", "remove", "--force", worktreePath], repoRoot).catch(
    () => removePathEntrySafely(worktreePath),
  );
  await runGit(["worktree", "prune"], repoRoot).catch(() => undefined);
}
