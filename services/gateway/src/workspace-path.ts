import fs from "node:fs";
import path from "node:path";

export function normalizeWorkspacePath(input: string): string {
  const resolved = path.resolve(input);

  try {
    return fs.realpathSync.native(resolved);
  } catch {
    // 路径可能是用户准备创建的新目录。此时至少清理相对片段和尾部斜杠，
    // 避免同一输入在后续白名单、授权规则和会话索引里出现多种写法。
    return resolved;
  }
}

export function normalizeAllowedFilesystemRoots(roots: string[]): string[] {
  return roots.map((root) => normalizeWorkspacePath(root));
}

export function isPathWithinAllowedRoots(
  targetPath: string,
  allowedRoots: readonly string[],
  style: "win32" | "posix" = process.platform === "win32" ? "win32" : "posix",
): boolean {
  const api = path[style];
  // 原生路径仍先解析软链。win32.relative 按盘符和完整目录段忽略大小写。
  const normalize = api === path ? normalizeWorkspacePath : (value: string) => api.resolve(value);
  const target = normalize(targetPath);
  return allowedRoots.some(root => {
    const relative = api.relative(normalize(root), target);
    return relative !== ".." && !relative.startsWith(`..${api.sep}`) && !api.isAbsolute(relative);
  });
}
