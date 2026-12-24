import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DevecoCodeRuntimeInstaller,
  findDevecoCodeExecutable,
} from "./deveco-code-runtime-installer.js";

test("findDevecoCodeExecutable 拒绝不存在的显式路径并在真实可执行文件上返回 env", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rcodex-deveco-bin-"));
  t.after(async () => { await rm(dir, { recursive: true, force: true }); });

  const missingPath = path.join(dir, "missing-deveco");
  assert.equal(
    findDevecoCodeExecutable({ RCODEX_DEVECO_CODE_COMMAND: missingPath, PATH: "", HOME: dir }, "linux"),
    undefined,
  );

  const scriptPath = path.join(dir, "custom-deveco");
  fs.writeFileSync(scriptPath, `#!/bin/sh\necho "deveco-cli 1.2.3"\n`, { mode: 0o755 });
  const found = findDevecoCodeExecutable({ RCODEX_DEVECO_CODE_COMMAND: scriptPath, PATH: "", HOME: dir }, "linux");
  assert.deepEqual(found, { executable: scriptPath, source: "env" });

  // Windows 下不探测非 Windows 的沙箱路径。
  assert.equal(
    findDevecoCodeExecutable({ PATH: "", HOME: dir }, "win32"),
    undefined,
  );
});

test("DevecoCodeRuntimeInstaller 并发探测去重、遵守缓存 TTL 且过滤敏感环境变量", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rcodex-deveco-probe-"));
  t.after(async () => { await rm(dir, { recursive: true, force: true }); });

  const scriptPath = path.join(dir, "deveco");
  const envDumpPath = path.join(dir, "env.txt");
  // 假 CLI 用 /bin/sh 实现：部分平台（如 OpenHarmony）不允许 node 作为 shebang 解释器直接执行；
  // 探测子进程环境不含 PATH，只能使用 echo 内建命令落盘。
  fs.writeFileSync(
    scriptPath,
    [
      "#!/bin/sh",
      `echo "secret=\${GATEWAY_TOKEN:-}" > ${JSON.stringify(envDumpPath)}`,
      `echo "runtime=\${DEVECO_RUNTIME:-}" >> ${JSON.stringify(envDumpPath)}`,
      `echo "deveco 2.4.0"`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );

  const realInstaller = new DevecoCodeRuntimeInstaller({
    env: {
      PATH: dir,
      HOME: dir,
      GATEWAY_TOKEN: "top-secret-token",
      DEVECO_RUNTIME: "deveco-studio",
    },
    timeoutMs: 3_000,
  });

  const status = await realInstaller.getStatus();
  assert.equal(status.installed, true);
  assert.equal(status.source, "system");
  assert.equal(status.version, "2.4.0");
  const dumped = Object.fromEntries(
    fs.readFileSync(envDumpPath, "utf8").trim().split("\n").map((line) => {
      const separator = line.indexOf("=");
      return [line.slice(0, separator), line.slice(separator + 1)];
    }),
  ) as Record<string, string>;
  assert.equal(dumped.secret, "", "版本探测子进程不应接收到 Gateway 敏感密钥");
  assert.equal(dumped.runtime, "deveco-studio");

  // 并发去重与缓存 TTL 验证。
  let probeCalls = 0;
  let now = 1_000;
  const cachedInstaller = new DevecoCodeRuntimeInstaller({
    env: { RCODEX_DEVECO_CODE_COMMAND: scriptPath, PATH: "", HOME: dir },
    now: () => now,
    probeVersion: async () => {
      probeCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return `2.4.${probeCalls}`;
    },
  });

  const [first, second] = await Promise.all([
    cachedInstaller.getStatus(),
    cachedInstaller.getStatus(),
  ]);
  assert.equal(probeCalls, 1, "并发调用应复用同一次版本探测");
  assert.equal(first.version, "2.4.1");
  assert.equal(second.version, "2.4.1");

  const cached = await cachedInstaller.getStatus();
  assert.equal(probeCalls, 1);
  assert.equal(cached.version, "2.4.1");

  const forced = await cachedInstaller.getStatus(true);
  assert.equal(probeCalls, 2);
  assert.equal(forced.version, "2.4.2");

  now += 3 * 60_000;
  const expired = await cachedInstaller.getStatus();
  assert.equal(probeCalls, 3);
  assert.equal(expired.version, "2.4.3");
});
