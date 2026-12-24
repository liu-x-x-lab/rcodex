import { spawn } from "node:child_process";
import {
  buildInitialClaudeCodeConfig,
  normalizeClaudeCodeBaseUrl,
} from "./claude-code-config.js";
import {
  buildClaudeCodeConfigSummary,
  buildClaudeCodeRuntimeConfig,
  normalizeClaudeCodeConfigInput,
  type ClaudeCodeConfigInput,
  type ClaudeCodeConfigSummary,
  type ClaudeCodeRuntimeConfig,
  type StoredClaudeCodeConfig,
} from "./claude-code-config.js";
import type { GatewayConfig } from "./config.js";
import type { GatewayPersistence } from "./persistence.js";

const CLAUDE_CONFIG_TEST_TIMEOUT_MS = 5000;

export interface ClaudeCodeConfigTestResult {
  ok: boolean;
  command: string;
  version?: string;
  message?: string;
}

interface TestClaudeCodeConfigOptions {
  spawnCommand?: typeof spawn;
  timeoutMs?: number;
}

export async function testClaudeCodeConfig(
  config: ClaudeCodeRuntimeConfig,
  options: TestClaudeCodeConfigOptions = {},
): Promise<ClaudeCodeConfigTestResult> {
  if (!config.enabled) {
    return {
      ok: false,
      command: config.command,
      message: "claude_code_disabled",
    };
  }

  const spawnCommand = options.spawnCommand ?? spawn;
  return new Promise((resolve) => {
    const child = spawnCommand(config.command, ["--version"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: buildClaudeCodeProcessEnv(config),
    });
    let settled = false;
    let output = "";
    let errorOutput = "";
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      child.kill();
      resolve({
        ok: false,
        command: config.command,
        message: "claude_code_test_timeout",
      });
    }, options.timeoutMs ?? CLAUDE_CONFIG_TEST_TIMEOUT_MS);

    child.stdout?.on("data", (chunk) => {
      output += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk) => {
      errorOutput += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        command: config.command,
        message: error.message,
      });
    });
    child.on("exit", (code) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        command: config.command,
        version: output.trim() || undefined,
        message:
          code === 0
            ? undefined
            : errorOutput.trim() || `claude --version exitCode=${code ?? -1}`,
      });
    });
  });
}

export function buildClaudeCodeProcessEnv(
  config: ClaudeCodeRuntimeConfig,
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const processEnv = { ...env };

  // Gateway 配置是 Provider 的唯一来源，不能让启动 Gateway 时继承的旧变量覆盖它。
  delete processEnv.ANTHROPIC_AUTH_TOKEN;
  delete processEnv.ANTHROPIC_BASE_URL;
  delete processEnv.ANTHROPIC_API_KEY;
  delete processEnv.CLAUDE_CONFIG_DIR;

  // 空字符串会被部分 CLI 版本当成真实目录，导致读不到登录态；未配置时不传，使用 CLI 默认目录。
  const homePath = config.homePath?.trim();
  if (homePath) processEnv.CLAUDE_CONFIG_DIR = homePath;
  processEnv.CLAUDE_AGENT_SDK_CLIENT_APP =
    "rcodex-gateway/claude-code-provider";

  const apiKey = config.apiKey?.trim();
  if (apiKey) {
    processEnv.ANTHROPIC_API_KEY = apiKey;
  }

  const baseUrl = normalizeClaudeCodeBaseUrl(config.baseUrl);
  if (baseUrl) {
    processEnv.ANTHROPIC_BASE_URL = baseUrl;
  }

  return processEnv;
}

/** Claude CLI 加载的设置层级：与终端里直接运行 claude 时一致。 */
export const CLAUDE_CODE_SETTING_SOURCES = ["user", "project", "local"] as const;

// 用 type 而非 interface：SDK 的 Settings 带索引签名，interface 无法直接赋值。
export type ClaudeCodeFlagSettings = {
  env: Record<string, string>;
  apiKeyHelper?: string;
};

/**
 * 加载用户级设置后，~/.claude/settings.json 的 env / apiKeyHelper 会覆盖进程环境变量，
 * 让 Provider 地址和密钥被用户本机旧配置顶替。flag 层（等价 --settings）优先级高于
 * user/project/local，这里把 Provider 的连接信息锁进 flag 层。
 * 未配置地址或密钥时不写入对应项，沿用 CLI 自身的登录态与用户设置。
 */
export function buildClaudeCodeFlagSettings(
  config: ClaudeCodeRuntimeConfig,
): ClaudeCodeFlagSettings | undefined {
  const env: Record<string, string> = {};
  const baseUrl = normalizeClaudeCodeBaseUrl(config.baseUrl);
  if (baseUrl) {
    env.ANTHROPIC_BASE_URL = baseUrl;
  }
  const apiKey = config.apiKey?.trim();
  if (!apiKey) {
    return baseUrl ? { env } : undefined;
  }
  env.ANTHROPIC_API_KEY = apiKey;
  // 置空用户设置里的 Bearer Token 与密钥脚本，避免请求带上另一套凭据。
  env.ANTHROPIC_AUTH_TOKEN = "";
  return { env, apiKeyHelper: "" };
}

export class ClaudeCodeConfigService {
  constructor(
    private readonly config: GatewayConfig,
    private readonly persistence: GatewayPersistence,
    private readonly options: TestClaudeCodeConfigOptions = {},
  ) {
    this.persistence.ensureClaudeCodeConfig(
      buildInitialClaudeCodeConfig(config),
    );
  }

  getStoredConfig(): StoredClaudeCodeConfig | undefined {
    return this.persistence.loadClaudeCodeConfig();
  }

  getSummary(): ClaudeCodeConfigSummary | undefined {
    const stored = this.getStoredConfig();
    return stored ? buildClaudeCodeConfigSummary(stored) : undefined;
  }

  getRuntimeConfig(): ClaudeCodeRuntimeConfig {
    return buildClaudeCodeRuntimeConfig(this.config, this.getStoredConfig());
  }

  getConfiguredModels(): string[] | undefined {
    return this.getStoredConfig()?.models.slice();
  }

  async testDraft(
    input: ClaudeCodeConfigInput,
  ): Promise<ClaudeCodeConfigTestResult> {
    const previous = this.getStoredConfig();
    const normalized = normalizeClaudeCodeConfigInput(
      this.withExistingApiKey(input, previous),
      this.getRuntimeConfig(),
    );
    return testClaudeCodeConfig(
      {
        enabled: normalized.enabled,
        command: normalized.command,
        homePath: normalized.homePath,
        baseUrl: normalized.baseUrl,
        apiKey: normalized.clearApiKey ? undefined : normalized.apiKey,
        defaultModel: normalized.defaultModel,
        models: normalized.models,
        permissionMode: normalized.permissionMode,
        autoApprove: normalized.autoApprove,
      },
      this.options,
    );
  }

  async save(input: ClaudeCodeConfigInput): Promise<ClaudeCodeConfigSummary> {
    const previous = this.getStoredConfig();
    const normalized = normalizeClaudeCodeConfigInput(
      this.withExistingApiKey(input, previous),
      this.getRuntimeConfig(),
    );
    const stored: StoredClaudeCodeConfig = {
      enabled: normalized.enabled,
      command: normalized.command,
      homePath: normalized.homePath,
      baseUrl: normalized.baseUrl,
      apiKey: normalized.clearApiKey ? undefined : normalized.apiKey,
      defaultModel: normalized.defaultModel,
      models: normalized.models,
      permissionMode: normalized.permissionMode,
      autoApprove: normalized.autoApprove,
      updatedAt: new Date().toISOString(),
    };

    this.persistence.saveClaudeCodeConfig(stored);
    return buildClaudeCodeConfigSummary(stored);
  }

  private withExistingApiKey(
    input: ClaudeCodeConfigInput,
    previous: StoredClaudeCodeConfig | undefined,
  ): ClaudeCodeConfigInput {
    if (
      input.clearApiKey === true ||
      (typeof input.apiKey === "string" && input.apiKey.trim())
    ) {
      return input;
    }

    return {
      ...input,
      apiKey: previous?.apiKey,
    };
  }
}
