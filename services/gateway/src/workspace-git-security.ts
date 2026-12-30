import fs from "node:fs/promises";
import { constants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { GIT_NULL_DEVICE, WorkspaceGitError } from "./workspace-git-command.js";

export interface WorkspaceGitContext {
  workspace: string;
  repositoryRoot: string;
  gitDir: string;
  commonDir: string;
  roots: string[];
}

function within(target: string, roots: string[]): boolean {
  return roots.some((root) => {
    const relative = path.relative(root, target);
    return relative === "" || (!path.isAbsolute(relative) && relative !== ".."
      && !relative.startsWith(".." + path.sep));
  });
}

async function realAllowed(target: string, roots: string[]): Promise<string> {
  const real = await fs.realpath(target);
  if (!within(real, roots)) throw new WorkspaceGitError("workspace_not_allowed");
  return real;
}

async function readSmall(target: string, roots: string[], maxBytes: number): Promise<string | null> {
  let real: string;
  try { real = await realAllowed(target, roots); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const handle = await fs.open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
    | (constants.O_NONBLOCK ?? 0));
  try {
    if (!(await handle.stat()).isFile()) throw new WorkspaceGitError("workspace_git_unsafe_config");
    const buffer = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > maxBytes) throw new WorkspaceGitError("workspace_git_unsafe_config");
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally { await handle.close(); }
}

export async function resolveWorkspaceGitContext(
  requested: string, allowedRoots: string[],
): Promise<{ workspace: string; context: WorkspaceGitContext | null }> {
  if (!requested.trim() || !path.isAbsolute(requested) || requested.length > 4096 || requested.includes("\0")) {
    throw new WorkspaceGitError("invalid_workspace_path");
  }
  // 授权根在服务创建时固定真实路径，此处不能再随符号链接变化扩大范围。
  const roots = allowedRoots.map((root) => path.resolve(root));
  let workspace: string;
  try { workspace = await realAllowed(requested, roots); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") {
      throw new WorkspaceGitError("invalid_workspace_path");
    }
    throw error;
  }
  if (!(await fs.stat(workspace)).isDirectory()) throw new WorkspaceGitError("invalid_workspace_path");
  let current = workspace;
  for (let depth = 0; depth < 64; depth++) {
    const dotGit = path.join(current, ".git");
    let stat;
    try { stat = await fs.lstat(dotGit); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (stat) {
      const realDotGit = await realAllowed(dotGit, roots);
      const realStat = await fs.stat(realDotGit);
      let gitDir = realDotGit;
      if (!realStat.isDirectory()) {
        const pointer = await readSmall(realDotGit, roots, 4096);
        const match = pointer?.match(/^gitdir: ([^\0]+?)(?:\r?\n)?$/);
        if (!match) throw new WorkspaceGitError("workspace_git_unsafe_config");
        gitDir = await realAllowed(path.resolve(current, match[1]!), roots);
      }
      const commonPointer = await readSmall(path.join(gitDir, "commondir"), roots, 4096);
      const commonDir = commonPointer === null ? gitDir
        : await realAllowed(path.resolve(gitDir, commonPointer.replace(/\r?\n$/, "")), roots);
      if (!(await fs.stat(gitDir)).isDirectory() || !(await fs.stat(commonDir)).isDirectory()) {
        throw new WorkspaceGitError("workspace_git_unsafe_config");
      }
      return { workspace, context: { workspace, repositoryRoot: current, gitDir, commonDir, roots } };
    }
    const parent = path.dirname(current);
    // 不扫描授权根以外的父级；不存在可访问的仓库与越权读取严格分开。
    if (parent === current || !within(parent, roots)) return { workspace, context: null };
    current = parent;
  }
  throw new WorkspaceGitError("workspace_git_unsafe_config");
}

function configValue(input: string): string {
  const trimmed = input.trim();
  if (trimmed.startsWith('"')) {
    const match = trimmed.match(/^("(?:\\.|[^"])*")\s*(?:[#;].*)?$/);
    if (!match) throw new WorkspaceGitError("workspace_git_unsafe_config");
    try { return JSON.parse(match[1]!) as string; }
    catch { throw new WorkspaceGitError("workspace_git_unsafe_config"); }
  }
  if (trimmed.includes("\\") || trimmed.includes('"')) throw new WorkspaceGitError("workspace_git_unsafe_config");
  return trimmed.split(/[;#]/)[0]!.trim();
}

export async function workspaceGitSafeConfigArgs(context: WorkspaceGitContext): Promise<string[]> {
  const { gitDir, commonDir, roots } = context;
  // 先核验常用元数据/对象库入口；linked worktree 不能借 commondir 访问其他目录。
  for (const candidate of new Set([
    gitDir, commonDir, path.join(gitDir, "HEAD"), path.join(gitDir, "index"),
    path.join(commonDir, "objects"), path.join(commonDir, "refs"),
    path.join(commonDir, "packed-refs"), path.join(commonDir, "info/exclude"),
    path.join(commonDir, "shallow"), path.join(commonDir, "objects/info/commit-graph"),
    path.join(commonDir, "objects/pack"),
  ])) {
    try { await realAllowed(candidate, roots); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  const objectDirs = [path.join(commonDir, "objects")];
  const visitedObjects = new Set<string>();
  while (objectDirs.length) {
    const directory = await realAllowed(objectDirs.pop()!, roots);
    if (visitedObjects.has(directory)) continue;
    visitedObjects.add(directory);
    if (visitedObjects.size > 16) throw new WorkspaceGitError("workspace_git_unsafe_config");
    const alternates = await readSmall(path.join(directory, "info/alternates"), roots, 16384);
    for (const line of alternates?.split(/\r?\n/).filter(Boolean) ?? []) {
      objectDirs.push(path.resolve(directory, configValue(line)));
    }
  }
  const pending = [path.join(commonDir, "config"), path.join(gitDir, "config.worktree")];
  const visited = new Set<string>();
  const filters = new Set<string>();
  const remotes = new Set<string>();
  let bytes = 0;
  while (pending.length) {
    const candidate = pending.pop()!;
    let real;
    try { real = await realAllowed(candidate, roots); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    if (visited.has(real)) continue;
    visited.add(real);
    if (visited.size > 16) throw new WorkspaceGitError("workspace_git_unsafe_config");
    const config = await readSmall(real, roots, 65536 - bytes);
    bytes += Buffer.byteLength(config ?? "");
    if (config?.match(/\\\r?\n/)) throw new WorkspaceGitError("workspace_git_unsafe_config");
    let section = "";
    for (const line of config?.split(/\r?\n/) ?? []) {
      const trimmed = line.trim();
      if (!trimmed || /^[#;]/.test(trimmed)) continue;
      if (trimmed.startsWith("[")) {
        const match = trimmed.match(/^\[\s*([A-Za-z][A-Za-z0-9.-]*)(?:\s+("(?:\\.|[^"])*"))?\s*\]\s*(?:[#;].*)?$/);
        if (!match) throw new WorkspaceGitError("workspace_git_unsafe_config");
        const full = match[1]!.toLowerCase();
        section = full.split(".")[0]!;
        const subsection = match[2] ? configValue(match[2]) : match[1]!.slice(section.length + 1);
        if (section === "filter" || section === "remote") {
          if (!/^[A-Za-z0-9._/-]{1,128}$/.test(subsection)) {
            throw new WorkspaceGitError("workspace_git_unsafe_config");
          }
          (section === "filter" ? filters : remotes).add(subsection);
          if (filters.size + remotes.size > 128) throw new WorkspaceGitError("workspace_git_unsafe_config");
        }
      } else if (section === "include" || section === "includeif") {
        const match = trimmed.match(/^path\s*=\s*(.*)$/i);
        if (!match) continue;
        const include = configValue(match[1]!);
        if (include.startsWith("%(") || !include) throw new WorkspaceGitError("workspace_git_unsafe_config");
        pending.push(include.startsWith("~/") ? path.join(os.homedir(), include.slice(2))
          : path.resolve(path.dirname(real), include));
        if (pending.length > 32) throw new WorkspaceGitError("workspace_git_unsafe_config");
      }
    }
  }
  const pairs = [
    "core.fsmonitor=false", "core.untrackedCache=false", "core.hooksPath=" + GIT_NULL_DEVICE,
    "core.attributesFile=" + GIT_NULL_DEVICE, "diff.external=", "log.showSignature=false",
    "core.excludesFile=" + GIT_NULL_DEVICE, "color.ui=false",
    "gc.auto=0", "maintenance.auto=false", "status.submoduleSummary=false", "extensions.partialClone=",
  ];
  // 过滤器被禁用后，原本可被规范化的内容可能被误报为修改；此时明确不可读，
  // 不能为了安全禁执行脚本，却把失真的数量包装成完整 Git 状态。
  if (filters.size > 0) throw new WorkspaceGitError("workspace_git_unsafe_config");
  for (const attributesPath of [
    path.join(commonDir, "info/attributes"), path.join(context.repositoryRoot, ".gitattributes"),
  ]) {
    const attributes = await readSmall(attributesPath, roots, 65536);
    if (attributes?.split(/\r?\n/).some((line) =>
      !/^\s*#/.test(line) && /(?:^|\s)[-!]?filter(?:=|\s|$)/.test(line))) {
      throw new WorkspaceGitError("workspace_git_unsafe_config");
    }
  }
  // Git status 在比较内容时可能触发 clean/process filter；仅禁 fsmonitor 还不够。
  for (const filter of filters) pairs.push("filter." + filter + ".clean=",
    "filter." + filter + ".smudge=", "filter." + filter + ".process=", "filter." + filter + ".required=false");
  // 老 Git 可能不识别 GIT_NO_LAZY_FETCH，额外关闭 partial clone 的远端 promisor。
  for (const remote of remotes) pairs.push("remote." + remote + ".promisor=false");
  return pairs.flatMap((pair) => ["-c", pair]);
}
