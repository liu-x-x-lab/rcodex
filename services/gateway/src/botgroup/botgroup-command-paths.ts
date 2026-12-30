import { realpathSync, statSync } from "node:fs";
import path from "node:path";

const MAX_COMMAND_CHARS = 20_000;
/** 每个回合最多核对的候选数，避免长脚本在回合收尾时产生大量磁盘访问。 */
export const MAX_FILE_CHECKS = 60;
const IGNORED_SEGMENTS = new Set(["node_modules", ".git", "dist", "build"]);
const IGNORED_EXTENSIONS = new Set([".log"]);

// 依次匹配 `cd 目录` 与带扩展名的路径；前面紧跟变量、通配符或花括号的片段不是完整路径，跳过。
const COMMAND_TOKEN_RE =
  /(?<![\w./-])cd\s+["']?([^\s"';&|()$*{}]+)|["']([^"'\n$*{};|<>]+\.[A-Za-z][A-Za-z0-9]{0,9})["']|(?<![\p{L}\p{N}_.@+~$*{}\\/-])((?:[\p{L}\p{N}_.@+-]*\/)*[\p{L}\p{N}_.@+-]+\.[A-Za-z][A-Za-z0-9]{0,9})(?![\p{L}\p{N}_*{}/-])/gu;

/** 工作区内的路径统一为相对路径，使同一文件的绝对与相对写法能够去重；其他路径原样返回。 */
export function toWorkspaceRelativePath(filePath: string, workspacePath: string): string {
  const relative = path.relative(workspacePath, path.resolve(workspacePath, filePath));
  const inside = relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  return inside ? relative.split(path.sep).join("/") : filePath;
}

/**
 * 从 shell 命令中识别操作过的文件，按出现顺序返回工作区相对路径。
 * 命令没有结构化路径，正则只产生候选，以“工作区内真实存在的文件”为准，宁可漏掉也不猜测。
 */
export function findCommandFiles(command: string, workspacePath: string, budget: { remaining: number }, cwd?: string): string[] {
  const found: string[] = [];
  let currentDir = cwd ? path.resolve(workspacePath, cwd) : workspacePath;
  if (budget.remaining <= 0) return found;
  for (const match of command.slice(0, MAX_COMMAND_CHARS).matchAll(COMMAND_TOKEN_RE)) {
    if (match[1]) {
      currentDir = path.resolve(currentDir, match[1]);
      continue;
    }
    // 子 shell 或引号内的 cd 不影响后续命令，因此当前目录找不到时再按工作区根目录核对。
    for (const base of new Set([currentDir, workspacePath])) {
      const relative = toWorkspaceRelativePath(path.resolve(base, match[2] ?? match[3]!), workspacePath);
      if (path.isAbsolute(relative) || isIgnored(relative)) continue;
      if (budget.remaining <= 0) return found;
      budget.remaining--;
      if (!isExistingFile(workspacePath, relative)) continue;
      found.push(relative);
      break;
    }
  }
  return found;
}

function isIgnored(relativePath: string): boolean {
  return IGNORED_EXTENSIONS.has(path.extname(relativePath).toLowerCase())
    || relativePath.split("/").some((segment) => IGNORED_SEGMENTS.has(segment));
}

function isExistingFile(workspace: string, relative: string): boolean {
  try {
    // 目录本身也可能是符号链接，按真实路径校验工作区边界。
    const file = realpathSync.native(path.join(workspace, relative));
    const resolved = toWorkspaceRelativePath(file, realpathSync.native(workspace));
    return !path.isAbsolute(resolved) && !isIgnored(resolved) && statSync(file).isFile();
  } catch {
    // 无权限或路径非法的候选同样视为无法确认。
    return false;
  }
}
