import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildCodexCommandArgs,
  buildCodexCommandInvocation,
  CodexNotInstalledError,
  invalidateCodexCommandDiscoveryCache,
  resolveCodexCommand,
} from "./codex-command.js";

const bundledCliPath = "C:\\gateway\\node_modules\\@openai\\codex\\bin\\codex.js";
const managedCliPath = "C:\\Users\\demo\\.rcodex\\gateway\\plugins\\codex\\versions\\0.169.0\\node_modules\\@openai\\codex\\bin\\codex.js";

const baseDeps = {
  nodePath: "C:\\Program Files\\nodejs\\node.exe",
  resolveManagedEntry: () => undefined,
  resolveBundledCliPath: () => {
    throw new Error("not bundled");
  },
  findSystemCodex: () => undefined,
};

test("显式配置非默认 CODEX_COMMAND 且文件存在时优先使用外部指定路径", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-env-cmd-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const customCmd = path.join(root, "codex.cmd");
  fs.writeFileSync(customCmd, "@echo off\r\n", { mode: 0o755 });

  assert.deepEqual(resolveCodexCommand(customCmd, baseDeps), {
    executable: customCmd,
    argumentPrefix: [],
    displayCommand: customCmd,
    bundled: false,
    available: true,
    source: "env",
  });
});

test("显式 CODEX_COMMAND 路径失效时自动跳过并回退到可用来源", () => {
  const staleVsCodePath = "C:\\Users\\demo\\.vscode\\extensions\\openai.chatgpt-26.609.30741-win32-x64\\bin\\windows-x86_64\\codex.exe";
  const fallbackManaged = resolveCodexCommand(staleVsCodePath, {
    ...baseDeps,
    resolveManagedEntry: () => ({ cliPath: managedCliPath, version: "0.169.0" }),
  });
  assert.equal(fallbackManaged.source, "managed");
  assert.equal(fallbackManaged.available, true);

  const fallbackSystem = resolveCodexCommand(staleVsCodePath, {
    ...baseDeps,
    findSystemCodex: () => "C:\\Users\\demo\\AppData\\Roaming\\npm\\codex.cmd",
  });
  assert.equal(fallbackSystem.source, "system");
  assert.equal(fallbackSystem.available, true);

  const unavailable = resolveCodexCommand(staleVsCodePath, baseDeps);
  assert.equal(unavailable.source, "none");
  assert.equal(unavailable.available, false);
});

test("PATH 缺失时自动探寻用户目录与新版 VS Code 扩展中的 Codex", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "codex-auto-discovery-"));
  t.after(() => {
    invalidateCodexCommandDiscoveryCache();
    fs.rmSync(home, { recursive: true, force: true });
  });
  invalidateCodexCommandDiscoveryCache();

  // 真实临时目录使用宿主路径分隔符，避免 POSIX 把 Windows 反斜杠当成文件名。
  const windows = process.platform === "win32";
  const binaryDir = windows ? "windows-x86_64" : "linux-x86_64";
  const binaryName = windows ? "codex.exe" : "codex";
  const oldBinDir = path.join(home, ".vscode", "extensions", "openai.chatgpt-26.609.30741-x64", "bin", binaryDir);
  const newBinDir = path.join(home, ".vscode", "extensions", "openai.chatgpt-26.1209.21055-x64", "bin", binaryDir);
  fs.mkdirSync(oldBinDir, { recursive: true });
  fs.mkdirSync(newBinDir, { recursive: true });
  fs.writeFileSync(path.join(oldBinDir, binaryName), "old", { mode: 0o755 });
  const newestExe = path.join(newBinDir, binaryName);
  fs.writeFileSync(newestExe, "new", { mode: 0o755 });

  const resolved = resolveCodexCommand(
    path.join(home, ".vscode", "extensions", "openai.chatgpt-26.100.0-x64", "bin", binaryDir, binaryName),
    {
      nodePath: "C:\\Program Files\\nodejs\\node.exe",
      platform: windows ? "win32" : "linux",
      arch: "x64",
      env: { HOME: home, USERPROFILE: home, PATH: "" },
      resolveManagedEntry: () => undefined,
      resolveBundledCliPath: () => {
        throw new Error("not bundled");
      },
    },
  );

  assert.equal(resolved.available, true);
  assert.equal(resolved.source, "system");
  assert.equal(resolved.executable, newestExe);
});

test("已安装 Gateway 托管版 Codex 时优先解析托管目录", () => {
  const resolved = resolveCodexCommand("codex", {
    ...baseDeps,
    resolveManagedEntry: () => ({ cliPath: managedCliPath, version: "0.169.0" }),
    resolveBundledCliPath: () => bundledCliPath,
    findSystemCodex: () => "/usr/local/bin/codex",
  });
  assert.deepEqual(resolved, {
    executable: "C:\\Program Files\\nodejs\\node.exe",
    argumentPrefix: [managedCliPath],
    displayCommand: "managed @openai/codex@0.169.0",
    bundled: false,
    available: true,
    source: "managed",
    version: "0.169.0",
  });
});

test("兼容旧环境仍存在内置依赖时正常回退到 bundled", () => {
  const resolved = resolveCodexCommand(undefined, {
    ...baseDeps,
    resolveBundledCliPath: () => bundledCliPath,
  });
  assert.deepEqual(resolved, {
    executable: "C:\\Program Files\\nodejs\\node.exe",
    argumentPrefix: [bundledCliPath],
    displayCommand: "bundled @openai/codex",
    bundled: true,
    available: true,
    source: "bundled",
  });
});

test("未装托管版与内置版时自动发现并复用本机 PATH 中的 codex", () => {
  const resolved = resolveCodexCommand(undefined, {
    ...baseDeps,
    findSystemCodex: () => "/usr/local/bin/codex",
  });
  assert.deepEqual(resolved, {
    executable: "/usr/local/bin/codex",
    argumentPrefix: [],
    displayCommand: "system codex",
    bundled: false,
    available: true,
    source: "system",
  });
});

test("所有来源均未安装 Codex 时不阻断启动，返回 available=false", () => {
  const resolved = resolveCodexCommand(undefined, baseDeps);
  assert.deepEqual(resolved, {
    executable: "codex",
    argumentPrefix: [],
    displayCommand: "codex (未安装)",
    bundled: false,
    available: false,
    source: "none",
  });
});

test("Codex 参数只在命令边界前置一次", () => {
  assert.deepEqual(
    buildCodexCommandArgs([managedCliPath], ["app-server", "--listen", "ws://127.0.0.1:8899"]),
    [managedCliPath, "app-server", "--listen", "ws://127.0.0.1:8899"],
  );
  assert.deepEqual(buildCodexCommandArgs([], ["debug", "models"]), ["debug", "models"]);
});

test("Codex 调用在已安装时生成可执行参数，未安装时抛出 CodexNotInstalledError", () => {
  assert.deepEqual(
    buildCodexCommandInvocation(
      {
        codexCommand: "C:\\Program Files\\nodejs\\node.exe",
        codexCommandArgs: [managedCliPath],
        codexCommandDisplay: "managed @openai/codex@0.169.0",
        codexRuntimeAvailable: true,
      },
      ["debug", "models"],
    ),
    {
      executable: "C:\\Program Files\\nodejs\\node.exe",
      args: [managedCliPath, "debug", "models"],
      displayCommand: "managed @openai/codex@0.169.0",
    },
  );

  assert.throws(
    () =>
      buildCodexCommandInvocation(
        {
          codexCommand: "codex",
          codexCommandArgs: [],
          codexCommandDisplay: "codex (未安装)",
          codexRuntimeAvailable: false,
        },
        ["app-server"],
      ),
    (error: unknown) => error instanceof CodexNotInstalledError && error.code === "codex_not_installed",
  );
});
