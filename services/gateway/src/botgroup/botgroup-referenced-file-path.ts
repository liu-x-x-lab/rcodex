import { constants } from "node:fs";
import fs, { type FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseFileLocationSuffix, sessionFileETag } from "../session-file-access.js";

const MAX_REFERENCE_HREF_LENGTH = 8 * 1024;
const SENSITIVE_HOME_ENTRIES = new Set([
  ".rcodex", ".ssh", ".aws", ".gnupg", ".kube", ".docker", ".config", ".codex", ".gemini",
  ".npmrc", ".netrc", ".gitconfig", ".git-credentials", ".zsh_history", ".bash_history",
]);
const SENSITIVE_SEGMENTS = new Set([".secrets", ".docker", ".ssh", ".aws", ".gnupg", ".kube", "keychains"]);
const SENSITIVE_FILE_NAMES = new Set([".npmrc", ".netrc", ".pypirc", "auth.json", "token.json"]);
const SENSITIVE_ROOTS = ["/etc", "/proc", "/sys", "/private/etc"];
const SENSITIVE_FILE = /^(?:id_(?:rsa|ed25519|ecdsa)|credentials|secrets(?:\.|$))|(?:secret.*\.json|\.(?:pem|key|p12|pfx|jks|keystore|kdbx|sqlite3?|db)(?:-(?:wal|shm|journal))?|\.local\.env)$/;

export const READ_REGULAR_NOFOLLOW = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

export interface AbsoluteFileReference {
  absolutePath: string;
  line?: number;
  column?: number;
}

function blacklistPath(filePath: string): string {
  return filePath.normalize("NFC").replaceAll("\\", "/").toLowerCase()
    .split("/").map((segment) => segment.replace(/[ .]+$/, "")).join("/");
}

export function isSensitiveReferencedFilePath(filePath: string, homes: readonly string[] = [], managed = false): boolean {
  const normalized = blacklistPath(filePath);
  const segments = normalized.split("/");
  const fileName = segments.at(-1) ?? "";
  return (!path.isAbsolute(filePath) && SENSITIVE_HOME_ENTRIES.has(segments[0]))
    || homes.some((home) => {
      const prefix = `${blacklistPath(home).replace(/\/$/, "")}/`;
      const first = normalized.slice(prefix.length).split("/", 1)[0];
      return normalized.startsWith(prefix) && !(managed && first === ".rcodex") && SENSITIVE_HOME_ENTRIES.has(first);
    })
    || (!managed && segments.includes(".rcodex"))
    || /^(?:group\.json|messages.*\.ndjson.*|messages[.-]index\.json|task-board.*)$/.test(fileName)
    || (segments.includes("attachments") && /\.(?:meta\.json|extracted\.txt)$/.test(fileName))
    || /\.sqlite[^/]*$/.test(fileName)
    || SENSITIVE_ROOTS.some((root) => normalized === root || normalized.startsWith(`${root}/`))
    || segments.some((segment, index) => SENSITIVE_SEGMENTS.has(segment)
      || (segment === ".env" || (segment.startsWith(".env.") && segment !== ".env.example"))
      || (segment === "user-plugins" && segments[index + 1] === "secrets"))
    || SENSITIVE_FILE_NAMES.has(fileName)
    || SENSITIVE_FILE.test(fileName);
}

function asNativeAbsolutePath(rawPath: string): string | undefined {
  const windows = process.platform === "win32";
  if (!(windows ? /^[a-z]:[\\/]/i.test(rawPath) : /^\/(?![\\/])/.test(rawPath))) return;
  if (/[\x00-\x1f\x7f]/.test(rawPath) || rawPath.split(/[\\/]/).includes("..")) return;
  if (windows && rawPath.slice(2).includes(":")) return;
  if (Buffer.byteLength(rawPath, "utf8") > 4096) return;
  return path.resolve(rawPath);
}

export function parseAbsoluteFileReference(href: string): AbsoluteFileReference[] {
  const trimmed = href.trim();
  if (!trimmed || trimmed.length > MAX_REFERENCE_HREF_LENGTH || /[\r\n]/.test(trimmed)) return [];
  const isFileUrl = /^file:/i.test(trimmed);
  const fileUrl = isFileUrl
    ? /^file:(?:\/\/(?:localhost)?(?=\/))?(\/(?![\\/])[^?#]*)(?:\?[^#]*)?(#.*)?$/i.exec(trimmed)
    : null;
  if (isFileUrl && !fileUrl) return [];
  let decoded: string;
  try {
    decoded = decodeURIComponent(fileUrl?.[1] ?? trimmed);
  } catch {
    return [];
  }
  if (isFileUrl && process.platform === "win32") decoded = decoded.replace(/^\/(?=[a-z]:\/)/i, "");
  const fragment = fileUrl?.[2];
  const location = fragment
    ? (/^#L/i.test(fragment) ? parseFileLocationSuffix("file" + fragment) : undefined)
    : (!isFileUrl || /:[1-9]\d*-[1-9]\d*$/.test(decoded) ? parseFileLocationSuffix(decoded) : undefined);
  const exactPath = asNativeAbsolutePath(decoded);
  const candidates: AbsoluteFileReference[] = exactPath ? [{ absolutePath: exactPath }] : [];
  if (location) {
    const locatedPath = fragment ? exactPath : asNativeAbsolutePath(location.path);
    if (locatedPath) {
      const located = { absolutePath: locatedPath, line: location.line, ...(location.column ? { column: location.column } : {}) };
      if (fragment) return [located];
      candidates.push(located);
    }
  }
  return candidates;
}

export function isPathInsideDirectory(filePath: string, directory: string, api = path): boolean {
  const relative = api.relative(directory, filePath);
  return relative !== ".." && !relative.startsWith(`..${api.sep}`) && !api.isAbsolute(relative);
}

export interface ReferencedFilePolicy {
  cacheKey: string;
  exactOnly?: boolean;
  permits: (filePath: string) => boolean;
}

export async function createReferencedFilePolicy(
  allowedRoots: readonly string[],
  storeRoot: string,
  managedReadableRoots: readonly string[] = [],
) {
  const roots = await Promise.all(allowedRoots.map(async (root) => {
    const lexical = path.resolve(root);
    return [lexical, await fs.realpath(lexical).catch(() => lexical)];
  }));
  const allowed = [...new Set(roots.flat())];
  const home = os.homedir();
  let userHome = home;
  try {
    userHome = os.userInfo().homedir;
  } catch {
    // 部分容器没有用户目录条目，仍按 Gateway 进程的 HOME 拦截。
  }
  const homeDirectories = await Promise.all([...new Set([home, userHome])].filter(Boolean).map(async (directory) =>
    [directory, await fs.realpath(directory).catch(() => directory)],
  ));
  const homes = [...new Set(homeDirectories.flat())];
  // 仅用托管配置确定布局边界，不能因普通授权目录下出现同名子目录而豁免 .rcodex。
  const dataRoots = [...new Set((await Promise.all([path.dirname(path.resolve(storeRoot)), ...managedReadableRoots].map(async root => {
    const lexical = path.resolve(root);
    return [lexical, await fs.realpath(lexical).catch(() => lexical)];
  }))).flat())];
  const managedDirs = dataRoots.flatMap(root => ["botgroups", "taskbots"].map(kind => ({
    root: path.join(root, kind), worktrees: kind === "botgroups",
  })));
  const sensitive = (file: string) => {
    if (!asNativeAbsolutePath(file)) return true;
    let managed = false;
    for (const dir of managedDirs) {
      if (!isPathInsideDirectory(file, dir.root)) continue;
      const relative = path.relative(dir.root, file);
      const parts = (process.platform === "win32" ? relative.toLowerCase() : relative).split(path.sep);
      const [id, scope] = parts;
      const workspace = /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) && scope === "workspace";
      if (parts.length < 3 || !(workspace || (dir.worktrees && id === "_worktrees"))) return true;
      if (isSensitiveReferencedFilePath(relative)) return true;
      managed = true;
    }
    return isSensitiveReferencedFilePath(file, homes, managed);
  };
  const cacheKey = JSON.stringify([allowed, homes, dataRoots]);
  return {
    cacheKey,
    permits: (file: string) => !sensitive(file) && allowed.some(root => isPathInsideDirectory(file, root)),
    sensitive,
    // 该策略只用于核验消息引用，严禁用于签发票据或打开文件。
    referenceOnly: { exactOnly: true, cacheKey: "reference:" + cacheKey, permits: (file: string) => !sensitive(file) },
    suggestedRoot: (file: string) => {
      const dir = path.dirname(file);
      if (dir === path.parse(dir).root || [...homes, ...dataRoots].some(root => path.relative(root, dir) === "")) return;
      return dir;
    },
  };
}

/** 用同一个文件描述符限长读取，并复核读取期间未替换或修改。 */
export async function readVerifiedFileBytes(handle: FileHandle, size: number, etag: string): Promise<Buffer | undefined> {
  const before = await handle.stat();
  if (!before.isFile() || sessionFileETag(before) !== etag) return;
  const bytes = Buffer.allocUnsafe(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await handle.read(bytes, offset, size - offset, offset);
    if (bytesRead === 0) return undefined;
    offset += bytesRead;
  }
  const stats = await handle.stat();
  return stats.isFile() && sessionFileETag(stats) === etag ? bytes : undefined;
}
