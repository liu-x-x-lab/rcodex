import { sanitizeSlug, type OpenVikingConfig } from "./memory-bridge-types.js";

export type CircuitBreakerState = "closed" | "open" | "half_open";

export interface OpenVikingSearchHit {
  uri: string;
  context_type?: string;
  level?: number;
  score?: number;
  abstract?: string;
  overview?: string;
  content?: string;
  tags?: string[];
  match_reason?: string;
}

export interface OpenVikingDirectoryEntry extends OpenVikingSearchHit {
  name?: string;
  isDir?: boolean;
  is_dir?: boolean;
  type?: string;
  modTime?: string;
  updated_at?: string;
}

export interface OpenVikingFindResponse {
  memories?: OpenVikingSearchHit[];
  resources?: OpenVikingSearchHit[];
  skills?: OpenVikingSearchHit[];
  total?: number;
}

export interface OpenVikingWriteOptions {
  uri: string;
  content: string;
  mode?: "replace" | "append" | "create" | "upsert";
  wait?: boolean;
  processingMode?: "semantic_and_vectors" | "vectors_only";
  tags?: string[];
  tagMode?: "replace" | "append" | "clear";
}

export interface OpenVikingBatchWriteOperation {
  uri: string;
  content: string;
  mode?: "replace" | "append" | "create" | "upsert";
  tags?: string[];
  tag_mode?: "replace" | "append" | "clear";
}

export interface OpenVikingClientOptions {
  config: OpenVikingConfig;
  fetchImpl?: typeof fetch;
  now?: () => number;
  onCircuitTrip?: (reason: string) => void;
  onHealthChange?: () => void;
  onWriteCall?: () => void;
}

interface OpenVikingApiEnvelope<T> {
  status?: string;
  result?: T;
  error?: unknown;
}

class OpenVikingHttpError extends Error {
  constructor(readonly status: number, detail?: string) {
    super(`openviking_http_${status}${detail ? `: ${detail}` : ""}`);
  }
}

export function isOpenVikingResourceError(error: unknown): error is OpenVikingHttpError {
  return error instanceof OpenVikingHttpError && (
    error.status === 400 || error.status === 403 || error.status === 404
  );
}

function userNamespaceFromStatus(value: unknown): string | undefined {
  const user = typeof value === "string" ? value.trim() : "";
  return user && sanitizeSlug(user, "") === user ? user : undefined;
}

export interface OpenVikingRuntimeStateSnapshot {
  configured: boolean;
  circuitState: CircuitBreakerState;
  consecutiveFailures: number;
  circuitOpenUntil: string | null;
  version: string | null;
  lastError: string | null;
  lastCheckedAt: string | null;
}

export function classifyOpenVikingError(error: unknown): {
  code: "auth_failed" | "timeout" | "unreachable" | "incompatible" | "unknown";
  message: string;
} {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const name = error instanceof Error ? error.name : "";
  const lower = raw.toLowerCase();

  if (
    lower.includes("401")
    || lower.includes("403")
    || lower.includes("unauthorized")
    || lower.includes("forbidden")
    || lower.includes("api key")
    || lower.includes("invalid key")
  ) {
    return {
      code: "auth_failed",
      message: "密钥错误或权限不足（HTTP 401/403），请核对 OpenViking 访问密钥。",
    };
  }
  if (
    name === "TimeoutError"
    || name === "AbortError"
    || lower.includes("timeout")
    || lower.includes("aborted")
    || lower.includes("连接超时")
  ) {
    return {
      code: "timeout",
      message: "连接超时，请确认 OpenViking 服务是否运行或适当调高请求超时。",
    };
  }
  if (
    lower.includes("econnrefused")
    || lower.includes("enotfound")
    || lower.includes("ehostunreach")
    || lower.includes("fetch failed")
    || lower.includes("network")
    || lower.includes("socket")
    || lower.includes("网络不通")
  ) {
    return {
      code: "unreachable",
      message: "网络不通，无法连接到 OpenViking 服务地址。",
    };
  }
  if (
    lower.includes("incompatible")
    || lower.includes("json")
    || lower.includes("unexpected token")
    || lower.includes("openviking_http_404")
    || lower.includes("版本不兼容")
  ) {
    return {
      code: "incompatible",
      message: "服务响应异常或接口版本不兼容，请检查 OpenViking 服务版本。",
    };
  }
  return {
    code: "unknown",
    message: "连接 OpenViking 失败，请确认服务状态后重试。",
  };
}

/**
 * 轻量 OpenViking v0.5.7 HTTP 客户端：
 * - 基于 Node 原生 fetch + AbortSignal.timeout，零外部依赖；
 * - 内建 3 次连续失败熔断（默认冷却 30s），保证外部记忆异常时绝不拖慢或阻塞主链路；
 * - 支持运行时热更新配置与手动重置熔断器。
 */
export class OpenVikingClient {
  private config: OpenVikingConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly onCircuitTrip?: (reason: string) => void;
  private readonly onHealthChange?: () => void;
  private readonly onWriteCall?: () => void;
  private baseUrl = "";
  private readTimeoutMs = 3_000;
  private writeTimeoutMs = 5_000;

  private consecutiveFailures = 0;
  private probeFailed = false;
  private openUntilMs = 0;
  private halfOpenProbing = false;
  private lastError?: string;
  private lastVersion?: string;
  private lastCheckedAt?: string;
  private configRevision = 0;

  constructor(options: OpenVikingClientOptions) {
    this.config = { ...options.config };
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.onCircuitTrip = options.onCircuitTrip;
    this.onHealthChange = options.onHealthChange;
    this.onWriteCall = options.onWriteCall;
    this.applyConfig(options.config);
  }

  private applyConfig(next: OpenVikingConfig): void {
    this.config = { ...next };
    this.baseUrl = (next.baseUrl ?? "").replace(/\/+$/, "");
    this.readTimeoutMs = Math.max(200, Math.min(10_000, next.requestTimeoutMs || 3_000));
    this.writeTimeoutMs = Math.max(this.readTimeoutMs, 5_000);
  }

  getConfig(): OpenVikingConfig {
    return { ...this.config };
  }

  /** 热更新客户端配置并重置熔断器，无需重建实例或重启 Gateway。 */
  updateConfig(nextConfig: OpenVikingConfig): void {
    this.configRevision += 1;
    this.applyConfig(nextConfig);
    this.lastVersion = undefined;
    this.lastCheckedAt = undefined;
    this.resetCircuit();
  }

  resetCircuit(): void {
    this.consecutiveFailures = 0;
    this.probeFailed = false;
    this.openUntilMs = 0;
    this.halfOpenProbing = false;
    this.lastError = undefined;
  }

  getRuntimeState(): OpenVikingRuntimeStateSnapshot {
    const nowMs = this.now();
    const circuitState = this.circuitState();
    return {
      configured: this.isConfigured(),
      circuitState,
      consecutiveFailures: this.consecutiveFailures,
      circuitOpenUntil: this.openUntilMs > nowMs ? new Date(this.openUntilMs).toISOString() : null,
      version: this.lastVersion ?? null,
      lastError: this.lastError ?? null,
      lastCheckedAt: this.lastCheckedAt ?? null,
    };
  }

  recordProbeSuccess(version?: string): void {
    this.lastCheckedAt = new Date(this.now()).toISOString();
    if (version) this.lastVersion = version;
    this.recordSuccess();
  }

  recordProbeFailure(reason: string): void {
    this.lastCheckedAt = new Date(this.now()).toISOString();
    this.probeFailed = true;
    this.lastError = reason;
    this.onHealthChange?.();
  }

  isDegraded(): boolean {
    return this.isConfigured() && (this.circuitState() !== "closed" || this.probeFailed);
  }

  isConfigured(): boolean {
    return Boolean(this.config.enabled && this.baseUrl);
  }

  circuitState(): CircuitBreakerState {
    if (!this.isConfigured()) return "open";
    const now = this.now();
    if (this.openUntilMs <= 0) return "closed";
    if (now < this.openUntilMs) return "open";
    return "half_open";
  }

  isAvailable(): boolean {
    return this.circuitState() !== "open";
  }

  private headers(hasJsonBody: boolean): Record<string, string> {
    const out: Record<string, string> = {};
    if (hasJsonBody) out["content-type"] = "application/json";
    if (this.config.apiKey?.trim()) {
      out["X-API-Key"] = this.config.apiKey.trim();
      out.authorization = `Bearer ${this.config.apiKey.trim()}`;
    }
    return out;
  }

  private recordSuccess(): void {
    const wasDegraded = this.isDegraded();
    this.resetCircuit();
    if (wasDegraded) this.onHealthChange?.();
  }

  private recordFailure(reason: string): void {
    this.halfOpenProbing = false;
    this.lastError = reason;
    this.consecutiveFailures += 1;
    const threshold = Math.max(1, this.config.circuitFailureThreshold || 3);
    if (this.consecutiveFailures >= threshold) {
      const cooldown = Math.max(1_000, this.config.circuitCooldownMs || 30_000);
      this.openUntilMs = this.now() + cooldown;
      this.onCircuitTrip?.(reason);
    }
    this.onHealthChange?.();
  }

  private async request<T>(
    method: "GET" | "POST" | "DELETE",
    routePath: string,
    opts?: { body?: unknown; timeoutMs?: number; skipCircuitGate?: boolean },
  ): Promise<T> {
    if (!this.isConfigured()) {
      throw new Error("openviking_disabled");
    }
    const state = this.circuitState();
    if (!opts?.skipCircuitGate) {
      if (state === "open") {
        throw new Error("openviking_circuit_open");
      }
      if (state === "half_open") {
        if (this.halfOpenProbing) {
          throw new Error("openviking_circuit_open");
        }
        this.halfOpenProbing = true;
      }
    }

    const timeoutMs = opts?.timeoutMs ?? this.readTimeoutMs;
    const revision = this.configRevision;
    const hasBody = opts?.body !== undefined;
    try {
      const response = await this.fetchImpl(`${this.baseUrl}${routePath}`, {
        method,
        headers: this.headers(hasBody),
        ...(hasBody ? { body: JSON.stringify(opts.body) } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = text ? JSON.parse(text) : undefined;
      } catch {
        parsed = undefined;
      }
      if (!response.ok) {
        const detail = typeof parsed === "object" && parsed && "detail" in parsed && typeof parsed.detail === "string"
          ? parsed.detail
          : undefined;
        throw new OpenVikingHttpError(response.status, detail);
      }

      if (parsed && typeof parsed === "object" && "status" in parsed && (
        "result" in parsed || parsed.status === "error" || Boolean((parsed as OpenVikingApiEnvelope<T>).error)
      )) {
        const envelope = parsed as OpenVikingApiEnvelope<T>;
        if (envelope.status !== "ok") {
          const errMsg = envelope.error ? JSON.stringify(envelope.error) : "openviking_api_error";
          throw new Error(errMsg);
        }
        if (revision === this.configRevision) this.recordSuccess();
        return "result" in parsed ? envelope.result as T : parsed as T;
      }

      if (revision === this.configRevision) this.recordSuccess();
      return parsed as T;
    } catch (error) {
      if (revision === this.configRevision) {
        // 资源路径被拒绝不代表整台记忆引擎不可用，也不能占住半开探测名额。
        const resourceError = isOpenVikingResourceError(error) && (error.status !== 403 || !opts?.skipCircuitGate);
        if (!resourceError) {
          this.recordFailure(error instanceof Error ? error.message : String(error));
        } else if (state === "half_open" && !opts?.skipCircuitGate) {
          this.halfOpenProbing = false;
        }
      }
      throw error;
    }
  }

  async health(opts?: { timeoutMs?: number }): Promise<{ healthy: boolean; version?: string }> {
    const revision = this.configRevision;
    const res = await this.request<{ healthy?: boolean; status?: string; version?: string }>(
      "GET",
      "/health",
      { skipCircuitGate: true, ...(opts?.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) },
    );
    const healthy = res?.healthy === true || res?.status === "ok";
    const version = typeof res?.version === "string" ? res.version : undefined;
    if (revision === this.configRevision) {
      this.lastCheckedAt = new Date(this.now()).toISOString();
      if (version) this.lastVersion = version;
    }
    return {
      healthy,
      ...(version ? { version } : {}),
    };
  }

  async getSystemStatus(opts?: { timeoutMs?: number }): Promise<{ initialized?: boolean; user?: string }> {
    return await this.request("GET", "/api/v1/system/status", { ...opts, skipCircuitGate: true });
  }

  async discoverUserNamespace(timeoutMs: number): Promise<string | undefined> {
    try {
      const status = await this.getSystemStatus({ timeoutMs });
      if (status?.initialized === false) throw new Error("OpenViking 尚未初始化完成");
      const user = userNamespaceFromStatus(status?.user);
      if (user) return user;
      await this.verifyAuthIfSupported(timeoutMs);
    } catch (error) {
      if (!(error instanceof OpenVikingHttpError && error.status === 404)) throw error;
      const query = new URLSearchParams({ uri: "viking://user" });
      try {
        const entries = await this.request<unknown>("GET", `/api/v1/fs/ls?${query}`, {
          timeoutMs,
          skipCircuitGate: true,
        });
        const children = !Array.isArray(entries) && entries && typeof entries === "object" && "entries" in entries
          ? entries.entries
          : entries;
        if (Array.isArray(children)) {
          for (const entry of children) {
            if (!entry || typeof entry !== "object" || entry.isDir === false || entry.type === "file") continue;
            const name = typeof entry.uri === "string" ? /^viking:\/\/user\/([^/]+)\/?$/.exec(entry.uri)?.[1] : entry.name;
            const user = userNamespaceFromStatus(name);
            if (user) return user;
          }
        }
      } catch (listingError) {
        if (!(listingError instanceof OpenVikingHttpError && [400, 403, 404].includes(listingError.status))) {
          throw listingError;
        }
        // 旧接口可能不支持列举用户根目录，保留根前缀检索，不猜测远端身份。
        if (listingError.status === 403) await this.verifyAuthIfSupported(timeoutMs);
      }
    }
    return undefined;
  }

  /**
   * 测试连接时附带校验受保护 API 鉴权（仅在返回 401/403 时判定密钥无效）。
   */
  async verifyAuthIfSupported(timeoutMs?: number): Promise<void> {
    if (!this.isConfigured()) return;
    const response = await this.fetchImpl(
      `${this.baseUrl}/api/v1/fs/ls?uri=${encodeURIComponent("viking://")}`,
      {
        method: "GET",
        headers: this.headers(false),
        signal: AbortSignal.timeout(timeoutMs ?? this.readTimeoutMs),
      },
    );
    if (response.status === 401 || response.status === 403) {
      throw new OpenVikingHttpError(response.status);
    }
  }

  async find(input: {
    query: string;
    targetUri?: string | string[];
    limit?: number;
    scoreThreshold?: number;
    tags?: string[];
    readContent?: boolean;
  }): Promise<OpenVikingFindResponse> {
    return await this.request<OpenVikingFindResponse>("POST", "/api/v1/search/find", {
      body: {
        query: input.query,
        ...(input.targetUri !== undefined ? { target_uri: input.targetUri } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
        ...(input.scoreThreshold !== undefined ? { score_threshold: input.scoreThreshold } : {}),
        ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
        ...(input.readContent !== undefined ? { read_content: input.readContent } : {}),
      },
    });
  }

  async grep(input: {
    uri: string | string[];
    pattern: string;
    caseInsensitive?: boolean;
    tags?: string[];
  }): Promise<unknown> {
    return await this.request("POST", "/api/v1/search/grep", {
      body: {
        uri: input.uri,
        pattern: input.pattern,
        ...(input.caseInsensitive !== undefined ? { case_insensitive: input.caseInsensitive } : {}),
        ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
      },
    });
  }

  async listDirectory(uri: string, timeoutMs: number): Promise<OpenVikingDirectoryEntry[]> {
    const query = new URLSearchParams({ uri, limit: "80", output: "original" });
    const result = await this.request<OpenVikingDirectoryEntry[] | { entries: OpenVikingDirectoryEntry[] }>(
      "GET", `/api/v1/fs/ls?${query}`, { timeoutMs });
    const entries = Array.isArray(result) ? result : result?.entries;
    if (!Array.isArray(entries)) throw new Error("openviking_invalid_listing");
    return entries.slice(0, 80);
  }

  async readAbstract(uri: string): Promise<string> {
    const q = new URLSearchParams({ uri }).toString();
    const res = await this.request<string>("GET", `/api/v1/content/abstract?${q}`);
    return typeof res === "string" ? res : "";
  }

  async readOverview(uri: string): Promise<string> {
    const q = new URLSearchParams({ uri }).toString();
    const res = await this.request<string>("GET", `/api/v1/content/overview?${q}`);
    return typeof res === "string" ? res : "";
  }

  async readContent(uri: string, opts?: { offset?: number; limit?: number }): Promise<string> {
    const params = new URLSearchParams({ uri });
    if (opts?.offset !== undefined) params.set("offset", String(opts.offset));
    if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
    const res = await this.request<string>("GET", `/api/v1/content/read?${params.toString()}`);
    return typeof res === "string" ? res : "";
  }

  async writeContent(input: OpenVikingWriteOptions): Promise<unknown> {
    this.onWriteCall?.();
    return await this.request("POST", "/api/v1/content/write", {
      timeoutMs: this.writeTimeoutMs,
      body: {
        uri: input.uri,
        content: input.content,
        mode: input.mode ?? "replace",
        wait: input.wait ?? false,
        processing_mode: input.processingMode ?? "vectors_only",
        ...(input.tags ? { tags: input.tags } : {}),
        ...(input.tagMode ? { tag_mode: input.tagMode } : {}),
      },
    });
  }

  async ensureDir(uri: string): Promise<void> {
    try {
      await this.request("POST", "/api/v1/fs/mkdir", {
        timeoutMs: this.writeTimeoutMs,
        body: { uri },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes("CONFLICT") || msg.includes("already exists") || msg.includes("409")) {
        this.recordSuccess();
        return;
      }
      throw error;
    }
  }

  async batchWriteContent(input: {
    rootUri: string;
    operations: OpenVikingBatchWriteOperation[];
    wait?: boolean;
    processingMode?: "semantic_and_vectors" | "vectors_only";
  }): Promise<unknown> {
    this.onWriteCall?.();
    return await this.request("POST", "/api/v1/content/batch-write", {
      timeoutMs: Math.max(this.writeTimeoutMs, 10_000),
      body: {
        root_uri: input.rootUri,
        operations: input.operations,
        wait: input.wait ?? false,
        processing_mode: input.processingMode ?? "vectors_only",
      },
    });
  }

  async setTags(input: {
    uri: string;
    tags: string[];
    mode?: "replace" | "append" | "clear";
    recursive?: boolean;
  }): Promise<unknown> {
    return await this.request("POST", "/api/v1/content/set_tags", {
      timeoutMs: this.writeTimeoutMs,
      body: {
        uri: input.uri,
        tags: input.tags,
        mode: input.mode ?? "replace",
        ...(input.recursive !== undefined ? { recursive: input.recursive } : {}),
      },
    });
  }

  async deleteFs(uri: string, recursive = false): Promise<unknown> {
    const params = new URLSearchParams({ uri });
    if (recursive) params.set("recursive", "true");
    return await this.request("DELETE", `/api/v1/fs?${params.toString()}`, {
      timeoutMs: this.writeTimeoutMs,
    });
  }

  async createSession(sessionId?: string): Promise<{ session_id?: string }> {
    return await this.request<{ session_id?: string }>("POST", "/api/v1/sessions", {
      timeoutMs: this.writeTimeoutMs,
      body: sessionId ? { session_id: sessionId } : {},
    });
  }

  async addSessionMessages(
    sessionId: string,
    messages: Array<{ role: "user" | "assistant"; content: string }>,
  ): Promise<unknown> {
    return await this.request(
      "POST",
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/messages/batch`,
      {
        timeoutMs: this.writeTimeoutMs,
        body: { messages },
      },
    );
  }

  async commitSession(sessionId: string, opts?: { keepRecentCount?: number }): Promise<unknown> {
    return await this.request(
      "POST",
      `/api/v1/sessions/${encodeURIComponent(sessionId)}/commit`,
      {
        timeoutMs: Math.max(this.writeTimeoutMs, 15_000),
        body: {
          keep_recent_count: opts?.keepRecentCount ?? 0,
        },
      },
    );
  }
}
