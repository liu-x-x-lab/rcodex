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
  CODEX_RECOMMENDED_VERSION,
  CodexRuntimeInstaller,
  CodexRuntimeInstallerError,
  findManagedCodexCliEntrySync,
  sanitizeCodexInstallerOutput,
} from "./codex-runtime-installer.js";
import { handleCodexRuntimeRoute } from "./codex-runtime-route.js";
import { resolveCodexCommand } from "./codex-command.js";

function createFakeNpmSpawn(version = CODEX_RECOMMENDED_VERSION) {
  let spawnCount = 0;
  const fakeSpawn = ((_cmd: string, _args: readonly string[], options: { cwd?: string }) => {
    spawnCount += 1;
    const child = new EventEmitter() as unknown as ChildProcess;
    child.stdout = new EventEmitter() as never;
    child.stderr = new EventEmitter() as never;
    child.kill = () => true;

    setImmediate(() => {
      // npm view <pkg>@latest version --json：返回 mock 的最新版本号。
      if (_args[0] === "view") {
        child.stdout!.emit("data", Buffer.from(JSON.stringify(version)));
        child.emit("exit", 0);
        return;
      }
      const cwd = options.cwd!;
      const pkgDir = path.join(cwd, "node_modules", "@openai", "codex");
      const binDir = path.join(pkgDir, "bin");
      fs.mkdirSync(binDir, { recursive: true });
      fs.writeFileSync(
        path.join(pkgDir, "package.json"),
        JSON.stringify({ name: "@openai/codex", version, bin: { codex: "bin/codex.js" } }),
      );
      fs.writeFileSync(path.join(binDir, "codex.js"), "#!/usr/bin/env node\nconsole.log('ok');\n");
      child.emit("exit", 0);
    });
    return child;
  }) as unknown as typeof spawn;

  return { fakeSpawn, getSpawnCount: () => spawnCount };
}

test("CodexRuntimeInstaller 支持单飞按需安装、原子切换与卸载清理", async (t) => {
  const runtimeDir = await mkdtemp(path.join(os.tmpdir(), "rcodex-codex-installer-"));
  t.after(async () => { await rm(runtimeDir, { recursive: true, force: true }); });

  const { fakeSpawn, getSpawnCount } = createFakeNpmSpawn("0.169.0");
  const installer = new CodexRuntimeInstaller(runtimeDir, {
    spawnCommand: fakeSpawn,
    // 测试机可能是鸿蒙（官方包不支持的平台），显式注入 linux 走正常安装链路。
    platform: "linux",
  });

  assert.equal(await installer.isInstalled(), false);
  assert.equal(findManagedCodexCliEntrySync(runtimeDir, "linux"), undefined);

  // 并发调用应共享同一次安装任务（单飞锁）。
  const [first, second] = await Promise.all([
    installer.ensureInstalled("0.169.0"),
    installer.ensureInstalled("0.169.0"),
  ]);
  assert.equal(getSpawnCount(), 1);
  assert.equal(first.version, "0.169.0");
  assert.equal(first.cliPath, second.cliPath);
  assert.equal(await installer.isInstalled(), true);
  assert.equal(fs.existsSync(first.cliPath), true);

  // 卸载后目录清空且恢复未安装状态。
  assert.equal(await installer.remove(), true);
  assert.equal(await installer.isInstalled(), false);
  assert.equal(findManagedCodexCliEntrySync(runtimeDir, "linux"), undefined);
});

test("handleCodexRuntimeRoute 支持查询、一键安装热生效与卸载停止进程", async (t) => {
  const runtimeDir = await mkdtemp(path.join(os.tmpdir(), "rcodex-codex-route-"));
  t.after(async () => { await rm(runtimeDir, { recursive: true, force: true }); });

  const { fakeSpawn } = createFakeNpmSpawn("0.169.0");
  const installer = new CodexRuntimeInstaller(runtimeDir, {
    spawnCommand: fakeSpawn,
    platform: "linux",
  });
  let stopCount = 0;
  let refreshCount = 0;

  const resolveCurrent = () =>
    resolveCodexCommand(undefined, {
      codexRuntimeDir: runtimeDir,
      platform: "linux",
      resolveBundledCliPath: () => { throw new Error("not bundled"); },
      findSystemCodex: () => undefined,
    });

  const invoke = async (method: string, pathname: string, body: unknown = {}) => {
    let statusCode = 0;
    let payload: any;
    const handled = await handleCodexRuntimeRoute(
      {} as http.IncomingMessage,
      {} as http.ServerResponse,
      method,
      pathname,
      {
        installer,
        resolveCurrentCommand: resolveCurrent,
        refreshRuntimeConfig: () => {
          refreshCount += 1;
          return resolveCurrent();
        },
        stopCodexRuntimes: async () => { stopCount += 1; },
        readJsonBody: async () => body,
        writeJson: (_res, code, data) => {
          statusCode = code;
          payload = data;
        },
      },
    );
    return { handled, statusCode, payload };
  };

  // 1. 初始未安装
  const initial = await invoke("GET", "/runtimes/codex");
  assert.equal(initial.handled, true);
  assert.equal(initial.statusCode, 200);
  assert.equal(initial.payload.runtime.installed, false);
  assert.equal(initial.payload.runtime.source, "none");

  // 2. 一键安装并触发热刷新
  const installed = await invoke("POST", "/runtimes/codex/install");
  assert.equal(installed.statusCode, 200);
  assert.equal(installed.payload.ok, true);
  assert.equal(installed.payload.runtime.installed, true);
  assert.equal(installed.payload.runtime.source, "managed");
  assert.equal(installed.payload.runtime.version, "0.169.0");
  assert.equal(refreshCount, 1);

  // 3. 卸载时先停止活跃进程并刷新配置
  const removed = await invoke("DELETE", "/runtimes/codex");
  assert.equal(removed.statusCode, 200);
  assert.equal(removed.payload.runtime.installed, false);
  assert.equal(stopCount, 1);
  assert.equal(refreshCount, 2);
});

test("鸿蒙等官方包不支持的平台：拒绝安装、忽略托管条目并回退系统社区版", async (t) => {
  const runtimeDir = await mkdtemp(path.join(os.tmpdir(), "rcodex-codex-ohos-"));
  t.after(async () => { await rm(runtimeDir, { recursive: true, force: true }); });

  const { fakeSpawn, getSpawnCount } = createFakeNpmSpawn("0.177.3");
  const installer = new CodexRuntimeInstaller(runtimeDir, {
    spawnCommand: fakeSpawn,
    platform: "openharmony",
  });

  assert.equal(installer.platformInstallUnsupported, true);

  // 安装与更新入口都被拒绝，避免装出不可运行的官方版本。
  await assert.rejects(
    () => installer.ensureInstalled("0.177.3"),
    { message: "codex_install_platform_unsupported" },
  );
  await assert.rejects(
    () => installer.updateToLatest(),
    { message: "codex_install_platform_unsupported" },
  );

  assert.equal(await installer.checkLatestVersion(true), undefined);
  assert.equal(getSpawnCount(), 0);

  // 模拟历史误装：直接用 linux 平台装出官方托管版本，再切回鸿蒙验证解析回退。
  const linuxInstaller = new CodexRuntimeInstaller(runtimeDir, {
    spawnCommand: fakeSpawn,
    platform: "linux",
  });
  await linuxInstaller.ensureInstalled("0.177.3");
  assert.ok(findManagedCodexCliEntrySync(runtimeDir, "linux"));

  // 鸿蒙平台上托管条目被忽略，解析回退到系统 PATH 中的社区适配版。
  assert.equal(findManagedCodexCliEntrySync(runtimeDir, "openharmony"), undefined);
  assert.equal(installer.hasManagedContentSync(), true);
  const resolved = resolveCodexCommand(undefined, {
    codexRuntimeDir: runtimeDir,
    platform: "openharmony",
    resolveBundledCliPath: () => { throw new Error("not bundled"); },
    findSystemCodex: () => "/usr/bin/codex",
  });
  assert.equal(resolved.source, "system");
  assert.equal(resolved.executable, "/usr/bin/codex");

  // 残留的托管内容仍可通过卸载入口清理。
  await installer.remove();
  assert.equal(installer.hasManagedContentSync(), false);
});

test("CodexRuntimeInstaller 有界捕获最后 1KB 输出并脱敏 token/password/auth/url 凭据", async (t) => {
  const runtimeDir = await mkdtemp(path.join(os.tmpdir(), "rcodex-codex-err-"));
  t.after(async () => { await rm(runtimeDir, { recursive: true, force: true }); });

  const noisyPrefix = `${"x".repeat(3000)}\n`;
  const leakedStderr = [
    noisyPrefix,
    "npm error code E401",
    "npm error request to https://alice:super-secret@registry.example.com:8443/@openai/codex?token=qtok123&auth=qauth9 failed",
    "npm error //registry.example.com/:_authToken=npm_secret_token_value",
    "npm error Authorization: Bearer ghp_secret_bearer_token password=my-pass-123",
  ].join("\n");

  const failingSpawn = ((_cmd: string, _args: readonly string[]) => {
    const child = new EventEmitter() as unknown as ChildProcess;
    child.stdout = new EventEmitter() as never;
    child.stderr = new EventEmitter() as never;
    child.kill = () => true;
    setImmediate(() => {
      child.stderr!.emit("data", Buffer.from(leakedStderr));
      child.emit("exit", 1);
    });
    return child;
  }) as unknown as typeof spawn;

  const installer = new CodexRuntimeInstaller(runtimeDir, { spawnCommand: failingSpawn, platform: "linux" });
  await assert.rejects(
    installer.ensureInstalled("0.177.4"),
    (error: unknown) => {
      assert.ok(error instanceof CodexRuntimeInstallerError);
      assert.equal(error.message, "codex_install_failed");
      assert.ok(error.detail);
      assert.match(error.detail, /E401/);
      assert.match(error.detail, /https:\/\/\*\*\*@registry\.example\.com:8443\/@openai\/codex\?token=\*\*\*&auth=\*\*\*/);
      assert.doesNotMatch(error.detail, /alice|super-secret|qtok123|qauth9|npm_secret_token_value|ghp_secret_bearer_token|my-pass-123|xxxx/);
      return true;
    },
  );

  await assert.rejects(
    installer.updateToLatest(),
    (error: unknown) => {
      assert.ok(error instanceof CodexRuntimeInstallerError);
      assert.equal(error.message, "codex_update_check_failed");
      assert.ok(error.detail);
      assert.match(error.detail, /E401/);
      assert.doesNotMatch(error.detail, /super-secret|npm_secret_token_value/);
      return true;
    },
  );

  const safeNormalUrl = sanitizeCodexInstallerOutput("npm error 404 Not Found - GET https://registry.npmjs.org/@openai/codex");
  assert.match(safeNormalUrl, /https:\/\/registry\.npmjs\.org\/@openai\/codex/);
});
