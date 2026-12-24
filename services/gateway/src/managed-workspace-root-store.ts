import { randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { writeJsonFileAtomic } from "./atomic-json-file.js";

export const MANAGED_WORKSPACE_ROOT_LIMITS = {
  pathLength: 4096,
  storageBytes: 512 * 1024,
  historicalRootsMax: 16,
  pendingMax: 16,
} as const;

export type ManagedWorkspaceRootErrorCode =
  | "managed_root_invalid_path"
  | "managed_root_forbidden_system_dir"
  | "managed_root_inside_data_dir"
  | "managed_root_not_directory"
  | "managed_root_not_writable"
  | "managed_root_busy"
  | "managed_root_storage_failed";

export class ManagedWorkspaceRootError extends Error {
  constructor(
    public readonly code: ManagedWorkspaceRootErrorCode,
    message: string,
    public readonly statusCode: number = 400,
  ) {
    super(message);
  }
}

export interface PersistedManagedWorkspaceRoot {
  version: 1;
  /** 当前生效的托管根目录绝对路径；未配置或已恢复默认时为 undefined。 */
  managedWorkspaceRoot?: string;
  /** 历史曾经配置过的规范化托管根目录（去重，上限 16 条），用于重启后仍自动放行历史实体文件读取与预览。 */
  historicalRoots: string[];
  updatedAt: string;
}

export interface ManagedWorkspaceDiskInfo {
  freeBytes: number;
  totalBytes: number;
}

export interface ManagedWorkspaceRootSnapshot {
  ok: true;
  managedWorkspaceRoot: string | null;
  defaultDataDir: string;
  effectiveRoot: string;
  isDefault: boolean;
  writable: boolean;
  disk?: ManagedWorkspaceDiskInfo;
  historicalRoots: string[];
  updatedAt: string;
}

export interface ManagedWorkspaceRootUpdateResult extends ManagedWorkspaceRootSnapshot {
  addedToAllowedRoots: boolean;
}

export interface ManagedWorkspaceRootStoreOptions {
  defaultDataDir: string;
  allowedFilesystemRoots: string[];
  now?: () => number;
  probeWrite?: (dir: string) => Promise<void>;
}

const POSIX_FORBIDDEN_ROOTS = [
  "/etc",
  "/usr",
  "/bin",
  "/sbin",
  "/lib",
  "/lib64",
  "/var",
  "/proc",
  "/sys",
  "/dev",
  "/boot",
  "/root",
  "/System",
  "/Library",
  "/Applications",
] as const;

const WINDOWS_DRIVE_ABS_RE = /^[A-Za-z]:[\\/]/;
const WINDOWS_PURE_DRIVE_ROOT_RE = /^[A-Za-z]:[\\/]*$/;
const WINDOWS_UNC_RE = /^(\\\\|\/\/)/;
const WINDOWS_FORBIDDEN_SUBDIR_RE = /^[A-Za-z]:\\(?:windows|program files|program files \(x86\)|programdata)(?:\\|$)/i;

function isCrossPlatformAbsolute(value: string): boolean {
  if (WINDOWS_UNC_RE.test(value)) {
    // 禁止裸 UNC 主机头（如 \\host 或 //host），必须至少包含 \\server\share。
    const stripped = value.replace(/^(\\\\|\/\/)+/, "").replace(/[\\/]+$/, "");
    const parts = stripped.split(/[\\/]+/).filter(Boolean);
    return parts.length >= 2;
  }
  return path.isAbsolute(value) || WINDOWS_DRIVE_ABS_RE.test(value);
}

function isWindowsStylePath(value: string): boolean {
  return WINDOWS_DRIVE_ABS_RE.test(value) || value.startsWith("\\\\");
}

function assertNotForbiddenSystemDirectory(rawPath: string): void {
  if (isWindowsStylePath(rawPath)) {
    const winResolved = path.win32.resolve(rawPath);
    if (WINDOWS_PURE_DRIVE_ROOT_RE.test(winResolved)) {
      throw new ManagedWorkspaceRootError(
        "managed_root_forbidden_system_dir",
        "不能直接使用纯盘符根目录，请至少指定一级子目录（例如 D:\\rCodex）",
        400,
      );
    }
    if (WINDOWS_FORBIDDEN_SUBDIR_RE.test(winResolved)) {
      throw new ManagedWorkspaceRootError(
        "managed_root_forbidden_system_dir",
        "不能使用 Windows 系统敏感目录作为托管工作区根目录",
        400,
      );
    }
    return;
  }

  const posixResolved = path.posix.resolve(rawPath);
  if (posixResolved === "/") {
    throw new ManagedWorkspaceRootError(
      "managed_root_forbidden_system_dir",
      "不能使用系统根目录 `/` 作为托管工作区根目录",
      400,
    );
  }
  for (const forbidden of POSIX_FORBIDDEN_ROOTS) {
    if (posixResolved === forbidden || posixResolved.startsWith(`${forbidden}/`)) {
      throw new ManagedWorkspaceRootError(
        "managed_root_forbidden_system_dir",
        `不能使用系统敏感目录 \`${forbidden}\` 作为托管工作区根目录`,
        400,
      );
    }
  }
}

function isEqualOrInsidePath(candidate: string, parent: string): boolean {
  const normCandidate = path.resolve(candidate);
  const normParent = path.resolve(parent);
  if (normCandidate === normParent) return true;
  const prefix = normParent.endsWith(path.sep) ? normParent : `${normParent}${path.sep}`;
  return normCandidate.startsWith(prefix);
}

async function resolveExistingAncestorRealpath(targetPath: string): Promise<string | undefined> {
  let cursor = path.resolve(targetPath);
  while (true) {
    try {
      return await fsp.realpath(cursor);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
        return undefined;
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) return undefined;
      cursor = parent;
    }
  }
}

function appendRootIfUncovered(canonicalRoot: string, targetList: string[]): boolean {
  const normCandidate = path.resolve(canonicalRoot);
  const covered = targetList.some((existing) => {
    const normExisting = path.resolve(existing);
    if (normCandidate === normExisting) return true;
    const prefix = normExisting.endsWith(path.sep) ? normExisting : `${normExisting}${path.sep}`;
    return normCandidate.startsWith(prefix);
  });
  if (covered) return false;
  targetList.push(normCandidate);
  return true;
}

async function defaultWriteProbe(dir: string): Promise<void> {
  const probePath = path.join(dir, `.rcodex-write-probe-${randomBytes(6).toString("hex")}`);
  let handle: fsp.FileHandle | undefined;
  try {
    handle = await fsp.open(probePath, "wx", 0o600);
    await handle.writeFile("rcodex-probe\n", "utf8");
  } finally {
    await handle?.close().catch(() => undefined);
    await fsp.unlink(probePath).catch(() => undefined);
  }
}

async function readDiskInfo(dir: string): Promise<ManagedWorkspaceDiskInfo | undefined> {
  try {
    const stat = await fsp.statfs(dir);
    const bsize = Number(stat.bsize);
    const bavail = Number(stat.bavail);
    const blocks = Number(stat.blocks);
    if (!Number.isFinite(bsize) || bsize <= 0) return undefined;
    const freeBytes = Math.max(0, Math.round(bavail * bsize));
    const totalBytes = Math.max(freeBytes, Math.round(blocks * bsize));
    return { freeBytes, totalBytes };
  } catch {
    return undefined;
  }
}

/**
 * 全局默认托管工作空间/附件根目录存储（`<dataDir>/managed-workspace-root.json`）。
 * 支持跨平台安全校验、真实写探针、历史根目录白名单自动放行与运行时免重启热切换。
 */
export class ManagedWorkspaceRootStore {
  private readonly defaultDataDir: string;
  private readonly allowedFilesystemRoots: string[];
  private readonly now: () => number;
  private readonly probeWrite: (dir: string) => Promise<void>;

  private loaded = false;
  private state: PersistedManagedWorkspaceRoot = {
    version: 1,
    historicalRoots: [],
    updatedAt: new Date(0).toISOString(),
  };
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;

  constructor(
    private readonly file: string,
    options: ManagedWorkspaceRootStoreOptions,
  ) {
    this.defaultDataDir = path.resolve(options.defaultDataDir);
    this.allowedFilesystemRoots = options.allowedFilesystemRoots;
    this.now = options.now ?? Date.now;
    this.probeWrite = options.probeWrite ?? defaultWriteProbe;
  }

  /** 启动加载并将仍存在的历史/当前托管根目录原地注入共享白名单。 */
  async load(): Promise<void> {
    if (this.loaded) return;
    try {
      const handle = await fsp.open(this.file, "r");
      let raw: string;
      try {
        const stat = await handle.stat();
        if (stat.size > MANAGED_WORKSPACE_ROOT_LIMITS.storageBytes) {
          throw new Error("storage_too_large");
        }
        raw = await handle.readFile({ encoding: "utf8" });
      } finally {
        await handle.close();
      }
      const parsed = JSON.parse(raw) as Partial<PersistedManagedWorkspaceRoot>;
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.historicalRoots)) {
        throw new Error("invalid_managed_workspace_root_doc");
      }

      const historical: string[] = [];
      for (const entry of parsed.historicalRoots) {
        if (typeof entry !== "string" || !entry.trim()) continue;
        const trimmed = entry.trim();
        if (!path.isAbsolute(trimmed)) continue;
        const resolved = path.resolve(trimmed);
        if (!historical.includes(resolved) && historical.length < MANAGED_WORKSPACE_ROOT_LIMITS.historicalRootsMax) {
          historical.push(resolved);
        }
      }

      let active: string | undefined;
      if (typeof parsed.managedWorkspaceRoot === "string" && parsed.managedWorkspaceRoot.trim()) {
        const candidate = path.resolve(parsed.managedWorkspaceRoot.trim());
        try {
          assertNotForbiddenSystemDirectory(candidate);
          if (!isEqualOrInsidePath(candidate, this.defaultDataDir)) {
            active = await fsp.realpath(candidate).catch(() => candidate);
            if (!historical.includes(active)) {
              historical.unshift(active);
              if (historical.length > MANAGED_WORKSPACE_ROOT_LIMITS.historicalRootsMax) {
                historical.length = MANAGED_WORKSPACE_ROOT_LIMITS.historicalRootsMax;
              }
            }
          }
        } catch {
          // 配置被外部篡改为非法目录时降级忽略，防止阻塞 Gateway 启动。
        }
      }

      this.state = {
        version: 1,
        ...(active ? { managedWorkspaceRoot: active } : {}),
        historicalRoots: historical,
        updatedAt: typeof parsed.updatedAt === "string" && parsed.updatedAt
          ? parsed.updatedAt
          : new Date(this.now()).toISOString(),
      };

      const rootsToInject = [...new Set([active, ...historical].filter((v): v is string => Boolean(v)))];
      for (const root of rootsToInject) {
        try {
          const canonical = await fsp.realpath(root);
          const st = await fsp.stat(canonical);
          if (!st.isDirectory()) continue;
          assertNotForbiddenSystemDirectory(canonical);
          if (!isEqualOrInsidePath(canonical, this.defaultDataDir)) {
            appendRootIfUncovered(canonical, this.allowedFilesystemRoots);
          }
        } catch {
          // 历史磁盘暂未挂载时跳过白名单注入，保留 historicalRoots 记录待下次挂载使用。
        }
      }

      this.loaded = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        this.loaded = true;
        return;
      }
      throw new ManagedWorkspaceRootError(
        "managed_root_storage_failed",
        "读取默认工作空间根目录配置失败",
        500,
      );
    }
  }

  /** O(1) 同步读取当前生效的托管根目录（未配置或已恢复默认返回 undefined）。 */
  getActiveRoot(): string | undefined {
    return this.state.managedWorkspaceRoot;
  }

  /** 返回当前及历史曾经配置过的托管根目录清单。 */
  getKnownRoots(): string[] {
    return [
      ...new Set(
        [this.state.managedWorkspaceRoot, ...this.state.historicalRoots].filter(
          (v): v is string => Boolean(v),
        ),
      ),
    ];
  }

  async snapshot(): Promise<ManagedWorkspaceRootSnapshot> {
    const effectiveRoot = this.state.managedWorkspaceRoot ?? this.defaultDataDir;
    let writable = false;
    try {
      const stat = await fsp.stat(effectiveRoot);
      if (stat.isDirectory()) {
        await this.probeWrite(effectiveRoot);
        writable = true;
      }
    } catch {
      writable = false;
    }
    const disk = await readDiskInfo(effectiveRoot);

    return {
      ok: true,
      managedWorkspaceRoot: this.state.managedWorkspaceRoot ?? null,
      defaultDataDir: this.defaultDataDir,
      effectiveRoot,
      isDefault: !this.state.managedWorkspaceRoot,
      writable,
      ...(disk ? { disk } : {}),
      historicalRoots: [...this.state.historicalRoots],
      updatedAt: this.state.updatedAt,
    };
  }

  /** 校验、探测写权限并原子保存托管根目录；传 null 或空串表示清空并恢复默认。 */
  async update(rawInput: unknown): Promise<ManagedWorkspaceRootUpdateResult> {
    if (!this.loaded) {
      await this.load();
    }
    if (this.pending >= MANAGED_WORKSPACE_ROOT_LIMITS.pendingMax) {
      throw new ManagedWorkspaceRootError("managed_root_busy", "配置更新请求过于频繁，请稍后重试", 429);
    }
    if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
      throw new ManagedWorkspaceRootError("managed_root_invalid_path", "请求体格式无效", 400);
    }
    const rawValue = (rawInput as Record<string, unknown>).managedWorkspaceRoot;
    if (rawValue !== null && typeof rawValue !== "string") {
      throw new ManagedWorkspaceRootError(
        "managed_root_invalid_path",
        "managedWorkspaceRoot 必须为绝对路径字符串或 null",
        400,
      );
    }

    this.pending += 1;
    const operation = this.queue.then(async (): Promise<ManagedWorkspaceRootUpdateResult> => {
      const nowIso = new Date(this.now()).toISOString();
      if (rawValue === null || rawValue.trim() === "") {
        const nextState: PersistedManagedWorkspaceRoot = {
          version: 1,
          historicalRoots: [...this.state.historicalRoots],
          updatedAt: nowIso,
        };
        this.persistState(nextState);
        this.state = nextState;
        const snap = await this.snapshot();
        return { ...snap, addedToAllowedRoots: false };
      }

      const trimmed = rawValue.trim();
      if (trimmed.length > MANAGED_WORKSPACE_ROOT_LIMITS.pathLength || trimmed.includes("\0")) {
        throw new ManagedWorkspaceRootError("managed_root_invalid_path", "目录路径长度超限或包含非法字符", 400);
      }
      if (!isCrossPlatformAbsolute(trimmed)) {
        throw new ManagedWorkspaceRootError(
          "managed_root_invalid_path",
          "必须填写绝对路径（如 /mnt/data/rcodex 或 D:\\rCodex）",
          400,
        );
      }

      assertNotForbiddenSystemDirectory(trimmed);

      if (process.platform !== "win32" && isWindowsStylePath(trimmed)) {
        throw new ManagedWorkspaceRootError(
          "managed_root_invalid_path",
          "当前网关运行在 POSIX 环境，请填写本地绝对路径（如 /mnt/data/rcodex）",
          400,
        );
      }

      const resolvedCandidate = path.resolve(trimmed);
      const canonicalDefaultDataDir = await fsp.realpath(this.defaultDataDir).catch(() => this.defaultDataDir);
      if (
        isEqualOrInsidePath(resolvedCandidate, this.defaultDataDir)
        || isEqualOrInsidePath(resolvedCandidate, canonicalDefaultDataDir)
      ) {
        throw new ManagedWorkspaceRootError(
          "managed_root_inside_data_dir",
          "不能将托管根目录设置在 Gateway 默认数据目录及其子目录内",
          400,
        );
      }

      // 若路径中存在既有父目录软链接，先在创建目录前拦截越界回指系统目录或 dataDir。
      const ancestorReal = await resolveExistingAncestorRealpath(resolvedCandidate);
      if (ancestorReal) {
        if (isEqualOrInsidePath(ancestorReal, canonicalDefaultDataDir)) {
          throw new ManagedWorkspaceRootError(
            "managed_root_inside_data_dir",
            "目标路径经软链接指向 Gateway 默认数据目录，已被安全拦截",
            400,
          );
        }
        const existingStat = await fsp.lstat(resolvedCandidate).catch(() => undefined);
        if (existingStat) {
          const existingReal = await fsp.realpath(resolvedCandidate).catch(() => undefined);
          if (existingReal) {
            assertNotForbiddenSystemDirectory(existingReal);
            if (isEqualOrInsidePath(existingReal, canonicalDefaultDataDir)) {
              throw new ManagedWorkspaceRootError(
                "managed_root_inside_data_dir",
                "目标路径指向 Gateway 默认数据目录，已被安全拦截",
                400,
              );
            }
          }
        }
      }

      const preStat = await fsp.stat(resolvedCandidate).catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") return undefined;
        throw new ManagedWorkspaceRootError(
          "managed_root_not_directory",
          `无法访问目标目录: ${err.message}`,
          400,
        );
      });
      if (preStat && !preStat.isDirectory()) {
        throw new ManagedWorkspaceRootError(
          "managed_root_not_directory",
          "目标路径已存在且不是目录",
          400,
        );
      }
      if (!preStat) {
        try {
          await fsp.mkdir(resolvedCandidate, { recursive: true });
        } catch (err) {
          throw new ManagedWorkspaceRootError(
            "managed_root_not_writable",
            `创建目标目录失败: ${err instanceof Error ? err.message : String(err)}`,
            400,
          );
        }
      }

      const canonical = await fsp.realpath(resolvedCandidate).catch(() => resolvedCandidate);
      const postStat = await fsp.stat(canonical).catch(() => undefined);
      if (!postStat?.isDirectory()) {
        throw new ManagedWorkspaceRootError(
          "managed_root_not_directory",
          "目标路径不是有效目录",
          400,
        );
      }
      assertNotForbiddenSystemDirectory(canonical);
      if (isEqualOrInsidePath(canonical, canonicalDefaultDataDir)) {
        throw new ManagedWorkspaceRootError(
          "managed_root_inside_data_dir",
          "不能将托管根目录设置在 Gateway 默认数据目录及其子目录内",
          400,
        );
      }

      try {
        await this.probeWrite(canonical);
      } catch (err) {
        throw new ManagedWorkspaceRootError(
          "managed_root_not_writable",
          `目标目录不可写入: ${err instanceof Error ? err.message : String(err)}`,
          400,
        );
      }

      const nextHistorical = [
        canonical,
        ...this.state.historicalRoots.filter((item) => item !== canonical),
      ].slice(0, MANAGED_WORKSPACE_ROOT_LIMITS.historicalRootsMax);

      const nextState: PersistedManagedWorkspaceRoot = {
        version: 1,
        managedWorkspaceRoot: canonical,
        historicalRoots: nextHistorical,
        updatedAt: nowIso,
      };
      this.persistState(nextState);
      this.state = nextState;

      // 原子落盘成功后，原地追加到共享 allowedFilesystemRoots，全进程热生效。
      const addedToAllowedRoots = appendRootIfUncovered(canonical, this.allowedFilesystemRoots);
      const snap = await this.snapshot();
      return { ...snap, addedToAllowedRoots };
    }).finally(() => {
      this.pending -= 1;
    });

    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private persistState(nextState: PersistedManagedWorkspaceRoot): void {
    try {
      writeJsonFileAtomic(this.file, nextState, {
        writeFileSync: (file, content, encoding) =>
          fs.writeFileSync(file, content, { encoding, mode: 0o600, flag: "wx" }),
      });
    } catch {
      throw new ManagedWorkspaceRootError(
        "managed_root_storage_failed",
        "持久化默认工作空间根目录配置失败",
        500,
      );
    }
  }
}
