import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { isPathInsideDirectory, isSensitiveReferencedFilePath } from "./botgroup/botgroup-referenced-file-path.js";

export class UploadError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string) {
    super(message);
  }
}

export function forbidden(): never {
  throw new UploadError(403, "upload_forbidden", "该目录或文件名不允许上传。");
}

export interface UploadRoot {
  rootDir: string;
  // 仅允许服务端根据已核验的群 ID 指定群交付区或当前隔离工作树。
  managedRoot?: string;
  createRoot?: boolean;
}

function checkSegment(segment: string): void {
  if (!segment || segment.trim() !== segment || segment.startsWith(".") || segment.endsWith(".")
    || /[\\/<>:"|?*\x00-\x1f\x7f\uFFFD]/u.test(segment)
    || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(segment)
    || Buffer.byteLength(segment) > 255) forbidden();
}

export function checkUploadName(name: string): void {
  checkSegment(name);
  if (/^(?:agents(?:\.local)?\.md|claude\.md|gemini\.md|bot\.json|group\.json|gateway\.env|acp-runtime-settings\.json|filesystem-roots\.json|deploy-pending\.json)$/i.test(name)
    || isSensitiveReferencedFilePath(name)) forbidden();
}

export function uploadDirectory(raw: string): string {
  if (!raw || raw === ".") return "";
  const parts = raw.split("/");
  if (parts.length > 64 || Buffer.byteLength(raw) > 4096) forbidden();
  parts.forEach(checkSegment);
  return raw;
}

async function realDirectory(directory: string) {
  const stats = await fs.lstat(directory);
  if (!stats.isDirectory() || stats.isSymbolicLink() || path.relative(directory, await fs.realpath(directory))) forbidden();
  return stats;
}

export async function resolveUploadDirectory(
  root: UploadRoot, relative: string, allowedRoots: string[], dataDir: string, initial: boolean,
): Promise<string> {
  if (!path.isAbsolute(root.rootDir) || root.rootDir.split(/[\\/]/).includes("..")) forbidden();
  const base = path.resolve(root.rootDir);
  if (base === path.parse(base).root) forbidden();
  const directory = path.join(base, relative);
  const data = path.resolve(dataDir);
  if (root.managedRoot) {
    if (!isPathInsideDirectory(base, root.managedRoot) || !isPathInsideDirectory(root.managedRoot, data)) forbidden();
    if (path.relative(root.managedRoot, base).split(path.sep).some(part => part.startsWith("."))) forbidden();
    if (initial && root.createRoot && base === root.managedRoot) {
      // 仅新群的固定交付目录允许首次创建；绝不递归创建用户传入的目录。
      await realDirectory(path.dirname(base));
      try {
        await fs.mkdir(base, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
  } else {
    const allowed = allowedRoots.find(root => isPathInsideDirectory(base, path.resolve(root)));
    if (!allowed
      || isPathInsideDirectory(directory, data)
      || isPathInsideDirectory(directory, await fs.realpath(data))
      || isSensitiveReferencedFilePath(directory)
      || directory === path.parse(directory).root
      || /^\/(?:bin|sbin|dev|boot|root|usr|run|sys|proc|etc|private\/etc)(?:\/|$)/i.test(directory)
      || /^(?:[a-z]:[\\/])(?:windows|program files(?: \(x86\))?|programdata)(?:[\\/]|$)/i.test(directory)
      || directory.split(path.sep).some(part => /^(?:\.git|\.rcodex|\.ssh|\.config|\.codex|\.agents|\.aws)$/i.test(part))
      || path.relative(allowed, directory).split(path.sep).some(part => part.startsWith("."))) forbidden();
  }
  await realDirectory(directory);
  return directory;
}

/** Linux 固定父目录描述符，避免接收正文期间目录被换成软链后跟随新路径写入或清理。 */
export async function pinUploadDirectory(directory: string) {
  const handle = process.platform === "linux"
    ? await fs.open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
    : undefined;
  try {
    const anchor = handle ? `/proc/self/fd/${handle.fd}` : directory;
    const initial = await fs.stat(anchor);
    const verify = async (latest: string) => {
      const now = await realDirectory(latest);
      if (latest !== directory || now.dev !== initial.dev || now.ino !== initial.ino) forbidden();
    };
    await verify(directory);
    return { anchor, verify, close: () => handle?.close() };
  } catch (error) {
    await handle?.close();
    throw error;
  }
}
