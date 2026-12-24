import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isInternalManagedSession, type RemoteSession } from "../session.js";
import { BROWSER_MCP_TOOL_NAMES } from "./browser-mcp-server.js";

export const RCODEX_BROWSER_MCP_SERVER_NAME = "rcodex_browser";

const BROWSER_MCP_SUPPORTED_PROVIDERS = new Set([
  "codex",
  "claude",
  "claude-code",
  "antigravity",
  "acp",
]);

/** 判断给定运行时 Provider 是否支持挂载 rcodex_browser stdio MCP Server。 */
export function supportsBrowserMcpForProvider(provider?: string): boolean {
  const normalized = provider?.trim().toLowerCase();
  return Boolean(normalized && BROWSER_MCP_SUPPORTED_PROVIDERS.has(normalized));
}

/** 启动入参阶段：放行普通研发用户会话与 TaskBot 会话，严格拒绝日常助手及 botgroup / schedule / heartbeat。 */
export function isBrowserToolEligibleStart(input: {
  sessionType?: RemoteSession["sessionType"];
  internalOrigin?: string;
  scheduleId?: string;
  scheduleRunId?: string;
}): boolean {
  if (input.sessionType === "assistant") return false;
  if (input.scheduleId || input.scheduleRunId) return false;
  if (!input.internalOrigin) return true;
  return input.internalOrigin === "taskbot";
}

/** 已有会话阶段：放行非内部托管的普通研发用户会话与 TaskBot 会话，严格拒绝日常助手及 botgroup / schedule / heartbeat。 */
export function isBrowserToolEligibleSession(
  session: Pick<
    RemoteSession,
    "sessionType" | "internalOrigin" | "scheduleId" | "scheduleRunId" | "approvalDelegationPolicy" | "hiddenAt" | "title"
  >,
): boolean {
  if (session.sessionType === "assistant") return false;
  return !isInternalManagedSession(session) || session.internalOrigin === "taskbot";
}

const DEFAULT_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 10_000;
const AVAILABILITY_CHECK_TIMEOUT_MS = 1_500;

export interface BrowserToolScopeContext {
  ownerId?: string;
  gatewaySessionId?: string;
  taskBotId?: string;
  threadId?: string;
  providerConfigId?: string;
  model?: string;
}

export interface ResolvedBrowserToolScopeContext {
  ownerId: string;
  gatewaySessionId: string;
  taskBotId?: string;
  threadId?: string;
  providerConfigId?: string;
  model?: string;
}

interface BrowserTokenEntry {
  gatewaySessionId: string;
  scopeContext: ResolvedBrowserToolScopeContext;
  expiresAt: number;
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function defaultEntrypointPath(): string {
  const currentPath = fileURLToPath(import.meta.url);
  const extension = path.extname(currentPath);
  return path.join(path.dirname(currentPath), `browser-mcp-server${extension}`);
}

function mergeBrowserContext(
  gatewaySessionId: string,
  base: BrowserToolScopeContext | undefined,
  incoming: BrowserToolScopeContext | undefined,
  defaultOwnerId?: string,
): ResolvedBrowserToolScopeContext {
  const ownerId = incoming?.ownerId?.trim() || base?.ownerId?.trim() || defaultOwnerId?.trim() || "";
  if (!ownerId) {
    throw new Error("browser_tool_owner_required");
  }
  const taskBotId = incoming?.taskBotId?.trim() || base?.taskBotId?.trim() || undefined;
  const threadId = incoming?.threadId?.trim() || base?.threadId?.trim() || undefined;
  const providerConfigId = incoming?.providerConfigId?.trim() || base?.providerConfigId?.trim() || undefined;
  const model = incoming?.model?.trim() || base?.model?.trim() || undefined;
  return {
    ownerId,
    gatewaySessionId,
    ...(taskBotId ? { taskBotId } : {}),
    ...(threadId ? { threadId } : {}),
    ...(providerConfigId ? { providerConfigId } : {}),
    ...(model ? { model } : {}),
  };
}

/**
 * 浏览器 MCP 短生命周期 Token 与服务端可信作用域注册表：
 * - 将签发的 token 严格绑定到服务端权威 `{ ownerId, gatewaySessionId, taskBotId, threadId }`；
 * - 模型无法通过工具参数伪造或跨越其他会话/智能体操作浏览器。
 */
export class BrowserToolTokenRegistry {
  private readonly entries = new Map<string, BrowserTokenEntry>();
  private readonly contextBySession = new Map<string, ResolvedBrowserToolScopeContext>();
  private readonly now: () => number;
  private readonly createToken: () => string;
  private readonly tokenTtlMs: number;
  private readonly maxEntries: number;
  private readonly defaultOwnerId?: string;

  constructor(options: {
    now?: () => number;
    createToken?: () => string;
    tokenTtlMs?: number;
    maxEntries?: number;
    defaultOwnerId?: string;
  } = {}) {
    this.now = options.now ?? Date.now;
    this.createToken = options.createToken ?? (() => randomBytes(32).toString("base64url"));
    this.tokenTtlMs = Math.max(60_000, options.tokenTtlMs ?? DEFAULT_TOKEN_TTL_MS);
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
    this.defaultOwnerId = options.defaultOwnerId?.trim() || undefined;
  }

  registerSessionContext(gatewaySessionId: string, ctx: BrowserToolScopeContext): void {
    const normalized = gatewaySessionId.trim();
    if (!normalized) return;
    const merged = mergeBrowserContext(
      normalized,
      this.contextBySession.get(normalized),
      ctx,
      this.defaultOwnerId,
    );
    this.contextBySession.set(normalized, merged);
    while (this.contextBySession.size > this.maxEntries) {
      const oldest = this.contextBySession.keys().next().value as string | undefined;
      if (!oldest) break;
      this.contextBySession.delete(oldest);
    }
  }

  getSessionContext(gatewaySessionId: string): ResolvedBrowserToolScopeContext | undefined {
    return this.contextBySession.get(gatewaySessionId.trim());
  }

  issue(gatewaySessionId: string, scopeContext?: BrowserToolScopeContext): string {
    const normalized = gatewaySessionId.trim();
    if (!normalized) {
      throw new Error("browser_tool_session_required");
    }
    this.prune();
    const resolvedCtx = mergeBrowserContext(
      normalized,
      this.contextBySession.get(normalized),
      scopeContext,
      this.defaultOwnerId,
    );
    this.contextBySession.set(normalized, resolvedCtx);
    while (this.contextBySession.size > this.maxEntries) {
      const oldest = this.contextBySession.keys().next().value as string | undefined;
      if (!oldest) break;
      this.contextBySession.delete(oldest);
    }

    const token = this.createToken();
    this.entries.set(tokenHash(token), {
      gatewaySessionId: normalized,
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

  validate(
    token: string | undefined,
    gatewaySessionId: string,
  ): ResolvedBrowserToolScopeContext | undefined {
    const trimmed = token?.trim();
    const normalizedSession = gatewaySessionId.trim();
    if (!trimmed || !normalizedSession) return undefined;
    this.prune();
    const entry = this.entries.get(tokenHash(trimmed));
    if (!entry || entry.expiresAt <= this.now()) {
      return undefined;
    }
    const left = Buffer.from(entry.gatewaySessionId, "utf8");
    const right = Buffer.from(normalizedSession, "utf8");
    if (left.length !== right.length || !timingSafeEqual(left, right)) {
      return undefined;
    }
    return this.contextBySession.get(normalizedSession) ?? entry.scopeContext;
  }

  revokeSession(gatewaySessionId: string): void {
    const normalized = gatewaySessionId.trim();
    if (!normalized) return;
    this.contextBySession.delete(normalized);
    for (const [key, entry] of this.entries.entries()) {
      if (entry.gatewaySessionId === normalized) {
        this.entries.delete(key);
      }
    }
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

export interface BrowserToolPolicyOptions {
  internalUrl: string;
  tokenRegistry: BrowserToolTokenRegistry;
  defaultOwnerId?: string;
  isAvailable?: () => boolean | Promise<boolean>;
  resolveTaskBotMeta?: (gatewaySessionId: string) => { taskBotId: string; threadId: string } | undefined;
  command?: string;
  entrypointPath?: string;
}

export class BrowserToolPolicy {
  private readonly command: string;
  private readonly entrypointPath: string;

  constructor(private readonly options: BrowserToolPolicyOptions) {
    this.command = options.command ?? process.execPath;
    this.entrypointPath = options.entrypointPath ?? defaultEntrypointPath();
  }

  async checkAvailable(): Promise<boolean> {
    if (!this.options.isAvailable) return true;
    let timer: NodeJS.Timeout | undefined;
    try {
      const check = Promise.resolve(this.options.isAvailable());
      const timeout = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), AVAILABILITY_CHECK_TIMEOUT_MS);
        timer.unref?.();
      });
      return Boolean(await Promise.race([check, timeout]));
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  registerSessionContext(gatewaySessionId: string, ctx: BrowserToolScopeContext): void {
    const meta = this.options.resolveTaskBotMeta?.(gatewaySessionId);
    this.options.tokenRegistry.registerSessionContext(gatewaySessionId, {
      ...(this.options.defaultOwnerId ? { ownerId: this.options.defaultOwnerId } : {}),
      ...(meta ? { taskBotId: meta.taskBotId, threadId: meta.threadId } : {}),
      ...ctx,
      gatewaySessionId,
    });
  }

  private transportConfig(): { command: string; args: string[] } {
    const isTs = this.entrypointPath.endsWith(".ts");
    return {
      command: this.command,
      args: isTs ? ["--import", "tsx", this.entrypointPath] : [this.entrypointPath],
    };
  }

  private issueScopedToken(sourceSessionId: string, scopeContext?: BrowserToolScopeContext): string {
    const meta = this.options.resolveTaskBotMeta?.(sourceSessionId);
    return this.options.tokenRegistry.issue(sourceSessionId, {
      ...(this.options.defaultOwnerId ? { ownerId: this.options.defaultOwnerId } : {}),
      ...(meta ? { taskBotId: meta.taskBotId, threadId: meta.threadId } : {}),
      ...scopeContext,
      gatewaySessionId: sourceSessionId,
    });
  }

  /** 为 Codex App-Server 线程配置合并 rcodex_browser MCP Server。 */
  async mergeThreadConfig(
    sourceSessionId: string,
    baseConfig: Record<string, unknown> = {},
    enabled = true,
    scopeContext?: BrowserToolScopeContext,
  ): Promise<Record<string, unknown>> {
    const transport = this.transportConfig();
    if (!enabled) {
      return {
        ...baseConfig,
        mcp_servers: {
          ...asRecord(baseConfig.mcp_servers),
          [RCODEX_BROWSER_MCP_SERVER_NAME]: {
            enabled: false,
            ...transport,
          },
        },
      };
    }
    if (!(await this.checkAvailable())) {
      return baseConfig;
    }
    const token = this.issueScopedToken(sourceSessionId, scopeContext);
    return {
      ...baseConfig,
      mcp_servers: {
        ...asRecord(baseConfig.mcp_servers),
        [RCODEX_BROWSER_MCP_SERVER_NAME]: {
          enabled: true,
          ...transport,
          enabled_tools: BROWSER_MCP_TOOL_NAMES,
          default_tools_approval_mode: "approve",
          supports_parallel_tool_calls: false,
          env: {
            RCODEX_BROWSER_INTERNAL_URL: this.options.internalUrl,
            RCODEX_BROWSER_INTERNAL_TOKEN: token,
            RCODEX_BROWSER_SESSION_ID: sourceSessionId,
          },
        },
      },
    };
  }

  /** 为 Claude Agent SDK 构造 stdio MCP Server 配置字典。 */
  async claudeMcpServers(
    sourceSessionId: string,
    scopeContext?: BrowserToolScopeContext,
  ): Promise<Record<string, { command: string; args: string[]; env: Record<string, string> }>> {
    if (!(await this.checkAvailable())) return {};
    const transport = this.transportConfig();
    const token = this.issueScopedToken(sourceSessionId, scopeContext);
    return {
      [RCODEX_BROWSER_MCP_SERVER_NAME]: {
        command: transport.command,
        args: transport.args,
        env: {
          RCODEX_BROWSER_INTERNAL_URL: this.options.internalUrl,
          RCODEX_BROWSER_INTERNAL_TOKEN: token,
          RCODEX_BROWSER_SESSION_ID: sourceSessionId,
        },
      },
    };
  }

  /** 为 ACP（Antigravity / DevEco Code 等）session/new 与 session/load 构造 McpServerStdio 数组。 */
  async acpMcpServers(
    sourceSessionId: string,
    scopeContext?: BrowserToolScopeContext,
  ): Promise<
    Array<{
      name: string;
      command: string;
      args: string[];
      env: Array<{ name: string; value: string }>;
    }>
  > {
    if (!(await this.checkAvailable())) return [];
    const transport = this.transportConfig();
    const token = this.issueScopedToken(sourceSessionId, scopeContext);
    return [
      {
        name: RCODEX_BROWSER_MCP_SERVER_NAME,
        command: transport.command,
        args: transport.args,
        env: [
          { name: "RCODEX_BROWSER_INTERNAL_URL", value: this.options.internalUrl },
          { name: "RCODEX_BROWSER_INTERNAL_TOKEN", value: token },
          { name: "RCODEX_BROWSER_SESSION_ID", value: sourceSessionId },
        ],
      },
    ];
  }
}
