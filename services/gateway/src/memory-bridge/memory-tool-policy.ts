import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { MemoryScopeContext } from "./memory-bridge-types.js";
import { MEMORY_MCP_TOOL_NAMES } from "./memory-mcp-server.js";

export const RCODEX_MEMORY_MCP_SERVER_NAME = "rcodex_memory";

const MEMORY_MCP_SUPPORTED_PROVIDERS = new Set([
  "codex",
  "claude",
  "claude-code",
  "antigravity",
  "acp",
]);

/** 判断给定运行时 Provider 是否支持挂载 rcodex_memory MCP 按需检索工具。 */
export function supportsMemoryMcpForProvider(provider?: string): boolean {
  const normalized = provider?.trim().toLowerCase();
  return Boolean(normalized && MEMORY_MCP_SUPPORTED_PROVIDERS.has(normalized));
}

const DEFAULT_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 10_000;

interface MemoryTokenEntry {
  sourceSessionId: string;
  scopeContext: MemoryScopeContext;
  expiresAt: number;
  revoked?: boolean;
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function defaultEntrypointPath(): string {
  const currentPath = fileURLToPath(import.meta.url);
  const extension = path.extname(currentPath);
  return path.join(path.dirname(currentPath), `memory-mcp-server${extension}`);
}

/**
 * 内存短生命周期 Token 与服务端作用域注册表：
 * 将会签发的 token 严格绑定到 sourceSessionId 与服务端可信 MemoryScopeContext，
 * 防止模型通过工具参数伪造 botId/groupId/projectId 越权读写。
 */
export type MemoryTokenValidationResult =
  | { status: "ok"; context: MemoryScopeContext }
  | { status: "revoked" }
  | { status: "unauthorized" };

export class MemoryToolTokenRegistry {
  private readonly entries = new Map<string, MemoryTokenEntry>();
  private readonly contextBySession = new Map<string, MemoryScopeContext>();
  private readonly revokedSessions = new Set<string>();
  private readonly now: () => number;
  private readonly createToken: () => string;
  private readonly tokenTtlMs: number;
  private readonly maxEntries: number;

  constructor(options: {
    now?: () => number;
    createToken?: () => string;
    tokenTtlMs?: number;
    maxEntries?: number;
  } = {}) {
    this.now = options.now ?? Date.now;
    this.createToken = options.createToken ?? (() => randomBytes(32).toString("base64url"));
    this.tokenTtlMs = Math.max(60_000, options.tokenTtlMs ?? DEFAULT_TOKEN_TTL_MS);
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
  }

  registerSessionContext(sessionId: string, ctx: MemoryScopeContext): void {
    const normalized = sessionId.trim();
    if (!normalized) return;
    this.contextBySession.set(normalized, { ...ctx });
    while (this.contextBySession.size > this.maxEntries) {
      const oldest = this.contextBySession.keys().next().value as string | undefined;
      if (!oldest) break;
      this.contextBySession.delete(oldest);
    }
  }

  getSessionContext(sessionId: string): MemoryScopeContext | undefined {
    return this.contextBySession.get(sessionId.trim());
  }

  /** 吊销指定会话签发的全部 MCP Token（用于单聊/群聊切换项目绑定后立即阻断迟到工具调用）。 */
  revokeSession(sessionId: string): void {
    const normalized = sessionId.trim();
    if (!normalized) return;
    this.revokedSessions.add(normalized);
    while (this.revokedSessions.size > this.maxEntries) {
      const oldest = this.revokedSessions.values().next().value as string | undefined;
      if (!oldest) break;
      this.revokedSessions.delete(oldest);
    }
    this.contextBySession.delete(normalized);
    for (const entry of this.entries.values()) {
      if (entry.sourceSessionId === normalized) {
        entry.revoked = true;
      }
    }
  }

  isSessionRevoked(sessionId: string): boolean {
    return this.revokedSessions.has(sessionId.trim());
  }

  issue(sourceSessionId: string, scopeContext?: MemoryScopeContext): string {
    const normalized = sourceSessionId.trim();
    if (!normalized) {
      throw new Error("memory_tool_session_required");
    }
    this.revokedSessions.delete(normalized);
    this.prune();
    if (scopeContext) {
      this.registerSessionContext(normalized, scopeContext);
    }
    const resolvedCtx = scopeContext ?? this.contextBySession.get(normalized) ?? {};
    const token = this.createToken();
    this.entries.set(tokenHash(token), {
      sourceSessionId: normalized,
      scopeContext: { ...resolvedCtx },
      expiresAt: this.now() + this.tokenTtlMs,
    });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (!oldest) break;
      this.entries.delete(oldest);
    }
    return token;
  }

  validateDetailed(token: string | undefined, sourceSessionId: string): MemoryTokenValidationResult {
    const trimmed = token?.trim();
    const normalizedSession = sourceSessionId.trim();
    if (!trimmed || !normalizedSession) return { status: "unauthorized" };
    this.prune();
    const key = tokenHash(trimmed);
    const entry = this.entries.get(key);
    if (!entry || entry.expiresAt <= this.now()) {
      return { status: "unauthorized" };
    }
    const left = Buffer.from(entry.sourceSessionId, "utf8");
    const right = Buffer.from(normalizedSession, "utf8");
    if (left.length !== right.length || !timingSafeEqual(left, right)) {
      return { status: "unauthorized" };
    }
    if (entry.revoked || this.revokedSessions.has(normalizedSession)) {
      return { status: "revoked" };
    }
    return {
      status: "ok",
      context: this.contextBySession.get(normalizedSession) ?? entry.scopeContext,
    };
  }

  validate(token: string | undefined, sourceSessionId: string): MemoryScopeContext | undefined {
    const res = this.validateDetailed(token, sourceSessionId);
    return res.status === "ok" ? res.context : undefined;
  }

  private prune(): void {
    const now = this.now();
    for (const [key, entry] of this.entries.entries()) {
      if (entry.expiresAt <= now) {
        this.entries.delete(key);
      }
    }
  }
}

export interface MemoryToolPolicyOptions {
  internalUrl: string;
  tokenRegistry: MemoryToolTokenRegistry;
  command?: string;
  entrypointPath?: string;
}

export class MemoryToolPolicy {
  private readonly command: string;
  private readonly entrypointPath: string;

  constructor(private readonly options: MemoryToolPolicyOptions) {
    this.command = options.command ?? process.execPath;
    this.entrypointPath = options.entrypointPath ?? defaultEntrypointPath();
  }

  registerSessionContext(sessionId: string, ctx: MemoryScopeContext): void {
    this.options.tokenRegistry.registerSessionContext(sessionId, ctx);
  }

  private transportConfig(): { command: string; args: string[] } {
    const isTs = this.entrypointPath.endsWith(".ts");
    return {
      command: this.command,
      args: isTs ? ["--import", "tsx", this.entrypointPath] : [this.entrypointPath],
    };
  }

  /** 为 Codex App-Server 线程配置合并 rcodex_memory MCP Server。 */
  mergeThreadConfig(
    sourceSessionId: string,
    baseConfig: Record<string, unknown> = {},
    enabled = true,
    scopeContext?: MemoryScopeContext,
  ): Record<string, unknown> {
    const transport = this.transportConfig();
    if (!enabled) {
      return {
        ...baseConfig,
        mcp_servers: {
          ...asRecord(baseConfig.mcp_servers),
          [RCODEX_MEMORY_MCP_SERVER_NAME]: {
            enabled: false,
            ...transport,
          },
        },
      };
    }
    const token = this.options.tokenRegistry.issue(sourceSessionId, scopeContext);
    return {
      ...baseConfig,
      mcp_servers: {
        ...asRecord(baseConfig.mcp_servers),
        [RCODEX_MEMORY_MCP_SERVER_NAME]: {
          enabled: true,
          ...transport,
          enabled_tools: MEMORY_MCP_TOOL_NAMES,
          default_tools_approval_mode: "approve",
          supports_parallel_tool_calls: true,
          env: {
            RCODEX_MEMORY_INTERNAL_URL: this.options.internalUrl,
            RCODEX_MEMORY_INTERNAL_TOKEN: token,
            RCODEX_MEMORY_SESSION_ID: sourceSessionId,
          },
        },
      },
    };
  }

  /** 为 Claude Agent SDK 构造 stdio MCP Server 配置字典。 */
  claudeMcpServers(
    sourceSessionId: string,
    scopeContext?: MemoryScopeContext,
  ): Record<string, { command: string; args: string[]; env: Record<string, string> }> {
    const transport = this.transportConfig();
    const token = this.options.tokenRegistry.issue(sourceSessionId, scopeContext);
    return {
      [RCODEX_MEMORY_MCP_SERVER_NAME]: {
        command: transport.command,
        args: transport.args,
        env: {
          RCODEX_MEMORY_INTERNAL_URL: this.options.internalUrl,
          RCODEX_MEMORY_INTERNAL_TOKEN: token,
          RCODEX_MEMORY_SESSION_ID: sourceSessionId,
        },
      },
    };
  }

  /** 为 ACP（如 Antigravity / 通用 ACP）session/new 与 session/load 构造 McpServerStdio 数组。 */
  acpMcpServers(
    sourceSessionId: string,
    scopeContext?: MemoryScopeContext,
  ): Array<{
    name: string;
    command: string;
    args: string[];
    env: Array<{ name: string; value: string }>;
  }> {
    const transport = this.transportConfig();
    const token = this.options.tokenRegistry.issue(sourceSessionId, scopeContext);
    return [
      {
        name: RCODEX_MEMORY_MCP_SERVER_NAME,
        command: transport.command,
        args: transport.args,
        env: [
          { name: "RCODEX_MEMORY_INTERNAL_URL", value: this.options.internalUrl },
          { name: "RCODEX_MEMORY_INTERNAL_TOKEN", value: token },
          { name: "RCODEX_MEMORY_SESSION_ID", value: sourceSessionId },
        ],
      },
    ];
  }
}
