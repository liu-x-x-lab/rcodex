import { spawn } from "node:child_process";
// Git for Windows 识别 /dev/null，但以配置路径读取 Node 的 Windows 设备路径会直接退出。
export const GIT_NULL_DEVICE = "/dev/null";

export type WorkspaceGitErrorCode = "invalid_workspace_path" | "workspace_not_allowed"
  | "workspace_git_busy" | "workspace_git_timeout" | "workspace_git_unavailable"
  | "workspace_git_failed" | "workspace_git_unsafe_config"
  | "workspace_git_invalid_cursor" | "workspace_git_history_expired"
  | "workspace_git_too_large" | "workspace_git_invalid_ref" | "workspace_git_invalid_path"
  | "workspace_git_switch_conflict" | "workspace_git_changed";

export class WorkspaceGitError extends Error {
  constructor(readonly code: WorkspaceGitErrorCode) { super(code); }
}

export interface GitCommandRequest {
  cwd: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  budget: { deadline: number; remainingBytes: number };
}
export interface GitCommandResult {
  stdout: Buffer;
  exitCode: number | null;
  truncated: boolean;
}
export type GitCommandRunner = (request: GitCommandRequest) => Promise<GitCommandResult>;

export function workspaceGitEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  // 不能继承调用进程的 Git 路径、对象库或配置覆盖；这些变量能绕过工作区范围。
  const env = Object.fromEntries(Object.entries(source).filter(([key]) => !/^GIT_/i.test(key)));
  return { ...env, LC_ALL: "C", LANG: "C", GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE, GIT_ATTR_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1" };
}

export const runWorkspaceGitCommand: GitCommandRunner = async ({ cwd, args, env, budget }) => {
  const remainingMs = budget.deadline - Date.now();
  if (remainingMs <= 0) throw new WorkspaceGitError("workspace_git_timeout");
  if (budget.remainingBytes <= 0) return { stdout: Buffer.alloc(0), exitCode: null, truncated: true };
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, { cwd, env, shell: false, windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let truncated = false;
    let timedOut = false;
    let settled = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, remainingMs);
    const consume = (chunk: Buffer, capture: boolean): void => {
      const size = Math.min(chunk.length, budget.remainingBytes);
      if (capture && size > 0) chunks.push(Buffer.from(chunk.subarray(0, size)));
      budget.remainingBytes -= size;
      if (size < chunk.length) {
        truncated = true;
        child.kill("SIGKILL");
      }
    };
    child.stdout.on("data", (chunk: Buffer) => consume(chunk, true));
    // stderr 也消耗总预算，但绝不保存/下发原文。
    child.stderr.on("data", (chunk: Buffer) => consume(chunk, false));
    child.once("error", (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new WorkspaceGitError(error.code === "ENOENT"
        ? "workspace_git_unavailable" : "workspace_git_failed"));
    });
    child.once("close", (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (timedOut) reject(new WorkspaceGitError("workspace_git_timeout"));
      else resolve({ stdout: Buffer.concat(chunks), exitCode, truncated });
    });
  });
};
