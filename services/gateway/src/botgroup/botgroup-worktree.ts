import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  hasValidGitHead,
  isPathWithinOrEqual,
  pathComparisonKey,
  removePathEntrySafely,
  resolveGitRepoRoot,
} from "../taskbot-worktree.js";
import { assertValidGroupId } from "./botgroup-types.js";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 20_000;
/** 软链 node_modules 时最多扫描的直接子包数量，保证准备耗时严格有界。 */
const MAX_SYMLINK_NODE_MODULES = 32;
const MONOREPO_PACKAGE_PARENTS = ["apps", "services", "packages", "clients"] as const;

export interface PreparedGroupWorktree {
  usedWorktree: boolean;
  /** 传给底层会话的工作目录（若群绑定的是仓库子目录，会自动映射到 worktree 内对应子目录）。 */
  workspacePath: string;
  /** worktree 根目录。 */
  worktreeRoot?: string;
  /** 源主仓库根目录。 */
  repoRoot?: string;
  /** 群专属隔离分支名，例如 `botgroup/product-design-studio`。 */
  gitBranch?: string;
  fallbackReason?: string;
}

export interface InspectedGroupWorktree {
  active: boolean;
  workspacePath?: string;
  worktreeRoot?: string;
  gitBranch?: string;
}

export interface RefreshGroupWorktreeResult {
  refreshed: boolean;
  reason?: "not_active" | "not_a_git_repository" | "git_head_unavailable" | "dirty_worktree" | "unmerged_commits" | "reset_failed";
  gitBranch?: string;
}

/** 同群单飞锁：多位并行成员同时启动时只执行一次 `git worktree add`，避免锁文件竞态。 */
const inFlightByGroupKey = new Map<string, Promise<PreparedGroupWorktree>>();

async function runGit(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 2 * 1024 * 1024,
  });
  return stdout.trim();
}

export function groupWorktreeBranchName(groupId: string): string {
  return `botgroup/${assertValidGroupId(groupId)}`;
}

export function groupWorktreeRootDir(worktreesRoot: string, groupId: string): string {
  return path.join(worktreesRoot, assertValidGroupId(groupId));
}

function resolveSubdirInsideWorktree(
  repoRoot: string,
  repoWorkspacePath: string,
  worktreeRoot: string,
): string {
  const resolvedTarget = path.resolve(repoWorkspacePath);
  const rel = path.relative(repoRoot, resolvedTarget);
  if (!rel || rel === "." || rel.startsWith("..") || path.isAbsolute(rel)) {
    return worktreeRoot;
  }
  return path.join(worktreeRoot, rel);
}

/**
 * 快速校验现有目录是否为 `repoRoot` 对应的健康 Git worktree（仅读 `.git` 指针文件，避免热路径频繁 spawn git）。
 */
async function isHealthyWorktreeForRepo(worktreeRoot: string, repoRoot: string): Promise<boolean> {
  try {
    const dotGitPath = path.join(worktreeRoot, ".git");
    const stat = await fs.lstat(dotGitPath);
    if (!stat.isFile()) return false;
    const raw = await fs.readFile(dotGitPath, "utf8");
    const match = /^gitdir:\s*(.+)$/im.exec(raw.trim());
    if (!match?.[1]) return false;
    const gitDir = path.resolve(worktreeRoot, match[1].trim());
    const expectedGitBase = path.resolve(repoRoot, ".git");
    if (
      !isPathWithinOrEqual(expectedGitBase, gitDir)
      || pathComparisonKey(gitDir) === pathComparisonKey(expectedGitBase)
    ) {
      return false;
    }
    const gitDirExists = await fs.stat(gitDir).then((s) => s.isDirectory()).catch(() => false);
    return gitDirExists;
  } catch {
    return false;
  }
}

/**
 * 为隔离 worktree 复用主仓库已安装的 `node_modules`（仅软链不存在且被 gitignore 的目录），
 * 让群内研发在 worktree 中无需重复安装依赖即可直接运行 typecheck/build/test。
 */
async function linkSharedNodeModules(repoRoot: string, worktreeRoot: string): Promise<void> {
  const relCandidates: string[] = ["node_modules"];
  for (const parent of MONOREPO_PACKAGE_PARENTS) {
    if (relCandidates.length >= MAX_SYMLINK_NODE_MODULES) break;
    const parentAbs = path.join(repoRoot, parent);
    const entries = await fs.readdir(parentAbs, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (relCandidates.length >= MAX_SYMLINK_NODE_MODULES) break;
      if (!entry.isDirectory()) continue;
      relCandidates.push(path.join(parent, entry.name, "node_modules"));
    }
  }

  for (const relPath of relCandidates) {
    const src = path.join(repoRoot, relPath);
    const dst = path.join(worktreeRoot, relPath);
    const srcExists = await fs.stat(src).then((s) => s.isDirectory()).catch(() => false);
    if (!srcExists) continue;
    const dstExists = await fs.lstat(dst).then(() => true).catch(() => false);
    if (dstExists) continue;
    const dstParentExists = await fs.stat(path.dirname(dst)).then((s) => s.isDirectory()).catch(() => false);
    if (!dstParentExists) continue;
    await fs.symlink(src, dst, "dir").catch(() => undefined);
  }
}

async function readCurrentBranchName(worktreeRoot: string, fallback: string): Promise<string> {
  try {
    const head = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], worktreeRoot);
    return head && head !== "HEAD" ? head : fallback;
  } catch {
    return fallback;
  }
}

async function branchExists(repoRoot: string, branchName: string): Promise<boolean> {
  try {
    await runGit(["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`], repoRoot);
    return true;
  } catch {
    return false;
  }
}

async function ensureGroupWorktreeUnlocked(input: {
  groupId: string;
  repoWorkspacePath: string;
  worktreesRoot: string;
}): Promise<PreparedGroupWorktree> {
  const groupId = assertValidGroupId(input.groupId);
  const repoRoot = await resolveGitRepoRoot(input.repoWorkspacePath);
  if (!repoRoot) {
    return {
      usedWorktree: false,
      workspacePath: path.resolve(input.repoWorkspacePath),
      fallbackReason: "not_a_git_repository",
    };
  }
  const worktreeRoot = groupWorktreeRootDir(input.worktreesRoot, groupId);
  const defaultBranch = groupWorktreeBranchName(groupId);

  // 1. 已有健康 worktree 且属于同一主仓库：直接复用，保证同群成员持续共享同一份改动。
  if (await isHealthyWorktreeForRepo(worktreeRoot, repoRoot)) {
    await linkSharedNodeModules(repoRoot, worktreeRoot);
    const gitBranch = await readCurrentBranchName(worktreeRoot, defaultBranch);
    return {
      usedWorktree: true,
      workspacePath: resolveSubdirInsideWorktree(repoRoot, input.repoWorkspacePath, worktreeRoot),
      worktreeRoot,
      repoRoot,
      gitBranch,
    };
  }

  const hasDefaultBranch = await branchExists(repoRoot, defaultBranch);
  const headUnavailable = {
    usedWorktree: false,
    workspacePath: path.resolve(input.repoWorkspacePath),
    fallbackReason: "git_head_unavailable",
  };
  if (!hasDefaultBranch && !await hasValidGitHead(repoRoot)) {
    return headUnavailable;
  }

  // 2. 存在异常残留或旧仓库切换遗留目录：先安全清理再重建。
  const exists = await fs.lstat(worktreeRoot).then(() => true).catch(() => false);
  if (exists) {
    await runGit(["worktree", "remove", "--force", worktreeRoot], repoRoot).catch(() => undefined);
    await removePathEntrySafely(worktreeRoot);
  }

  await fs.mkdir(input.worktreesRoot, { recursive: true });
  await runGit(["worktree", "prune"], repoRoot).catch(() => undefined);

  let gitBranch = defaultBranch;
  if (hasDefaultBranch) {
    try {
      // 优先复用既有群分支，避免丢失该群之前未合入主分支的提交。
      await runGit(["worktree", "add", worktreeRoot, defaultBranch], repoRoot);
    } catch {
      // 若主仓恰好正检出该分支导致冲突，则使用独立后缀分支安全隔离。
      if (!await hasValidGitHead(repoRoot)) return headUnavailable;
      gitBranch = `${defaultBranch}-${Date.now().toString(36).slice(-4)}`;
      await runGit(["worktree", "add", "-b", gitBranch, worktreeRoot, "HEAD"], repoRoot);
    }
  } else {
    await runGit(["worktree", "add", "-b", defaultBranch, worktreeRoot, "HEAD"], repoRoot);
  }

  await linkSharedNodeModules(repoRoot, worktreeRoot);
  return {
    usedWorktree: true,
    workspacePath: resolveSubdirInsideWorktree(repoRoot, input.repoWorkspacePath, worktreeRoot),
    worktreeRoot,
    repoRoot,
    gitBranch,
  };
}

/**
 * 为研发 BOT 群准备按群共享的隔离 Git worktree：
 * - 同群全部成员（Lead/UX/UI/Dev/QA/Ops）共享同一工作树与分支，改动互通且零污染主仓库；
 * - 并发启动时按群单飞去重，防止多个并行成员同时创建 worktree 冲突；
 * - 绑定目录非 Git 仓库时安全回落原目录。
 */
export async function ensureGroupWorktree(input: {
  groupId: string;
  repoWorkspacePath: string;
  worktreesRoot: string;
}): Promise<PreparedGroupWorktree> {
  const key = `${pathComparisonKey(input.worktreesRoot)}::${assertValidGroupId(input.groupId)}`;
  const existing = inFlightByGroupKey.get(key);
  if (existing) {
    return existing;
  }
  const promise = ensureGroupWorktreeUnlocked(input).finally(() => {
    if (inFlightByGroupKey.get(key) === promise) {
      inFlightByGroupKey.delete(key);
    }
  });
  inFlightByGroupKey.set(key, promise);
  return promise;
}

/**
 * 纯只读快速检查群隔离 worktree 当前是否已就绪（O(1) 文件读取，不创建目录、不触发 git 进程），
 * 供群列表视图与群文件浏览接口使用。
 */
export async function inspectExistingGroupWorktree(input: {
  groupId: string;
  repoWorkspacePath?: string;
  worktreesRoot: string;
}): Promise<InspectedGroupWorktree> {
  const bound = input.repoWorkspacePath?.trim();
  if (!bound) return { active: false };
  const groupId = assertValidGroupId(input.groupId);
  const worktreeRoot = groupWorktreeRootDir(input.worktreesRoot, groupId);
  const dotGitPath = path.join(worktreeRoot, ".git");
  try {
    const stat = await fs.lstat(dotGitPath);
    if (!stat.isFile()) return { active: false };
    const raw = await fs.readFile(dotGitPath, "utf8");
    const match = /^gitdir:\s*(.+)$/im.exec(raw.trim());
    if (!match?.[1]) return { active: false };
    const gitDir = path.resolve(worktreeRoot, match[1].trim());
    // 保留 `.git` 前的分隔符，让 `/` 和 `C:\` 仍表示文件系统根目录。
    const gitMarker = `${path.sep}.git${path.sep}worktrees${path.sep}`;
    const idx = process.platform === "win32"
      ? gitDir.toLowerCase().indexOf(gitMarker.toLowerCase())
      : gitDir.indexOf(gitMarker);
    if (idx < 0) return { active: false };
    const sourceRepoRoot = gitDir.slice(0, idx + 1);
    const resolvedBound = path.resolve(bound);
    if (!isPathWithinOrEqual(sourceRepoRoot, resolvedBound)) {
      return { active: false };
    }
    let gitBranch = groupWorktreeBranchName(groupId);
    const headRaw = await fs.readFile(path.join(gitDir, "HEAD"), "utf8").catch(() => "");
    const refMatch = /^ref:\s*refs\/heads\/(.+)$/im.exec(headRaw.trim());
    if (refMatch?.[1]) {
      gitBranch = refMatch[1].trim();
    }
    return {
      active: true,
      worktreeRoot,
      workspacePath: resolveSubdirInsideWorktree(sourceRepoRoot, resolvedBound, worktreeRoot),
      gitBranch,
    };
  } catch {
    return { active: false };
  }
}

/**
 * 在「开启新话题 / 重置上下文」时，仅当群隔离 worktree 干净且无未合入提交时安全快进到主仓库最新 HEAD；
 * 若仍有未提交修改或未合入提交，严格保留现场，绝不丢代码。
 */
export async function refreshGroupWorktreeIfClean(input: {
  groupId: string;
  repoWorkspacePath?: string;
  worktreesRoot: string;
}): Promise<RefreshGroupWorktreeResult> {
  const inspected = await inspectExistingGroupWorktree(input);
  if (!inspected.active || !inspected.worktreeRoot || !input.repoWorkspacePath?.trim()) {
    return { refreshed: false, reason: "not_active" };
  }
  const repoRoot = await resolveGitRepoRoot(input.repoWorkspacePath);
  if (!repoRoot) {
    return { refreshed: false, reason: "not_a_git_repository", gitBranch: inspected.gitBranch };
  }
  if (!await hasValidGitHead(repoRoot)) {
    return { refreshed: false, reason: "git_head_unavailable", gitBranch: inspected.gitBranch };
  }
  try {
    const status = await runGit(["status", "--porcelain"], inspected.worktreeRoot);
    if (status.trim().length > 0) {
      return { refreshed: false, reason: "dirty_worktree", gitBranch: inspected.gitBranch };
    }
    const repoHead = await runGit(["rev-parse", "HEAD"], repoRoot);
    const aheadCountRaw = await runGit(["rev-list", "--count", `${repoHead}..HEAD`], inspected.worktreeRoot);
    if (Number.parseInt(aheadCountRaw, 10) > 0) {
      return { refreshed: false, reason: "unmerged_commits", gitBranch: inspected.gitBranch };
    }
    const wtHead = await runGit(["rev-parse", "HEAD"], inspected.worktreeRoot);
    if (wtHead !== repoHead) {
      await runGit(["reset", "--hard", repoHead], inspected.worktreeRoot);
    }
    await linkSharedNodeModules(repoRoot, inspected.worktreeRoot);
    return { refreshed: true, gitBranch: inspected.gitBranch };
  } catch {
    return { refreshed: false, reason: "reset_failed", gitBranch: inspected.gitBranch };
  }
}

/** 删除研发群时安全摘除其隔离 worktree（不触碰主仓库工作区）。 */
export async function removeGroupWorktree(input: {
  groupId: string;
  repoWorkspacePath?: string;
  worktreesRoot: string;
}): Promise<void> {
  const groupId = assertValidGroupId(input.groupId);
  const worktreeRoot = groupWorktreeRootDir(input.worktreesRoot, groupId);
  const exists = await fs.lstat(worktreeRoot).then(() => true).catch(() => false);
  if (!exists) return;

  const repoRoot = input.repoWorkspacePath?.trim()
    ? await resolveGitRepoRoot(input.repoWorkspacePath)
    : undefined;
  if (repoRoot) {
    await runGit(["worktree", "remove", "--force", worktreeRoot], repoRoot).catch(() => undefined);
    await runGit(["worktree", "prune"], repoRoot).catch(() => undefined);
  }
  await removePathEntrySafely(worktreeRoot);
}
