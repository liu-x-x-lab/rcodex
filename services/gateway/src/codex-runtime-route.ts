import type http from "node:http";
import { resolveCodexCommand, type ResolvedCodexCommand } from "./codex-command.js";
import {
  CODEX_PLATFORM_UNSUPPORTED_MESSAGE,
  CODEX_RECOMMENDED_VERSION,
  sanitizeCodexInstallerOutput,
  type CodexRuntimeInstaller,
} from "./codex-runtime-installer.js";

export interface CodexRuntimeStatusSnapshot {
  installed: boolean;
  source: ResolvedCodexCommand["source"];
  version?: string;
  displayCommand: string;
  runtimeDir: string;
  recommendedVersion: string;
  installing: boolean;
}

export interface CodexRuntimeRouteDependencies {
  installer: CodexRuntimeInstaller;
  resolveCurrentCommand: () => ResolvedCodexCommand;
  refreshRuntimeConfig: () => ResolvedCodexCommand;
  stopCodexRuntimes: () => Promise<void>;
  readJsonBody: (req: http.IncomingMessage) => Promise<unknown>;
  writeJson: (res: http.ServerResponse, statusCode: number, payload: unknown) => void;
}

export function buildCodexRuntimeStatus(
  resolved: ResolvedCodexCommand,
  installer: CodexRuntimeInstaller,
): CodexRuntimeStatusSnapshot {
  return {
    installed: resolved.available,
    source: resolved.source,
    ...(resolved.version ? { version: resolved.version } : {}),
    displayCommand: resolved.displayCommand,
    runtimeDir: installer.runtimeDir,
    recommendedVersion: CODEX_RECOMMENDED_VERSION,
    installing: installer.installing,
  };
}

/**
 * 处理 /runtimes/codex* 管理路由：支持查询状态、按需安装并热生效、以及卸载释放磁盘。
 */
export async function handleCodexRuntimeRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  method: string,
  pathname: string,
  deps: CodexRuntimeRouteDependencies,
): Promise<boolean> {
  if (method === "GET" && pathname === "/runtimes/codex") {
    const resolved = deps.resolveCurrentCommand();
    deps.writeJson(res, 200, {
      runtime: buildCodexRuntimeStatus(resolved, deps.installer),
    });
    return true;
  }

  if (method === "POST" && pathname === "/runtimes/codex/install") {
    let requestedVersion: string | undefined;
    try {
      const body = await deps.readJsonBody(req);
      if (body && typeof body === "object" && !Array.isArray(body)) {
        const raw = (body as Record<string, unknown>).version;
        if (typeof raw === "string" && raw.trim()) {
          requestedVersion = raw.trim();
        }
      }
    } catch {
      // 允许空请求体触发默认版本安装。
    }

    try {
      await deps.installer.ensureInstalled(requestedVersion ?? CODEX_RECOMMENDED_VERSION);
      const resolved = deps.refreshRuntimeConfig();
      deps.writeJson(res, 200, {
        ok: true,
        runtime: buildCodexRuntimeStatus(resolved, deps.installer),
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "codex_install_failed";
      const platformUnsupported = code === "codex_install_platform_unsupported";
      const status = code === "codex_install_invalid_version" || platformUnsupported ? 400 : 500;
      const rawDetail = error && typeof error === "object" && "detail" in error && typeof (error as { detail?: unknown }).detail === "string"
        ? sanitizeCodexInstallerOutput((error as { detail: string }).detail)
        : "";
      deps.writeJson(res, status, {
        error: code,
        message: platformUnsupported
          ? CODEX_PLATFORM_UNSUPPORTED_MESSAGE
          : code === "codex_install_invalid_version"
            ? "Codex 版本号格式无效。"
            : rawDetail
              ? `安装 Codex 运行时失败：${rawDetail}`
              : "安装 Codex 运行时失败，请检查网络连接或 npm 镜像配置后重试。",
      });
    }
    return true;
  }

  if (method === "DELETE" && pathname === "/runtimes/codex") {
    try {
      await deps.stopCodexRuntimes();
      await deps.installer.remove();
      const resolved = deps.refreshRuntimeConfig();
      deps.writeJson(res, 200, {
        ok: true,
        runtime: buildCodexRuntimeStatus(resolved, deps.installer),
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "codex_remove_failed";
      deps.writeJson(res, code === "codex_install_in_progress" ? 409 : 500, {
        error: code,
        message:
          code === "codex_install_in_progress"
            ? "Codex 正在安装中，请稍后再试。"
            : "卸载 Codex 运行时失败。",
      });
    }
    return true;
  }

  return false;
}

export function resolveCurrentCodexRuntime(
  runtimeDir: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): ResolvedCodexCommand {
  return resolveCodexCommand(env.CODEX_COMMAND, {
    codexRuntimeDir: runtimeDir,
    env,
    platform,
  });
}
