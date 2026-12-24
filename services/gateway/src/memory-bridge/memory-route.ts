import type {
  MemoryBridge,
  MemoryProposalInput,
  MemoryProposalKind,
  MemoryScope,
  MemoryScopeContext,
} from "./memory-bridge-types.js";
import { redactMemorySecrets } from "../gateway-memory-validation.js";
import type { MemoryMcpOperation } from "./memory-mcp-server.js";
import type { MemoryToolTokenRegistry } from "./memory-tool-policy.js";
import type {
  MemoryToolCallName,
  MemoryToolCallStatus,
  MemoryToolCallTrace,
} from "./memory-governance-types.js";

const VALID_SCOPES = new Set<MemoryScope>(["project", "group", "bot_project", "bot_global", "user"]);
const VALID_KINDS = new Set<MemoryProposalKind>([
  "digest",
  "decision",
  "pitfall",
  "convention",
  "experience",
  "rule",
  "preference",
]);

export function isInternalMemoryRoute(pathname: string): boolean {
  return pathname === "/internal/memory-tools";
}

function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;
  const normalized = remoteAddress.trim();
  return normalized === "127.0.0.1"
    || normalized === "::1"
    || normalized === "::ffff:127.0.0.1";
}

function bearerToken(authorization: string | undefined): string | undefined {
  if (!authorization) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return match?.[1]?.trim();
}

const TOOL_CALL_RING_BUFFER_LIMIT = 50;
const TOOL_CALL_TTL_MS = 30 * 60_000;
const TOOL_CALL_CLAIM_MAX_LIMIT = 20;
const TOOL_CALL_STRING_MAX_CHARS = 120;
const MAX_TRACKED_BUFFER_KEYS = 500;

interface BufferedToolCall {
  recordedAtMs: number;
  trace: MemoryToolCallTrace;
}

const TRACKED_MEMORY_TOOLS = new Set<MemoryToolCallName>([
  "memory_search",
  "memory_read",
  "memory_propose",
  "repo_map",
]);

function isTrackedMemoryTool(operation: string): operation is MemoryToolCallName {
  return TRACKED_MEMORY_TOOLS.has(operation as MemoryToolCallName);
}

/** 对审计字段做凭据脱敏、空白折行与 <=120 字截断，确保不落盘正文或密钥。 */
function sanitizeTraceText(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (!collapsed) return undefined;
  const redacted = redactMemorySecrets(collapsed).trim();
  if (!redacted) return undefined;
  return redacted.slice(0, TOOL_CALL_STRING_MAX_CHARS);
}

/** 仅从 memory_read 返回的 Markdown 中提取首行一级标题，不保留任何正文。 */
function extractMarkdownHeading(content: unknown): string | undefined {
  if (typeof content !== "string" || !content.trim()) return undefined;
  const lines = content.split(/\r?\n/);
  let index = 0;
  if (lines[0]?.trim() === "---") {
    index = 1;
    while (index < lines.length && lines[index]?.trim() !== "---") {
      index += 1;
    }
    if (index < lines.length) index += 1;
    else index = 0;
  }
  for (let i = index; i < lines.length; i += 1) {
    const line = lines[i]?.trim() ?? "";
    if (!line) continue;
    if (line.startsWith("# ")) {
      return sanitizeTraceText(line.slice(2));
    }
    break;
  }
  return undefined;
}

function buildToolCallBufferKey(groupId: string, botId: string): string {
  return `${groupId}:${botId}`;
}

export interface MemoryRouteServiceOptions {
  bridge: MemoryBridge;
  tokenRegistry: MemoryToolTokenRegistry;
  now?: () => number;
}

export interface MemoryRouteResult {
  statusCode: number;
  body: { ok: boolean; result?: unknown; error?: string };
}

/**
 * Gateway 内部记忆工具路由（`/internal/memory-tools`）：
 * - 仅允许本机 loopback 访问；
 * - 按 Bearer Token 校验绑定会话，并从服务端寄存器读取权威 MemoryScopeContext（忽略伪造作用域）。
 */
export class MemoryRouteService {
  private readonly now: () => number;
  private readonly toolCallBuffers = new Map<string, BufferedToolCall[]>();

  constructor(private readonly options: MemoryRouteServiceOptions) {
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * 消费指定协作群与 Bot 在 `[sinceMs, untilMs]` 时间窗口内的记忆工具调用轨迹。
   * 窗口内命中记录会被一次性移除，避免泄漏到后续回合；单次最多返回 20 条。
   */
  claimToolCalls(input: {
    groupId: string;
    botId: string;
    sinceMs: number;
    untilMs?: number;
    limit?: number;
  }): MemoryToolCallTrace[] {
    const groupId = input.groupId.trim();
    const botId = input.botId.trim();
    if (!groupId || !botId) return [];

    const key = buildToolCallBufferKey(groupId, botId);
    const bucket = this.toolCallBuffers.get(key);
    if (!bucket || bucket.length === 0) return [];

    const nowMs = this.now();
    const untilMs = input.untilMs ?? nowMs;
    const maxItems = Math.max(
      1,
      Math.min(TOOL_CALL_CLAIM_MAX_LIMIT, Math.trunc(input.limit ?? TOOL_CALL_CLAIM_MAX_LIMIT)),
    );

    const matched: MemoryToolCallTrace[] = [];
    const remaining: BufferedToolCall[] = [];
    for (const entry of bucket) {
      if (nowMs - entry.recordedAtMs > TOOL_CALL_TTL_MS) {
        continue;
      }
      if (entry.recordedAtMs >= input.sinceMs && entry.recordedAtMs <= untilMs) {
        matched.push(entry.trace);
      } else {
        remaining.push(entry);
      }
    }

    if (remaining.length > 0) {
      this.toolCallBuffers.delete(key);
      this.toolCallBuffers.set(key, remaining);
    } else {
      this.toolCallBuffers.delete(key);
    }

    if (matched.length <= maxItems) return matched;
    // 超过单消息上限时保留最近调用，同时移除全部窗口内记录避免污染下一回合。
    return matched.slice(matched.length - maxItems);
  }

  private async recordToolExecution(input: {
    operation: string;
    scopeCtx: MemoryScopeContext;
    args: Record<string, unknown>;
    status: MemoryToolCallStatus;
    startedAtMs: number;
    endedAtMs: number;
    result?: unknown;
  }): Promise<void> {
    const groupId = input.scopeCtx.groupId?.trim();
    const botId = input.scopeCtx.botId?.trim();
    if (!groupId || !botId || !isTrackedMemoryTool(input.operation)) return;

    const resultObj =
      input.result && typeof input.result === "object"
        ? (input.result as Record<string, unknown>)
        : undefined;
    const latencyMs = Math.max(0, input.endedAtMs - input.startedAtMs);
    const trace: MemoryToolCallTrace = {
      tool: input.operation,
      status: input.status,
      latencyMs,
      at: new Date(input.endedAtMs).toISOString(),
    };

    if (input.operation === "memory_search") {
      const query = sanitizeTraceText(input.args.query);
      if (query) trace.query = query;
      if (input.status === "ok") {
        trace.hitCount = Array.isArray(resultObj?.hits) ? resultObj.hits.length : 0;
      }
    } else if (input.operation === "memory_read") {
      const rawUri =
        typeof resultObj?.uri === "string"
          ? resultObj.uri
          : typeof input.args.uri === "string"
            ? input.args.uri
            : undefined;
      const uri = sanitizeTraceText(rawUri);
      if (uri) trace.uri = uri;
      if (input.status === "ok") {
        let title = extractMarkdownHeading(resultObj?.content);
        if (!title && rawUri && this.options.bridge.getEntryTitle) {
          try {
            title = sanitizeTraceText(await this.options.bridge.getEntryTitle(rawUri));
          } catch {
            title = undefined;
          }
        }
        if (title) trace.title = title;
      }
    } else if (input.operation === "memory_propose") {
      const title = sanitizeTraceText(input.args.title);
      if (title) trace.title = title;
      if (input.status === "ok") {
        const uri = sanitizeTraceText(resultObj?.uri);
        if (uri) trace.uri = uri;
      }
    } else if (input.operation === "repo_map") {
      const focusPart = sanitizeTraceText(input.args.focusPath);
      const queryPart = sanitizeTraceText(input.args.query);
      const combined = sanitizeTraceText([focusPart, queryPart].filter(Boolean).join(" "));
      if (combined) trace.query = combined;
    }

    this.pushToolCallBuffer(groupId, botId, input.endedAtMs, trace);
  }

  private pushToolCallBuffer(
    groupId: string,
    botId: string,
    recordedAtMs: number,
    trace: MemoryToolCallTrace,
  ): void {
    const key = buildToolCallBufferKey(groupId, botId);
    const existing = this.toolCallBuffers.get(key) ?? [];
    const active = existing.filter((entry) => recordedAtMs - entry.recordedAtMs <= TOOL_CALL_TTL_MS);
    active.push({ recordedAtMs, trace });
    if (active.length > TOOL_CALL_RING_BUFFER_LIMIT) {
      active.splice(0, active.length - TOOL_CALL_RING_BUFFER_LIMIT);
    }
    // 刷新键顺序实现轻量 LRU，避免长期运行后缓存桶数量无限增长。
    this.toolCallBuffers.delete(key);
    this.toolCallBuffers.set(key, active);

    if (this.toolCallBuffers.size > MAX_TRACKED_BUFFER_KEYS) {
      this.pruneToolCallBuffers(recordedAtMs);
    }
  }

  private pruneToolCallBuffers(nowMs: number): void {
    for (const [key, bucket] of this.toolCallBuffers.entries()) {
      const active = bucket.filter((entry) => nowMs - entry.recordedAtMs <= TOOL_CALL_TTL_MS);
      if (active.length === 0) {
        this.toolCallBuffers.delete(key);
      } else if (active.length !== bucket.length) {
        this.toolCallBuffers.set(key, active);
      }
    }
    while (this.toolCallBuffers.size > MAX_TRACKED_BUFFER_KEYS) {
      const oldestKey = this.toolCallBuffers.keys().next().value;
      if (!oldestKey) break;
      this.toolCallBuffers.delete(oldestKey);
    }
  }

  async handleInternal(input: {
    remoteAddress?: string;
    authorization?: string;
    body: unknown;
  }): Promise<MemoryRouteResult> {
    if (!isLoopbackAddress(input.remoteAddress)) {
      return { statusCode: 403, body: { ok: false, error: "loopback_required" } };
    }
    if (!input.body || typeof input.body !== "object" || Array.isArray(input.body)) {
      return { statusCode: 400, body: { ok: false, error: "invalid_request" } };
    }

    const body = input.body as Record<string, unknown>;
    const sourceSessionId = typeof body.sourceSessionId === "string" ? body.sourceSessionId.trim() : "";
    if (!sourceSessionId) {
      return { statusCode: 400, body: { ok: false, error: "memory_tool_session_required" } };
    }

    const token = bearerToken(input.authorization);
    let scopeCtx: MemoryScopeContext | undefined;
    if (typeof this.options.tokenRegistry.validateDetailed === "function") {
      const validation = this.options.tokenRegistry.validateDetailed(token, sourceSessionId);
      if (validation.status === "revoked") {
        return { statusCode: 403, body: { ok: false, error: "memory_tool_token_revoked" } };
      }
      if (validation.status !== "ok") {
        return { statusCode: 401, body: { ok: false, error: "memory_tool_unauthorized" } };
      }
      scopeCtx = validation.context;
    } else {
      scopeCtx = this.options.tokenRegistry.validate(token, sourceSessionId);
      if (!scopeCtx) {
        return { statusCode: 401, body: { ok: false, error: "memory_tool_unauthorized" } };
      }
    }

    const operation = typeof body.operation === "string" ? body.operation : "";
    const args = body.arguments && typeof body.arguments === "object" && !Array.isArray(body.arguments)
      ? body.arguments as Record<string, unknown>
      : {};

    const startedAtMs = this.now();
    try {
      const result = await this.executeOperation(operation as MemoryMcpOperation, scopeCtx, args);
      const endedAtMs = this.now();
      await this.recordToolExecution({
        operation,
        scopeCtx,
        args,
        status: "ok",
        startedAtMs,
        endedAtMs,
        result,
      });
      return { statusCode: 200, body: { ok: true, result } };
    } catch (error) {
      const endedAtMs = this.now();
      const msg = error instanceof Error ? error.message : "memory_tool_failed";
      const status = msg === "memory_uri_forbidden" ? 403 : 400;
      await this.recordToolExecution({
        operation,
        scopeCtx,
        args,
        status: status === 403 ? "forbidden" : "error",
        startedAtMs,
        endedAtMs,
      });
      return { statusCode: status, body: { ok: false, error: msg } };
    }
  }

  private async executeOperation(
    operation: MemoryMcpOperation,
    ctx: MemoryScopeContext,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (operation === "memory_search") {
      const query = typeof args.query === "string" ? args.query.trim() : "";
      if (!query) throw new Error("memory_query_required");
      const rawScope = typeof args.scope === "string" ? args.scope.trim() : undefined;
      const scope = rawScope && VALID_SCOPES.has(rawScope as MemoryScope)
        ? (rawScope as MemoryScope)
        : undefined;
      const limit = typeof args.limit === "number" && Number.isFinite(args.limit)
        ? Math.max(1, Math.min(20, Math.trunc(args.limit)))
        : 5;
      const hits = await this.options.bridge.search(ctx, query, { scope, limit });
      return { mode: this.options.bridge.mode(), hits };
    }

    if (operation === "memory_read") {
      const uri = typeof args.uri === "string" ? args.uri.trim() : "";
      if (!uri) throw new Error("memory_uri_required");
      const level = args.level === "abstract" || args.level === "overview" || args.level === "full"
        ? args.level
        : "full";
      const content = await this.options.bridge.read(ctx, uri, level);
      return { uri, level, content };
    }

    if (operation === "repo_map") {
      const focusPath = typeof args.focusPath === "string" ? args.focusPath.trim() : undefined;
      const query = typeof args.query === "string" ? args.query.trim() : undefined;
      const map = await this.options.bridge.repoMap(ctx, { focusPath, query });
      return { projectId: ctx.projectId ?? null, content: map };
    }

    if (operation === "memory_propose") {
      const kindRaw = typeof args.kind === "string" ? args.kind.trim() : "";
      if (!VALID_KINDS.has(kindRaw as MemoryProposalKind)) {
        throw new Error("memory_proposal_kind_invalid");
      }
      const title = typeof args.title === "string" ? args.title.trim() : "";
      const content = typeof args.content === "string" ? args.content.trim() : "";
      if (!title || !content) throw new Error("memory_proposal_empty");
      const relatedPaths = Array.isArray(args.relatedPaths)
        ? args.relatedPaths.filter((p): p is string => typeof p === "string" && p.trim().length > 0).slice(0, 12)
        : undefined;
      const proposal: MemoryProposalInput = {
        kind: kindRaw as MemoryProposalKind,
        title,
        content,
        ...(relatedPaths ? { relatedPaths } : {}),
        ...(args.promoteToConstitution === true ? { promoteToConstitution: true } : {}),
      };
      return await this.options.bridge.propose(ctx, proposal);
    }

    throw new Error("memory_tool_operation_unsupported");
  }
}
