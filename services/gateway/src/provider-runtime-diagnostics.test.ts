import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { StoredProviderConfig } from "./provider-config.js";
import { buildProviderRuntimeDiagnostics } from "./provider-runtime-diagnostics.js";

function provider(
  type: StoredProviderConfig["type"],
  overrides: Partial<StoredProviderConfig> = {},
): StoredProviderConfig {
  const base = {
    id: `${type}-provider`,
    type,
    displayName: type,
    baseUrl: "https://provider.example.com/v1",
    apiKey: "secret-provider-key",
    models: ["model-a"],
    modelsSource: "manual" as const,
    updatedAt: "2026-09-12T00:00:00.000Z",
    order: 0,
  };

  switch (type) {
    case "codex":
    case "openai-compatible":
      return {
        ...base,
        type,
        providerName: "test-provider",
        ...overrides,
      } as StoredProviderConfig;
    case "claude-code":
      return {
        ...base,
        type,
        enabled: true,
        command: "/internal/bin/claude",
        homePath: "/internal/claude-home",
        defaultModel: "model-a",
        permissionMode: "default",
        autoApprove: false,
        ...overrides,
      } as StoredProviderConfig;
    case "pi-agent":
      return {
        ...base,
        type,
        enabled: true,
        modelProvider: "anthropic",
        defaultModel: "model-a",
        thinkingLevel: "medium",
        sessionDir: "/internal/pi-agent-runtime",
        trustMode: "workspace",
        ...overrides,
      } as StoredProviderConfig;
    case "deepseek-harness":
      return {
        ...base,
        type,
        enabled: true,
        command: "/internal/bin/dsh",
        homePath: "/internal/dsh-home",
        defaultModel: "model-a",
        ...overrides,
      } as StoredProviderConfig;
  }
}

test("统一诊断为每个 Provider 生成有界安全摘要", () => {
  const diagnostics = buildProviderRuntimeDiagnostics([
    provider("codex"),
    provider("openai-compatible", { order: 1 }),
    provider("claude-code", { order: 2 }),
    provider("pi-agent", { order: 3 }),
    provider("deepseek-harness", { order: 4 }),
  ]);

  assert.equal(diagnostics.length, 5);
  assert.deepEqual(
    diagnostics.map((item) => item.sessionProvider),
    ["codex", "codex", "claude-code", "pi-agent", "deepseek-harness"],
  );
  assert.equal(diagnostics[0]?.capabilities.actions.steer, true);

  const serialized = JSON.stringify(diagnostics);
  assert.doesNotMatch(serialized, /secret-provider-key|\/internal\/|apiKey/);
});

test("DeepSeek Harness 无密钥也可就绪且 PI Agent 标记为按需运行", () => {
  const diagnostics = buildProviderRuntimeDiagnostics([
    provider("deepseek-harness", { apiKey: undefined }),
    provider("pi-agent", { order: 1 }),
  ]);

  assert.deepEqual(
    diagnostics.map(({ type, configured, status }) => ({
      type,
      configured,
      status,
    })),
    [
      { type: "deepseek-harness", configured: true, status: "ready" },
      { type: "pi-agent", configured: true, status: "on-demand" },
    ],
  );
});

test("Claude 和 PI 未配置具体模型时仍可使用运行时默认", () => {
  const diagnostics = buildProviderRuntimeDiagnostics([
    provider("claude-code", { defaultModel: "", models: [] }),
    provider("pi-agent", { defaultModel: "", models: [], order: 1 }),
  ]);

  assert.deepEqual(
    diagnostics.map(({ type, configured, status, message }) => ({
      type,
      configured,
      status,
      message,
    })),
    [
      {
        type: "claude-code",
        configured: true,
        status: "ready",
        message: undefined,
      },
      {
        type: "pi-agent",
        configured: true,
        status: "on-demand",
        message: "首次使用时按需准备运行环境",
      },
    ],
  );
});

test("缺少必填配置时诊断标记 needs-config", () => {
  const [diagnostic] = buildProviderRuntimeDiagnostics([
    provider("openai-compatible", {
      baseUrl: "",
      apiKey: undefined,
      models: [],
    }),
  ]);

  assert.equal(diagnostic?.configured, false);
  assert.equal(diagnostic?.status, "needs-config");
  assert.match(diagnostic?.message ?? "", /服务地址/);
  assert.match(diagnostic?.message ?? "", /API 密钥/);
  assert.match(diagnostic?.message ?? "", /模型/);
});

test("统一诊断最多返回 65 项且能力对象彼此隔离", () => {
  const diagnostics = buildProviderRuntimeDiagnostics(
    Array.from({ length: 70 }, (_, index) =>
      provider("deepseek-harness", {
        id: `dsh-${index}`,
        displayName: `DSH ${index}`,
        order: index,
      })
    ),
  );

  assert.equal(diagnostics.length, 65);
  diagnostics[0]?.capabilities.runtimeConfig.permissionModes.push("full");
  assert.deepEqual(
    diagnostics[1]?.capabilities.runtimeConfig.permissionModes,
    ["ask", "full"],
  );
});

test("官方 Codex 诊断不要求兼容地址密钥或人工模型且不猜测登录状态", () => {
  const [diagnostic] = buildProviderRuntimeDiagnostics([
    provider("codex", { enabled: true, baseUrl: "", apiKey: undefined, models: [] }),
  ]);
  assert.equal(diagnostic?.configured, true);
  assert.equal(diagnostic?.status, "unknown");
  assert.equal(diagnostic?.message, undefined);
});

test("诊断路由只返回统一 Provider 项且不执行旧字段探测", () => {
  const source = readFileSync(new URL("./routes/console-api-routes.ts", import.meta.url), "utf8");
  const route = /if \(method === "GET" && url === "\/diagnostics"\) \{[\s\S]*?\n  \}\n\n  if \(method === "GET" && pathname === "\/console-api\/summary"\)/
    .exec(source)?.[0] || "";

  assert.match(route, /agentProviders:\s*\{\s*items:/);
  assert.doesNotMatch(route, /claudeCodeClient\.checkAvailability\(\)/);
  assert.doesNotMatch(route, /claudeRuntimeConfig/);
  assert.doesNotMatch(route, /agentProviders:\s*\{[\s\S]*?\bcodex:/);
  assert.doesNotMatch(route, /agentProviders:\s*\{[\s\S]*?\bclaudeCode:/);
});
