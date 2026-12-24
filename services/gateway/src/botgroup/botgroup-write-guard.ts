import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  BotGroupGitChangeCommit,
  BotGroupGitChangeFile,
  BotGroupGitChangesMeta,
  BotGroupGitCommitState,
  BotGroupRole,
} from "./botgroup-types.js";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 10_000;
const MAX_HASH_FILES = 64;
const MAX_HASH_FILE_BYTES = 512 * 1024;
const MAX_GIT_CHANGE_FILES = 50;
const MAX_GIT_CHANGE_COMMITS = 10;

export interface GitStatusEntry {
  relPath: string;
  xy: string;
  origPath?: string;
}

export interface GitWriteSnapshot {
  repoRoot: string;
  headSha: string;
  entries: Map<string, GitStatusEntry>;
  dirtyHashes: Map<string, string>;
}

export interface UnauthorizedWriteGuardResult {
  detected: boolean;
  reverted: boolean;
  addedOrModifiedPaths: string[];
  revertedPaths: string[];
  /** 回合前原本已脏但回合中被追加修改、或因并发研发未自动回退的路径清单。 */
  unrevertedPaths: string[];
  headChanged: boolean;
}

export function isImplementerGroupRole(role: BotGroupRole): boolean {
  return role === "dev" || role === "ops";
}

async function runGitCommand(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_OPTIONAL_LOCKS: "0",
    },
  });
  return stdout;
}

function parsePorcelainZ(raw: string): Map<string, GitStatusEntry> {
  const result = new Map<string, GitStatusEntry>();
  if (!raw) return result;
  const tokens = raw.split("\0");
  let idx = 0;
  while (idx < tokens.length) {
    const token = tokens[idx]!;
    idx += 1;
    if (!token || token.length < 4) continue;
    const xy = token.slice(0, 2);
    const relPath = token.slice(3);
    if (!relPath) continue;
    let origPath: string | undefined;
    if (xy[0] === "R" || xy[0] === "C" || xy[1] === "R" || xy[1] === "C") {
      const nextToken = tokens[idx];
      if (nextToken) {
        origPath = nextToken;
        idx += 1;
      }
    }
    result.set(relPath, { relPath, xy, ...(origPath ? { origPath } : {}) });
  }
  return result;
}

async function computeDirtyFileHashes(
  repoRoot: string,
  entries: Map<string, GitStatusEntry>,
): Promise<Map<string, string>> {
  const hashes = new Map<string, string>();
  let count = 0;
  for (const entry of entries.values()) {
    if (count >= MAX_HASH_FILES) break;
    if (entry.xy[1] === "D" || entry.xy[0] === "D") {
      hashes.set(entry.relPath, "__deleted__");
      count += 1;
      continue;
    }
    const absPath = path.resolve(repoRoot, entry.relPath);
    if (!absPath.startsWith(`${repoRoot}${path.sep}`)) continue;
    try {
      const stat = await fs.lstat(absPath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_HASH_FILE_BYTES) continue;
      const content = await fs.readFile(absPath);
      hashes.set(entry.relPath, createHash("sha1").update(content).digest("hex"));
      count += 1;
    } catch {
      // 忽略瞬时不可读文件
    }
  }
  return hashes;
}

/**
 * 采集 Git 工作树快照（0 Token，仅执行 `git status --porcelain -z` 与 `rev-parse`）。
 * 若目录不属于 Git 仓库则返回 `null`，避免非仓库目录触发误报。
 */
export async function captureGitWriteSnapshot(
  workspacePath: string,
): Promise<GitWriteSnapshot | null> {
  try {
    const rawRoot = await runGitCommand(["rev-parse", "--show-toplevel"], workspacePath);
    const repoRoot = path.resolve(rawRoot.trim());
    if (!repoRoot) return null;

    const headSha = await runGitCommand(["rev-parse", "--verify", "HEAD"], repoRoot)
      .then((s) => s.trim())
      .catch(() => "");

    const rawStatus = await runGitCommand(
      ["-c", "core.quotepath=false", "status", "--porcelain", "-z", "-uall"],
      repoRoot,
    );
    const entries = parsePorcelainZ(rawStatus);
    const dirtyHashes = await computeDirtyFileHashes(repoRoot, entries);
    return { repoRoot, headSha, entries, dirtyHashes };
  } catch {
    return null;
  }
}

async function existsInHead(repoRoot: string, relPath: string): Promise<boolean> {
  try {
    await runGitCommand(["cat-file", "-e", `HEAD:${relPath}`], repoRoot);
    return true;
  } catch {
    return false;
  }
}

async function safeRemoveInRepo(repoRoot: string, relPath: string): Promise<boolean> {
  const absPath = path.resolve(repoRoot, relPath);
  if (absPath === repoRoot || !absPath.startsWith(`${repoRoot}${path.sep}`)) {
    return false;
  }
  await fs.rm(absPath, { force: true, recursive: true });
  return true;
}

async function revertSingleNewEntry(
  repoRoot: string,
  entry: GitStatusEntry,
): Promise<boolean> {
  try {
    if (entry.xy === "??") {
      return await safeRemoveInRepo(repoRoot, entry.relPath);
    }

    if (entry.xy[0] !== " ") {
      await runGitCommand(["reset", "-q", "HEAD", "--", entry.relPath], repoRoot).catch(() => undefined);
    }
    if (entry.origPath) {
      await runGitCommand(["reset", "-q", "HEAD", "--", entry.origPath], repoRoot).catch(() => undefined);
      if (await existsInHead(repoRoot, entry.origPath)) {
        await runGitCommand(["checkout", "--", entry.origPath], repoRoot);
      }
    }

    if (await existsInHead(repoRoot, entry.relPath)) {
      await runGitCommand(["checkout", "--", entry.relPath], repoRoot);
      return true;
    }
    return await safeRemoveInRepo(repoRoot, entry.relPath);
  } catch {
    return false;
  }
}

function diffSnapshotsForTouched(
  before: GitWriteSnapshot,
  after: GitWriteSnapshot,
): {
  newlyDirtied: GitStatusEntry[];
  modifiedPreexisting: GitStatusEntry[];
} {
  const newlyDirtied: GitStatusEntry[] = [];
  const modifiedPreexisting: GitStatusEntry[] = [];
  for (const [relPath, afterEntry] of after.entries.entries()) {
    const beforeEntry = before.entries.get(relPath);
    if (!beforeEntry) {
      newlyDirtied.push(afterEntry);
      continue;
    }
    const prevHash = before.dirtyHashes.get(relPath);
    const nextHash = after.dirtyHashes.get(relPath);
    if (prevHash !== undefined && nextHash !== undefined && prevHash !== nextHash) {
      modifiedPreexisting.push(afterEntry);
    }
  }
  return { newlyDirtied, modifiedPreexisting };
}

function mapPorcelainStatusCode(xy: string): "A" | "M" | "D" | "R" {
  if (xy === "??" || xy[0] === "A" || xy[1] === "A") return "A";
  if (xy[0] === "D" || xy[1] === "D") return "D";
  if (xy[0] === "R" || xy[1] === "R") return "R";
  return "M";
}

function parseNumstatZ(raw: string): Map<string, { additions: number; deletions: number; originalPath?: string }> {
  const map = new Map<string, { additions: number; deletions: number; originalPath?: string }>();
  if (!raw) return map;
  const tokens = raw.split("\0");
  let idx = 0;
  while (idx < tokens.length) {
    const token = tokens[idx]!;
    idx += 1;
    if (!token) continue;
    const firstTab = token.indexOf("\t");
    const secondTab = firstTab >= 0 ? token.indexOf("\t", firstTab + 1) : -1;
    if (firstTab < 0 || secondTab < 0) continue;
    const rawAdd = token.slice(0, firstTab);
    const rawDel = token.slice(firstTab + 1, secondTab);
    const additions = rawAdd === "-" ? 0 : Math.max(0, Number.parseInt(rawAdd, 10) || 0);
    const deletions = rawDel === "-" ? 0 : Math.max(0, Number.parseInt(rawDel, 10) || 0);
    let filePath = token.slice(secondTab + 1);
    let originalPath: string | undefined;
    if (filePath === "") {
      // `-z` 重命名/复制条目的格式为 `<add>\t<del>\t\0<oldPath>\0<newPath>\0`。
      const oldTok = tokens[idx];
      const newTok = tokens[idx + 1];
      if (oldTok && newTok) {
        originalPath = oldTok;
        filePath = newTok;
        idx += 2;
      } else {
        continue;
      }
    }
    if (!filePath) continue;
    const prev = map.get(filePath);
    map.set(filePath, {
      additions: (prev?.additions ?? 0) + additions,
      deletions: (prev?.deletions ?? 0) + deletions,
      ...(originalPath ? { originalPath } : prev?.originalPath ? { originalPath: prev.originalPath } : {}),
    });
  }
  return map;
}

function parseNameStatusZ(raw: string): Map<string, { status: "A" | "M" | "D" | "R"; originalPath?: string }> {
  const map = new Map<string, { status: "A" | "M" | "D" | "R"; originalPath?: string }>();
  if (!raw) return map;
  const tokens = raw.split("\0");
  let idx = 0;
  while (idx < tokens.length) {
    const statusTok = tokens[idx]!;
    idx += 1;
    if (!statusTok) continue;
    const code = statusTok[0] ?? "M";
    if (code === "R" || code === "C") {
      const orig = tokens[idx];
      const next = tokens[idx + 1];
      idx += 2;
      if (next) {
        map.set(next, { status: "R", ...(orig ? { originalPath: orig } : {}) });
      }
      continue;
    }
    const relPath = tokens[idx];
    idx += 1;
    if (!relPath) continue;
    const status: "A" | "M" | "D" | "R" = code === "A" ? "A" : code === "D" ? "D" : "M";
    map.set(relPath, { status });
  }
  return map;
}

async function countUntrackedFileLines(repoRoot: string, relPath: string): Promise<number> {
  const absPath = path.resolve(repoRoot, relPath);
  if (!absPath.startsWith(`${repoRoot}${path.sep}`)) return 0;
  try {
    const stat = await fs.lstat(absPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_HASH_FILE_BYTES) return 0;
    const buf = await fs.readFile(absPath);
    if (buf.length === 0) return 0;
    // 二进制文件不计行数，避免失真。
    if (buf.subarray(0, Math.min(buf.length, 4096)).includes(0)) return 0;
    let lines = 1;
    for (let i = 0; i < buf.length; i += 1) {
      if (buf[i] === 0x0a) lines += 1;
    }
    if (buf[buf.length - 1] === 0x0a) lines -= 1;
    return Math.max(0, lines);
  } catch {
    return 0;
  }
}

/**
 * 采集研发类成员（dev/ops）单轮产出的 Git 变更摘要（路径、状态、增删行数、本轮新增 Commit），
 * 绝不保存 Diff 正文；若工作树在本轮无任何新增变更且 HEAD 未推进则返回 `null`。
 */
export async function collectImplementerGitChanges(input: {
  workspacePath: string;
  before: GitWriteSnapshot | null;
}): Promise<BotGroupGitChangesMeta | null> {
  if (!input.before) return null;
  const after = await captureGitWriteSnapshot(input.workspacePath);
  if (!after) return null;

  const branchRaw = await runGitCommand(["rev-parse", "--abbrev-ref", "HEAD"], after.repoRoot)
    .then((s) => s.trim())
    .catch(() => "");
  const branch = branchRaw && branchRaw !== "HEAD" ? branchRaw : undefined;

  const commits: BotGroupGitChangeCommit[] = [];
  const mergedFiles = new Map<string, BotGroupGitChangeFile>();

  if (input.before.headSha && after.headSha && input.before.headSha !== after.headSha) {
    const range = `${input.before.headSha}..${after.headSha}`;
    const logRaw = await runGitCommand(
      [
        "log",
        "--no-show-signature",
        "--no-decorate",
        "--no-notes",
        "--no-color",
        `--max-count=${MAX_GIT_CHANGE_COMMITS}`,
        "--format=%H%x00%h%x00%s%x00",
        range,
      ],
      after.repoRoot,
    ).catch(() => "");
    if (logRaw) {
      const parts = logRaw.split("\0");
      for (let i = 0; i + 2 < parts.length && commits.length < MAX_GIT_CHANGE_COMMITS; i += 3) {
        const hash = parts[i]!.trim();
        const shortHash = parts[i + 1]!.trim();
        const subject = parts[i + 2]!.replace(/\s+/g, " ").trim().slice(0, 160);
        if (hash && shortHash) {
          commits.push({ hash, shortHash, subject });
        }
      }
    }

    const [nameStatusRaw, numstatRaw] = await Promise.all([
      runGitCommand(
        ["-c", "core.quotepath=false", "diff", "--name-status", "--find-renames", "-z", input.before.headSha, after.headSha],
        after.repoRoot,
      ).catch(() => ""),
      runGitCommand(
        ["-c", "core.quotepath=false", "diff", "--numstat", "--find-renames", "-z", input.before.headSha, after.headSha],
        after.repoRoot,
      ).catch(() => ""),
    ]);
    const commitStatuses = parseNameStatusZ(nameStatusRaw);
    const commitStats = parseNumstatZ(numstatRaw);
    for (const relPath of new Set([...commitStatuses.keys(), ...commitStats.keys()])) {
      const st = commitStatuses.get(relPath);
      const ns = commitStats.get(relPath);
      const originalPath = st?.originalPath ?? ns?.originalPath;
      mergedFiles.set(relPath, {
        path: relPath,
        ...(originalPath ? { originalPath } : {}),
        status: st?.status ?? "M",
        additions: ns?.additions ?? 0,
        deletions: ns?.deletions ?? 0,
        committed: true,
      });
    }
  }

  const { newlyDirtied, modifiedPreexisting } = diffSnapshotsForTouched(input.before, after);
  const touchedEntries = [...newlyDirtied, ...modifiedPreexisting];
  const trackedTouched = touchedEntries.filter((e) => e.xy !== "??");
  const untrackedTouched = touchedEntries.filter((e) => e.xy === "??");

  let trackedNumstat = new Map<string, { additions: number; deletions: number; originalPath?: string }>();
  if (trackedTouched.length > 0 && after.headSha) {
    const pathArgs = trackedTouched.slice(0, MAX_HASH_FILES).map((e) => e.relPath);
    const diffRaw = await runGitCommand(
      ["-c", "core.quotepath=false", "diff", "--numstat", "-z", "HEAD", "--", ...pathArgs],
      after.repoRoot,
    ).catch(() => "");
    trackedNumstat = parseNumstatZ(diffRaw);
  }

  for (const entry of trackedTouched) {
    const ns = trackedNumstat.get(entry.relPath);
    const prev = mergedFiles.get(entry.relPath);
    const originalPath = entry.origPath ?? ns?.originalPath ?? prev?.originalPath;
    mergedFiles.set(entry.relPath, {
      path: entry.relPath,
      ...(originalPath ? { originalPath } : {}),
      status: mapPorcelainStatusCode(entry.xy),
      additions: (prev?.additions ?? 0) + (ns?.additions ?? 0),
      deletions: (prev?.deletions ?? 0) + (ns?.deletions ?? 0),
      committed: false,
    });
  }

  for (const entry of untrackedTouched.slice(0, MAX_HASH_FILES)) {
    const lineCount = await countUntrackedFileLines(after.repoRoot, entry.relPath);
    const prev = mergedFiles.get(entry.relPath);
    mergedFiles.set(entry.relPath, {
      path: entry.relPath,
      status: "A",
      additions: (prev?.additions ?? 0) + lineCount,
      deletions: prev?.deletions ?? 0,
      committed: false,
    });
  }

  const allFiles = [...mergedFiles.values()].sort((a, b) => a.path.localeCompare(b.path));
  if (commits.length === 0 && allFiles.length === 0) {
    return null;
  }

  let totalAdditions = 0;
  let totalDeletions = 0;
  let uncommittedCount = 0;
  let hasCommittedFile = false;
  for (const f of allFiles) {
    totalAdditions += f.additions;
    totalDeletions += f.deletions;
    if (f.committed === false) {
      uncommittedCount += 1;
    } else if (f.committed === true) {
      hasCommittedFile = true;
    }
  }
  const hasCommittedWork = commits.length > 0 || hasCommittedFile;
  const commitState: BotGroupGitCommitState = uncommittedCount === 0
    ? "committed"
    : hasCommittedWork
      ? "partial"
      : "uncommitted";
  const truncated = allFiles.length > MAX_GIT_CHANGE_FILES;
  return {
    ...(branch ? { branch } : {}),
    ...(input.before.headSha ? { baseSha: input.before.headSha } : {}),
    ...(after.headSha ? { headSha: after.headSha } : {}),
    commits,
    files: truncated ? allFiles.slice(0, MAX_GIT_CHANGE_FILES) : allFiles,
    totalFiles: allFiles.length,
    additions: totalAdditions,
    deletions: totalDeletions,
    commitState,
    uncommittedCount,
    ...(truncated ? { truncated: true } : {}),
  };
}

/**
 * 比对非研发成员回合前后的 Git 工作树快照：
 * - 仅针对本轮新增变脏/新建的文件做精准回退（不碰回合前原有未提交改动）；
 * - 当回合窗口内存在并发研发/运维活动时（allowRevert=false），绝不自动回退以免误伤，仅返回告警清单。
 */
export async function inspectAndGuardUnauthorizedWrites(input: {
  workspacePath: string;
  before: GitWriteSnapshot | null;
  allowRevert: boolean;
}): Promise<UnauthorizedWriteGuardResult> {
  if (!input.before) {
    return {
      detected: false,
      reverted: false,
      addedOrModifiedPaths: [],
      revertedPaths: [],
      unrevertedPaths: [],
      headChanged: false,
    };
  }

  const after = await captureGitWriteSnapshot(input.workspacePath);
  if (!after) {
    return {
      detected: false,
      reverted: false,
      addedOrModifiedPaths: [],
      revertedPaths: [],
      unrevertedPaths: [],
      headChanged: false,
    };
  }

  const { newlyDirtied, modifiedPreexisting } = diffSnapshotsForTouched(input.before, after);

  const headChanged = Boolean(input.before.headSha && after.headSha && input.before.headSha !== after.headSha);
  const allDetectedPaths = [
    ...newlyDirtied.map((e) => e.relPath),
    ...modifiedPreexisting.map((e) => e.relPath),
  ];

  if (allDetectedPaths.length === 0 && !headChanged) {
    return {
      detected: false,
      reverted: false,
      addedOrModifiedPaths: [],
      revertedPaths: [],
      unrevertedPaths: [],
      headChanged: false,
    };
  }

  const revertedPaths: string[] = [];
  const unrevertedPaths: string[] = modifiedPreexisting.map((e) => e.relPath);

  if (input.allowRevert && newlyDirtied.length > 0) {
    for (const entry of newlyDirtied) {
      const ok = await revertSingleNewEntry(after.repoRoot, entry);
      if (ok) {
        revertedPaths.push(entry.relPath);
      } else {
        unrevertedPaths.push(entry.relPath);
      }
    }
  } else {
    for (const entry of newlyDirtied) {
      unrevertedPaths.push(entry.relPath);
    }
  }

  return {
    detected: true,
    reverted: input.allowRevert && revertedPaths.length > 0,
    addedOrModifiedPaths: allDetectedPaths,
    revertedPaths,
    unrevertedPaths,
    headChanged,
  };
}
