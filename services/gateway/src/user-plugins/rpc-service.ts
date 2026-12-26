import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { isPathWithinAllowedRoots } from "../workspace-path.js";
import { interpolateSettingsTemplate } from "./hook-runner.js";
import type { PluginCapabilityId } from "./manifest.js";
import type { UserPluginManager } from "./manager.js";
import { UserPluginActionError } from "./manager.js";
import {
  sanitizeTelemetryShortText,
  type PluginTelemetryService,
  type PluginTelemetrySourceType,
} from "./telemetry-service.js";
import {
  PluginNetworkGuardError,
  assertSafePluginNetworkUrl,
  type NetworkGuardDnsLookup,
} from "./network-guard.js";
import { redactSecrets } from "./secret-store.js";

const execFileAsync = promisify(execFile);

export const RPC_MAX_BODY_BYTES = 5 * 1024 * 1024;
export const RPC_WORKSPACE_FILE_MAX_BYTES = 5 * 1024 * 1024;
export const RPC_STORAGE_MAX_KEYS = 200;
export const RPC_STORAGE_MAX_VALUE_BYTES = 256 * 1024;
export const RPC_STORAGE_MAX_TOTAL_BYTES = 2 * 1024 * 1024;
export const RPC_NETWORK_MAX_BODY_BYTES = 2 * 1024 * 1024;
export const RPC_NETWORK_TIMEOUT_MS = 15_000;
export const RPC_AGENT_MAX_PROMPT_BYTES = 32 * 1024;
export const RPC_AGENT_TIMEOUT_MS = 30_000;
export const RPC_AGENT_DEFAULT_DAILY_LIMIT = 200;

export type BridgeErrorCode =
  | "PERMISSION_DENIED"
  | "RATE_LIMITED"
  | "INVALID_PARAMS"
  | "NOT_FOUND"
  | "PAYLOAD_TOO_LARGE"
  | "NETWORK_BLOCKED"
  | "TIMEOUT"
  | "PLUGIN_DISABLED"
  | "INTERNAL_ERROR";

export class PluginRpcError extends Error {
  constructor(
    readonly statusCode: number,
    readonly bridgeCode: BridgeErrorCode,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "PluginRpcError";
  }
}

export const RPC_METHOD_CAPABILITY: Readonly<Record<string, PluginCapabilityId>> = {
  "workspace.getActive": "workspace:read",
  "workspace.listDir": "workspace:read",
  "workspace.readFile": "workspace:read",
  "workspace.gitStatus": "workspace:read",
  "workspace.gitDiff": "workspace:read",
  "workspace.gitLog": "workspace:read",
  "workspace.writeFile": "workspace:write",
  "sessions.list": "session:read",
  "sessions.getMessages": "session:read",
  "sessions.create": "session:write",
  "sessions.sendMessage": "session:write",
  "botgroups.list": "botgroup:read",
  "botgroups.listBots": "botgroup:read",
  "botgroups.getMessages": "botgroup:read",
  "botgroups.listDeliverables": "botgroup:read",
  "botgroups.exportTemplate": "botgroup:read",
  "botgroups.getCloneResources": "botgroup:read",
  "botgroups.previewImport": "botgroup:read",
  "botgroups.postMessage": "botgroup:write",
  "botgroups.importTemplate": "botgroup:write",
  "agents.listModels": "agent:read",
  "agents.invoke": "agent:invoke",
  "telemetry.getRecentRequests": "telemetry:read",
  "telemetry.getLive": "telemetry:read",
  "telemetry.getSummary": "telemetry:read",
  "telemetry.getQuotas": "telemetry:read",
  "storage.get": "storage:plugin",
  "storage.set": "storage:plugin",
  "storage.delete": "storage:plugin",
  "storage.listKeys": "storage:plugin",
  "storage.getPublicSettings": "storage:plugin",
  "network.fetch": "network:egress",
};

const AUDITED_WRITE_METHODS = new Set([
  "workspace.writeFile",
  "sessions.create",
  "sessions.sendMessage",
  "botgroups.postMessage",
  "botgroups.importTemplate",
  "storage.set",
  "storage.delete",
  "network.fetch",
  "agents.invoke",
]);

export interface WorkspaceGitLogFileItem {
  path: string;
  insertions: number;
  deletions: number;
}

export interface WorkspaceGitLogCommit {
  hash: string;
  authorName: string;
  committedAt: string;
  subject: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
  files: WorkspaceGitLogFileItem[];
}

export interface WorkspaceGitLogResult {
  isGitRepo: boolean;
  branch: string;
  truncated: boolean;
  commits: WorkspaceGitLogCommit[];
}

export interface PluginRpcWorkspaceDeps {
  getAllowedRoots: () => string[];
  getActiveWorkspacePath?: () => Promise<string | undefined> | string | undefined;
  gitStatus?: (workspacePath: string) => Promise<{
    branch: string;
    dirty: boolean;
    changed: Array<{ path: string; status: string }>;
  }>;
  gitDiff?: (
    workspacePath: string,
    opts: { path?: string; staged?: boolean; maxBytes: number },
  ) => Promise<{ diff: string; truncated: boolean }>;
  gitLog?: (
    workspacePath: string,
    opts: { sinceHours: number; limit: number; includeFiles: boolean },
  ) => Promise<WorkspaceGitLogResult>;
}

export interface PluginRpcSessionDeps {
  listSessions: (opts?: { limit?: number; cursor?: string }) => Promise<{
    items: Array<{
      id: string;
      title: string;
      status: string;
      updatedAt: string;
      provider?: string;
      providerName?: string;
      model?: string;
      workspaceName?: string;
      currentTps?: number;
      avgTps?: number;
      peakTps?: number;
      sparkline?: number[];
      usage?: {
        total: number;
        input: number;
        cachedInput: number;
        output: number;
        reasoning: number;
        lastTokens?: number;
        contextWindow?: number;
        costUsd: number;
      };
    }>;
    nextCursor?: string;
  }>;
  getMessages: (
    sessionId: string,
    opts?: { limit?: number },
  ) => Promise<Array<{ id: string; role: string; text: string; createdAt: string }>>;
  createSession: (input: {
    title?: string;
    prompt: string;
    runtime?: string;
    invokedByPluginId?: string;
  }) => Promise<{ sessionId: string }>;
  sendMessage: (
    sessionId: string,
    input: { text: string; invokedByPluginId?: string },
  ) => Promise<{ messageId: string }>;
}

export interface PluginBotRosterGroupItem {
  groupId: string;
  groupName: string;
  handle?: string;
  role?: string;
}

export interface PluginBotRosterItem {
  id: string;
  name: string;
  role?: string;
  provider: string;
  model?: string;
  enabled: boolean;
  groups: PluginBotRosterGroupItem[];
}

export interface PluginRpcBotGroupDeps {
  listGroups: () => Promise<Array<{ id: string; name: string; memberCount: number }>>;
  listBots?: (opts?: { includeDisabled?: boolean }) => Promise<PluginBotRosterItem[]>;
  getMessages: (
    groupId: string,
    opts?: { limit?: number },
  ) => Promise<Array<{ id: string; sender: string; senderBotId?: string; text: string; createdAt: string }>>;
  postMessage: (
    groupId: string,
    input: { text: string; invokedByPluginId?: string },
  ) => Promise<{ messageId: string }>;
  listDeliverables: (
    groupId: string,
  ) => Promise<Array<{ name: string; sizeBytes: number; updatedAt: string }>>;
  exportTemplate?: (groupId: string) => Promise<unknown>;
  getCloneResources?: () => Promise<unknown>;
  previewImport?: (input: Record<string, unknown>) => Promise<unknown>;
  importTemplate?: (pluginId: string, input: Record<string, unknown>) => Promise<unknown>;
}

export interface PluginRpcAgentDeps {
  listModels: () => Promise<Array<{ id: string; label: string; provider: string }>>;
  invokeModel: (input: {
    modelId?: string;
    system?: string;
    prompt: string;
    maxTokens: number;
    temperature?: number;
    signal: AbortSignal;
    invokedByPluginId: string;
  }) => Promise<{
    text: string;
    modelId: string;
    usage?: { inputTokens?: number; outputTokens?: number };
  }>;
}

export interface UserPluginRpcServiceOptions {
  manager: UserPluginManager;
  workspace?: PluginRpcWorkspaceDeps;
  sessions?: PluginRpcSessionDeps;
  botgroups?: PluginRpcBotGroupDeps;
  agents?: PluginRpcAgentDeps;
  telemetry?: PluginTelemetryService;
  fetchImpl?: typeof fetch;
  dnsLookup?: NetworkGuardDnsLookup;
  allowedHosts?: string[];
  now?: () => number;
  dailyAgentLimit?: number;
  rpcRateLimitPerMin?: number;
}

interface TokenBucketState {
  tokens: number;
  lastRefillMs: number;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

async function writeFileAtomic0600(filePath: string, content: Buffer | string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${randomBytes(5).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tempPath, content, { mode: 0o600 });
    await fs.rename(tempPath, filePath);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

function assertSafeRelativeWorkspacePath(relPath: string): string {
  const normalized = (relPath ?? "").trim().replaceAll("\\", "/");
  if (!normalized || normalized === ".") return ".";
  if (normalized.includes("\0") || path.isAbsolute(normalized) || /^[A-Za-z]:/.test(normalized)) {
    throw new PluginRpcError(403, "PERMISSION_DENIED", "禁止使用绝对路径或包含空字节的路径");
  }
  const segments = normalized.split("/").filter(Boolean);
  for (const seg of segments) {
    if (seg === ".." || seg === ".git" || seg === ".rcodex") {
      throw new PluginRpcError(
        403,
        "PERMISSION_DENIED",
        "禁止访问越界路径、.git 内部目录或系统 .rcodex 目录",
      );
    }
  }
  return segments.join("/");
}

async function resolveContainedWorkspaceTarget(
  workspaceRoot: string,
  relPath: string,
  allowCreateLeaf = false,
): Promise<{ rootReal: string; targetReal: string; relNormalized: string }> {
  const rootReal = await fs.realpath(workspaceRoot).catch(() => {
    throw new PluginRpcError(404, "NOT_FOUND", "工作区目录不存在");
  });
  const relClean = assertSafeRelativeWorkspacePath(relPath);
  if (relClean === ".") {
    return { rootReal, targetReal: rootReal, relNormalized: "." };
  }
  const candidate = path.resolve(rootReal, relClean);

  // 先尝试直接 realpath 校验完整目标
  try {
    const existingReal = await fs.realpath(candidate);
    if (existingReal !== rootReal && !existingReal.startsWith(rootReal + path.sep)) {
      throw new PluginRpcError(403, "PERMISSION_DENIED", "符号链接越出工作区边界");
    }
    return { rootReal, targetReal: existingReal, relNormalized: relClean };
  } catch (err) {
    if (err instanceof PluginRpcError) throw err;
    if (!allowCreateLeaf) {
      throw new PluginRpcError(404, "NOT_FOUND", `目标路径不存在: ${relClean}`);
    }
  }

  // 允许新建叶文件时：向上查找最近已存在父目录并做 realpath containment 检查
  let probe = path.dirname(candidate);
  const tailSegments = [path.basename(candidate)];
  while (true) {
    try {
      const parentReal = await fs.realpath(probe);
      if (parentReal !== rootReal && !parentReal.startsWith(rootReal + path.sep)) {
        throw new PluginRpcError(403, "PERMISSION_DENIED", "目标父目录符号链接越出工作区边界");
      }
      const joined = path.join(parentReal, ...tailSegments.reverse());
      if (!joined.startsWith(rootReal + path.sep)) {
        throw new PluginRpcError(403, "PERMISSION_DENIED", "目标路径越出工作区边界");
      }
      return { rootReal, targetReal: joined, relNormalized: relClean };
    } catch (err) {
      if (err instanceof PluginRpcError) throw err;
      const parent = path.dirname(probe);
      if (parent === probe) {
        throw new PluginRpcError(403, "PERMISSION_DENIED", "无效工作区路径");
      }
      tailSegments.push(path.basename(probe));
      probe = parent;
    }
  }
}

async function runFallbackGitStatus(workspacePath: string): Promise<{
  branch: string;
  dirty: boolean;
  changed: Array<{ path: string; status: string }>;
}> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["-C", workspacePath, "status", "--porcelain=v1", "-b"],
      { timeout: 5_000, maxBuffer: 512 * 1024 },
    );
    const lines = stdout.split(/\r?\n/).filter(Boolean);
    let branch = "";
    const changed: Array<{ path: string; status: string }> = [];
    for (const line of lines) {
      if (line.startsWith("## ")) {
        branch = line.slice(3).split("...")[0]!.trim();
      } else if (line.length >= 4) {
        changed.push({ status: line.slice(0, 2).trim() || "M", path: line.slice(3).trim() });
      }
    }
    return { branch, dirty: changed.length > 0, changed: changed.slice(0, 200) };
  } catch {
    return { branch: "", dirty: false, changed: [] };
  }
}

async function runFallbackGitDiff(
  workspacePath: string,
  opts: { path?: string; staged?: boolean; maxBytes: number },
): Promise<{ diff: string; truncated: boolean }> {
  const args = ["-C", workspacePath, "--no-pager", "diff"];
  if (opts.staged) args.push("--staged");
  if (opts.path) {
    const safeRel = assertSafeRelativeWorkspacePath(opts.path);
    if (safeRel !== ".") args.push("--", safeRel);
  }
  try {
    const { stdout } = await execFileAsync("git", args, {
      timeout: 5_000,
      maxBuffer: Math.min(2 * 1024 * 1024, opts.maxBytes + 65536),
    });
    const buf = Buffer.from(stdout, "utf8");
    if (buf.byteLength > opts.maxBytes) {
      return {
        diff: buf.subarray(0, opts.maxBytes).toString("utf8"),
        truncated: true,
      };
    }
    return { diff: stdout, truncated: false };
  } catch {
    return { diff: "", truncated: false };
  }
}

export interface SelectActiveWorkspaceSessionInput {
  workspacePath?: string;
  status?: string;
  hiddenAt?: string;
  lastUpdatedAt?: string;
  createdAt?: string;
}

/**
 * 优先选择处于运行中或最近活跃（按 lastUpdatedAt/createdAt 降序）且在授权根目录内的工作区路径。
 */
export function selectActiveWorkspacePath(
  sessions: readonly SelectActiveWorkspaceSessionInput[],
  allowedRoots: readonly string[],
): string | undefined {
  let bestVisible: { path: string; running: boolean; ts: number } | undefined;
  let bestHidden: { path: string; running: boolean; ts: number } | undefined;

  for (const s of sessions) {
    const ws = s.workspacePath?.trim();
    if (!ws || !isPathWithinAllowedRoots(ws, [...allowedRoots])) continue;
    const running = s.status === "running" || s.status === "starting";
    const parsedTs = Date.parse(s.lastUpdatedAt || s.createdAt || "");
    const ts = Number.isFinite(parsedTs) ? parsedTs : 0;
    const isBetter = (cur?: { running: boolean; ts: number }) =>
      !cur || (running !== cur.running ? running : ts > cur.ts);

    if (!s.hiddenAt) {
      if (isBetter(bestVisible)) bestVisible = { path: ws, running, ts };
    } else if (isBetter(bestHidden)) {
      bestHidden = { path: ws, running, ts };
    }
  }

  return bestVisible?.path ?? bestHidden?.path ?? allowedRoots[0];
}

const GIT_LOG_MAX_FILES_PER_COMMIT = 20;
const GIT_LOG_MAX_AUTHOR_CHARS = 64;
const GIT_LOG_MAX_SUBJECT_CHARS = 160;
const GIT_LOG_MAX_BUFFER_BYTES = 2 * 1024 * 1024;

function sanitizeGitAuthorName(raw: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/<[^>]*@[^>]*>/g, " ")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "unknown";
  return cleaned.slice(0, GIT_LOG_MAX_AUTHOR_CHARS);
}

function sanitizeGitSubject(raw: string, workspaceRealRoot: string): string {
  let text = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  const normalizedRoot = workspaceRealRoot.replace(/[\\/]+$/, "");
  if (normalizedRoot) {
    text = text.split(normalizedRoot).join("[workspace]");
    const slashRoot = normalizedRoot.replaceAll("\\", "/");
    if (slashRoot !== normalizedRoot) {
      text = text.split(slashRoot).join("[workspace]");
    }
  }
  text = text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/[A-Za-z]:(?:\\|\/)[^\s)"']+/g, "[path]")
    .replace(/(^|[\s(:="'])\/[A-Za-z0-9._-]+(?:\/[^\s)"']+)+/g, "$1[path]")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, GIT_LOG_MAX_SUBJECT_CHARS);
}

function sanitizeGitNumstatPath(rawPath: string): string | undefined {
  let p = rawPath.trim();
  if (p.startsWith('"') && p.endsWith('"') && p.length >= 2) {
    p = p.slice(1, -1);
  }
  p = p.replaceAll("\\", "/").trim();
  if (!p || p.includes("\0") || p.startsWith("/") || /^[A-Za-z]:/.test(p)) {
    return undefined;
  }
  const segments = p.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === "..")) {
    return undefined;
  }
  return segments.join("/");
}

function parseGitLogStdout(
  stdout: string,
  opts: { limit: number; includeFiles: boolean; workspaceRealRoot: string },
): { commits: WorkspaceGitLogCommit[]; truncated: boolean } {
  const rawRecords = stdout.split("\x1e").filter((part) => part.trim().length > 0);
  const hasMore = rawRecords.length > opts.limit;
  const sliced = rawRecords.slice(0, opts.limit);
  const commits: WorkspaceGitLogCommit[] = [];

  for (const record of sliced) {
    const fields = record.split("\x1f");
    if (fields.length < 4) continue;
    const hash = (fields[0] ?? "").trim().slice(0, 32);
    if (!hash) continue;
    const authorName = sanitizeGitAuthorName(fields[1] ?? "");
    const committedAt = (fields[2] ?? "").trim();
    const subject = sanitizeGitSubject(fields[3] ?? "", opts.workspaceRealRoot);
    const numstatBlock = fields.slice(4).join("\x1f");

    let filesChanged = 0;
    let insertions = 0;
    let deletions = 0;
    const files: WorkspaceGitLogFileItem[] = [];

    if (opts.includeFiles && numstatBlock) {
      const lines = numstatBlock.split(/\r?\n/);
      for (const line of lines) {
        if (!line.trim()) continue;
        const cols = line.split("\t");
        if (cols.length < 3) continue;
        const ins = cols[0] === "-" ? 0 : Math.max(0, Number.parseInt(cols[0] ?? "", 10) || 0);
        const del = cols[1] === "-" ? 0 : Math.max(0, Number.parseInt(cols[1] ?? "", 10) || 0);
        const safePath = sanitizeGitNumstatPath(cols.slice(2).join("\t"));
        if (!safePath) continue;
        filesChanged += 1;
        insertions += ins;
        deletions += del;
        if (files.length < GIT_LOG_MAX_FILES_PER_COMMIT) {
          files.push({ path: safePath, insertions: ins, deletions: del });
        }
      }
    }

    commits.push({
      hash,
      authorName,
      committedAt,
      subject,
      filesChanged,
      insertions,
      deletions,
      files,
    });
  }

  return { commits, truncated: hasMore };
}

async function runFallbackGitLog(
  workspaceRealRoot: string,
  opts: { sinceHours: number; limit: number; includeFiles: boolean; nowMs: number },
): Promise<WorkspaceGitLogResult> {
  try {
    const probe = await execFileAsync(
      "git",
      ["-C", workspaceRealRoot, "rev-parse", "--is-inside-work-tree"],
      { timeout: 5_000, maxBuffer: 64 * 1024 },
    );
    if (probe.stdout.trim() !== "true") {
      return { isGitRepo: false, branch: "", truncated: false, commits: [] };
    }
  } catch {
    return { isGitRepo: false, branch: "", truncated: false, commits: [] };
  }

  let branch = "";
  try {
    const branchRes = await execFileAsync(
      "git",
      ["-C", workspaceRealRoot, "rev-parse", "--abbrev-ref", "HEAD"],
      { timeout: 5_000, maxBuffer: 64 * 1024 },
    );
    branch = branchRes.stdout.trim();
  } catch {
    try {
      const symRes = await execFileAsync(
        "git",
        ["-C", workspaceRealRoot, "symbolic-ref", "--short", "HEAD"],
        { timeout: 5_000, maxBuffer: 64 * 1024 },
      );
      branch = symRes.stdout.trim();
    } catch {
      branch = "";
    }
  }

  const baseArgs = [
    "-C",
    workspaceRealRoot,
    "--no-pager",
    "log",
    "-n",
    String(opts.limit + 1),
    "--date=iso-strict",
    "--format=%x1e%h%x1f%an%x1f%cI%x1f%s%x1f",
  ];
  if (opts.sinceHours > 0) {
    const sinceIso = new Date(opts.nowMs - opts.sinceHours * 3600_000).toISOString();
    baseArgs.push(`--since=${sinceIso}`);
  }
  const fullArgs = opts.includeFiles
    ? [...baseArgs, "-m", "--first-parent", "--numstat"]
    : baseArgs;

  try {
    const { stdout } = await execFileAsync("git", fullArgs, {
      timeout: 5_000,
      maxBuffer: GIT_LOG_MAX_BUFFER_BYTES,
    });
    const parsed = parseGitLogStdout(stdout, {
      limit: opts.limit,
      includeFiles: opts.includeFiles,
      workspaceRealRoot,
    });
    return {
      isGitRepo: true,
      branch,
      truncated: parsed.truncated,
      commits: parsed.commits,
    };
  } catch (error) {
    // 含超大提交导致 numstat 超出 2MB maxBuffer 时，自动降级无 numstat 拉取并标记 truncated
    const code = (error as { code?: unknown })?.code;
    if (opts.includeFiles && code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      try {
        const { stdout } = await execFileAsync("git", baseArgs, {
          timeout: 5_000,
          maxBuffer: GIT_LOG_MAX_BUFFER_BYTES,
        });
        const parsed = parseGitLogStdout(stdout, {
          limit: opts.limit,
          includeFiles: false,
          workspaceRealRoot,
        });
        return {
          isGitRepo: true,
          branch,
          truncated: true,
          commits: parsed.commits,
        };
      } catch {
        return { isGitRepo: true, branch, truncated: true, commits: [] };
      }
    }
    return { isGitRepo: true, branch, truncated: false, commits: [] };
  }
}

/**
 * 插件后端能力代理（`POST /user-plugins/:id/rpc`）：
 * 执行 5 层硬门控（插件可用性、能力权限、schema/体积校验、Token Bucket 与日配额限流、审计与脱敏）。
 */
export class UserPluginRpcService {
  private readonly manager: UserPluginManager;
  private readonly workspace?: PluginRpcWorkspaceDeps;
  private readonly sessions?: PluginRpcSessionDeps;
  private readonly botgroups?: PluginRpcBotGroupDeps;
  private readonly agents?: PluginRpcAgentDeps;
  get localTelemetry() { return this.telemetry?.local; }
  private readonly telemetry?: PluginTelemetryService;
  private readonly hasCustomFetch: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly dnsLookup?: NetworkGuardDnsLookup;
  private readonly allowedHosts?: string[];
  private readonly now: () => number;
  private readonly dailyAgentLimit: number;
  private readonly rpcRateLimitPerMin: number;

  private readonly buckets = new Map<string, TokenBucketState>();
  private readonly activeAgentPlugins = new Set<string>();
  private readonly dailyAgentCounts = new Map<string, { day: string; count: number }>();
  private readonly storageLocks = new Map<string, Promise<void>>();

  constructor(options: UserPluginRpcServiceOptions) {
    this.manager = options.manager;
    this.workspace = options.workspace;
    this.sessions = options.sessions;
    this.botgroups = options.botgroups;
    this.agents = options.agents;
    this.telemetry = options.telemetry;
    this.hasCustomFetch = Boolean(options.fetchImpl);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.dnsLookup = options.dnsLookup;
    this.allowedHosts = options.allowedHosts;
    this.now = options.now ?? Date.now;
    this.dailyAgentLimit = options.dailyAgentLimit ?? RPC_AGENT_DEFAULT_DAILY_LIMIT;
    this.rpcRateLimitPerMin = options.rpcRateLimitPerMin ?? 300;
  }

  private consumeRateLimit(key: string, capacity: number, windowMs: number): void {
    const nowMs = this.now();
    const state = this.buckets.get(key) ?? { tokens: capacity, lastRefillMs: nowMs };
    const elapsed = Math.max(0, nowMs - state.lastRefillMs);
    const refillRate = capacity / windowMs;
    const refilled = Math.min(capacity, state.tokens + elapsed * refillRate);
    if (refilled < 1) {
      const retryAfterMs = Math.max(50, Math.ceil((1 - refilled) / refillRate));
      throw new PluginRpcError(
        429,
        "RATE_LIMITED",
        "插件调用频率超出限制，请稍后重试",
        retryAfterMs,
      );
    }
    state.tokens = refilled - 1;
    state.lastRefillMs = nowMs;
    this.buckets.set(key, state);
  }

  private withStorageLock<T>(pluginId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.storageLocks.get(pluginId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    this.storageLocks.set(
      pluginId,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  private storageFilePath(pluginId: string): string {
    return path.join(this.manager.stateDir, "data", pluginId, "kv.json");
  }

  private async readStorageMap(pluginId: string): Promise<Record<string, unknown>> {
    try {
      const raw = await fs.readFile(this.storageFilePath(pluginId), "utf8");
      const parsed = JSON.parse(raw) as unknown;
      return asRecord(parsed);
    } catch {
      return {};
    }
  }

  async handleRpc(
    pluginId: string,
    body: unknown,
  ): Promise<{ statusCode: number; body: Record<string, unknown> }> {
    const bodyObj = asRecord(body);
    const method = typeof bodyObj.method === "string" ? bodyObj.method.trim() : "";
    const params = asRecord(bodyObj.params);

    try {
      const data = await this.executeRpc(pluginId, method, params);
      return {
        statusCode: 200,
        body: { ok: true, data },
      };
    } catch (error) {
      if (error instanceof PluginRpcError) {
        return {
          statusCode: error.statusCode,
          body: {
            ok: false,
            error: error.bridgeCode,
            message: error.message,
            ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
          },
        };
      }
      if (error instanceof UserPluginActionError) {
        return {
          statusCode: error.statusCode,
          body: {
            ok: false,
            error: error.code,
            message: error.message,
          },
        };
      }
      return {
        statusCode: 500,
        body: {
          ok: false,
          error: "INTERNAL_ERROR",
          message: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }

  private async executeRpc(
    pluginId: string,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    if (!method) {
      throw new PluginRpcError(400, "INVALID_PARAMS", "缺少 RPC method 参数");
    }

    const requiredCap = RPC_METHOD_CAPABILITY[method];
    if (!requiredCap) {
      throw new PluginRpcError(400, "INVALID_PARAMS", `不支持的 RPC 方法: ${method}`);
    }

    // 第 1 层：校验插件启用状态、熔断态与完整清单
    const ctx = await this.manager.getPluginRpcContext(pluginId);

    // 第 2 层：静态能力映射鉴权，违例即记入审计日志
    if (!ctx.grantedCapabilities.includes(requiredCap)) {
      await this.manager.recordExternalAudit({
        pluginId,
        action: "rpc_denied",
        actor: `plugin:${pluginId}`,
        status: "denied",
        summary: `拒绝越权调用 ${method}（缺少能力 ${requiredCap}）`,
        details: { method, requiredCap },
      });
      throw new PluginRpcError(
        403,
        "PERMISSION_DENIED",
        `插件 "${pluginId}" 未获授权能力 "${requiredCap}"`,
      );
    }

    // 第 4 层：按插件独立 Token Bucket 限流（默认每分钟 300 次；network.fetch 与 agents.invoke 另有更严格配额）
    this.consumeRateLimit(`rpc:${pluginId}`, this.rpcRateLimitPerMin, 60_000);

    let result: unknown;
    try {
      result = await this.dispatchMethod(ctx, method, params);
    } catch (err) {
      if (AUDITED_WRITE_METHODS.has(method)) {
        await this.manager.recordExternalAudit({
          pluginId,
          action: "write_file",
          actor: `plugin:${pluginId}`,
          status: err instanceof PluginRpcError && err.bridgeCode === "PERMISSION_DENIED" ? "denied" : "failed",
          summary: `调用 ${method} 失败: ${err instanceof Error ? err.message : String(err)}`,
          details: { method },
        });
      }
      throw err;
    }

    // 第 5 层：高风险与写操作审计日志（脱敏）
    if (AUDITED_WRITE_METHODS.has(method)) {
      await this.manager.recordExternalAudit({
        pluginId,
        action: "write_file",
        actor: `plugin:${pluginId}`,
        status: "ok",
        summary: `执行 ${method}`,
        details: { method },
      });
    }
    return result;
  }

  private async resolveActiveWorkspace(): Promise<string> {
    if (!this.workspace) {
      throw new PluginRpcError(404, "NOT_FOUND", "当前运行环境未挂载工作区能力");
    }
    const allowedRoots = this.workspace.getAllowedRoots();
    const candidate = (await this.workspace.getActiveWorkspacePath?.()) ?? allowedRoots[0];
    if (!candidate || !isPathWithinAllowedRoots(candidate, allowedRoots)) {
      throw new PluginRpcError(403, "PERMISSION_DENIED", "无有效授权的工作区目录");
    }
    return candidate;
  }

  private async dispatchMethod(
    ctx: Awaited<ReturnType<UserPluginManager["getPluginRpcContext"]>>,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    switch (method) {
      case "workspace.getActive": {
        if (!this.workspace) return null;
        const allowedRoots = this.workspace.getAllowedRoots();
        const candidate = (await this.workspace.getActiveWorkspacePath?.()) ?? allowedRoots[0];
        if (!candidate || !isPathWithinAllowedRoots(candidate, allowedRoots)) return null;
        const status = this.workspace.gitStatus
          ? await this.workspace.gitStatus(candidate).catch(() => undefined)
          : await runFallbackGitStatus(candidate);
        return {
          workspaceId: candidate,
          rootName: path.basename(candidate) || candidate,
          ...(status?.branch ? { gitBranch: status.branch } : {}),
        };
      }

      case "workspace.listDir": {
        const ws = await this.resolveActiveWorkspace();
        const relPath = typeof params.relPath === "string" && params.relPath.trim() ? params.relPath : ".";
        const { rootReal, targetReal } = await resolveContainedWorkspaceTarget(ws, relPath);
        const st = await fs.stat(targetReal).catch(() => {
          throw new PluginRpcError(404, "NOT_FOUND", "目录不存在");
        });
        if (!st.isDirectory()) {
          throw new PluginRpcError(400, "INVALID_PARAMS", "目标路径不是目录");
        }
        const entries = await fs.readdir(targetReal, { withFileTypes: true });
        const out: Array<{ name: string; path: string; kind: "file" | "dir"; sizeBytes?: number }> = [];
        for (const item of entries.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 500)) {
          if (item.name === ".git") continue;
          const full = path.join(targetReal, item.name);
          const rel = path.relative(rootReal, full).replaceAll("\\", "/");
          if (item.isDirectory()) {
            out.push({ name: item.name, path: rel, kind: "dir" });
          } else if (item.isFile()) {
            const fst = await fs.stat(full).catch(() => undefined);
            out.push({
              name: item.name,
              path: rel,
              kind: "file",
              ...(fst ? { sizeBytes: fst.size } : {}),
            });
          }
        }
        return out;
      }

      case "workspace.readFile": {
        const ws = await this.resolveActiveWorkspace();
        const relPath = typeof params.relPath === "string" ? params.relPath : "";
        if (!relPath.trim()) {
          throw new PluginRpcError(400, "INVALID_PARAMS", "缺少 relPath 参数");
        }
        const encoding = params.encoding === "base64" ? "base64" : "utf8";
        const { targetReal } = await resolveContainedWorkspaceTarget(ws, relPath);
        const st = await fs.stat(targetReal).catch(() => {
          throw new PluginRpcError(404, "NOT_FOUND", `文件不存在: ${relPath}`);
        });
        if (!st.isFile()) {
          throw new PluginRpcError(400, "INVALID_PARAMS", "目标路径不是文件");
        }
        if (st.size > RPC_WORKSPACE_FILE_MAX_BYTES) {
          throw new PluginRpcError(413, "PAYLOAD_TOO_LARGE", "文件超出 5MB 读取上限");
        }
        const buf = await fs.readFile(targetReal);
        return {
          content: encoding === "base64" ? buf.toString("base64") : buf.toString("utf8"),
          sizeBytes: st.size,
          mtimeMs: st.mtimeMs,
        };
      }

      case "workspace.writeFile": {
        const ws = await this.resolveActiveWorkspace();
        const relPath = typeof params.relPath === "string" ? params.relPath : "";
        if (!relPath.trim() || relPath.trim() === ".") {
          throw new PluginRpcError(400, "INVALID_PARAMS", "缺少有效写入文件路径 relPath");
        }
        if (typeof params.content !== "string") {
          throw new PluginRpcError(400, "INVALID_PARAMS", "content 必须为字符串");
        }
        const encoding = params.encoding === "base64" ? "base64" : "utf8";
        const buf = Buffer.from(params.content, encoding);
        if (buf.byteLength > RPC_WORKSPACE_FILE_MAX_BYTES) {
          throw new PluginRpcError(413, "PAYLOAD_TOO_LARGE", "写入内容超出 5MB 上限");
        }
        const { targetReal } = await resolveContainedWorkspaceTarget(ws, relPath, true);
        if (typeof params.expectedMtimeMs === "number") {
          const curStat = await fs.stat(targetReal).catch(() => undefined);
          if (!curStat) {
            throw new PluginRpcError(409, "INVALID_PARAMS", "乐观锁校验失败：目标文件已不存在");
          }
          if (Math.abs(curStat.mtimeMs - params.expectedMtimeMs) > 1) {
            throw new PluginRpcError(
              409,
              "INVALID_PARAMS",
              "乐观锁冲突：文件已被其他编辑修改，请重新读取后再保存",
            );
          }
        }
        await writeFileAtomic0600(targetReal, buf);
        const after = await fs.stat(targetReal);
        return {
          mtimeMs: after.mtimeMs,
          sizeBytes: after.size,
        };
      }

      case "workspace.gitStatus": {
        const ws = await this.resolveActiveWorkspace();
        if (this.workspace?.gitStatus) {
          return this.workspace.gitStatus(ws);
        }
        return runFallbackGitStatus(ws);
      }

      case "workspace.gitDiff": {
        const ws = await this.resolveActiveWorkspace();
        const maxBytes = Math.max(
          1024,
          Math.min(
            RPC_WORKSPACE_FILE_MAX_BYTES,
            typeof params.maxBytes === "number" ? Math.trunc(params.maxBytes) : 256 * 1024,
          ),
        );
        const diffPath = typeof params.path === "string" && params.path.trim() ? params.path.trim() : undefined;
        if (diffPath) assertSafeRelativeWorkspacePath(diffPath);
        const staged = params.staged === true;
        if (this.workspace?.gitDiff) {
          return this.workspace.gitDiff(ws, { path: diffPath, staged, maxBytes });
        }
        return runFallbackGitDiff(ws, { path: diffPath, staged, maxBytes });
      }

      case "workspace.gitLog": {
        const ws = await this.resolveActiveWorkspace();
        const wsReal = await fs.realpath(ws).catch(() => {
          throw new PluginRpcError(404, "NOT_FOUND", "工作区目录不存在");
        });
        if (this.workspace && !isPathWithinAllowedRoots(wsReal, this.workspace.getAllowedRoots())) {
          throw new PluginRpcError(403, "PERMISSION_DENIED", "工作区符号链接越出授权边界");
        }
        const rawSinceHours =
          typeof params.sinceHours === "number" && Number.isFinite(params.sinceHours)
            ? Math.trunc(params.sinceHours)
            : 24;
        const sinceHours = rawSinceHours <= 0 ? 0 : Math.min(720, rawSinceHours);
        const rawLimit =
          typeof params.limit === "number" && Number.isFinite(params.limit)
            ? Math.trunc(params.limit)
            : 50;
        const limit = Math.max(1, Math.min(100, rawLimit));
        const includeFiles = params.includeFiles !== false;
        if (this.workspace?.gitLog) {
          return this.workspace.gitLog(wsReal, { sinceHours, limit, includeFiles });
        }
        return runFallbackGitLog(wsReal, {
          sinceHours,
          limit,
          includeFiles,
          nowMs: this.now(),
        });
      }

      case "sessions.list": {
        if (!this.sessions) throw new PluginRpcError(404, "NOT_FOUND", "会话能力不可用");
        await this.telemetry?.prepareAttributions();
        const limit = typeof params.limit === "number" ? Math.max(1, Math.min(100, Math.trunc(params.limit))) : 20;
        const cursor = typeof params.cursor === "string" ? params.cursor : undefined;
        return this.sessions.listSessions({ limit, cursor });
      }

      case "sessions.getMessages": {
        if (!this.sessions) throw new PluginRpcError(404, "NOT_FOUND", "会话能力不可用");
        const sessionId = typeof params.sessionId === "string" ? params.sessionId.trim() : "";
        if (!sessionId) throw new PluginRpcError(400, "INVALID_PARAMS", "缺少 sessionId");
        const limit = typeof params.limit === "number" ? Math.max(1, Math.min(200, Math.trunc(params.limit))) : 50;
        return this.sessions.getMessages(sessionId, { limit });
      }

      case "sessions.create": {
        if (!this.sessions) throw new PluginRpcError(404, "NOT_FOUND", "会话能力不可用");
        const prompt = typeof params.prompt === "string" ? params.prompt : "";
        if (!prompt.trim() || Buffer.byteLength(prompt, "utf8") > RPC_AGENT_MAX_PROMPT_BYTES) {
          throw new PluginRpcError(400, "INVALID_PARAMS", "prompt 不能为空且不超过 32KB");
        }
        return this.sessions.createSession({
          title: typeof params.title === "string" ? params.title : undefined,
          prompt,
          runtime: typeof params.runtime === "string" ? params.runtime : undefined,
          invokedByPluginId: ctx.pluginId,
        });
      }

      case "sessions.sendMessage": {
        if (!this.sessions) throw new PluginRpcError(404, "NOT_FOUND", "会话能力不可用");
        const sessionId = typeof params.sessionId === "string" ? params.sessionId.trim() : "";
        const text = typeof params.text === "string" ? params.text : "";
        if (!sessionId || !text.trim() || Buffer.byteLength(text, "utf8") > RPC_AGENT_MAX_PROMPT_BYTES) {
          throw new PluginRpcError(400, "INVALID_PARAMS", "sessionId 与 text 无效");
        }
        return this.sessions.sendMessage(sessionId, { text, invokedByPluginId: ctx.pluginId });
      }

      case "botgroups.list": {
        if (!this.botgroups) throw new PluginRpcError(404, "NOT_FOUND", "协作群能力不可用");
        return this.botgroups.listGroups();
      }

      case "botgroups.listBots": {
        if (!this.botgroups) throw new PluginRpcError(404, "NOT_FOUND", "协作群能力不可用");
        if (!this.botgroups.listBots) return [];
        const includeDisabled = params.includeDisabled === true;
        const rawBots = await this.botgroups.listBots({ includeDisabled });
        const list = Array.isArray(rawBots) ? rawBots : [];
        return list.slice(0, 100).map((bot) => {
          const safeId = typeof bot.id === "string" ? bot.id.trim().slice(0, 128) : "";
          const safeName = sanitizeTelemetryShortText(bot.name, 64) || safeId;
          const safeRole = sanitizeTelemetryShortText(bot.role, 48);
          const safeModel = sanitizeTelemetryShortText(bot.model, 80);
          const safeGroups = (Array.isArray(bot.groups) ? bot.groups : [])
            .slice(0, 32)
            .map((g) => {
              const gId = typeof g.groupId === "string" ? g.groupId.trim().slice(0, 128) : "";
              const gName = sanitizeTelemetryShortText(g.groupName, 64) || gId;
              const gHandle = sanitizeTelemetryShortText(g.handle, 48);
              const gRole = sanitizeTelemetryShortText(g.role, 48);
              return {
                groupId: gId,
                groupName: gName,
                ...(gHandle ? { handle: gHandle } : {}),
                ...(gRole ? { role: gRole } : {}),
              };
            })
            .filter((g) => g.groupId.length > 0);
          return {
            id: safeId,
            name: safeName,
            ...(safeRole ? { role: safeRole } : {}),
            provider: String(bot.provider || "codex").slice(0, 48),
            ...(safeModel ? { model: safeModel } : {}),
            enabled: bot.enabled === true,
            groups: safeGroups,
          };
        }).filter((b) => b.id.length > 0);
      }

      case "botgroups.getMessages": {
        if (!this.botgroups) throw new PluginRpcError(404, "NOT_FOUND", "协作群能力不可用");
        const groupId = typeof params.groupId === "string" ? params.groupId.trim() : "";
        if (!groupId) throw new PluginRpcError(400, "INVALID_PARAMS", "缺少 groupId");
        const limit = typeof params.limit === "number" ? Math.max(1, Math.min(200, Math.trunc(params.limit))) : 50;
        return this.botgroups.getMessages(groupId, { limit });
      }

      case "botgroups.postMessage": {
        if (!this.botgroups) throw new PluginRpcError(404, "NOT_FOUND", "协作群能力不可用");
        const groupId = typeof params.groupId === "string" ? params.groupId.trim() : "";
        const text = typeof params.text === "string" ? params.text : "";
        if (!groupId || !text.trim() || Buffer.byteLength(text, "utf8") > RPC_AGENT_MAX_PROMPT_BYTES) {
          throw new PluginRpcError(400, "INVALID_PARAMS", "groupId 与 text 无效");
        }
        return this.botgroups.postMessage(groupId, { text, invokedByPluginId: ctx.pluginId });
      }

      case "botgroups.listDeliverables": {
        if (!this.botgroups) throw new PluginRpcError(404, "NOT_FOUND", "协作群能力不可用");
        const groupId = typeof params.groupId === "string" ? params.groupId.trim() : "";
        if (!groupId) throw new PluginRpcError(400, "INVALID_PARAMS", "缺少 groupId");
        return this.botgroups.listDeliverables(groupId);
      }

      case "botgroups.exportTemplate": {
        if (!this.botgroups?.exportTemplate) {
          throw new PluginRpcError(404, "NOT_FOUND", "协作群模板导出能力不可用");
        }
        const groupId = typeof params.groupId === "string" ? params.groupId.trim() : "";
        if (!groupId) throw new PluginRpcError(400, "INVALID_PARAMS", "缺少 groupId");
        return this.botgroups.exportTemplate(groupId);
      }

      case "botgroups.getCloneResources": {
        if (!this.botgroups?.getCloneResources) {
          throw new PluginRpcError(404, "NOT_FOUND", "协作群克隆资源查询能力不可用");
        }
        return this.botgroups.getCloneResources();
      }

      case "botgroups.previewImport": {
        if (!this.botgroups?.previewImport) {
          throw new PluginRpcError(404, "NOT_FOUND", "协作群导入预检能力不可用");
        }
        return this.botgroups.previewImport(params);
      }

      case "botgroups.importTemplate": {
        if (!this.botgroups?.importTemplate) {
          throw new PluginRpcError(404, "NOT_FOUND", "协作群模板导入能力不可用");
        }
        // 高成本批量建群写操作专用限流：每插件每分钟最多 5 次
        this.consumeRateLimit(`botgroup-import:${ctx.pluginId}`, 5, 60_000);
        return this.botgroups.importTemplate(ctx.pluginId, params);
      }

      case "agents.listModels": {
        if (!this.agents) return [];
        return this.agents.listModels();
      }

      case "telemetry.getRecentRequests": {
        if (!this.telemetry) throw new PluginRpcError(404, "NOT_FOUND", "遥测服务不可用");
        await this.telemetry.prepareAttributions();
        return this.telemetry.getRecentRequests(params);
      }
      case "telemetry.getLive": {
        if (!this.telemetry) {
          throw new PluginRpcError(404, "NOT_FOUND", "遥测服务不可用");
        }
        await this.telemetry.prepareAttributions();
        const limit = typeof params.limit === "number" && Number.isFinite(params.limit)
          ? Math.trunc(params.limit)
          : undefined;
        const sourceTypes = Array.isArray(params.sourceTypes)
          ? params.sourceTypes.filter(
              (v): v is PluginTelemetrySourceType =>
                v === "session" || v === "taskbot" || v === "botgroup" || v === "schedule" || v === "local",
            )
          : undefined;
        return this.telemetry.getLive({
          limit,
          ...(sourceTypes && sourceTypes.length > 0 ? { sourceTypes } : {}),
        });
      }

      case "telemetry.getSummary": {
        if (!this.telemetry) {
          throw new PluginRpcError(404, "NOT_FOUND", "遥测服务不可用");
        }
        await this.telemetry.prepareAttributions();
        const period = typeof params.period === "string" ? params.period : undefined;
        return this.telemetry.getSummary({ period });
      }

      case "telemetry.getQuotas": {
        if (!this.telemetry) {
          throw new PluginRpcError(404, "NOT_FOUND", "遥测服务不可用");
        }
        const refresh = params.refresh === true;
        return this.telemetry.getQuotas({ refresh });
      }

      case "agents.invoke": {
        if (!this.agents) throw new PluginRpcError(404, "NOT_FOUND", "模型调用能力不可用");
        // 防递归死循环与并发 1 + 6 req/min + 日配额上限 200
        if (this.activeAgentPlugins.has(ctx.pluginId) || params.invokedByPluginId === ctx.pluginId) {
          throw new PluginRpcError(403, "PERMISSION_DENIED", "禁止插件在同一推理链路中递归调用自身");
        }
        this.consumeRateLimit(`agents:${ctx.pluginId}`, 6, 60_000);

        const todayKey = new Date(this.now()).toISOString().slice(0, 10);
        const dayEntry = this.dailyAgentCounts.get(ctx.pluginId);
        const currentCount = dayEntry && dayEntry.day === todayKey ? dayEntry.count : 0;
        if (currentCount >= this.dailyAgentLimit) {
          throw new PluginRpcError(
            429,
            "RATE_LIMITED",
            `插件今日 agents.invoke 配额已达上限（${this.dailyAgentLimit} 次）`,
            60_000,
          );
        }

        const prompt = typeof params.prompt === "string" ? params.prompt : "";
        if (!prompt.trim()) {
          throw new PluginRpcError(400, "INVALID_PARAMS", "prompt 不能为空");
        }
        if (Buffer.byteLength(prompt, "utf8") > RPC_AGENT_MAX_PROMPT_BYTES) {
          throw new PluginRpcError(413, "PAYLOAD_TOO_LARGE", "prompt 超出 32KB 上限");
        }
        const system = typeof params.system === "string" ? params.system.slice(0, 8192) : undefined;
        const modelId = typeof params.modelId === "string" && params.modelId.trim() ? params.modelId.trim() : undefined;
        const maxTokens = Math.max(
          64,
          Math.min(4096, typeof params.maxTokens === "number" ? Math.trunc(params.maxTokens) : 1024),
        );
        const temperature =
          typeof params.temperature === "number" && Number.isFinite(params.temperature)
            ? Math.max(0, Math.min(2, params.temperature))
            : undefined;

        this.activeAgentPlugins.add(ctx.pluginId);
        this.dailyAgentCounts.set(ctx.pluginId, { day: todayKey, count: currentCount + 1 });
        const signal = AbortSignal.timeout(RPC_AGENT_TIMEOUT_MS);
        try {
          return await this.agents.invokeModel({
            modelId,
            system,
            prompt,
            maxTokens,
            temperature,
            signal,
            invokedByPluginId: ctx.pluginId,
          });
        } catch (err) {
          if (err instanceof Error && err.name === "TimeoutError") {
            throw new PluginRpcError(504, "TIMEOUT", "模型推理超时（>30s）");
          }
          throw err;
        } finally {
          this.activeAgentPlugins.delete(ctx.pluginId);
        }
      }

      case "storage.get": {
        const key = typeof params.key === "string" ? params.key : "";
        if (!key) throw new PluginRpcError(400, "INVALID_PARAMS", "缺少 storage key");
        const map = await this.readStorageMap(ctx.pluginId);
        return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
      }

      case "storage.set": {
        const key = typeof params.key === "string" ? params.key : "";
        if (!key || key.length > 128) {
          throw new PluginRpcError(400, "INVALID_PARAMS", "storage key 不能为空且不超过 128 字符");
        }
        if (params.value === undefined) {
          throw new PluginRpcError(400, "INVALID_PARAMS", "缺少 storage value（删除请用 storage.delete）");
        }
        const serializedVal = JSON.stringify(params.value);
        if (serializedVal === undefined) {
          throw new PluginRpcError(400, "INVALID_PARAMS", "storage value 必须可 JSON 序列化");
        }
        if (Buffer.byteLength(serializedVal, "utf8") > RPC_STORAGE_MAX_VALUE_BYTES) {
          throw new PluginRpcError(413, "PAYLOAD_TOO_LARGE", "单个存储键值超出 256KB 上限");
        }
        return this.withStorageLock(ctx.pluginId, async () => {
          const map = await this.readStorageMap(ctx.pluginId);
          if (!Object.prototype.hasOwnProperty.call(map, key) && Object.keys(map).length >= RPC_STORAGE_MAX_KEYS) {
            throw new PluginRpcError(413, "PAYLOAD_TOO_LARGE", `单插件存储键数量已达上限（${RPC_STORAGE_MAX_KEYS}）`);
          }
          map[key] = params.value;
          const totalRaw = JSON.stringify(map);
          if (Buffer.byteLength(totalRaw, "utf8") > RPC_STORAGE_MAX_TOTAL_BYTES) {
            throw new PluginRpcError(413, "PAYLOAD_TOO_LARGE", "单插件 KV 总大小超出 2MB 上限");
          }
          await writeFileAtomic0600(this.storageFilePath(ctx.pluginId), totalRaw + "\n");
          return null;
        });
      }

      case "storage.delete": {
        const key = typeof params.key === "string" ? params.key : "";
        if (!key) throw new PluginRpcError(400, "INVALID_PARAMS", "缺少 storage key");
        return this.withStorageLock(ctx.pluginId, async () => {
          const map = await this.readStorageMap(ctx.pluginId);
          if (Object.prototype.hasOwnProperty.call(map, key)) {
            delete map[key];
            await writeFileAtomic0600(this.storageFilePath(ctx.pluginId), JSON.stringify(map) + "\n");
          }
          return null;
        });
      }

      case "storage.listKeys": {
        const map = await this.readStorageMap(ctx.pluginId);
        return Object.keys(map).sort();
      }

      case "storage.getPublicSettings": {
        return { ...ctx.publicSettings };
      }

      case "network.fetch": {
        this.consumeRateLimit(`net:${ctx.pluginId}`, 30, 60_000);
        const rawUrl = typeof params.url === "string" ? params.url.trim() : "";
        if (!rawUrl) throw new PluginRpcError(400, "INVALID_PARAMS", "缺少请求 url");

        // 仅允许在 headers 值与 url query 参数中出现 ${secrets.*} / ${settings.*}，禁止在 host/path 拼接密文
        let parsedRawUrl: URL;
        try {
          parsedRawUrl = new URL(rawUrl);
        } catch {
          throw new PluginRpcError(400, "INVALID_PARAMS", "network.fetch url 格式非法");
        }
        const rawBeforeQuery = rawUrl.split(/[?#]/)[0] ?? "";
        let decodedPath = parsedRawUrl.pathname;
        try {
          decodedPath = decodeURIComponent(parsedRawUrl.pathname);
        } catch {
          // 保持原值
        }
        if (
          rawBeforeQuery.includes("${secrets.")
          || rawBeforeQuery.includes("${settings.")
          || decodedPath.includes("${secrets.")
          || decodedPath.includes("${settings.")
          || parsedRawUrl.hostname.includes("${secrets.")
        ) {
          throw new PluginRpcError(
            403,
            "PERMISSION_DENIED",
            "安全策略仅允许在请求头或 URL 查询参数中使用密钥占位符",
          );
        }

        // 检查 manifest.networkEgressAllowlist（精确 origin 匹配）
        const allowlist = ctx.manifest.networkEgressAllowlist;
        if (allowlist.length === 0 || !allowlist.includes(parsedRawUrl.origin)) {
          throw new PluginRpcError(
            403,
            "PERMISSION_DENIED",
            `目标域名 "${parsedRawUrl.origin}" 未在插件清单 networkEgressAllowlist 中声明`,
          );
        }

        // 插值 URL query 参数中的 ${secrets.*} / ${settings.*}
        const interpolateWithBoth = (tmpl: string): string => {
          const withSecrets = tmpl.replace(/\$\{secrets\.([A-Za-z0-9_.-]{1,64})\}/g, (_m, k: string) =>
            Object.prototype.hasOwnProperty.call(ctx.secrets, k) ? ctx.secrets[k]! : "",
          );
          return interpolateSettingsTemplate(withSecrets, ctx.publicSettings, ctx.secrets);
        };
        const resolvedUrlObj = new URL(parsedRawUrl.toString());
        for (const [qk, qv] of Array.from(resolvedUrlObj.searchParams.entries())) {
          resolvedUrlObj.searchParams.set(qk, interpolateWithBoth(qv));
        }
        const finalUrl = resolvedUrlObj.toString();

        try {
          await assertSafePluginNetworkUrl(finalUrl, {
            allowHttp: false,
            allowPrivateNetwork: ctx.grantedCapabilities.includes("network:private"),
            allowedHosts: this.allowedHosts,
            dnsLookup: this.dnsLookup,
            skipDnsOnUnresolvedWhenMocked: this.hasCustomFetch && !this.dnsLookup,
          });
        } catch (err) {
          if (err instanceof PluginNetworkGuardError) {
            throw new PluginRpcError(403, "NETWORK_BLOCKED", err.message);
          }
          throw err;
        }

        const methodUpper = typeof params.method === "string" ? params.method.toUpperCase() : "GET";
        if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(methodUpper)) {
          throw new PluginRpcError(400, "INVALID_PARAMS", `不支持的 HTTP 方法: ${methodUpper}`);
        }

        const reqHeaders: Record<string, string> = {};
        for (const [hk, hv] of Object.entries(asRecord(params.headers))) {
          if (typeof hv === "string") {
            reqHeaders[hk] = interpolateWithBoth(hv);
          }
        }
        const reqBody = typeof params.body === "string" ? params.body : undefined;
        const timeoutMs = Math.max(
          1000,
          Math.min(
            RPC_NETWORK_TIMEOUT_MS,
            typeof params.timeoutMs === "number" ? Math.trunc(params.timeoutMs) : RPC_NETWORK_TIMEOUT_MS,
          ),
        );

        let response: Response;
        try {
          response = await this.fetchImpl(finalUrl, {
            method: methodUpper,
            headers: reqHeaders,
            ...(reqBody !== undefined && methodUpper !== "GET" ? { body: reqBody } : {}),
            redirect: "manual",
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (err) {
          if (err instanceof Error && err.name === "TimeoutError") {
            throw new PluginRpcError(504, "TIMEOUT", `外部请求超时（>${timeoutMs}ms）`);
          }
          throw new PluginRpcError(
            502,
            "NETWORK_BLOCKED",
            redactSecrets(err instanceof Error ? err.message : String(err), Object.values(ctx.secrets)),
          );
        }

        // 响应头剥离 Set-Cookie
        const respHeaders: Record<string, string> = {};
        response.headers.forEach((value, key) => {
          if (key.toLowerCase() === "set-cookie") return;
          respHeaders[key] = redactSecrets(value, Object.values(ctx.secrets));
        });

        let truncated = false;
        let bodyText = "";
        if (response.body) {
          const reader = response.body.getReader();
          const chunks: Buffer[] = [];
          let total = 0;
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              if (!value) continue;
              if (total + value.byteLength > RPC_NETWORK_MAX_BODY_BYTES) {
                const remain = RPC_NETWORK_MAX_BODY_BYTES - total;
                if (remain > 0) chunks.push(Buffer.from(value.subarray(0, remain)));
                truncated = true;
                await reader.cancel().catch(() => undefined);
                break;
              }
              chunks.push(Buffer.from(value));
              total += value.byteLength;
            }
          } finally {
            reader.releaseLock();
          }
          bodyText = Buffer.concat(chunks).toString("utf8");
        } else {
          const rawText = await response.text();
          const rawBuf = Buffer.from(rawText, "utf8");
          if (rawBuf.byteLength > RPC_NETWORK_MAX_BODY_BYTES) {
            truncated = true;
            bodyText = rawBuf.subarray(0, RPC_NETWORK_MAX_BODY_BYTES).toString("utf8");
          } else {
            bodyText = rawText;
          }
        }

        return {
          status: response.status,
          ok: response.ok,
          headers: respHeaders,
          body: redactSecrets(bodyText, Object.values(ctx.secrets)),
          truncated,
        };
      }

      default:
        throw new PluginRpcError(400, "INVALID_PARAMS", `不支持的 RPC 方法: ${method}`);
    }
  }
}
