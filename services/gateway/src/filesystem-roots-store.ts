import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { writeJsonFileAtomic } from "./atomic-json-file.js";

export const FILESYSTEM_ROOT_LIMITS = { additions: 32, pathLength: 4096, bodyBytes: 8 * 1024,
  storageBytes: 1024 * 1024, pending: 32 } as const;

export class FilesystemRootsError extends Error {
  constructor(public readonly code: "filesystem_root_invalid" | "filesystem_root_not_directory"
    | "filesystem_root_unavailable" | "filesystem_roots_limit" | "filesystem_roots_busy"
    | "filesystem_roots_storage_failed", public readonly statusCode: number) {
    super(code);
  }
}

interface RootsDocument { version: 1; roots: string[] }
interface RootsStoreOptions {
  save?: (file: string, document: RootsDocument) => void | Promise<void>;
  access?: (directory: string, mode: number) => Promise<void>;
  warn?: (message: string) => void;
}

function validatePath(value: unknown): asserts value is string {
  // 不 trim：目录名里的空格（包括末尾空格）属于真实路径的一部分。
  if (typeof value !== "string" || !value || value.length > FILESYSTEM_ROOT_LIMITS.pathLength
    || value.includes("\0") || !path.isAbsolute(value)) {
    throw new FilesystemRootsError("filesystem_root_invalid", 400);
  }
}

/** 单进程串行追加；只有原子保存成功后才修改消费者持有的共享数组。 */
export class FilesystemRootsStore {
  readonly roots: string[];
  private readonly configured: Set<string>;
  private additions: string[] = [];
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private loaded = false;

  constructor(private readonly file: string, canonicalConfiguredRoots: string[],
    private readonly options: RootsStoreOptions = {}) {
    this.roots = canonicalConfiguredRoots;
    this.configured = new Set(canonicalConfiguredRoots);
  }

  snapshot(): { roots: string[]; defaultRoot: string } {
    return { roots: [...this.roots], defaultRoot: this.roots[0] ?? "" };
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    try {
      const handle = await fsp.open(this.file, "r");
      let raw: string;
      try {
        if ((await handle.stat()).size > FILESYSTEM_ROOT_LIMITS.storageBytes) throw new Error("too_large");
        // 固定缓冲区同时防止读取期间文件被替换/增长导致无界内存分配。
        const buffer = Buffer.alloc(FILESYSTEM_ROOT_LIMITS.storageBytes + 1);
        let bytes = 0;
        while (bytes < buffer.length) {
          const read = await handle.read(buffer, bytes, buffer.length - bytes, null);
          if (!read.bytesRead) break;
          bytes += read.bytesRead;
        }
        if (bytes > FILESYSTEM_ROOT_LIMITS.storageBytes) throw new Error("too_large");
        raw = buffer.subarray(0, bytes).toString("utf8");
      } finally { await handle.close(); }
      const document = JSON.parse(raw) as RootsDocument;
      if (!document || document.version !== 1 || !Array.isArray(document.roots)
        || document.roots.length > FILESYSTEM_ROOT_LIMITS.additions) throw new Error("invalid_document");
      const additions: string[] = [];
      const activeAdditions: string[] = [];
      const warn = this.options.warn ?? ((message: string) => console.warn(message));
      for (const root of document.roots) {
        validatePath(root);
        // 持久化的是已批准的真实路径；重启不能跟随后来替换的符号链接扩大授权。
        if (path.resolve(root) !== root) throw new Error("changed_root");
        const inspected = await this.inspectPersistedRoot(root);
        if (inspected === "missing") {
          warn(`[filesystem-roots] 持久化根目录不存在，启动时已跳过并保留记录: ${root}`);
          if (!this.configured.has(root) && !additions.includes(root)) additions.push(root);
          continue;
        }
        if (inspected !== root) throw new Error("changed_root");
        if (!this.configured.has(root)) {
          if (!additions.includes(root)) additions.push(root);
          if (!activeAdditions.includes(root)) activeAdditions.push(root);
        }
      }
      this.additions = additions;
      this.roots.push(...activeAdditions);
      this.loaded = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") { this.loaded = true; return; }
      throw new FilesystemRootsError("filesystem_roots_storage_failed", 500);
    }
  }

  async add(input: unknown): Promise<{ roots: string[]; defaultRoot: string; path: string }> {
    validatePath(input);
    if (!this.loaded) throw new FilesystemRootsError("filesystem_roots_storage_failed", 500);
    if (this.pending >= FILESYSTEM_ROOT_LIMITS.pending) throw new FilesystemRootsError("filesystem_roots_busy", 429);
    this.pending++;
    const operation = this.queue.then(async () => {
      const canonical = await this.canonicalDirectory(input);
      if (canonical.length > FILESYSTEM_ROOT_LIMITS.pathLength) throw new FilesystemRootsError("filesystem_root_invalid", 400);
      // 两侧都是已确认的真实路径。只按路径分隔符匹配，避免历史根被替换为链接后间接扩大授权。
      const alreadyCovered = this.roots.some((root) => canonical === root ||
        canonical.startsWith(root.endsWith(path.sep) ? root : root + path.sep));
      if (!alreadyCovered) {
        if (!this.additions.includes(canonical)) {
          if (this.additions.length >= FILESYSTEM_ROOT_LIMITS.additions) throw new FilesystemRootsError("filesystem_roots_limit", 409);
          const additions = [...this.additions, canonical];
          try {
            const document: RootsDocument = { version: 1, roots: additions };
            if (this.options.save) await this.options.save(this.file, document);
            else writeJsonFileAtomic(this.file, document, {
              writeFileSync: (file, content, encoding) => fs.writeFileSync(file, content, { encoding, mode: 0o600, flag: "wx" }),
            });
          } catch { throw new FilesystemRootsError("filesystem_roots_storage_failed", 500); }
          this.additions = additions;
        }
        // 不重新规范化已有根，避免添加操作间接改变原授权边界。
        this.roots.push(canonical);
      }
      return { ...this.snapshot(), path: canonical };
    }).finally(() => { this.pending--; });
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  /**
   * 校验持久化根目录：仅当目标路径本身 ENOENT 时返回 "missing"（保留记录、告警跳过）；
   * 悬空或被替换的符号链接、非目录、权限异常一律抛出，维持 fail-closed 启动防线。
   */
  private async inspectPersistedRoot(root: string): Promise<string | "missing"> {
    let lst: fs.Stats;
    try {
      lst = await fsp.lstat(root);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return "missing";
      throw error;
    }
    if (lst.isSymbolicLink() || !lst.isDirectory()) throw new Error("changed_root");
    return this.canonicalDirectory(root);
  }

  private async canonicalDirectory(input: string): Promise<string> {
    try {
      const canonical = await fsp.realpath(input);
      if (!(await fsp.stat(canonical)).isDirectory()) throw new FilesystemRootsError("filesystem_root_not_directory", 400);
      await (this.options.access ?? fsp.access)(canonical, fs.constants.R_OK | fs.constants.X_OK);
      return canonical;
    } catch (error) {
      if (error instanceof FilesystemRootsError) throw error;
      throw new FilesystemRootsError("filesystem_root_unavailable", 400);
    }
  }
}
