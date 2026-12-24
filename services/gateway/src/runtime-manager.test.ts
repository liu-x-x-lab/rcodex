import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type http from "node:http";
import type { ChildProcess, spawn } from "node:child_process";
import {
  CodexRuntimeInstaller,
  parseCliVersionOutput,
} from "./codex-runtime-installer.js";
import { ClaudeRuntimeInstaller } from "./claude-runtime-installer.js";
import { AntigravityRuntimeInstaller, findAntigravityExecutable } from "./antigravity-runtime-installer.js";
import { DevecoCodeRuntimeInstaller } from "./deveco-code-runtime-installer.js";
import { handleRuntimeManagerRoute } from "./runtime-manager-route.js";
import { CodexProviderRuntimeConfig } from "./codex-provider-runtime-config.js";
import { resolveCodexCommand } from "./codex-command.js";
import type { GatewayConfig } from "./config.js";
import type { OpenAiCompatibleProviderConfig } from "./provider-config.js";
import type { PiAgentSdkInstaller } from "./pi-agent-sdk-installer.js";

function createNpmMock(latestVersion: string, pkgScope: "@openai" | "@anthropic-ai", pkgName: string) {
  return ((_cmd: string, args: readonly string[], options: { cwd?: string }) => {
    const child = new EventEmitter() as unknown as ChildProcess;
    child.stdout = new EventEmitter() as never;
    child.stderr = new EventEmitter() as never;
    child.kill = () => true;

    setImmediate(() => {
      if (args[0] === "view") {
        child.stdout!.emit("data", Buffer.from(JSON.stringify(latestVersion)));
        child.emit("exit", 0);
        return;
      }
      const spec = args.at(-1) ?? "";
      const version = spec.split("@").at(-1) || latestVersion;
      const pkgDir = path.join(options.cwd!, "node_modules", pkgScope, pkgName);
      if (pkgScope === "@openai") {
        fs.mkdirSync(path.join(pkgDir, "bin"), { recursive: true });
        fs.writeFileSync(
          path.join(pkgDir, "package.json"),
          JSON.stringify({ name: "@openai/codex", version, bin: { codex: "bin/codex.js" } }),
        );
        fs.writeFileSync(path.join(pkgDir, "bin", "codex.js"), "#!/usr/bin/env node\n");
      } else {
        fs.mkdirSync(pkgDir, { recursive: true });
        fs.writeFileSync(
          path.join(pkgDir, "package.json"),
          JSON.stringify({ name: "@anthropic-ai/claude-agent-sdk", version, main: "index.mjs" }),
        );
        fs.writeFileSync(path.join(pkgDir, "index.mjs"), "export function query() { return { ok: true }; }\n");
      }
      child.emit("exit", 0);
    });
    return child;
  }) as unknown as typeof spawn;
}

test("parseCliVersionOutput 正确提取各类 CLI 版本号", () => {
  assert.equal(parseCliVersionOutput("codex-cli 0.169.0\n"), "0.169.0");
  assert.equal(parseCliVersionOutput("Antigravity CLI v1.2.3-beta.1"), "1.2.3-beta.1");
  assert.equal(parseCliVersionOutput("no version here"), undefined);
});

test("CodexRuntimeInstaller 支持检查最新版本并原子更新到最新版", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rcodex-codex-update-"));
  t.after(async () => { await rm(dir, { recursive: true, force: true }); });

  const installer = new CodexRuntimeInstaller(dir, {
    spawnCommand: createNpmMock("0.175.0", "@openai", "codex"),
    // 测试机可能是鸿蒙（官方包不支持的平台），显式注入 linux 走正常安装链路。
    platform: "linux",
  });

  const first = await installer.ensureInstalled("0.169.0");
  assert.equal(first.version, "0.169.0");

  const latest = await installer.checkLatestVersion(true);
  assert.equal(latest, "0.175.0");

  const updated = await installer.updateToLatest();
  assert.equal(updated.version, "0.175.0");
  assert.equal(installer.findInstalledSync()?.version, "0.175.0");
});

test("ClaudeRuntimeInstaller 支持按需安装、动态加载 query、更新与卸载", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rcodex-claude-runtime-"));
  t.after(async () => { await rm(dir, { recursive: true, force: true }); });

  const installer = new ClaudeRuntimeInstaller(dir, {
    spawnCommand: createNpmMock("0.3.320", "@anthropic-ai", "claude-agent-sdk"),
  });

  const installed = await installer.ensureInstalled("0.3.311");
  assert.equal(installed.version, "0.3.311");
  const queryFn = await installer.loadQuery();
  assert.equal(typeof queryFn, "function");

  const updated = await installer.updateToLatest();
  assert.equal(updated.version, "0.3.320");

  assert.equal(await installer.remove(), true);
});

test("AntigravityRuntimeInstaller 支持版本探测、官方安装与 agy update", async () => {
  const calls: Array<{ cmd: string; args: readonly string[] }> = [];
  let installed = false;
  let version = "1.0.0";

  const fakeBinDir = await mkdtemp(path.join(os.tmpdir(), "rcodex-agy-bin-"));
  const agyName = process.platform === "win32" ? "agy.exe" : "agy";
  const agyPath = path.join(fakeBinDir, agyName);

  const spawnCommand = ((cmd: string, args: readonly string[]) => {
    calls.push({ cmd, args });
    const child = new EventEmitter() as unknown as ChildProcess;
    child.stdout = new EventEmitter() as never;
    child.stderr = new EventEmitter() as never;
    child.kill = () => true;
    setImmediate(() => {
      if (!installed) {
        fs.writeFileSync(agyPath, "stub", { mode: 0o755 });
        installed = true;
      } else if (args[0] === "update") {
        version = "1.1.0";
      }
      child.emit("exit", 0);
    });
    return child;
  }) as unknown as typeof spawn;

  try {
    const installer = new AntigravityRuntimeInstaller({
      spawnCommand,
      env: { PATH: fakeBinDir, HOME: fakeBinDir, USERPROFILE: fakeBinDir },
      probeVersion: async () => version,
    });

    const before = await installer.getStatus();
    assert.equal(before.installed, false);

    const afterInstall = await installer.install();
    assert.equal(afterInstall.installed, true);
    assert.equal(afterInstall.version, "1.0.0");

    const afterUpdate = await installer.update();
    assert.equal(afterUpdate.version, "1.1.0");
    assert.equal(calls.at(-1)?.args[0], "update");
  } finally {
    await rm(fakeBinDir, { recursive: true, force: true });
  }
});

test("handleRuntimeManagerRoute 统一返回 5 个运行时并支持 Codex 更新热刷新", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-runtime-route-"));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });

  const codexDir = path.join(root, "codex");
  const claudeDir = path.join(root, "claude");
  const piDir = path.join(root, "pi");
  const codexInstaller = new CodexRuntimeInstaller(codexDir, {
    spawnCommand: createNpmMock("0.175.0", "@openai", "codex"),
    // 测试机可能是鸿蒙（官方包不支持的平台），显式注入 linux 走正常安装链路。
    platform: "linux",
  });
  const claudeInstaller = new ClaudeRuntimeInstaller(claudeDir, {
    spawnCommand: createNpmMock("0.3.320", "@anthropic-ai", "claude-agent-sdk"),
  });
  const agyInstaller = new AntigravityRuntimeInstaller({
    env: { PATH: "", HOME: root, USERPROFILE: root },
  });
  // DevEco Code 仅探测不安装；版本探测用桩避免真实执行 CLI。
  const devecoInstaller = new DevecoCodeRuntimeInstaller({
    env: { PATH: "", HOME: root, USERPROFILE: root },
    probeVersion: async () => "0.2.7",
  });
  const piInstaller = {
    isInstalled: async () => false,
    load: async () => ({}),
  } as unknown as PiAgentSdkInstaller;

  let stopErrors: string[] = [];
  let failure = "";
  let stopped = 0;
  let refreshed = 0;
  let claudeReady = 0;
  const resolveCodex = () => resolveCodexCommand(undefined, {
    codexRuntimeDir: codexDir,
    platform: "linux",
    resolveBundledCliPath: () => { throw new Error("not bundled"); },
    findSystemCodex: () => undefined,
  });

  const call = async (method: string, pathname: string, query = "") => {
    let statusCode = 0;
    let payload: any;
    await handleRuntimeManagerRoute(
      {} as http.IncomingMessage,
      {} as http.ServerResponse,
      method,
      pathname,
      new URLSearchParams(query),
      {
        codexInstaller,
        claudeInstaller,
        piInstaller,
        piRuntimeDir: piDir,
        antigravityInstaller: agyInstaller,
        devecoCodeInstaller: devecoInstaller,
        resolveCodexCommand: () => {
          if (failure === "inspect") throw new Error("private-path");
          return resolveCodex();
        },
        refreshCodexConfig: () => {
          refreshed++;
          if (failure === "refresh") throw new Error("private-path");
          const cmd = resolveCodex();
          return failure === "override" ? { ...cmd, source: "env", version: "0.169.0" } : cmd;
        },
        onClaudeRuntimeReady: () => { claudeReady++; },
        stopCodexRuntimes: async () => {
          stopped++;
          const code = stopErrors.shift();
          if (code) throw new Error(code);
        },
        readJsonBody: async () => ({}),
        writeJson: (_res, code, data) => { statusCode = code; payload = data; },
      },
    );
    return { statusCode, payload };
  };

  const list = await call("GET", "/runtimes");
  assert.equal(list.statusCode, 200);
  assert.deepEqual(list.payload.runtimes.map((item: any) => item.id), ["codex", "claude-code", "pi-agent", "antigravity", "deveco-code"]);
  const devecoItem = list.payload.runtimes.find((item: any) => item.id === "deveco-code");
  assert.equal(devecoItem.canInstall, false);
  assert.equal(devecoItem.canUpdate, false);
  assert.equal(devecoItem.canRemove, false);

  // DevEco Code 随 HAP 分发，Gateway 内显式拒绝安装与更新。
  const devecoInstall = await call("POST", "/runtimes/deveco-code/install");
  assert.equal(devecoInstall.statusCode, 400);
  assert.equal(devecoInstall.payload.error, "deveco_code_install_unsupported");
  const devecoUpdate = await call("POST", "/runtimes/deveco-code/update");
  assert.equal(devecoUpdate.statusCode, 400);
  assert.equal(devecoUpdate.payload.error, "deveco_code_install_unsupported");

  assert.equal((await call("POST", "/runtimes/claude-code/install")).statusCode, 200);
  assert.equal(claudeReady, 1);

  await codexInstaller.ensureInstalled("0.169.0");
  const checked = await call("GET", "/runtimes/codex", "checkUpdate=1");
  assert.equal(checked.payload.runtime.version, "0.169.0");
  assert.equal(checked.payload.runtime.latestVersion, "0.175.0");

  const updated = await call("POST", "/runtimes/codex/update");
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.payload.runtime.version, "0.175.0");
  assert.equal(stopped, 1);
  assert.equal(refreshed, 1);

  const update = () => call("POST", "/runtimes/codex/update");
  const timeout = "codex_provider_process_stop_timeout";
  stopErrors = [timeout, timeout];
  const pending = await update();
  assert.equal(codexInstaller.findInstalledSync()?.version, "0.175.0");
  assert.match(pending.payload.message, /已安装/);
  assert.equal(pending.statusCode, 409);
  assert.equal(pending.payload.error, timeout);
  assert.equal(refreshed, 2);
  stopErrors = [timeout];
  const recovered = await update();
  assert.equal(recovered.statusCode, 200);
  assert.equal(recovered.payload.runtime.version, "0.175.0");
  stopErrors = ["codex_provider_runtime_busy"];
  assert.equal((await update()).statusCode, 409);
  const before = stopped;
  for (failure of ["refresh", "override", "inspect"]) {
    const result = await update();
    assert.equal(result.statusCode, failure === "override" ? 409 : 500);
    assert.match(result.payload.message, /已安装/);
    assert.doesNotMatch(JSON.stringify(result.payload), /网络|private-path/);
  }
  assert.equal(stopped, before + 1);
});

test("鸿蒙平台：Codex 状态禁用在线安装更新、不查 npm 最新版且更新请求被拒绝", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-runtime-ohos-"));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });

  const codexDir = path.join(root, "codex");
  const codexInstaller = new CodexRuntimeInstaller(codexDir, {
    spawnCommand: createNpmMock("0.175.0", "@openai", "codex"),
    platform: "openharmony",
  });
  const claudeInstaller = new ClaudeRuntimeInstaller(path.join(root, "claude"), {
    spawnCommand: createNpmMock("0.3.320", "@anthropic-ai", "claude-agent-sdk"),
  });
  const agyInstaller = new AntigravityRuntimeInstaller({
    env: { PATH: "", HOME: root, USERPROFILE: root },
  });
  const devecoInstaller = new DevecoCodeRuntimeInstaller({
    env: { PATH: "", HOME: root, USERPROFILE: root },
    probeVersion: async () => "0.2.7",
  });
  const piInstaller = {
    isInstalled: async () => false,
    load: async () => ({}),
  } as unknown as PiAgentSdkInstaller;

  // 鸿蒙上托管条目被忽略，解析回退到系统 PATH 中的社区适配版。
  const resolveCodex = () => resolveCodexCommand(undefined, {
    codexRuntimeDir: codexDir,
    platform: "openharmony",
    resolveBundledCliPath: () => { throw new Error("not bundled"); },
    findSystemCodex: () => "/usr/bin/codex",
  });

  const call = async (method: string, pathname: string, query = "") => {
    let statusCode = 0;
    let payload: any;
    await handleRuntimeManagerRoute(
      {} as http.IncomingMessage,
      {} as http.ServerResponse,
      method,
      pathname,
      new URLSearchParams(query),
      {
        codexInstaller,
        claudeInstaller,
        piInstaller,
        piRuntimeDir: path.join(root, "pi"),
        antigravityInstaller: agyInstaller,
        devecoCodeInstaller: devecoInstaller,
        resolveCodexCommand: resolveCodex,
        refreshCodexConfig: () => resolveCodex(),
        stopCodexRuntimes: async () => undefined,
        readJsonBody: async () => ({}),
        writeJson: (_res, code: number, data: unknown) => { statusCode = code; payload = data; },
      },
    );
    return { statusCode, payload };
  };

  const status = await call("GET", "/runtimes/codex", "checkUpdate=1");
  assert.equal(status.statusCode, 200);
  assert.equal(status.payload.runtime.installed, true);
  assert.equal(status.payload.runtime.source, "system");
  assert.equal(status.payload.runtime.canInstall, false);
  assert.equal(status.payload.runtime.canUpdate, false);
  assert.equal(status.payload.runtime.latestVersion, undefined);
  assert.ok(status.payload.runtime.note);

  const install = await call("POST", "/runtimes/codex/install");
  assert.equal(install.statusCode, 400);
  assert.equal(install.payload.error, "codex_install_platform_unsupported");

  const update = await call("POST", "/runtimes/codex/update");
  assert.equal(update.statusCode, 400);
  assert.equal(update.payload.error, "codex_install_platform_unsupported");
});

test("handleRuntimeManagerRoute 更新失败透传脱敏错误详情，成功热刷新清理 bundledCatalog 缓存", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-runtime-diag-"));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });

  let failNpm = true;
  const dynamicSpawn = ((_cmd: string, args: readonly string[], options: { cwd?: string }) => {
    const child = new EventEmitter() as unknown as ChildProcess;
    child.stdout = new EventEmitter() as never;
    child.stderr = new EventEmitter() as never;
    child.kill = () => true;
    setImmediate(() => {
      if (failNpm) {
        child.stderr!.emit("data", Buffer.from(
          "npm error code ETIMEDOUT\nnpm error request to https://user:pw123@registry.example.com/@openai/codex?token=tok123 failed\n",
        ));
        child.emit("exit", 1);
        return;
      }
      if (args[0] === "view") {
        child.stdout!.emit("data", Buffer.from(JSON.stringify("0.177.4")));
        child.emit("exit", 0);
        return;
      }
      const pkgDir = path.join(options.cwd!, "node_modules", "@openai", "codex");
      fs.mkdirSync(path.join(pkgDir, "bin"), { recursive: true });
      fs.writeFileSync(path.join(pkgDir, "package.json"), JSON.stringify({ name: "@openai/codex", version: "0.177.4", bin: { codex: "bin/codex.js" } }));
      fs.writeFileSync(path.join(pkgDir, "bin", "codex.js"), "#!/usr/bin/env node\n");
      child.emit("exit", 0);
    });
    return child;
  }) as unknown as typeof spawn;

  let bundledLoadCount = 0;
  const runtimeConfig = new CodexProviderRuntimeConfig({ dataDir: root } as GatewayConfig, {
    loadBundledCatalog: async () => {
      bundledLoadCount += 1;
      return { models: [{ slug: bundledLoadCount === 1 ? "gpt-5.5" : "gpt-6.3-astra", visibility: "list" }] };
    },
  });
  const compatProvider: OpenAiCompatibleProviderConfig = {
    id: "compat-1",
    type: "openai-compatible",
    providerName: "compat_1",
    displayName: "Compat",
    enabled: true,
    baseUrl: "https://relay.example.com/v1",
    models: ["gpt-6.3-astra"],
    defaultModel: "gpt-6.3-astra",
    modelsSource: "manual",
    updatedAt: "2026-12-14T00:00:00.000Z",
    order: 0,
  };
  await runtimeConfig.prepare(compatProvider);
  assert.equal(bundledLoadCount, 1);
  // 未失效前复用缓存
  await runtimeConfig.prepare(compatProvider);
  assert.equal(bundledLoadCount, 1);

  const codexDir = path.join(root, "codex");
  const codexInstaller = new CodexRuntimeInstaller(codexDir, { spawnCommand: dynamicSpawn, platform: "linux" });
  const claudeInstaller = new ClaudeRuntimeInstaller(path.join(root, "claude"), {
    spawnCommand: createNpmMock("0.3.320", "@anthropic-ai", "claude-agent-sdk"),
  });
  const agyInstaller = new AntigravityRuntimeInstaller({ env: { PATH: "", HOME: root, USERPROFILE: root } });
  const devecoInstaller = new DevecoCodeRuntimeInstaller({ env: { PATH: "", HOME: root, USERPROFILE: root }, probeVersion: async () => undefined });
  const piInstaller = { isInstalled: async () => false, load: async () => ({}) } as unknown as PiAgentSdkInstaller;
  const resolveCodex = () => resolveCodexCommand(undefined, {
    codexRuntimeDir: codexDir,
    platform: "linux",
    resolveBundledCliPath: () => { throw new Error("not bundled"); },
    findSystemCodex: () => undefined,
  });

  const call = async (pathname: string) => {
    let statusCode = 0;
    let payload: any;
    await handleRuntimeManagerRoute(
      {} as http.IncomingMessage,
      {} as http.ServerResponse,
      "POST",
      pathname,
      new URLSearchParams(),
      {
        codexInstaller,
        claudeInstaller,
        piInstaller,
        piRuntimeDir: path.join(root, "pi"),
        antigravityInstaller: agyInstaller,
        devecoCodeInstaller: devecoInstaller,
        resolveCodexCommand: resolveCodex,
        refreshCodexConfig: () => {
          runtimeConfig.invalidateBundledCatalog();
          return resolveCodex();
        },
        stopCodexRuntimes: async () => undefined,
        readJsonBody: async () => ({}),
        writeJson: (_res, code, data) => { statusCode = code; payload = data; },
      },
    );
    return { statusCode, payload };
  };

  const failedUpdate = await call("/runtimes/codex/update");
  assert.equal(failedUpdate.statusCode, 500);
  assert.equal(failedUpdate.payload.error, "codex_update_check_failed");
  assert.match(failedUpdate.payload.message, /ETIMEDOUT/);
  assert.match(failedUpdate.payload.message, /https:\/\/\*\*\*@registry\.example\.com\/@openai\/codex\?token=\*\*\*/);
  assert.doesNotMatch(failedUpdate.payload.message, /pw123|tok123/);

  const failedInstall = await call("/runtimes/codex/install");
  assert.equal(failedInstall.statusCode, 500);
  assert.equal(failedInstall.payload.error, "codex_install_failed");
  assert.match(failedInstall.payload.message, /ETIMEDOUT/);
  assert.doesNotMatch(failedInstall.payload.message, /pw123|tok123/);

  failNpm = false;
  const okUpdate = await call("/runtimes/codex/update");
  assert.equal(okUpdate.statusCode, 200);
  assert.equal(okUpdate.payload.runtime.version, "0.177.4");

  await runtimeConfig.prepare(compatProvider);
  assert.equal(bundledLoadCount, 2);
});

test("findAntigravityExecutable 在 Windows 默认探测 LocalAppData/agy/bin 且安装失败透传脱敏 stderr", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-agy-win-"));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });

  const agyBinDir = path.join(root, "LocalAppData", "agy", "bin");
  fs.mkdirSync(agyBinDir, { recursive: true });
  const agyExe = path.join(agyBinDir, "agy.exe");
  fs.writeFileSync(agyExe, "stub");

  // 在非 Windows 主机只映射精确的 Windows 文件名，仍校验真实文件和探测路径。
  const expectedExe = path.win32.join(root, "LocalAppData", "agy", "bin", "agy.exe");
  const stat = fs.statSync;
  const probe = t.mock.method(fs, "statSync", (file: fs.PathLike) =>
    stat(file === expectedExe ? agyExe : file));
  const found = findAntigravityExecutable(
    {
      PATH: "",
      HOME: root,
      USERPROFILE: root,
      LOCALAPPDATA: path.join(root, "LocalAppData"),
    },
    "win32",
  );
  probe.mock.restore();
  assert.deepEqual(found, { executable: expectedExe, source: "system" });

  const emptyRoot = await mkdtemp(path.join(os.tmpdir(), "rcodex-agy-fail-"));
  t.after(async () => { await rm(emptyRoot, { recursive: true, force: true }); });
  const failingSpawn = (() => {
    const child = new EventEmitter() as unknown as ChildProcess;
    child.stdout = new EventEmitter() as never;
    child.stderr = new EventEmitter() as never;
    child.kill = () => true;
    setImmediate(() => {
      child.stderr!.emit("data", Buffer.from(
        "Invoke-WebRequest : https://user:secretpw@example.com/install.ps1 ETIMEDOUT\n",
      ));
      child.emit("exit", 1);
    });
    return child;
  }) as unknown as typeof spawn;

  const installer = new AntigravityRuntimeInstaller({
    spawnCommand: failingSpawn,
    env: { PATH: "", HOME: emptyRoot, USERPROFILE: emptyRoot, LOCALAPPDATA: emptyRoot },
    platform: "win32",
  });
  await assert.rejects(
    installer.install(),
    (error: unknown) => {
      const detail = error && typeof error === "object" && "detail" in error ? String((error as { detail?: unknown }).detail) : "";
      return error instanceof Error
        && error.message === "antigravity_install_failed"
        && /ETIMEDOUT/.test(detail)
        && !/secretpw/.test(detail);
    },
  );

  const missingAfterOkSpawn = (() => {
    const child = new EventEmitter() as unknown as ChildProcess;
    child.stdout = new EventEmitter() as never;
    child.stderr = new EventEmitter() as never;
    child.kill = () => true;
    setImmediate(() => { child.emit("exit", 0); });
    return child;
  }) as unknown as typeof spawn;
  const silentMissingInstaller = new AntigravityRuntimeInstaller({
    spawnCommand: missingAfterOkSpawn,
    env: { PATH: "", HOME: emptyRoot, USERPROFILE: emptyRoot, LOCALAPPDATA: emptyRoot },
    platform: "win32",
  });
  await assert.rejects(
    silentMissingInstaller.install(),
    (error: unknown) =>
      error instanceof Error
      && error.message === "antigravity_install_failed"
      && "detail" in error
      && /未检测到 agy 可执行文件/.test(String((error as { detail?: unknown }).detail)),
  );
});

test("CodexRuntimeInstaller 与 ClaudeRuntimeInstaller 在 Windows 可直接执行 .cmd（不触发 spawn EINVAL）", { skip: process.platform !== "win32" }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-npm-cmd-"));
  const binDir = path.join(root, "bin");
  const prevPath = process.env.PATH;
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(path.join(binDir, "npm.cmd"), '@echo off\r\necho "9.9.9"\r\n', "utf8");
  process.env.PATH = `${binDir};${prevPath ?? ""}`;
  t.after(async () => {
    process.env.PATH = prevPath;
    await rm(root, { recursive: true, force: true });
  });

  const codexInstaller = new CodexRuntimeInstaller(path.join(root, "codex"));
  const claudeInstaller = new ClaudeRuntimeInstaller(path.join(root, "claude"));
  assert.equal(await codexInstaller.checkLatestVersion(true), "9.9.9");
  assert.equal(await claudeInstaller.checkLatestVersion(true), "9.9.9");
});

test("AntigravityRuntimeInstaller 支持检查 latestVersion 并在 handleRuntimeManagerRoute?checkUpdate=1 时返回", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rcodex-agy-latest-"));
  t.after(async () => { await rm(root, { recursive: true, force: true }); });
  const binDir = path.join(root, "bin");
  fs.mkdirSync(binDir, { recursive: true });
  const agyName = process.platform === "win32" ? "agy.exe" : "agy";
  fs.writeFileSync(path.join(binDir, agyName), "stub", { mode: 0o755 });

  let latestProbeCount = 0;
  let remoteVersion = "1.5.32";
  const agyInstaller = new AntigravityRuntimeInstaller({
    env: { PATH: binDir, HOME: root, USERPROFILE: root },
    probeVersion: async () => "1.5.32",
    probeLatestVersion: async () => {
      latestProbeCount += 1;
      return remoteVersion;
    },
  });

  assert.equal(await agyInstaller.checkLatestVersion(), "1.5.32");
  assert.equal(await agyInstaller.checkLatestVersion(), "1.5.32");
  assert.equal(latestProbeCount, 1);

  remoteVersion = "1.6.0";
  assert.equal(await agyInstaller.checkLatestVersion(true), "1.6.0");
  assert.equal(latestProbeCount, 2);

  const codexInstaller = new CodexRuntimeInstaller(path.join(root, "codex"));
  const claudeInstaller = new ClaudeRuntimeInstaller(path.join(root, "claude"));
  const devecoInstaller = new DevecoCodeRuntimeInstaller({ env: { PATH: "", HOME: root, USERPROFILE: root }, probeVersion: async () => undefined });
  const piInstaller = { isInstalled: async () => false, load: async () => ({}) } as unknown as PiAgentSdkInstaller;

  let payload: any;
  await handleRuntimeManagerRoute(
    {} as http.IncomingMessage,
    {} as http.ServerResponse,
    "GET",
    "/runtimes/antigravity",
    new URLSearchParams("checkUpdate=1"),
    {
      codexInstaller,
      claudeInstaller,
      piInstaller,
      piRuntimeDir: path.join(root, "pi"),
      antigravityInstaller: agyInstaller,
      devecoCodeInstaller: devecoInstaller,
      resolveCodexCommand: () => ({
        executable: "codex",
        argumentPrefix: [],
        displayCommand: "codex (未安装)",
        bundled: false,
        available: false,
        source: "none",
      }),
      refreshCodexConfig: () => ({
        executable: "codex",
        argumentPrefix: [],
        displayCommand: "codex (未安装)",
        bundled: false,
        available: false,
        source: "none",
      }),
      stopCodexRuntimes: async () => undefined,
      readJsonBody: async () => ({}),
      writeJson: (_res, _code, data) => { payload = data; },
    },
  );
  assert.equal(payload.runtime.version, "1.5.32");
  assert.equal(payload.runtime.latestVersion, "1.6.0");
});
