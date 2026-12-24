import fs from "node:fs";
import { promises as fsPromises } from "node:fs";
import path from "node:path";

const SAFE_SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const SAFE_ATTACHMENT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/;
const MAX_CACHED_SESSION_WORKSPACES = 4096;

export interface AssistantSessionRuntimeOptions {
  /** 动态解析新建会话应落盘的活动根目录（默认回退 defaultRootPath）。 */
  getActiveRootPath?: () => string;
  /** 返回允许历史已持久化会话使用的全部 assistant-sessions 根目录集合。 */
  getAllowedRootPaths?: () => string[];
  /** 可选从 SessionStore 反查会话创建时持久化的私有工作区绝对路径。 */
  getPersistedWorkspacePath?: (sessionId: string) => string | undefined;
}

export interface AssistantSessionWorkspaceResolveOptions {
  /** 会话创建时持久化的私有目录（如 session.assistantWorkspacePath）。 */
  persistedWorkspacePath?: string;
  /** 显式标明是既有会话读取/续聊/附件操作；缺少持久化路径时回退默认根目录，禁止串到新活动根。 */
  existingSession?: boolean;
}

function assertSafeSessionId(sessionId: string): void {
  if (!SAFE_SESSION_ID_PATTERN.test(sessionId)) {
    throw new Error("invalid_session_id");
  }
}

function assertSafeAttachmentName(storedName: string): void {
  if (
    // 上传器保留中文原名和空格，仅对带随机附件前缀的单个文件名放行。
    (!SAFE_ATTACHMENT_NAME_PATTERN.test(storedName)
      && !/^att_[a-f0-9]{32}-[^\\/:\x00-\x1f\x7f]{1,140}$/u.test(storedName))
    || storedName === "."
    || storedName === ".."
  ) {
    throw new Error("invalid_attachment_name");
  }
}

function ensureInside(rootPath: string, candidatePath: string): void {
  const relative = path.relative(rootPath, candidatePath);
  if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
    return;
  }
  throw new Error("assistant_path_escape");
}

function parseResolveArgs(
  arg?: string | AssistantSessionWorkspaceResolveOptions,
): AssistantSessionWorkspaceResolveOptions {
  if (typeof arg === "string") {
    return { persistedWorkspacePath: arg };
  }
  return arg ?? {};
}

export class AssistantSessionRuntime {
  readonly rootPath: string;
  private readonly options: AssistantSessionRuntimeOptions;
  /** 同进程新创会话的瞬时路径缓存（如 startCodexSessionOnce 先创目录后 saveSession）。 */
  private readonly knownWorkspaceBySessionId = new Map<string, string>();

  constructor(rootPath: string, options: AssistantSessionRuntimeOptions = {}) {
    this.rootPath = path.resolve(rootPath);
    this.options = options;
  }

  private rememberSessionWorkspace(sessionId: string, workspaceDir: string): void {
    this.knownWorkspaceBySessionId.delete(sessionId);
    this.knownWorkspaceBySessionId.set(sessionId, workspaceDir);
    if (this.knownWorkspaceBySessionId.size > MAX_CACHED_SESSION_WORKSPACES) {
      const oldestKey = this.knownWorkspaceBySessionId.keys().next().value;
      if (oldestKey) this.knownWorkspaceBySessionId.delete(oldestKey);
    }
  }

  private getAllowedRoots(): string[] {
    const rawRoots = [
      this.rootPath,
      this.options.getActiveRootPath?.(),
      ...(this.options.getAllowedRootPaths?.() ?? []),
    ];
    const resolved: string[] = [];
    for (const raw of rawRoots) {
      if (typeof raw !== "string" || !raw.trim()) continue;
      const abs = path.resolve(raw.trim());
      if (!resolved.includes(abs)) {
        resolved.push(abs);
      }
    }
    return resolved;
  }

  private getActiveRootPath(): string {
    const raw = this.options.getActiveRootPath?.()?.trim();
    return raw ? path.resolve(raw) : this.rootPath;
  }

  private matchAllowedWorkspaceRoot(sessionId: string, candidatePath: string): string | undefined {
    const resolvedCandidate = path.resolve(candidatePath);
    for (const root of this.getAllowedRoots()) {
      if (path.resolve(root, sessionId) === resolvedCandidate) {
        return root;
      }
      try {
        const realRoot = fs.realpathSync(root);
        if (path.resolve(realRoot, sessionId) === resolvedCandidate) {
          return realRoot;
        }
      } catch {
        // 根目录尚未创建时不参与 realpath 匹配
      }
    }
    return undefined;
  }

  private resolveWorkspaceWithRoot(
    sessionId: string,
    arg?: string | AssistantSessionWorkspaceResolveOptions,
    forNewSession = false,
  ): { root: string; workspaceDir: string } {
    assertSafeSessionId(sessionId);
    const opts = parseResolveArgs(arg);
    const persisted =
      opts.persistedWorkspacePath?.trim()
      || this.options.getPersistedWorkspacePath?.(sessionId)?.trim()
      || this.knownWorkspaceBySessionId.get(sessionId);

    if (persisted) {
      const matchedRoot = this.matchAllowedWorkspaceRoot(sessionId, persisted);
      if (matchedRoot) {
        const candidate = path.resolve(matchedRoot, sessionId);
        ensureInside(matchedRoot, candidate);
        this.assertExistingPathChainInsideRoot(matchedRoot, candidate);
        return { root: matchedRoot, workspaceDir: candidate };
      }
    }

    // 老会话（无 persistedWorkspacePath 且已存在于默认目录，或显式标记既有会话）100% 回退默认根。
    if (!forNewSession || opts.existingSession || fs.existsSync(path.resolve(this.rootPath, sessionId))) {
      const candidate = path.resolve(this.rootPath, sessionId);
      ensureInside(this.rootPath, candidate);
      this.assertExistingPathChainInsideRoot(this.rootPath, candidate);
      return { root: this.rootPath, workspaceDir: candidate };
    }

    const activeRoot = this.getActiveRootPath();
    const candidate = path.resolve(activeRoot, sessionId);
    ensureInside(activeRoot, candidate);
    this.assertExistingPathChainInsideRoot(activeRoot, candidate);
    return { root: activeRoot, workspaceDir: candidate };
  }

  // 暂存时锁定当前助手根目录，尚不创建磁盘目录。
  newWorkspacePath(sessionId: string): string {
    return this.resolveWorkspaceWithRoot(sessionId, undefined, true).workspaceDir;
  }

  workspacePath(
    sessionId: string,
    persistedOrOptions?: string | AssistantSessionWorkspaceResolveOptions,
  ): string {
    return this.resolveWorkspaceWithRoot(sessionId, persistedOrOptions, false).workspaceDir;
  }

  attachmentDirectory(
    sessionId: string,
    persistedOrOptions?: string | AssistantSessionWorkspaceResolveOptions,
  ): string {
    return path.join(
      this.workspacePath(sessionId, persistedOrOptions),
      ".rcodex",
      "attachments",
      sessionId,
    );
  }

  async ensureWorkspace(
    sessionId: string,
    persistedOrOptions?: string | AssistantSessionWorkspaceResolveOptions,
  ): Promise<string> {
    const opts = parseResolveArgs(persistedOrOptions);
    const { workspaceDir } = this.resolveWorkspaceWithRoot(sessionId, opts, !opts.existingSession);
    await fsPromises.mkdir(workspaceDir, { recursive: true, mode: 0o700 });
    await fsPromises.chmod(workspaceDir, 0o700);
    this.rememberSessionWorkspace(sessionId, workspaceDir);
    return workspaceDir;
  }

  async ensureAttachmentDirectory(
    sessionId: string,
    persistedOrOptions?: string | AssistantSessionWorkspaceResolveOptions,
  ): Promise<string> {
    const workspaceDir = await this.ensureWorkspace(sessionId, persistedOrOptions);
    const directory = path.join(workspaceDir, ".rcodex", "attachments", sessionId);
    await fsPromises.mkdir(directory, { recursive: true, mode: 0o700 });
    await fsPromises.chmod(directory, 0o700);
    return directory;
  }

  resolveAttachmentPath(
    sessionId: string,
    storedName: string,
    persistedOrOptions?: string | AssistantSessionWorkspaceResolveOptions,
  ): string {
    assertSafeAttachmentName(storedName);
    const { root, workspaceDir } = this.resolveWorkspaceWithRoot(sessionId, persistedOrOptions, false);
    const directory = path.join(workspaceDir, ".rcodex", "attachments", sessionId);
    const candidate = path.resolve(directory, storedName);
    ensureInside(directory, candidate);
    this.assertExistingPathChainInsideRoot(root, directory);

    if (fs.existsSync(candidate)) {
      const stat = fs.lstatSync(candidate);
      if (stat.isSymbolicLink()) {
        throw new Error("assistant_symlink_escape");
      }
      const realCandidate = fs.realpathSync(candidate);
      const realRoot = fs.realpathSync(root);
      ensureInside(realRoot, realCandidate);
    }
    return candidate;
  }

  async removeWorkspace(
    sessionId: string,
    persistedOrOptions?: string | AssistantSessionWorkspaceResolveOptions,
  ): Promise<void> {
    const opts = parseResolveArgs(persistedOrOptions);
    const { root, workspaceDir } = this.resolveWorkspaceWithRoot(sessionId, opts, false);
    ensureInside(root, workspaceDir);
    await fsPromises.rm(workspaceDir, { recursive: true, force: true });
    // 若重启后 session 已从 store 删除再清理目录，兜底检查其它已授权根目录下的同 ID 私有目录。
    if (!opts.persistedWorkspacePath) {
      for (const allowedRoot of this.getAllowedRoots()) {
        if (allowedRoot === root) continue;
        const extraCandidate = path.resolve(allowedRoot, sessionId);
        ensureInside(allowedRoot, extraCandidate);
        if (fs.existsSync(extraCandidate)) {
          this.assertExistingPathChainInsideRoot(allowedRoot, extraCandidate);
          await fsPromises.rm(extraCandidate, { recursive: true, force: true });
        }
      }
    }
    this.knownWorkspaceBySessionId.delete(sessionId);
  }

  private assertExistingPathChainInsideRoot(rootPath: string, targetDirectory: string): void {
    let current = rootPath;
    for (const segment of path.relative(rootPath, targetDirectory).split(path.sep)) {
      if (!segment) {
        continue;
      }
      current = path.join(current, segment);
      if (!fs.existsSync(current)) {
        continue;
      }
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw new Error("assistant_symlink_escape");
      }
    }
  }
}
