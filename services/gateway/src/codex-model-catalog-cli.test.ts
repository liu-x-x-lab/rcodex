import assert from "node:assert/strict";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CodexAppServerClient } from "./codex-app-server-client.js";
import { getCodexModelSupportedServiceTiers } from "./codex-model-catalog.js";
import {
  CodexProviderRuntimeConfig,
  isolatedCodexEnvironment,
  type CodexRuntimeProvider,
} from "./codex-provider-runtime-config.js";
import { loadGatewayConfig } from "./config.js";

async function availablePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  return address.port;
}

for (const type of ["codex", "openai-compatible"] as const) {
  test(`内置 CLI 能加载 ${type} 私有 Fast 目录并完成初始化和读取`,
    { timeout: 30_000 }, async (t) => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-catalog-cli-"));
      let client: CodexAppServerClient | undefined;
      try {
        const config = loadGatewayConfig({
          GATEWAY_DATA_DIR: root,
          CODEX_HOME: path.join(root, "unused-global-home"),
          CODEX_APP_SERVER_PORT: String(await availablePort()),
          CODEX_APP_SERVER_STARTUP_TIMEOUT_MS: "5000",
          CODEX_APP_SERVER_REQUEST_TIMEOUT_MS: "5000",
        });
        const provider: CodexRuntimeProvider = {
          id: "catalog-test", type, providerName: type === "codex" ? "openai" : "catalog_test",
          displayName: "Catalog test", enabled: true,
          baseUrl: type === "codex" ? "" : "http://127.0.0.1:1/v1",
          models: ["gpt-6.1-sol", "vendor-future-model"], modelsSource: "manual",
          updatedAt: "2026-10-06T00:00:00Z", order: 0,
        };
        let prepared;
        try {
          prepared = await new CodexProviderRuntimeConfig(config).prepare(provider);
          client = new CodexAppServerClient({
            ...config,
            codexCommandArgs: [...config.codexCommandArgs, ...prepared.commandOverrides],
          }, prepared.environment, {
            isolated: true,
            environment: isolatedCodexEnvironment(process.env, prepared.environment),
            // 真实 CLI 正常退出可能等待后台清理；只扩大测试预算，不强杀或复用线上实例。
            stopTimeoutMs: 10_000,
          });

          // 必须经过真实目录反序列化和 initialize；只导出 bundled 目录无法发现此错误。
          // 不创建线程或发送 turn/start，测试无需账号，也不产生在线推理请求。
          await client.start();
        } catch (error) {
          const code = error && typeof error === "object" && "code" in error
            ? String((error as { code?: unknown }).code)
            : "";
          const message = error instanceof Error ? error.message : String(error);
          if (code === "codex_not_installed" || message.includes("未启用 Codex 运行时") || message.includes("ENOENT")) {
            t.skip("当前环境未安装 Codex CLI 运行时，跳过真实 CLI 目录集成测试");
            return;
          }
          throw error;
        }
        const read = await client.readConfig();
        assert.equal(read.config?.model_provider, provider.providerName);
        if (type === "openai-compatible") {
          assert.equal(read.config?.model_catalog_json,
            path.join(prepared.homePath, "rcodex-model-catalog.json"));
          const listed = await client.request<{
            data: Array<Record<string, unknown> & { id: string }>;
            nextCursor: string | null;
          }>("model/list", { limit: 64, includeHidden: true });
          assert.deepEqual(listed.data.map((model) => model.id), provider.models);
          assert.equal(listed.nextCursor, null);
          assert.deepEqual(getCodexModelSupportedServiceTiers(listed.data[0]), ["fast"]);
          assert.deepEqual(getCodexModelSupportedServiceTiers(listed.data[1]), []);
          const catalog = JSON.parse(await fs.readFile(
            path.join(prepared.homePath, "rcodex-model-catalog.json"), "utf8"));
          assert.deepEqual(catalog.models[0].service_tiers, [
            { id: "priority", name: "Fast", description: "优先处理请求" },
          ]);
          assert.deepEqual(catalog.models[1].service_tiers, []);
        } else {
          assert.equal(read.config?.model_catalog_json ?? null, null);
        }
      } finally {
        await client?.stop();
        await fs.rm(root, { recursive: true, force: true });
      }
    });
}
