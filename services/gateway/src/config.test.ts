import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadGatewayConfig } from "./config.js";

const packageJson = JSON.parse(readFileSync("package.json", "utf8")) as {
  version: string;
};

test("本机应用和 Claude Code 默认启用，保留显式关闭与审批限制", () => {
  const defaults = loadGatewayConfig({}, { homedir: () => "/home/alice", platform: "linux" });
  assert.deepEqual(defaults.allowedFilesystemRoots, ["/home/alice"]);
  assert.deepEqual(loadGatewayConfig({ GATEWAY_ALLOWED_PATHS: "/ /data" }).allowedFilesystemRoots, ["/data"]);
  assert.equal(defaults.allowLocalAppOpen, true);
  assert.equal(defaults.enableClaudeCode, true);
  assert.equal(defaults.claudeAutoApprove, false);
  assert.equal(loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "false" }).enableClaudeCode, false);
  for (const value of ["false", "0", " OFF "]) {
    assert.equal(loadGatewayConfig({ GATEWAY_ALLOW_LOCAL_APP_OPEN: value }).allowLocalAppOpen, false);
  }
  assert.equal(loadGatewayConfig({ GATEWAY_ALLOW_LOCAL_APP_OPEN: "yes" }).allowLocalAppOpen, true);
  assert.equal(loadGatewayConfig({ GATEWAY_ALLOW_LOCAL_APP_OPEN: "true" }).allowLocalAppOpen, true);
});

test("loadGatewayConfig 的 Claude Code 内置候选只包含当前可用模型", () => {
  const config = loadGatewayConfig({});

  assert.deepEqual(config.claudeAvailableModels, [
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-fable-5-1",
    "claude-fable-5",
    "claude-opus-4-8",
    "claude-opus-4-7",
    "claude-opus-4-6",
    "claude-sonnet-4-6",
  ]);
});

test("loadGatewayConfig 的 Codex 内置候选使用当前推荐模型", () => {
  const config = loadGatewayConfig({});

  assert.deepEqual(config.codexAvailableModels, [
    "gpt-5.5",
    "gpt-5.4-mini",
  ]);
});

test("loadGatewayConfig 未安装 Codex 时回落到占位命令且不阻断启动", () => {
  // 显式传入隔离的 HOME 与托管目录，避免宿主机已安装的托管 Codex 污染单测结果。
  const config = loadGatewayConfig(
    {
      HOME: "/nonexistent-rcodex-test-home",
      USERPROFILE: "/nonexistent-rcodex-test-home",
      GATEWAY_CODEX_RUNTIME_DIR: "/nonexistent-rcodex-test-codex-runtime",
    },
    { platform: "linux" },
  );

  // Codex 为可选按需运行时：干净环境下无托管/内置/系统 codex，
  // 配置仍须加载成功，仅能力标记为不可用。
  assert.equal(config.codexCommand, "codex");
  assert.deepEqual(config.codexCommandArgs, []);
  assert.equal(config.codexCommandDisplay, "codex (未安装)");
  assert.equal(config.codexRuntimeAvailable, false);
  assert.equal(config.codexRuntimeSource, "none");
});

test("loadGatewayConfig 将旧默认 codex 命令按未配置处理", () => {
  const config = loadGatewayConfig(
    {
      CODEX_COMMAND: "codex",
      HOME: "/nonexistent-rcodex-test-home",
      USERPROFILE: "/nonexistent-rcodex-test-home",
      GATEWAY_CODEX_RUNTIME_DIR: "/nonexistent-rcodex-test-codex-runtime",
    },
    { platform: "linux" },
  );

  // 旧默认值 "codex" 不再指向内置版本，与未配置走同一探测链。
  assert.equal(config.codexCommand, "codex");
  assert.equal(config.codexCommandDisplay, "codex (未安装)");
  assert.equal(config.codexRuntimeAvailable, false);
  assert.equal(config.codexRuntimeSource, "none");
});

test("loadGatewayConfig 支持显式 CODEX_COMMAND 覆盖与用户级 codexRuntimeDir，路径失效时自动回退", (t) => {
  const binDir = mkdtempSync(path.join(os.tmpdir(), "rcodex-config-cmd-"));
  t.after(() => rmSync(binDir, { recursive: true, force: true }));
  writeFileSync(path.join(binDir, "custom-codex.cmd"), "@echo off\r\n", { mode: 0o755 });

  const custom = loadGatewayConfig({
    CODEX_COMMAND: "custom-codex.cmd",
    PATH: binDir,
    GATEWAY_CODEX_RUNTIME_DIR: "/tmp/custom-codex-runtime",
  });

  assert.equal(custom.codexCommand, "custom-codex.cmd");
  assert.deepEqual(custom.codexCommandArgs, []);
  assert.equal(custom.codexCommandDisplay, "custom-codex.cmd");
  assert.equal(custom.codexRuntimeAvailable, true);
  assert.equal(custom.codexRuntimeSource, "env");
  assert.match(custom.codexRuntimeDir?.replaceAll("\\", "/") ?? "", /\/tmp\/custom-codex-runtime$/);

  const stale = loadGatewayConfig(
    {
      CODEX_COMMAND: "/nonexistent/openai.chatgpt-26.609.30741/codex.exe",
      HOME: "/nonexistent-rcodex-test-home",
      USERPROFILE: "/nonexistent-rcodex-test-home",
      PATH: "",
      GATEWAY_CODEX_RUNTIME_DIR: "/nonexistent-rcodex-test-codex-runtime",
    },
    { platform: "linux" },
  );
  assert.equal(stale.codexRuntimeAvailable, false);
  assert.equal(stale.codexRuntimeSource, "none");
});

test("loadGatewayConfig 默认将 codexRuntimeDir 放到用户级插件目录", () => {
  const config = loadGatewayConfig({ HOME: "/home/alice", USERPROFILE: "/home/alice" }, { platform: "linux" });

  assert.equal(config.codexRuntimeDir, "/home/alice/.rcodex/gateway/plugins/codex");
});

test("loadGatewayConfig 会把 Claude Code 配置模型和内置候选去重合并", () => {
  const config = loadGatewayConfig({
    CLAUDE_AVAILABLE_MODELS: "claude-opus-4-6 claude-fable-5",
  });

  assert.deepEqual(config.claudeAvailableModels, [
    "claude-opus-4-6",
    "claude-fable-5",
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-fable-5-1",
    "claude-opus-4-8",
    "claude-opus-4-7",
    "claude-sonnet-4-6",
  ]);
});

test("loadGatewayConfig 会读取 Codex app-server 启动超时", () => {
  assert.equal(loadGatewayConfig({}).codexAppServerStartupTimeoutMs, 60_000);
  assert.equal(
    loadGatewayConfig({ CODEX_APP_SERVER_STARTUP_TIMEOUT_MS: "120000" })
      .codexAppServerStartupTimeoutMs,
    120_000,
  );
  assert.equal(
    loadGatewayConfig({ CODEX_APP_SERVER_STARTUP_TIMEOUT_MS: "0" })
      .codexAppServerStartupTimeoutMs,
    60_000,
  );
});

test("loadGatewayConfig 事件历史默认执行清理并允许显式演练", () => {
  assert.deepEqual(loadGatewayConfig({}).eventHistoryRetention, {
    retentionDays: 90,
    maxBackupBytes: 8 * 1_024 * 1_024 * 1_024,
    maxBackupBytesPerSession: 1 * 1_024 * 1_024 * 1_024,
    scanIntervalMs: 6 * 60 * 60 * 1_000,
    dryRun: false,
  });
  assert.equal(loadGatewayConfig({ GATEWAY_EVENT_HISTORY_RETENTION_DRY_RUN: "true" }).eventHistoryRetention.dryRun, true);
});

test("loadGatewayConfig 支持显式调整或关闭事件历史限制", () => {
  assert.deepEqual(
    loadGatewayConfig({
      GATEWAY_EVENT_HISTORY_RETENTION_DAYS: "0",
      GATEWAY_EVENT_HISTORY_BACKUP_MAX_BYTES: "2048",
      GATEWAY_EVENT_HISTORY_BACKUP_MAX_BYTES_PER_SESSION: "1024",
      GATEWAY_EVENT_HISTORY_RETENTION_SCAN_INTERVAL_MS: "60000",
      GATEWAY_EVENT_HISTORY_RETENTION_DRY_RUN: "false",
    }).eventHistoryRetention,
    {
      retentionDays: 0,
      maxBackupBytes: 2048,
      maxBackupBytesPerSession: 1024,
      scanIntervalMs: 60_000,
      dryRun: false,
    },
  );
  assert.equal(
    loadGatewayConfig({
      GATEWAY_EVENT_HISTORY_BACKUP_MAX_BYTES: "invalid",
    }).eventHistoryRetention.maxBackupBytes,
    8 * 1_024 * 1_024 * 1_024,
  );
});

test("loadGatewayConfig 默认使用公网版本源", () => {
  assert.equal(
    loadGatewayConfig({}).updateManifestUrl,
    "https://dl.rcodex.org/rcodex/version.json",
  );
});

test("定时任务内部工具固定使用 loopback 地址并跟随 Gateway 端口", () => {
  assert.equal(
    loadGatewayConfig({ GATEWAY_PORT: "9876" }).scheduleInternalUrl,
    "http://127.0.0.1:9876/internal/schedule-tools",
  );
  assert.throws(
    () => loadGatewayConfig({
      GATEWAY_SCHEDULE_INTERNAL_URL:
        "https://gateway.example.com/internal/schedule-tools",
    }),
    /schedule_internal_url_must_be_loopback/,
  );
});

test("loadGatewayConfig 在仓库运行时优先沿用仓库数据目录", () => {
  const repositoryDataDirectory = process.cwd() + "/data";
  assert.equal(
    loadGatewayConfig(
      {},
      {
        existsSync: (candidate) =>
          candidate === repositoryDataDirectory,
      },
    ).dataDir,
    repositoryDataDirectory,
  );
});

test("日常助手目录默认位于用户目录且不落到仓库数据目录", () => {
  const config = loadGatewayConfig(
    { HOME: "/home/alice" },
    {
      platform: "linux",
      homedir: () => "/home/alice",
      existsSync: () => true,
    },
  );

  assert.equal(
    config.assistantSessionDataDir,
    "/home/alice/.rcodex/gateway/assistant-sessions",
  );
  assert.notEqual(config.assistantSessionDataDir, config.dataDir);
});

test("日常助手目录支持用户级显式配置", () => {
  const config = loadGatewayConfig(
    {
      USERPROFILE: "C:\\Users\\alice",
      GATEWAY_ASSISTANT_DATA_DIR: "assistant-runtime",
    },
    {
      platform: "win32",
      homedir: () => "C:\\Users\\alice",
      existsSync: () => false,
    },
  );

  assert.equal(
    config.assistantSessionDataDir,
    "C:\\Users\\alice\\assistant-runtime",
  );
});

test("PI Agent 运行时目录默认位于用户级插件目录", () => {
  const config = loadGatewayConfig(
    { HOME: "/home/alice" },
    {
      platform: "linux",
      existsSync: () => false,
    },
  );

  assert.equal(
    config.piAgentRuntimeDir,
    "/home/alice/.rcodex/gateway/plugins/pi-agent",
  );
  assert.notEqual(config.piAgentRuntimeDir, config.dataDir);
});

test("PI Agent 运行时目录支持用户级显式配置", () => {
  const config = loadGatewayConfig(
    {
      USERPROFILE: "C:\\Users\\alice",
      GATEWAY_PI_AGENT_RUNTIME_DIR: "D:\\rCodex\\pi-agent-runtime",
    },
    { platform: "win32" },
  );

  assert.equal(
    config.piAgentRuntimeDir,
    "D:\\rCodex\\pi-agent-runtime",
  );
});

test("loadGatewayConfig 使用 npm 包版本并忽略旧 env 版本", () => {
  assert.equal(
    loadGatewayConfig({ GATEWAY_VERSION: "0.0.1" }).gatewayVersion,
    packageJson.version,
  );
});

test("loadGatewayConfig 缺少认证环境变量时生成临时随机凭据", () => {
  const generated = ["generated-password", "generated-token"];
  const config = loadGatewayConfig(
    {},
    {
      randomUsername: () => "rcodex-generated",
      randomCredential: () => generated.shift() ?? "unexpected",
    },
  );

  assert.equal(config.authUsername, "rcodex-generated");
  assert.equal(config.authPassword, "generated-password");
  assert.equal(config.authToken, "generated-token");
  assert.equal(config.authPasswordGenerated, true);
  assert.equal(config.authTokenGenerated, true);
});

test("loadGatewayConfig 保留显式认证凭据", () => {
  const config = loadGatewayConfig({
    GATEWAY_AUTH_USERNAME: "operator",
    GATEWAY_AUTH_PASSWORD: "configured-password",
    GATEWAY_AUTH_TOKEN: "configured-token",
  });

  assert.equal(config.authUsername, "operator");
  assert.equal(config.authPassword, "configured-password");
  assert.equal(config.authToken, "configured-token");
  assert.equal(config.authPasswordGenerated, false);
  assert.equal(config.authTokenGenerated, false);
});

test("loadGatewayConfig 在 Windows 下不会把 Codex 配置解析到 System32", () => {
  const config = loadGatewayConfig(
    {
      USERPROFILE: "C:\\Users\\alice",
      SystemRoot: "C:\\Windows",
    },
    {
      platform: "win32",
      homedir: () => "C:\\Windows\\System32",
    },
  );

  assert.equal(
    config.codexConfigPath,
    "C:\\Users\\alice\\.codex\\config.toml",
  );
  assert.equal(config.claudeHomePath, "C:\\Users\\alice\\.claude");
});

test("loadGatewayConfig 将 Windows 相对 CODEX_HOME 固定到用户目录", () => {
  const config = loadGatewayConfig(
    {
      USERPROFILE: "C:\\Users\\alice",
      CODEX_HOME: "custom-codex",
      CLAUDE_HOME: "custom-claude",
    },
    {
      platform: "win32",
      homedir: () => "C:\\Windows\\System32",
    },
  );

  assert.equal(
    config.codexConfigPath,
    "C:\\Users\\alice\\custom-codex\\config.toml",
  );
  assert.equal(
    config.claudeHomePath,
    "C:\\Users\\alice\\custom-claude",
  );
});

test("loadGatewayConfig 默认使用官方 Relay 服务地址", () => {
  const config = loadGatewayConfig({}, {
    existsSync: () => false,
    randomUsername: () => "random-user",
    randomCredential: () => "random-secret",
  });
  assert.equal(config.relay, undefined);
  assert.equal(config.relayServiceUrl, "wss://relay.rcodex.org/relay/gateway");
});

test("loadGatewayConfig 只需 Relay 服务地址即可准备自动注册", () => {
  const config = loadGatewayConfig({
    GATEWAY_RELAY_URL: "wss://relay.example.com/relay/gateway",
  }, {
    existsSync: () => false,
    randomUsername: () => "random-user",
    randomCredential: () => "random-secret",
  });
  assert.equal(config.relayServiceUrl, "wss://relay.example.com/relay/gateway");
  assert.equal(config.relay, undefined);
});

test("loadGatewayConfig 加载完整 Relay 配置", () => {
  const config = loadGatewayConfig({
    GATEWAY_RELAY_URL: "wss://relay.example.com/relay/gateway",
    GATEWAY_RELAY_GATEWAY_ID: "gw-1234567890abcdef",
    GATEWAY_RELAY_GATEWAY_TOKEN: "gateway-token-value",
    GATEWAY_RELAY_PUBLIC_BASE_URL: "https://relay.rcodex.org/gw-1234567890abcdef",
  }, {
    existsSync: () => false,
    randomUsername: () => "random-user",
    randomCredential: () => "random-secret",
  });
  assert.deepEqual(config.relay, {
    url: "wss://relay.example.com/relay/gateway",
    gatewayId: "gw-1234567890abcdef",
    gatewayToken: "gateway-token-value",
    publicBaseUrl: "https://relay.rcodex.org/gw-1234567890abcdef",
  });
  assert.equal(config.relayServiceUrl, "wss://relay.example.com/relay/gateway");
});

test("loadGatewayConfig 拒绝不完整或非 HTTPS 的公网 Relay 配置", () => {
  assert.throws(() => loadGatewayConfig({
    GATEWAY_RELAY_URL: "ws://relay.example.com/relay/gateway",
    GATEWAY_RELAY_GATEWAY_ID: "gw-1234567890abcdef",
    GATEWAY_RELAY_GATEWAY_TOKEN: "gateway-token-value",
    GATEWAY_RELAY_PUBLIC_BASE_URL: "https://gateway.relay.example.com",
  }), /gateway_relay_url_invalid/);
  assert.throws(() => loadGatewayConfig({
    GATEWAY_RELAY_URL: "wss://relay.example.com/relay/gateway",
    GATEWAY_RELAY_GATEWAY_ID: "invalid",
    GATEWAY_RELAY_GATEWAY_TOKEN: "gateway-token-value",
    GATEWAY_RELAY_PUBLIC_BASE_URL: "https://gateway.relay.example.com",
  }), /gateway_relay_gateway_id_invalid/);
  assert.throws(() => loadGatewayConfig({
    GATEWAY_RELAY_URL: "wss://relay.example.com/relay/gateway",
    GATEWAY_RELAY_GATEWAY_ID: "gw-1234567890abcdef",
    GATEWAY_RELAY_GATEWAY_TOKEN: "gateway-token-value",
    GATEWAY_RELAY_PUBLIC_BASE_URL: "http://relay.rcodex.org/gw-1234567890abcdef",
  }), /gateway_relay_public_base_url_invalid/);
  assert.throws(() => loadGatewayConfig({
    GATEWAY_RELAY_URL: "wss://relay.example.com/relay/gateway",
    GATEWAY_RELAY_GATEWAY_ID: "gw-1234567890abcdef",
    GATEWAY_RELAY_GATEWAY_TOKEN: "gateway-token-value",
    GATEWAY_RELAY_PUBLIC_BASE_URL: "https://relay.rcodex.org/gw-fedcba0987654321",
  }), /gateway_relay_public_base_url_invalid/);
  assert.throws(() => loadGatewayConfig({
    GATEWAY_RELAY_URL: "wss://relay.example.com/relay/gateway",
    GATEWAY_RELAY_GATEWAY_ID: "gw-1234567890abcdef",
    GATEWAY_RELAY_GATEWAY_TOKEN: "gateway-token-value",
    GATEWAY_RELAY_PUBLIC_BASE_URL: "https://relay.rcodex.org/admin",
  }), /gateway_relay_public_base_url_invalid/);
  assert.throws(() => loadGatewayConfig({
    GATEWAY_RELAY_URL: "wss://relay.example.com/relay/gateway",
    GATEWAY_RELAY_GATEWAY_ID: "gw-1234567890abcdef",
  }), /gateway_relay_config_incomplete/);
});

test("loadGatewayConfig 仅为本机开发允许明文 Relay", () => {
  const config = loadGatewayConfig({
    GATEWAY_RELAY_URL: "ws://127.0.0.1:18787/relay/gateway",
    GATEWAY_RELAY_GATEWAY_ID: "gw-1234567890abcdef",
    GATEWAY_RELAY_GATEWAY_TOKEN: "gateway-token-value",
    GATEWAY_RELAY_PUBLIC_BASE_URL: "http://localhost:18787/gw-1234567890abcdef",
  });
  assert.equal(config.relay?.url, "ws://127.0.0.1:18787/relay/gateway");
  assert.equal(
    config.relay?.publicBaseUrl,
    "http://localhost:18787/gw-1234567890abcdef",
  );
});
