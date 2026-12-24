import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMacUpdateLaunchAgent,
  buildWindowsUpdateTaskXml,
  scheduleGatewayRestartHandoff,
} from "./gateway-update-handoff.js";

test("Linux Gateway 更新使用独立 transient user unit", async () => {
  const calls: Array<{ command: string; args: string[] }> = [];
  const result = await scheduleGatewayRestartHandoff(
    {
      packageRoot: "/home/alice/npm/lib/node_modules/@rcodex-lab/gateway",
      nodePath: "/home/alice/node/bin/node",
      platform: "linux",
      homeDirectory: "/home/alice",
    },
    {
      existsSync: () => true,
      runCommand: async (command, args) => {
        calls.push({ command, args });
        return "";
      },
    },
  );

  assert.equal(result.kind, "systemd-transient-unit");
  assert.deepEqual(calls, [{
    command: "systemd-run",
    args: [
      "--user",
      "--unit=rcodex-gateway-update",
      "--collect",
      "--on-active=1s",
      "/home/alice/node/bin/node",
      "/home/alice/npm/lib/node_modules/@rcodex-lab/gateway/dist/cli.js",
      "service",
      "restart-handoff",
    ],
  }]);
});

test("macOS Gateway 更新使用独立 LaunchAgent", async () => {
  const writes: Array<{ path: string; content: string }> = [];
  const calls: Array<{ command: string; args: string[]; ignoreError: boolean }> = [];
  const result = await scheduleGatewayRestartHandoff(
    {
      packageRoot: "/Users/alice/npm/lib/node_modules/@rcodex-lab/gateway",
      nodePath: "/opt/homebrew/bin/node",
      platform: "darwin",
      homeDirectory: "/Users/alice",
      userId: 501,
    },
    {
      existsSync: () => true,
      mkdir: async () => {},
      writeFile: async (filePath, content) => {
        writes.push({ path: filePath, content: String(content) });
      },
      runCommand: async (command, args, options) => {
        calls.push({ command, args, ignoreError: options?.ignoreError === true });
        return "";
      },
    },
  );

  assert.equal(result.kind, "launch-agent");
  assert.equal(writes.length, 1);
  assert.match(writes[0]?.content || "", /org\.rcodex\.gateway\.update/);
  assert.match(writes[0]?.content || "", /restart-handoff/);
  assert.deepEqual(calls.map((item) => item.args.slice(0, 2)), [
    ["bootout", "gui/501/org.rcodex.gateway.update"],
    ["bootstrap", "gui/501"],
  ]);
});

test("Windows Gateway 更新使用独立隐藏计划任务", async () => {
  const writes: Array<{ path: string; content: Buffer | string }> = [];
  const calls: Array<{ command: string; args: string[] }> = [];
  const result = await scheduleGatewayRestartHandoff(
    {
      packageRoot: "C:\\Users\\alice\\npm\\node_modules\\@rcodex-lab\\gateway",
      nodePath: "C:\\Program Files\\nodejs\\node.exe",
      platform: "win32",
      homeDirectory: "C:\\Users\\alice",
      userName: "DESKTOP\\alice",
      handoffDirectory: "C:\\Users\\alice\\.rcodex",
    },
    {
      existsSync: () => true,
      mkdir: async () => {},
      writeFile: async (filePath, content) => {
        writes.push({ path: filePath, content });
      },
      runCommand: async (command, args) => {
        calls.push({ command, args });
        return "";
      },
    },
  );

  assert.equal(result.kind, "windows-task");
  assert.equal(writes.length, 1);
  assert.ok(Buffer.isBuffer(writes[0]?.content));
  const xml = (writes[0]?.content as Buffer).subarray(2).toString("utf16le");
  assert.match(xml, /rCodex Gateway update handoff/);
  assert.match(xml, /restart-handoff/);
  assert.doesNotMatch(xml, /<Command>rCodexGateway<\/Command>/);
  assert.deepEqual(calls.at(-1), {
    command: "schtasks.exe",
    args: ["/Run", "/TN", "rCodexGatewayUpdate"],
  });
});

test("更新任务定义转义路径且不拼接 shell", () => {
  const mac = buildMacUpdateLaunchAgent({
    nodePath: "/Users/A & B/node",
    cliPath: "/Users/A & B/cli.js",
  });
  const windows = buildWindowsUpdateTaskXml({
    userName: "PC\\A&B",
    nodePath: "C:\\A&B\\node.exe",
    cliPath: "C:\\A&B\\cli.js",
    workingDirectory: "C:\\A&B",
  });
  assert.match(mac, /A &amp; B/);
  assert.match(windows, /A&amp;B/);
  assert.doesNotMatch(mac, /sh -c|bash -c/);
  assert.doesNotMatch(windows, /powershell|cmd\.exe/i);
});

test("OpenHarmony Gateway 更新使用分离 restart-handoff 进程", async () => {
  const spawns: Array<{ command: string; args: string[]; options: unknown }> = [];
  let unrefCount = 0;
  const result = await scheduleGatewayRestartHandoff(
    {
      packageRoot: "/home/alice/npm/lib/node_modules/@rcodex-lab/gateway",
      nodePath: "/usr/bin/node",
      platform: "openharmony",
      homeDirectory: "/home/alice",
    },
    {
      existsSync: () => true,
      spawnDetached: (command, args, options) => {
        spawns.push({ command, args, options });
        return { unref: () => { unrefCount += 1; } };
      },
    },
  );

  assert.equal(result.kind, "openharmony-detached");
  assert.equal(result.taskName, "rcodex-gateway-update");
  assert.equal(unrefCount, 1);
  assert.deepEqual(spawns, [{
    command: "/usr/bin/node",
    args: [
      "/home/alice/npm/lib/node_modules/@rcodex-lab/gateway/dist/cli.js",
      "service",
      "restart-handoff",
    ],
    options: { cwd: "/home/alice", stdio: "ignore", detached: true },
  }]);
});
