import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const gatewayRoot = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(gatewayRoot, "..", "..");
const consoleDir = path.join(repoRoot, "apps", "console");
const consoleIndexPath = path.join(consoleDir, "dist", "index.html");

/**
 * 解析可用的构建命令：优先使用系统或本机 pnpm 工具目录中的 pnpm；
 * 若当前环境已预装 apps/console/node_modules 但未配置 pnpm PATH，则回退到 npm run build，
 * 避免切换 pnpm 大版本时误触发全量重装软链接依赖目录。
 */
function resolveConsoleBuildCommand() {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const envPath = process.env.PATH ?? "";
  const pnpmBinaryName = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

  // 若 apps/console/node_modules 已就绪，优先使用 npm run build 直接复用本地 .bin/tsc 与 vite，
  // 防止本机 pnpm 版本差异触发依赖目录重装或找不到 pnpm PATH。
  const consoleNodeModules = path.join(consoleDir, "node_modules");
  if (existsSync(consoleNodeModules)) {
    return { command: npmCmd, args: ["run", "build"], envPath };
  }

  const pathDirs = envPath.split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, pnpmBinaryName);
    if (existsSync(candidate)) {
      return { command: candidate, args: ["run", "build"], envPath };
    }
  }

  const homeDir = os.homedir();
  const extraDirs = [];
  if (process.platform === "win32") {
    if (process.env.LOCALAPPDATA) extraDirs.push(path.join(process.env.LOCALAPPDATA, "pnpm"));
    extraDirs.push(path.join(homeDir, "AppData", "Local", "pnpm"));
  } else {
    extraDirs.push("/opt/homebrew/bin", "/usr/local/bin", path.join(homeDir, ".local", "share", "pnpm"));
    const toolsRoot = path.join(homeDir, ".local", "share", "pnpm", ".tools", "pnpm");
    if (existsSync(toolsRoot)) {
      const versions = readdirSync(toolsRoot).sort().reverse();
      for (const version of versions) {
        extraDirs.push(path.join(toolsRoot, version, "bin"));
      }
    }
  }

  for (const dir of extraDirs) {
    const candidate = path.join(dir, pnpmBinaryName);
    if (existsSync(candidate)) {
      const nextPath = [dir, envPath].filter(Boolean).join(path.delimiter);
      return { command: candidate, args: ["run", "build"], envPath: nextPath };
    }
  }

  return { command: npmCmd, args: ["run", "build"], envPath };
}

function isFile(filePath) {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function buildConsoleV2() {
  if (!existsSync(path.join(consoleDir, "package.json"))) {
    throw new Error(`缺少 Console V2 前端目录: ${consoleDir}`);
  }

  if (process.env.RCODEX_SKIP_CONSOLE_V2_BUILD === "1") {
    if (!isFile(consoleIndexPath)) {
      throw new Error(`已跳过 Console V2 构建，但缺少构建入口: ${consoleIndexPath}`);
    }
    return;
  }

  const localTsc = path.join(consoleDir, "node_modules", "typescript", "bin", "tsc");
  const localVite = path.join(consoleDir, "node_modules", "vite", "bin", "vite.js");
  const ohosHook = path.join(consoleDir, "scripts", "openharmony-lightningcss-hook.mjs");
  if (process.platform === "openharmony" && isFile(localTsc) && isFile(localVite)) {
    const viteArgs = isFile(ohosHook)
      ? ["--import", ohosHook, localVite, "build"]
      : [localVite, "build"];
    for (const step of [
      { label: "tsc -b", args: [localTsc, "-b"] },
      { label: "vite build", args: viteArgs },
    ]) {
      const stepRes = spawnSync(process.execPath, step.args, {
        cwd: consoleDir,
        stdio: "inherit",
        env: {
          ...process.env,
          CI: process.env.CI ?? "true",
        },
      });
      if (stepRes.error) throw stepRes.error;
      if (stepRes.status !== 0) {
        throw new Error(`Console V2 ${step.label} 失败（exit=${stepRes.status ?? "unknown"}）`);
      }
    }
    if (!isFile(consoleIndexPath)) {
      throw new Error(`Console V2 构建完成后仍缺少入口文件: ${consoleIndexPath}`);
    }
    return;
  }

  const { command, args, envPath } = resolveConsoleBuildCommand();
  const result = spawnSync(command, args, {
    cwd: consoleDir,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: {
      ...process.env,
      PATH: envPath,
      CI: process.env.CI ?? "true",
    },
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`Console V2 构建失败（exit=${result.status ?? "unknown"}）`);
  }
  if (!isFile(consoleIndexPath)) {
    throw new Error(`Console V2 构建完成后仍缺少入口文件: ${consoleIndexPath}`);
  }
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  buildConsoleV2();
}
