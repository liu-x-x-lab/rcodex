import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  buildClaudeCodeConfigSummary,
  buildInitialClaudeCodeConfig,
  buildClaudeCodeRuntimeConfig,
  normalizeClaudeCodeConfigInput,
  type ClaudeCodeRuntimeConfig,
  type StoredClaudeCodeConfig,
} from "./claude-code-config.js";
import type { GatewayConfig } from "./config.js";
import { GatewayPersistence } from "./persistence.js";

function config(input: Partial<GatewayConfig> = {}): GatewayConfig {
  return {
    host: "0.0.0.0",
    port: 8787,
    gatewayName: "test-gateway",
    gatewayVersion: "1.0.0",
    dataDir: "data",
    updateManifestFilePath: "../../deploy/version/version.json",
    appReleaseDirectory: "../../apps/mobile/build/app/outputs/flutter-apk",
    allowedFilesystemRoots: ["/data"],
    codexCommand: "codex",
    codexDefaultArgs: [],
    codexAvailableModels: ["gpt-5.5"],
    codexConfigPath: "/tmp/codex-config.toml",
    codexAppServerPort: 8899,
    codexAppServerStartupTimeoutMs: 60_000,
    enableClaudeCode: true,
    claudeCommand: "claude",
    claudeHomePath: "/tmp/claude",
    claudeDefaultModel: "claude-sonnet-4-6",
    claudeAvailableModels: ["claude-sonnet-4-6"],
    claudePermissionMode: "default",
    claudeAutoApprove: false,
    authUsername: "user",
    authPassword: "pass",
    authToken: "token",
    updateManifestUrl: "",
    ...input,
  };
}

function runtimeConfig(
  input: Partial<ClaudeCodeRuntimeConfig> = {},
): ClaudeCodeRuntimeConfig {
  return {
    enabled: true,
    command: "claude",
    homePath: "/tmp/claude",
    defaultModel: "claude-sonnet-4-6",
    models: ["claude-sonnet-4-6"],
    permissionMode: "default",
    autoApprove: false,
    ...input,
  };
}

test("buildClaudeCodeConfigSummary 不泄露 API Key", () => {
  const summary = buildClaudeCodeConfigSummary({
    enabled: true,
    command: "claude",
    homePath: "/tmp/claude",
    baseUrl: "https://api.example.com",
    apiKey: "secret-key",
    defaultModel: "claude-sonnet-4-6",
    models: ["claude-sonnet-4-6"],
    permissionMode: "acceptEdits",
    autoApprove: true,
    updatedAt: "2026-06-29T00:00:00.000Z",
  });

  assert.equal(summary.hasApiKey, true);
  assert.equal("apiKey" in summary, false);
});

test("normalizeClaudeCodeConfigInput 校验 Base URL 并去重模型", () => {
  const normalized = normalizeClaudeCodeConfigInput(
    {
      enabled: true,
      command: " claude ",
      homePath: " /tmp/claude ",
      baseUrl: "https://api.example.com/v1/",
      apiKey: " secret ",
      defaultModel: " claude-sonnet-4-6 ",
      models: ["claude-sonnet-4-6", "claude-sonnet-4-6", "claude-opus-4-6"],
      permissionMode: "acceptEdits",
      autoApprove: true,
    },
    runtimeConfig(),
  );

  assert.equal(normalized.baseUrl, "https://api.example.com");
  assert.deepEqual(normalized.models, ["claude-sonnet-4-6", "claude-opus-4-6"]);
  assert.equal(normalized.permissionMode, "acceptEdits");
  assert.equal(normalized.autoApprove, true);
  assert.throws(
    () =>
      normalizeClaudeCodeConfigInput(
        { baseUrl: "file:///tmp" },
        runtimeConfig(),
      ),
    /unsupported_claude_base_url/,
  );
  for (const baseUrl of [
    "https://user:pass@api.example.com",
    "https://api.example.com?token=secret",
    "https://api.example.com#secret",
  ]) {
    assert.throws(
      () => normalizeClaudeCodeConfigInput({ baseUrl }, runtimeConfig()),
      /invalid_claude_base_url/,
    );
  }
  assert.throws(
    () => normalizeClaudeCodeConfigInput(
      { baseUrl: `https://example.com/${"x".repeat(2048)}` },
      runtimeConfig(),
    ),
    /claude_base_url_too_long/,
  );
  assert.throws(
    () => normalizeClaudeCodeConfigInput(
      { apiKey: "x".repeat(16 * 1024 + 1) },
      runtimeConfig(),
    ),
    /claude_api_key_too_long/,
  );
});

test("buildClaudeCodeRuntimeConfig 兼容旧配置中的 /v1 地址", () => {
  const runtime = buildClaudeCodeRuntimeConfig(
    config(),
    {
      ...buildInitialClaudeCodeConfig(config()),
      baseUrl: "https://provider.example.com/api/v1/",
    },
  );

  assert.equal(runtime.baseUrl, "https://provider.example.com/api");
});

test("GatewayPersistence 保存和读取 Claude Code 配置并收紧权限", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-claude-config-"));
  try {
    const persistence = new GatewayPersistence(dir);
    const stored: StoredClaudeCodeConfig = {
      ...buildInitialClaudeCodeConfig(config()),
      apiKey: "secret-key",
    };

    persistence.saveClaudeCodeConfig(stored);
    await persistence.flushPendingWrites();

    assert.deepEqual(persistence.loadClaudeCodeConfig(), stored);
    assert.equal(
      statSync(path.join(dir, "claude-code-config.json")).mode & 0o777,
      0o600,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
