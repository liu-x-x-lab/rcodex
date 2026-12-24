import { EventEmitter } from "node:events";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import {
  ClaudeCodeConfigService,
  buildClaudeCodeFlagSettings,
  buildClaudeCodeProcessEnv,
} from "./claude-code-config-service.js";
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

function withService(
  run: (
    service: ClaudeCodeConfigService,
    persistence: GatewayPersistence,
  ) => Promise<void> | void,
): Promise<void> | void {
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-claude-service-"));
  const persistence = new GatewayPersistence(dir);
  const service = new ClaudeCodeConfigService(config(), persistence);
  const result = run(service, persistence);
  if (result && typeof result.then === "function") {
    return result.finally(() => rmSync(dir, { recursive: true, force: true }));
  }

  rmSync(dir, { recursive: true, force: true });
}

test("ClaudeCodeConfigService 初始化配置文件并保存时脱敏", () => {
  withService((service) => {
    const initial = service.getSummary();
    assert.equal(initial?.command, "claude");
    assert.equal(initial?.hasApiKey, false);
  });
});

test("ClaudeCodeConfigService 保存 API Key，留空复用，clearApiKey 清空", async () => {
  await withService(async (service) => {
    await service.save({
      apiKey: "secret-key",
      models: ["claude-sonnet-4-6"],
    });
    assert.equal(service.getSummary()?.hasApiKey, true);
    assert.equal(service.getRuntimeConfig().apiKey, "secret-key");

    await service.save({
      apiKey: "",
      models: ["claude-opus-4-6"],
    });
    assert.equal(service.getRuntimeConfig().apiKey, "secret-key");

    await service.save({
      clearApiKey: true,
      models: ["claude-opus-4-6"],
    });
    assert.equal(service.getSummary()?.hasApiKey, false);
    assert.equal(service.getRuntimeConfig().apiKey, undefined);
  });
});

test("buildClaudeCodeProcessEnv 注入 Claude Code 运行时环境", () => {
  const env = buildClaudeCodeProcessEnv(
    {
      enabled: true,
      command: "claude",
      homePath: "/tmp/claude-home",
      baseUrl: "https://api.example.com",
      apiKey: "secret-key",
      defaultModel: "claude-sonnet-4-6",
      models: ["claude-sonnet-4-6"],
      permissionMode: "default",
      autoApprove: false,
    },
    {
      PATH: "/bin",
      CLAUDE_CONFIG_DIR: "/tmp/old-claude",
      ANTHROPIC_AUTH_TOKEN: "old-auth-token",
      ANTHROPIC_BASE_URL: "https://old.example.com/v1",
      ANTHROPIC_API_KEY: "old-api-key",
    },
  );

  assert.equal(env.CLAUDE_CONFIG_DIR, "/tmp/claude-home");
  assert.equal(
    env.CLAUDE_AGENT_SDK_CLIENT_APP,
    "rcodex-gateway/claude-code-provider",
  );
  assert.equal(env.ANTHROPIC_API_KEY, "secret-key");
  assert.equal(env.ANTHROPIC_BASE_URL, "https://api.example.com");
  assert.equal(env.ANTHROPIC_AUTH_TOKEN, undefined);
  assert.equal(env.PATH, "/bin");
});

test("buildClaudeCodeProcessEnv 主目录留空时不传 CLAUDE_CONFIG_DIR", () => {
  for (const homePath of ["", "  ", undefined as unknown as string]) {
    const env = buildClaudeCodeProcessEnv({
      enabled: true, command: "claude", homePath, defaultModel: "", models: [],
      permissionMode: "default", autoApprove: false,
    }, { PATH: "/bin", CLAUDE_CONFIG_DIR: "/tmp/old-claude" });
    assert.equal("CLAUDE_CONFIG_DIR" in env, false);
  }
});

test("buildClaudeCodeProcessEnv 不继承未配置的 Anthropic Provider 环境", () => {
  const env = buildClaudeCodeProcessEnv(
    {
      enabled: true,
      command: "claude",
      homePath: "/tmp/claude-home",
      defaultModel: "claude-sonnet-4-6",
      models: ["claude-sonnet-4-6"],
      permissionMode: "default",
      autoApprove: false,
    },
    {
      PATH: "/bin",
      ANTHROPIC_AUTH_TOKEN: "old-auth-token",
      ANTHROPIC_BASE_URL: "https://old.example.com/v1",
      ANTHROPIC_API_KEY: "old-api-key",
    },
  );

  assert.equal(env.ANTHROPIC_AUTH_TOKEN, undefined);
  assert.equal(env.ANTHROPIC_BASE_URL, undefined);
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.CLAUDE_CONFIG_DIR, "/tmp/claude-home");
});

test("testDraft 使用已保存 API Key 运行连接测试", async () => {
  let capturedEnv: NodeJS.ProcessEnv | undefined;
  const dir = mkdtempSync(path.join(tmpdir(), "rcodex-claude-test-"));
  try {
    const service = new ClaudeCodeConfigService(
      config(),
      new GatewayPersistence(dir),
      {
        spawnCommand: ((
          _command: string,
          _args: string[],
          options: { env?: NodeJS.ProcessEnv },
        ) => {
          capturedEnv = options.env;
          const child = new EventEmitter() as EventEmitter & {
            stdout: PassThrough;
            stderr: PassThrough;
            kill: () => void;
          };
          child.stdout = new PassThrough();
          child.stderr = new PassThrough();
          child.kill = () => {};
          process.nextTick(() => {
            child.stdout.write("claude 1.0.0");
            child.emit("exit", 0);
          });
          return child;
        }) as never,
      },
    );
    await service.save({
      apiKey: "secret-key",
      baseUrl: "https://api.example.com",
      models: ["claude-sonnet-4-6"],
    });

    const result = await service.testDraft({
      apiKey: "",
      models: ["claude-sonnet-4-6"],
    });

    assert.equal(result.ok, true);
    assert.equal(capturedEnv?.ANTHROPIC_API_KEY, "secret-key");
    assert.equal(capturedEnv?.ANTHROPIC_BASE_URL, "https://api.example.com");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Claude flag 层设置锁定 Provider 地址与密钥，未配置时沿用 CLI 自身配置", () => {
  const base = {
    enabled: true,
    command: "claude",
    homePath: "/tmp/claude-home",
    defaultModel: "",
    models: [],
    permissionMode: "default" as const,
    autoApprove: false,
  };
  assert.equal(buildClaudeCodeFlagSettings(base), undefined);
  assert.deepEqual(
    buildClaudeCodeFlagSettings({ ...base, baseUrl: "https://api.example.com/" }),
    { env: { ANTHROPIC_BASE_URL: "https://api.example.com" } },
  );
  // 配置密钥时清空用户设置里的 Bearer Token 与 apiKeyHelper，避免请求带上另一套凭据。
  assert.deepEqual(
    buildClaudeCodeFlagSettings({ ...base, apiKey: " secret " }),
    { env: { ANTHROPIC_API_KEY: "secret", ANTHROPIC_AUTH_TOKEN: "" }, apiKeyHelper: "" },
  );
});
