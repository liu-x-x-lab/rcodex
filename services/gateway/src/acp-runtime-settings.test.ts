import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { handleAcpRuntimeSettingsRoute } from "./acp-runtime-settings-route.js";
import {
  ACP_MAX_PROCESSES_DEFAULT,
  AcpRuntimeSettingsStore,
  parseAcpMaxProcessesEnv,
} from "./acp-runtime-settings-store.js";

test("AcpRuntimeSettingsStore 支持默认 16、环境变量兜底、4~64 校验与持久化热更新", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-acp-settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "acp-runtime-settings.json");

  // 1. 默认值为 16。
  const defaultStore = new AcpRuntimeSettingsStore(filePath);
  assert.deepEqual(defaultStore.loadSync(), {
    acpMaxProcesses: 16,
    defaultAcpMaxProcesses: ACP_MAX_PROCESSES_DEFAULT,
    deployVerificationMaxHops: 2,
    minDeployVerificationMaxHops: 1,
    maxDeployVerificationMaxHops: 30,
    defaultDeployVerificationMaxHops: 2,
    minAcpMaxProcesses: 4,
    maxAcpMaxProcesses: 64,
    source: "default",
  });

  // 2. 环境变量兜底（合法 4~64 生效，越界/非法忽略）。
  assert.equal(parseAcpMaxProcessesEnv("24"), 24);
  assert.equal(parseAcpMaxProcessesEnv("3"), undefined);
  assert.equal(parseAcpMaxProcessesEnv("65"), undefined);
  assert.equal(parseAcpMaxProcessesEnv("16.5"), undefined);

  const applied: number[] = [];
  const envStore = new AcpRuntimeSettingsStore(filePath, parseAcpMaxProcessesEnv("24"), (n) => {
    applied.push(n);
  });
  assert.equal(envStore.loadSync().acpMaxProcesses, 24);
  assert.equal(envStore.snapshot().source, "env");

  // 3. 范围校验拒绝非整数及超出 4~64 的值。
  for (const invalid of [3, 65, 0, -1, 16.5, "16", null]) {
    assert.throws(() => envStore.updateMaxProcesses(invalid), {
      code: "acp_max_processes_invalid",
      statusCode: 400,
    });
  }

  // 4. 保存合法值后触发热更新回调并覆盖环境变量，重启重新加载仍保留。
  const updated = envStore.updateMaxProcesses(32);
  assert.equal(updated.acpMaxProcesses, 32);
  assert.equal(updated.source, "persisted");
  assert.deepEqual(applied, [32]);

  const reloaded = new AcpRuntimeSettingsStore(filePath, 24);
  assert.deepEqual(reloaded.loadSync(), {
    acpMaxProcesses: 32,
    defaultAcpMaxProcesses: 16,
    deployVerificationMaxHops: 2,
    minDeployVerificationMaxHops: 1,
    maxDeployVerificationMaxHops: 30,
    defaultDeployVerificationMaxHops: 2,
    minAcpMaxProcesses: 4,
    maxAcpMaxProcesses: 64,
    source: "persisted",
  });
});

test("handleAcpRuntimeSettingsRoute 校验认证、读写与参数边界", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-acp-route-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new AcpRuntimeSettingsStore(path.join(dir, "acp-runtime-settings.json"));
  store.loadSync();

  const unauth = await handleAcpRuntimeSettingsRoute(
    {
      method: "GET",
      pathname: "/console-api/system/runtime-settings",
      authorized: false,
      readBody: async () => ({}),
    },
    store,
  );
  assert.equal(unauth?.statusCode, 401);

  const getOk = await handleAcpRuntimeSettingsRoute(
    {
      method: "GET",
      pathname: "/console-api/system/runtime-settings",
      authorized: true,
      readBody: async () => ({}),
    },
    store,
  );
  assert.equal(getOk?.statusCode, 200);
  assert.equal(getOk?.body.acpMaxProcesses, 16);

  const putBad = await handleAcpRuntimeSettingsRoute(
    {
      method: "PUT",
      pathname: "/console-api/system/runtime-settings",
      authorized: true,
      readBody: async () => ({ acpMaxProcesses: 2 }),
    },
    store,
  );
  assert.equal(putBad?.statusCode, 400);
  assert.equal(putBad?.body.error, "acp_max_processes_invalid");

  const putOk = await handleAcpRuntimeSettingsRoute(
    {
      method: "PUT",
      pathname: "/console-api/system/runtime-settings",
      authorized: true,
      readBody: async () => ({ acpMaxProcesses: 24 }),
    },
    store,
  );
  assert.equal(putOk?.statusCode, 200);
  assert.equal(putOk?.body.ok, true);
  assert.equal(putOk?.body.acpMaxProcesses, 24);
  assert.equal(putOk?.body.source, "persisted");
});

test("验收接力上限支持旧版设置、部分更新、边界检查及原子失败回退", async t => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-deploy-settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "runtime.json");
  const applied: number[] = [];
  const store = new AcpRuntimeSettingsStore(file, 24, n => applied.push(n));
  const request = (body: unknown, method = "PUT", authorized = true) =>
    handleAcpRuntimeSettingsRoute({
      method, pathname: "/console-api/system/runtime-settings", authorized, readBody: async () => body,
    }, store);
  const get = await request(null, "GET");
  assert.deepEqual(get?.body, {
    ...store.snapshot(), deployVerificationMaxHops: 2, minDeployVerificationMaxHops: 1,
    maxDeployVerificationMaxHops: 30, defaultDeployVerificationMaxHops: 2,
  });
  assert.equal((await request({ deployVerificationMaxHops: 6 }, "PUT", false))?.statusCode, 401);
  for (const body of [null, [], {}, { unrelated: 1 }]) assert.equal((await request(body))?.statusCode, 400);
  for (const n of [1, 30, 6]) {
    const result = await request({ deployVerificationMaxHops: n });
    assert.equal(result?.statusCode, 200);
    assert.equal(result.body.deployVerificationMaxHops, n);
    assert.equal(result.body.source, "env");
  }
  assert.deepEqual(applied, []);
  const reboot = new AcpRuntimeSettingsStore(file, 28).loadSync();
  assert.equal(reboot.acpMaxProcesses, 28);
  assert.equal(reboot.deployVerificationMaxHops, 6);
  const before = readFileSync(file, "utf8");
  for (const invalid of [0, 31, -1, 1.5, null, "6", true, [], {}, Infinity, NaN]) {
    const result = await request({ acpMaxProcesses: 12, deployVerificationMaxHops: invalid });
    assert.equal(result?.statusCode, 400);
    assert.equal(result.body.error, "deploy_verification_max_hops_invalid");
  }
  assert.equal((await request({ acpMaxProcesses: null, deployVerificationMaxHops: 8 }))?.statusCode, 400);
  assert.equal(readFileSync(file, "utf8"), before);
  assert.deepEqual(applied, []);
  assert.equal((await request({ acpMaxProcesses: 32 }))?.body.deployVerificationMaxHops, 6);
  assert.equal(new AcpRuntimeSettingsStore(file).loadSync().deployVerificationMaxHops, 6);
  const saved = await request({ acpMaxProcesses: 40, deployVerificationMaxHops: 8 });
  assert.equal(saved?.body.deployVerificationMaxHops, 8);
  assert.deepEqual(applied, [32, 40]);
  // 两个表单并发提交互不覆盖，独立字段以原子落盘的最新状态合并。
  await Promise.all([request({ acpMaxProcesses: 36 }), request({ deployVerificationMaxHops: 7 })]);
  const previous = store.snapshot();
  assert.equal(previous.acpMaxProcesses, 36);
  assert.equal(previous.deployVerificationMaxHops, 7);
  renameSync(file, file + ".saved");
  mkdirSync(file);
  assert.equal((await request({ acpMaxProcesses: 20, deployVerificationMaxHops: 9 }))?.statusCode, 500);
  assert.deepEqual(store.snapshot(), previous);
  assert.deepEqual(applied, [32, 40, 36]);
  assert.deepEqual(new AcpRuntimeSettingsStore(file + ".saved").loadSync(), previous);
  for (const extra of [{}, { deployVerificationMaxHops: 31 }]) {
    writeFileSync(file + ".legacy", JSON.stringify({ version: 1, acpMaxProcesses: 26, ...extra }));
    const old = new AcpRuntimeSettingsStore(file + ".legacy").loadSync();
    assert.equal(old.acpMaxProcesses, 26);
    assert.equal(old.deployVerificationMaxHops, 2);
  }
});
