import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadGatewayEnvFile, writeGatewayEnvValue } from "./gateway-env.js";

test("Gateway 加载 env 后记录真实配置文件路径", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "rcodex-gateway-env-"));
  const envPath = path.join(directory, "gateway.env");
  const targetEnv: NodeJS.ProcessEnv = {
    GATEWAY_PORT: "8787",
  };
  try {
    await writeFile(envPath, [
      "GATEWAY_PORT=9999",
      "GATEWAY_NAME=test-gateway",
      "",
    ].join("\n"), "utf8");

    await loadGatewayEnvFile(envPath, targetEnv);

    assert.equal(targetEnv.GATEWAY_PORT, "8787");
    assert.equal(targetEnv.GATEWAY_NAME, "test-gateway");
    assert.equal(targetEnv.RCODEX_GATEWAY_ENV, envPath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("写 Gateway env 时创建父目录并串行保留最后一次更新", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "rcodex-gateway-env-write-"));
  const envPath = path.join(directory, "nested", "gateway.env");
  try {
    await Promise.all([
      writeGatewayEnvValue(envPath, "GATEWAY_ALLOW_LOCAL_APP_OPEN", "true"),
      writeGatewayEnvValue(envPath, "GATEWAY_ALLOW_LOCAL_APP_OPEN", "false"),
    ]);
    const content = await readFile(envPath, "utf8");
    assert.match(content, /GATEWAY_ALLOW_LOCAL_APP_OPEN=false/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
