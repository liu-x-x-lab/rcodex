import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const MAX_CLIENT_ERROR_BODY_BYTES = 1024;
export const CLIENT_ERROR_RATE_LIMIT_CAPACITY = 5;
export const CLIENT_ERROR_RATE_LIMIT_PER_MIN = 10;
export const CLIENT_ERROR_MAX_FINGERPRINTS = 200;
export const CLIENT_ERROR_MAX_FILE_BYTES = 2 * 1024 * 1024;
export const CLIENT_ERROR_MAX_ROTATED_FILES = 2;
export const CLIENT_ERROR_RECENT_LIMIT = 20;

const MAX_RATE_BUCKETS = 500;
const RATE_BUCKET_STALE_MS = 10 * 60_000;

const ALLOWED_KEYS = new Set([
  "build",
  "scope",
  "type",
  "errorName",
  "code",
  "component",
  "resource",
  "topFrame",
  "route",
  "count",
]);

const ALLOWED_SCOPES = new Set(["root", "view", "chrome", "panel", "composer", "item"]);
const ALLOWED_TYPES = new Set(["RenderError", "TypeError", "ModuleError"]);
const ALLOWED_ROUTES = new Set([
  "sessions",
  "botgroups",
  "taskbots",
  "providers",
  "usage",
  "automation",
  "system",
  "other",
]);

const ALLOWED_ERROR_NAMES = new Set([
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
  "AggregateError",
  "DOMException",
]);

const ALLOWED_DOM_CODES = new Set([
  "IndexSizeError",
  "DOMStringSizeError",
  "HierarchyRequestError",
  "WrongDocumentError",
  "InvalidCharacterError",
  "NoModificationAllowedError",
  "NotFoundError",
  "NotSupportedError",
  "InUseAttributeError",
  "InvalidStateError",
  "SyntaxError",
  "InvalidModificationError",
  "NamespaceError",
  "TypeMismatchError",
  "SecurityError",
  "NetworkError",
  "AbortError",
  "URLMismatchError",
  "QuotaExceededError",
  "TimeoutError",
  "InvalidNodeTypeError",
  "DataCloneError",
  "EncodingError",
  "NotReadableError",
  "UnknownError",
  "ConstraintError",
  "TransactionInactiveError",
  "ReadOnlyError",
  "VersionError",
  "OperationError",
  "NotAllowedError",
  "DataError",
]);

const SAFE_BUILD_RE = /^[A-Za-z0-9._-]{1,64}$/;
const SAFE_REACT_CODE_RE = /^R\d{1,5}$/;
const SAFE_COMPONENT_RE = /^[A-Z][A-Za-z0-9_]{0,63}$/;
const SAFE_RESOURCE_RE = /^\/assets\/[A-Za-z0-9_-]{1,96}-[\w-]{6,16}\.(?:js|css)$/;
const SAFE_TOP_FRAME_RE = /^assets\/[A-Za-z0-9_-]{1,96}-[\w-]{6,16}\.js:\d{1,7}:\d{1,7}$/;

export interface ConsoleClientErrorPayload {
  build: string;
  scope: "root" | "view" | "chrome" | "panel" | "composer" | "item";
  type: "RenderError" | "TypeError" | "ModuleError";
  errorName: string | null;
  code: string | null;
  component: string | null;
  resource: string | null;
  topFrame: string | null;
  route: "sessions" | "botgroups" | "taskbots" | "providers" | "usage" | "automation" | "system" | "other";
  count: number;
}

export interface ConsoleClientErrorSummary extends ConsoleClientErrorPayload {
  fingerprint: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

type ValidationResult =
  | { ok: true; value: ConsoleClientErrorPayload }
  | { ok: false; error: string };

/**
 * 严格白名单校验：拒绝未知字段、非对象载荷、超长体积以及任何不符合脱敏正则的值。
 */
export function parseConsoleClientErrorPayload(raw: unknown): ValidationResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "invalid_payload_type" };
  }
  const obj = raw as Record<string, unknown>;
  const keys = Object.keys(obj);
  for (const key of keys) {
    if (!ALLOWED_KEYS.has(key)) {
      return { ok: false, error: "unexpected_field" };
    }
  }

  const build = obj.build;
  if (typeof build !== "string" || !SAFE_BUILD_RE.test(build)) {
    return { ok: false, error: "invalid_build" };
  }

  const scope = obj.scope;
  if (typeof scope !== "string" || !ALLOWED_SCOPES.has(scope)) {
    return { ok: false, error: "invalid_scope" };
  }

  const type = obj.type;
  if (typeof type !== "string" || !ALLOWED_TYPES.has(type)) {
    return { ok: false, error: "invalid_type" };
  }

  const errorName = obj.errorName ?? null;
  if (errorName !== null && (typeof errorName !== "string" || !ALLOWED_ERROR_NAMES.has(errorName))) {
    return { ok: false, error: "invalid_error_name" };
  }

  const code = obj.code ?? null;
  if (
    code !== null &&
    (typeof code !== "string" || (!SAFE_REACT_CODE_RE.test(code) && !ALLOWED_DOM_CODES.has(code)))
  ) {
    return { ok: false, error: "invalid_code" };
  }

  const component = obj.component ?? null;
  if (component !== null && (typeof component !== "string" || !SAFE_COMPONENT_RE.test(component))) {
    return { ok: false, error: "invalid_component" };
  }

  const resource = obj.resource ?? null;
  if (resource !== null && (typeof resource !== "string" || !SAFE_RESOURCE_RE.test(resource))) {
    return { ok: false, error: "invalid_resource" };
  }

  const topFrame = obj.topFrame ?? null;
  if (topFrame !== null && (typeof topFrame !== "string" || !SAFE_TOP_FRAME_RE.test(topFrame))) {
    return { ok: false, error: "invalid_top_frame" };
  }

  const route = obj.route;
  if (typeof route !== "string" || !ALLOWED_ROUTES.has(route)) {
    return { ok: false, error: "invalid_route" };
  }

  const count = obj.count;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 1000) {
    return { ok: false, error: "invalid_count" };
  }

  const value: ConsoleClientErrorPayload = {
    build,
    scope: scope as ConsoleClientErrorPayload["scope"],
    type: type as ConsoleClientErrorPayload["type"],
    errorName,
    code,
    component,
    resource,
    topFrame,
    route: route as ConsoleClientErrorPayload["route"],
    count,
  };

  if (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_CLIENT_ERROR_BODY_BYTES) {
    return { ok: false, error: "payload_too_large" };
  }

  return { ok: true, value };
}

export function hashClientErrorSourceKey(rawSource: string): string {
  return createHash("sha256").update(rawSource || "anonymous").digest("hex").slice(0, 16);
}

interface TokenBucket {
  tokens: number;
  lastRefillMs: number;
}

export interface ConsoleClientErrorStoreOptions {
  dataDir: string;
  maxFingerprints?: number;
  maxFileBytes?: number;
  maxRotatedFiles?: number;
  rateLimitCapacity?: number;
  rateLimitPerMin?: number;
  now?: () => number;
}

export class ConsoleClientErrorStore {
  private readonly logFilePath: string;
  private readonly maxFingerprints: number;
  private readonly maxFileBytes: number;
  private readonly maxRotatedFiles: number;
  private readonly rateLimitCapacity: number;
  private readonly rateLimitRefillPerMs: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, TokenBucket>();
  private readonly aggregates = new Map<string, ConsoleClientErrorSummary>();

  constructor(options: ConsoleClientErrorStoreOptions) {
    this.logFilePath = path.join(options.dataDir, "diagnostics", "console-errors.jsonl");
    this.maxFingerprints = options.maxFingerprints ?? CLIENT_ERROR_MAX_FINGERPRINTS;
    this.maxFileBytes = options.maxFileBytes ?? CLIENT_ERROR_MAX_FILE_BYTES;
    this.maxRotatedFiles = options.maxRotatedFiles ?? CLIENT_ERROR_MAX_ROTATED_FILES;
    this.rateLimitCapacity = options.rateLimitCapacity ?? CLIENT_ERROR_RATE_LIMIT_CAPACITY;
    const perMin = options.rateLimitPerMin ?? CLIENT_ERROR_RATE_LIMIT_PER_MIN;
    this.rateLimitRefillPerMs = perMin / 60_000;
    this.now = options.now ?? (() => Date.now());
    this.loadFromDisk();
  }

  /**
   * 内存令牌桶限流（默认每鉴权来源 ≤ 10 req/min，突发 ≤ 5）。
   */
  allowRequest(sourceKey: string): boolean {
    const nowMs = this.now();
    this.pruneBuckets(nowMs);
    const key = hashClientErrorSourceKey(sourceKey);
    const existing = this.buckets.get(key);
    if (!existing) {
      this.buckets.set(key, {
        tokens: Math.max(0, this.rateLimitCapacity - 1),
        lastRefillMs: nowMs,
      });
      return this.rateLimitCapacity >= 1;
    }

    const elapsed = Math.max(0, nowMs - existing.lastRefillMs);
    const refilled = Math.min(this.rateLimitCapacity, existing.tokens + elapsed * this.rateLimitRefillPerMs);
    existing.lastRefillMs = nowMs;
    if (refilled < 1) {
      existing.tokens = refilled;
      return false;
    }
    existing.tokens = refilled - 1;
    // 刷新插入顺序，便于超量淘汰最旧桶
    this.buckets.delete(key);
    this.buckets.set(key, existing);
    return true;
  }

  private pruneBuckets(nowMs: number): void {
    if (this.buckets.size <= MAX_RATE_BUCKETS) return;
    for (const [k, v] of this.buckets) {
      if (nowMs - v.lastRefillMs > RATE_BUCKET_STALE_MS) {
        this.buckets.delete(k);
      }
      if (this.buckets.size <= MAX_RATE_BUCKETS) return;
    }
    while (this.buckets.size >= MAX_RATE_BUCKETS) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey === undefined) break;
      this.buckets.delete(oldestKey);
    }
  }

  private applyToAggregates(payload: ConsoleClientErrorPayload, timestamp: string): {
    fingerprint: string;
    summary: ConsoleClientErrorSummary;
  } {
    const fingerprint = `${payload.build}|${payload.scope}|${payload.code ?? ""}|${payload.component ?? ""}|${payload.topFrame ?? ""}`;

    const existing = this.aggregates.get(fingerprint);
    let summary: ConsoleClientErrorSummary;
    if (existing) {
      summary = {
        ...existing,
        type: payload.type,
        errorName: payload.errorName,
        resource: payload.resource,
        route: payload.route,
        count: existing.count + payload.count,
        lastSeenAt: timestamp,
      };
      this.aggregates.delete(fingerprint);
    } else {
      summary = {
        ...payload,
        fingerprint,
        firstSeenAt: timestamp,
        lastSeenAt: timestamp,
      };
    }

    this.aggregates.set(fingerprint, summary);
    while (this.aggregates.size > this.maxFingerprints) {
      const oldest = this.aggregates.keys().next().value;
      if (oldest === undefined) break;
      this.aggregates.delete(oldest);
    }
    return { fingerprint, summary };
  }

  /**
   * 启动时只读恢复历史 JSONL 分片（从最旧归档到当前文件），单行损坏容错跳过，任何 I/O 异常静默降级不阻塞启动。
   */
  private loadFromDisk(): void {
    const files: string[] = [];
    for (let i = this.maxRotatedFiles; i >= 1; i -= 1) {
      files.push(`${this.logFilePath}.${i}`);
    }
    files.push(this.logFilePath);

    for (const filePath of files) {
      let content: string;
      try {
        if (!fs.existsSync(filePath)) continue;
        content = fs.readFileSync(filePath, "utf8");
      } catch {
        continue;
      }
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        let parsedLine: unknown;
        try {
          parsedLine = JSON.parse(line);
        } catch {
          continue;
        }
        if (!parsedLine || typeof parsedLine !== "object" || Array.isArray(parsedLine)) {
          continue;
        }
        const recordObj = parsedLine as Record<string, unknown>;
        const { timestamp: rawTimestamp, fingerprint: _ignoredFingerprint, ...payloadCandidate } = recordObj;
        void _ignoredFingerprint;
        const validated = parseConsoleClientErrorPayload(payloadCandidate);
        if (!validated.ok) continue;
        const timestamp =
          typeof rawTimestamp === "string" && Number.isFinite(Date.parse(rawTimestamp))
            ? rawTimestamp
            : new Date(this.now()).toISOString();
        this.applyToAggregates(validated.value, timestamp);
      }
    }
  }

  record(payload: ConsoleClientErrorPayload): ConsoleClientErrorSummary {
    const timestamp = new Date(this.now()).toISOString();
    const { fingerprint, summary } = this.applyToAggregates(payload, timestamp);
    this.appendJsonl(timestamp, fingerprint, payload);
    return summary;
  }

  private appendJsonl(timestamp: string, fingerprint: string, payload: ConsoleClientErrorPayload): void {
    try {
      const dir = path.dirname(this.logFilePath);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const line = `${JSON.stringify({ timestamp, fingerprint, ...payload })}\n`;
      const lineBytes = Buffer.byteLength(line, "utf8");

      if (fs.existsSync(this.logFilePath)) {
        const size = fs.statSync(this.logFilePath).size;
        if (size + lineBytes > this.maxFileBytes) {
          this.rotateFiles();
        }
      }

      fs.appendFileSync(this.logFilePath, line, { encoding: "utf8", mode: 0o600 });
    } catch {
      // 落盘失败不影响内存聚合与接口返回
    }
  }

  private rotateFiles(): void {
    for (let i = this.maxRotatedFiles; i >= 1; i -= 1) {
      const src = i === 1 ? this.logFilePath : `${this.logFilePath}.${i - 1}`;
      const dest = `${this.logFilePath}.${i}`;
      if (!fs.existsSync(src)) continue;
      if (i === this.maxRotatedFiles && fs.existsSync(dest)) {
        fs.unlinkSync(dest);
      }
      fs.renameSync(src, dest);
    }
  }

  getRecent(limit = CLIENT_ERROR_RECENT_LIMIT): ConsoleClientErrorSummary[] {
    const safeLimit = Math.max(0, Math.min(CLIENT_ERROR_RECENT_LIMIT, Math.floor(limit)));
    if (safeLimit === 0) return [];
    const values = Array.from(this.aggregates.values());
    return values.reverse().slice(0, safeLimit);
  }

  get size(): number {
    return this.aggregates.size;
  }
}

const storesByDataDir = new Map<string, ConsoleClientErrorStore>();

export function getConsoleClientErrorStore(dataDir: string): ConsoleClientErrorStore {
  const key = path.resolve(dataDir);
  let store = storesByDataDir.get(key);
  if (!store) {
    store = new ConsoleClientErrorStore({ dataDir: key });
    storesByDataDir.set(key, store);
  }
  return store;
}
