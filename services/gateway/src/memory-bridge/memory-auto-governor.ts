import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  callLightweightProvider,
  type LightweightLlmUsage,
  type LightweightLlmUsageMeta,
} from "../lightweight-llm-client.js";
import type { TaskBotCuratorProviderAccess } from "../taskbot-memory-curator.js";
import type { LightweightLlmUsageRecord } from "../usage-ledger.js";
import {
  resolveDistillModelTarget,
  type DistillAutoRouteSettings,
  type LightweightDistillModelTarget,
} from "./memory-batch-distiller.js";
import {
  buildBotGlobalRuleUri,
  buildBotProjectEntryUri,
  buildGroupEntryUri,
  buildMemoryTags,
  buildProjectEntryUri,
  buildUserPreferenceUri,
  type MemoryProposalKind,
  type MemoryScope,
  type MemoryScopeContext,
} from "./memory-bridge-types.js";
import { detectMemoryConflict } from "./memory-conflict-detector.js";
import { commitConflict, duplicateConflicts } from "./memory-conflict-queue.js";
import {
  isPureTestFilePath,
  isShallowDirectoryPath,
  STALE_EXEMPT_KINDS,
  toFrontmatterMeta,
  TRASH_RETENTION_MS,
  type MemoryGovernanceStore,
} from "./memory-governance-store.js";
import type {
  MemoryConflict,
  MemoryConflictAutoDecision,
  MemoryEntryIndexRecord,
} from "./memory-governance-types.js";
import type { OpenVikingClient } from "./openviking-client.js";

const execFileAsync = promisify(execFile);

const DEFAULT_LLM_TIMEOUT_MS = 15_000;
const DEFAULT_CONFLICT_LLM_LIMIT = 20;
const DEFAULT_STALE_LLM_LIMIT_PER_SYNC = 8;
const DEFAULT_BACKLOG_STALE_LLM_LIMIT = 20;
const MAX_DIFF_SUMMARY_CHARS = 1_500;
const STALE_UNHIT_ARCHIVAL_MS = 30 * 24 * 60 * 60 * 1_000;
const FILE_EXT_RE = /\.[a-zA-Z0-9]{1,10}$/;

const CONFLICT_ADJUDICATION_INSTRUCTIONS = [
  "你是团队知识库的事实冲突裁决器。请结合两条规则的时间先后、内容语义及当前仓库文件事实，裁决它们的关系。",
  "严格只输出合法 JSON：",
  '{"verdict":"replace|keep_both|keep_existing","confidence":0.85,"reason":"<=80字简述裁决理由"}',
  "",
  "裁决准则：",
  "- replace：新规则直接推翻/替代/演进了旧规则在同一行为上的约束，或旧规则所指代码方案已被替代；",
  "- keep_both：两条虽关联同一模块或文件，但约束不同子功能/场景，互补而不互斥；",
  "- keep_existing：新规则明显过时、片面或与事实相悖，旧规则仍应保留。",
].join("\n");

const STALE_VERIFY_INSTRUCTIONS = [
  "你是团队知识库的记忆保鲜核验器。请对照记忆条目正文与关联文件的近期 Git diff 摘要，判断该记忆是否依然有效。",
  "严格只输出合法 JSON：",
  '{"verdict":"still_valid|outdated","confidence":0.85,"reason":"<=80字简述理由"}',
  "",
  "判定准则：",
  "- still_valid：代码改动属于无关重构、微调、注释/格式或功能扩展，原记忆核心结论/规范/避坑仍成立；",
  "- outdated：代码实现已被删除、重构推翻或原约束已被彻底修改，原记忆已失去指导意义。",
].join("\n");

export interface MemoryAutoGovernorOptions {
  governanceStore: MemoryGovernanceStore;
  client: OpenVikingClient;
  providers?: TaskBotCuratorProviderAccess;
  getDistillSettings?: () => Promise<DistillAutoRouteSettings | undefined>;
  fetchImpl?: typeof fetch;
  llmTimeoutMs?: number;
  onLlmUsage?: (record: LightweightLlmUsageRecord) => void;
  onLog?: (message: string) => void;
  resolveProjectRepoRoot?: (projectId: string) => Promise<{ canonicalRepoRoot?: string; headCommit?: string }>;
  writeNewEntry?: (
    ctx: MemoryScopeContext,
    input: {
      kind: MemoryProposalKind;
      title: string;
      content: string;
      scope: MemoryScope;
      pinned?: boolean;
      relatedPaths?: string[];
      sourceRef?: string;
      sourceCommit?: string;
    },
  ) => Promise<MemoryEntryIndexRecord>;
  invalidateSearchCache: () => void;
  now?: () => number;
}

export interface IncomingConflictAdjudicationResult {
  action: "replace" | "keep_both" | "keep_existing" | "leave_open";
  decision?: MemoryConflictAutoDecision;
}

export interface AutoGovernConflictsReport {
  processed: number;
  keepBoth: number;
  replaced: number;
  keptExisting: number;
  deduped?: number;
  skippedReviewed?: number;
  leftOpen: number;
}

export interface AutoGovernStaleReport {
  processed: number;
  refreshed: number;
  archived: number;
  skippedReviewed?: number;
  leftStale: number;
}

export interface AutoGovernRunReport {
  conflicts: AutoGovernConflictsReport;
  stale: AutoGovernStaleReport;
  skippedReason?: string;
}

function parseJsonObject(raw: string): Record<string, unknown> | undefined {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  if (!cleaned) return undefined;
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function clampConfidence(raw: unknown, fallback = 0.7): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  return Math.max(0, Math.min(1, raw));
}

function isConcreteFilePath(relPath: string): boolean {
  const cleaned = relPath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned || cleaned.endsWith("/")) return false;
  return FILE_EXT_RE.test(cleaned);
}

async function pathExistsInRepo(repoRoot: string, relPath: string): Promise<boolean> {
  const cleanRel = relPath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleanRel) return false;
  const resolved = path.resolve(repoRoot, cleanRel);
  const rootResolved = path.resolve(repoRoot);
  if (resolved !== rootResolved && !resolved.startsWith(`${rootResolved}${path.sep}`)) {
    return false;
  }
  return await fs.access(resolved).then(() => true).catch(() => false);
}

async function readRecentFileCommitHints(
  repoRoot: string | undefined,
  relPaths: string[],
): Promise<string> {
  if (!repoRoot || relPaths.length === 0) return "";
  const rootExists = await fs.access(repoRoot).then(() => true).catch(() => false);
  if (!rootExists) return "";
  const hints: string[] = [];
  for (const rel of relPaths.slice(0, 3)) {
    const cleanRel = rel.trim().replace(/\\/g, "/").replace(/^\/+/, "");
    if (!cleanRel) continue;
    const exists = await pathExistsInRepo(repoRoot, cleanRel);
    let lastCommit = "";
    try {
      const { stdout } = await execFileAsync(
        "git",
        ["-C", repoRoot, "log", "-n", "1", "--oneline", "--", cleanRel],
        { timeout: 2_500 },
      );
      lastCommit = stdout.trim();
    } catch {
      lastCommit = "";
    }
    hints.push(`- ${cleanRel}: ${exists ? "存在" : "已不存在"}${lastCommit ? `（最近提交: ${lastCommit.slice(0, 80)}）` : ""}`);
  }
  return hints.join("\n");
}

async function readBoundedGitDiff(
  repoRoot: string,
  fromCommit: string | undefined,
  files: string[],
): Promise<string> {
  const cleanFiles = files
    .map((f) => f.trim().replace(/\\/g, "/").replace(/^\/+/, ""))
    .filter(Boolean)
    .slice(0, 6);
  const args = fromCommit && /^[0-9a-f]{6,40}$/i.test(fromCommit)
    ? ["-C", repoRoot, "diff", "--no-color", "-U2", `${fromCommit}..HEAD`, ...(cleanFiles.length > 0 ? ["--", ...cleanFiles] : [])]
    : ["-C", repoRoot, "log", "-n", "2", "--stat", "--oneline", ...(cleanFiles.length > 0 ? ["--", ...cleanFiles] : [])];
  try {
    const { stdout } = await execFileAsync("git", args, {
      timeout: 3_000,
      maxBuffer: 512 * 1024,
    });
    const text = stdout.trim();
    if (!text) return "";
    return text.length <= MAX_DIFF_SUMMARY_CHARS
      ? text
      : `${text.slice(0, MAX_DIFF_SUMMARY_CHARS - 1)}…`;
  } catch {
    return "";
  }
}

/**
 * 一体化记忆静默自治器：
 * 1. 两级规则冲突裁决（L1 确定性规则 0-LLM 优先 + L2 轻量 LLM 事实兜底，置顶铁律防误杀）；
 * 2. 两级代码变更 stale 保鲜核验（0-LLM 免误杀/删文归档/30天淘汰 + L2 限流 diff 核验）；
 * 3. 所有自动淘汰旧条全部进 30 天回收站（superseded），冲突与审计均可查可撤销。
 */
export class MemoryAutoGovernor {
  private readonly store: MemoryGovernanceStore;
  private readonly client: OpenVikingClient;
  private readonly providers?: TaskBotCuratorProviderAccess;
  private readonly getDistillSettings?: () => Promise<DistillAutoRouteSettings | undefined>;
  private readonly fetchImpl?: typeof fetch;
  private readonly llmTimeoutMs: number;
  private readonly onLlmUsage?: (record: LightweightLlmUsageRecord) => void;
  private readonly onLog?: (message: string) => void;
  private readonly resolveProjectRepoRoot?: MemoryAutoGovernorOptions["resolveProjectRepoRoot"];
  private readonly writeNewEntry?: MemoryAutoGovernorOptions["writeNewEntry"];
  private readonly invalidateSearchCache: () => void;
  private readonly now: () => number;

  private readonly abortController = new AbortController();
  private startupTimer: ReturnType<typeof setTimeout> | undefined;
  private runKey?: string;
  private verifyChain = Promise.resolve();
  private inFlightRun: Promise<AutoGovernRunReport> | undefined;
  private disposed = false;

  constructor(options: MemoryAutoGovernorOptions) {
    this.store = options.governanceStore;
    this.client = options.client;
    this.providers = options.providers;
    this.getDistillSettings = options.getDistillSettings;
    this.fetchImpl = options.fetchImpl;
    this.llmTimeoutMs = Math.max(2_000, options.llmTimeoutMs ?? DEFAULT_LLM_TIMEOUT_MS);
    this.onLlmUsage = options.onLlmUsage;
    this.onLog = options.onLog;
    this.resolveProjectRepoRoot = options.resolveProjectRepoRoot;
    this.writeNewEntry = options.writeNewEntry;
    this.invalidateSearchCache = options.invalidateSearchCache;
    this.now = options.now ?? (() => Date.now());
  }

  scheduleStartupDigest(delayMs = 500): void {
    if (this.disposed || this.startupTimer) return;
    const timer = setTimeout(() => {
      this.startupTimer = undefined;
      if (this.disposed) return;
      void this.runAll({
        maxConflictLlm: DEFAULT_CONFLICT_LLM_LIMIT,
        maxStaleLlm: DEFAULT_BACKLOG_STALE_LLM_LIMIT,
      }).catch((err) => {
        this.onLog?.(
          `[memory-auto-governor] 启动静默消化异常（已忽略）: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });
    }, Math.max(0, delayMs));
    timer.unref?.();
    this.startupTimer = timer;
  }

  dispose(): void {
    this.disposed = true;
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = undefined;
    }
    this.abortController.abort();
  }

  private async resolveModelTarget(): Promise<LightweightDistillModelTarget | undefined> {
    if (!this.providers) return undefined;
    const settings = await this.getDistillSettings?.().catch(() => undefined);
    return resolveDistillModelTarget(this.providers, settings);
  }

  private recordUsage(usage: LightweightLlmUsage, meta: LightweightLlmUsageMeta, _scopeName: string): void {
    this.onLlmUsage?.({
      channel: "memory-distill",
      providerId: meta.providerId,
      providerName: meta.providerName,
      providerType: meta.providerType,
      model: meta.model,
      usage,
    });
  }

  private async callLlmJson(
    target: LightweightDistillModelTarget,
    instructions: string,
    userPrompt: string,
    scopeName: string,
  ): Promise<Record<string, unknown> | undefined> {
    if (this.disposed || this.abortController.signal.aborted) return undefined;
    const timeoutController = new AbortController();
    const onParentAbort = () => timeoutController.abort();
    this.abortController.signal.addEventListener("abort", onParentAbort, { once: true });
    const timer = setTimeout(() => timeoutController.abort(), this.llmTimeoutMs);
    timer.unref?.();
    try {
      const result = await callLightweightProvider({
        telemetry: { sourceType: "memory", operation: "memory_govern", sourceLabel: "记忆治理", locationDetail: scopeName === "memory-auto-conflict" ? "记忆系统 · 冲突裁决" : "记忆系统 · 过期核验" },
        provider: target.provider,
        model: target.model,
        reasoningEffort: target.reasoningEffort,
        instructions,
        userPrompt,
        signal: timeoutController.signal,
        fetchImpl: this.fetchImpl,
        maxTokens: 600,
        temperature: 0.1,
        onUsage: (usage, meta) => this.recordUsage(usage, meta, scopeName),
      });
      return parseJsonObject(result.text);
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
      this.abortController.signal.removeEventListener("abort", onParentAbort);
    }
  }

  private async adjudicateConflictWithLlm(input: {
    target: LightweightDistillModelTarget;
    existingTitle: string;
    existingContent: string;
    existingStatus: string;
    existingPinned: boolean;
    existingUpdatedAt: string;
    incomingTitle: string;
    incomingContent: string;
    incomingCreatedAt: string;
    projectId?: string;
    relatedPaths: string[];
  }): Promise<MemoryConflictAutoDecision | undefined> {
    const repoInfo = input.projectId
      ? await this.resolveProjectRepoRoot?.(input.projectId).catch(() => undefined)
      : undefined;
    const fileHints = await readRecentFileCommitHints(repoInfo?.canonicalRepoRoot, input.relatedPaths);
    const prompt = [
      `【旧规则】(${input.existingUpdatedAt}，状态=${input.existingStatus}，置顶=${input.existingPinned ? "是" : "否"})`,
      `标题：${input.existingTitle}`,
      `内容：${input.existingContent.slice(0, 600)}`,
      "",
      `【新规则】(${input.incomingCreatedAt})`,
      `标题：${input.incomingTitle}`,
      `内容：${input.incomingContent.slice(0, 600)}`,
      ...(fileHints ? ["", "【关联文件事实】", fileHints] : []),
    ].join("\n");

    const parsed = await this.callLlmJson(
      input.target,
      CONFLICT_ADJUDICATION_INSTRUCTIONS,
      prompt,
      "memory-auto-conflict",
    );
    if (!parsed) return undefined;
    const verdict = parsed.verdict;
    if (verdict !== "replace" && verdict !== "keep_both" && verdict !== "keep_existing") {
      return undefined;
    }
    const confidence = clampConfidence(parsed.confidence, 0.7);
    const reason = typeof parsed.reason === "string" && parsed.reason.trim()
      ? parsed.reason.trim().slice(0, 140)
      : "基于时间线与关联代码事实自动裁决";
    return {
      verdict,
      confidence,
      reason,
      mode: "llm",
      decidedAt: new Date(this.now()).toISOString(),
    };
  }

  /**
   * 写入新条目触发候选冲突时的实时两级裁决：
   * - L1（0 LLM）：非置顶旧条为 stale 或新条包含推翻/回滚词 -> 自动 replace；
   * - L2（轻量 LLM）：confidence >= 0.75 且非强拆置顶铁律 -> 静默执行；否则留 open。
   */
  async adjudicateIncomingConflict(input: {
    existingEntry: MemoryEntryIndexRecord;
    existingContent: string;
    incoming: {
      title: string;
      content: string;
      relatedPaths: string[];
      createdAt?: string;
    };
    projectId?: string;
    hasReversal: boolean;
  }): Promise<IncomingConflictAdjudicationResult> {
    const nowIso = new Date(this.now()).toISOString();
    if (!input.existingEntry.pinned && input.existingEntry.status === "stale") {
      return {
        action: "replace",
        decision: {
          verdict: "replace",
          confidence: 0.95,
          reason: "旧条目已因代码变更处于 stale 状态，自动以新规替代。",
          mode: "rule",
          decidedAt: nowIso,
        },
      };
    }

    if (!input.existingEntry.pinned && input.hasReversal) {
      return {
        action: "replace",
        decision: {
          verdict: "replace",
          confidence: 0.92,
          reason: "新规则明确包含推翻/替代/回滚表述，自动以新替旧。",
          mode: "rule",
          decidedAt: nowIso,
        },
      };
    }

    const target = await this.resolveModelTarget();
    if (!target) {
      return { action: "leave_open" };
    }

    const llmDecision = await this.adjudicateConflictWithLlm({
      target,
      existingTitle: input.existingEntry.title,
      existingContent: input.existingContent,
      existingStatus: input.existingEntry.status,
      existingPinned: input.existingEntry.pinned,
      existingUpdatedAt: input.existingEntry.updatedAt,
      incomingTitle: input.incoming.title,
      incomingContent: input.incoming.content,
      incomingCreatedAt: input.incoming.createdAt ?? nowIso,
      projectId: input.projectId,
      relatedPaths: [...new Set([...input.existingEntry.relatedPaths, ...input.incoming.relatedPaths])],
    });

    if (!llmDecision || llmDecision.confidence < 0.75) {
      return {
        action: "leave_open",
        ...(llmDecision ? { decision: llmDecision } : {}),
      };
    }

    if (llmDecision.verdict === "replace" && input.existingEntry.pinned) {
      return {
        action: "leave_open",
        decision: {
          ...llmDecision,
          reason: `${llmDecision.reason}（涉及置顶铁律，保留人工确认）`.slice(0, 160),
        },
      };
    }

    return {
      action: llmDecision.verdict,
      decision: llmDecision,
    };
  }

  private async persistIncomingFromConflict(
    conflict: MemoryConflict,
    inheritPinned: boolean,
  ): Promise<MemoryEntryIndexRecord> {
    if (this.writeNewEntry) {
      return await this.writeNewEntry(
        {
          ...(conflict.projectId ? { projectId: conflict.projectId } : {}),
          ...(conflict.groupId ? { groupId: conflict.groupId } : {}),
          ...(conflict.botId ? { botId: conflict.botId } : {}),
        },
        {
          title: conflict.incomingDraft.title,
          content: conflict.incomingDraft.content,
          kind: conflict.incomingDraft.kind,
          scope: conflict.scope,
          pinned: inheritPinned,
          relatedPaths: conflict.incomingDraft.relatedPaths,
          sourceRef: conflict.incomingDraft.sourceRef,
        },
      );
    }

    const nowIso = new Date(this.now()).toISOString();
    const id = `mem_${nowIso.slice(0, 10).replace(/-/g, "")}_${Math.random().toString(36).slice(2, 8)}`;
    const slug = `auto-${id.slice(-6)}`;
    const kind = conflict.incomingDraft.kind;
    let builtUri: string;
    let builtTier: "L1_CACHE" | "L2_EXPERIENCE" = "L2_EXPERIENCE";
    if (conflict.scope === "project" && conflict.projectId) {
      const category = kind === "digest" ? "digests" : kind === "pitfall" ? "pitfalls" : "decisions";
      builtUri = buildProjectEntryUri(conflict.projectId, category, slug);
      builtTier = kind === "digest" ? "L1_CACHE" : "L2_EXPERIENCE";
    } else if (conflict.scope === "group" && conflict.groupId) {
      builtUri = buildGroupEntryUri(conflict.groupId, slug);
    } else if (conflict.scope === "bot_project" && conflict.botId && conflict.projectId) {
      builtUri = buildBotProjectEntryUri(conflict.botId, conflict.projectId, kind === "rule" ? "rules" : "experiences", slug);
    } else if (conflict.scope === "bot_global" && conflict.botId) {
      builtUri = buildBotGlobalRuleUri(conflict.botId, slug);
    } else {
      builtUri = buildUserPreferenceUri(slug);
    }
    const built = { uri: builtUri, tier: builtTier };
    const record: MemoryEntryIndexRecord = {
      id,
      uri: built.uri,
      version: 1,
      title: conflict.incomingDraft.title,
      scope: conflict.scope,
      kind: conflict.incomingDraft.kind,
      tier: built.tier,
      status: "active",
      pinned: inheritPinned,
      abstract: "",
      relatedPaths: conflict.incomingDraft.relatedPaths.slice(0, 12),
      ...(conflict.projectId ? { projectId: conflict.projectId } : {}),
      ...(conflict.botId ? { botId: conflict.botId } : {}),
      ...(conflict.groupId ? { groupId: conflict.groupId } : {}),
      ...(conflict.incomingDraft.sourceRef ? { sourceRef: conflict.incomingDraft.sourceRef } : {}),
      hitCount: 0,
      readCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    return await this.store.writeEntry(record, conflict.incomingDraft.content);
  }

  private async supersedeOldEntry(
    existing: MemoryEntryIndexRecord,
    supersededById: string | undefined,
    extraReason?: string,
  ): Promise<void> {
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const disk = await this.store.readEntryBody(existing.uri);
    const body = disk?.body ?? existing.overview ?? existing.abstract;
    const next: MemoryEntryIndexRecord = {
      ...existing,
      version: existing.version + 1,
      status: "superseded",
      pinned: false,
      ...(supersededById ? { supersededById } : {}),
      ...(extraReason ? { staleReason: extraReason.slice(0, 200) } : {}),
      purgeAt: new Date(nowMs + TRASH_RETENTION_MS).toISOString(),
      updatedAt: nowIso,
    };
    const saved = await this.store.writeEntry(next, body, existing.version);
    await this.syncEntryTags(saved);
  }

  private async syncEntryTags(entry: MemoryEntryIndexRecord): Promise<void> {
    if (!this.client.isAvailable()) return;
    await this.client
      .setTags({
        uri: entry.uri,
        tags: buildMemoryTags(toFrontmatterMeta(entry)),
        mode: "replace",
      })
      .catch(() => undefined);
  }

  /**
   * 幂等消化存量 open 冲突（如历史 19 条积压）：
   * 1. 先按收紧后的 0-LLM 规则重检伪冲突（低主题重合且无推翻/极性对立）-> 自动 keep_both；
   * 2. 旧条已过期/已退场或新条含推翻词（非置顶）-> 自动 replace；
   * 3. 剩余疑似真矛盾调用轻量 LLM（受 maxLlm 上限保护）做事实裁决。
   */
  async adjudicateOpenConflicts(opts?: {
    projectId?: string;
    maxLlm?: number;
  }, batch = { failures: 0 }): Promise<AutoGovernConflictsReport> {
    await this.store.ensureLoaded();
    const { open, deduped } = await commitConflict(this.store, async () => {
      const all = (await this.store.listConflicts()).filter(c =>
        c.status === "open" && (!opts?.projectId || c.projectId === opts.projectId));
      const duplicates = duplicateConflicts(all.filter(c => c.id && c.existingEntryId));
      if (duplicates.length) await this.store.resolveDuplicates(duplicates, new Date(this.now()).toISOString());
      const removed = new Set(duplicates);
      return { open: all.filter(c => !removed.has(c)), deduped: duplicates.length };
    });
    const report = {
      processed: open.length + deduped, deduped, skippedReviewed: 0,
      keepBoth: 0,
      replaced: 0,
      keptExisting: 0,
      leftOpen: 0,
    };
    if (open.length === 0) return report;

    const maxLlm = Math.max(0, Math.min(50, opts?.maxLlm ?? DEFAULT_CONFLICT_LLM_LIMIT));
    let llmUsed = 0;
    let modelTarget: LightweightDistillModelTarget | undefined;
    let modelResolved = false;

    // 第一遍完整释放伪冲突，第二遍才允许调用模型；等待期间重新读取当前版本。
    const pending: MemoryConflict[] = [];
    for (const queue of [open, pending]) {
      for (const conflict of queue) {
        if (this.disposed || this.abortController.signal.aborted) break;
        if (queue === pending && conflict.id && await this.store.getConflict(conflict.id) !== conflict) continue;
        const nowIso = new Date(this.now()).toISOString();
        const existing = await this.store.getEntryById(conflict.existingEntryId);
        const existingRetired = !existing || existing.status === "superseded" || existing.status === "forgotten";

        let decision: MemoryConflictAutoDecision | undefined;
        if (existingRetired) {
          decision = {
            verdict: "replace",
            confidence: 0.98,
            reason: "原对比条目已退场或归档，直接放行新规则。",
            mode: "rule",
            decidedAt: nowIso,
          };
        } else {
          const disk = await this.store.readEntryBody(existing.uri);
          const existingBody = disk?.body ?? existing.overview ?? existing.abstract;
          const match = existing.pinned ? null : detectMemoryConflict({
            candidates:[existing], scope:conflict.scope, projectId:conflict.projectId,
            botId:conflict.botId, groupId:conflict.groupId, ...conflict.incomingDraft,
            getExistingContent:() => existingBody,
          });
          if (!existing.pinned && !match) {
            decision = {
              verdict: "keep_both",
              confidence: 0.9,
              reason: "源头重检为同路径不同主题互补经验（低重合度且无冲突极性），自动放行共存。",
              mode: "rule",
              decidedAt: nowIso,
            };
          } else if (!existing.pinned && (existing.status === "stale" || match?.hasReversal)) {
            decision = {
              verdict: "replace",
              confidence: 0.92,
              reason: existing.status === "stale"
                ? "旧条目已处于 stale 状态，自动以新规替代。"
                : "新规明确包含推翻/替代/回滚表述，自动以新替旧。",
              mode: "rule",
              decidedAt: nowIso,
            };
          } else if (conflict.autoDecision && existing.version === conflict.existingSnapshot.version) {
            report.skippedReviewed++;
            report.leftOpen++;
            continue;
          } else if (queue === open && maxLlm > 0) {
            pending.push(conflict);
            continue;
          } else if (batch.failures < 3 && llmUsed < maxLlm) {
            if (!modelResolved) {
              modelTarget = await this.resolveModelTarget();
              modelResolved = true;
            }
            if (modelTarget) {
              llmUsed += 1;
              decision = await this.adjudicateConflictWithLlm({
                target: modelTarget,
                existingTitle: existing.title,
                existingContent: existingBody,
                existingStatus: existing.status,
                existingPinned: existing.pinned,
                existingUpdatedAt: existing.updatedAt,
                incomingTitle: conflict.incomingDraft.title,
                incomingContent: conflict.incomingDraft.content,
                incomingCreatedAt: conflict.incomingDraft.createdAt,
                projectId: conflict.projectId,
                relatedPaths: [...new Set([...existing.relatedPaths, ...conflict.incomingDraft.relatedPaths])],
              });
              batch.failures = decision ? 0 : batch.failures + 1;
              if (batch.failures === 3) console.warn("[memory] 冲突裁决连续失败三次，本批次停止模型调用");
            }
          }
        }

        if (!decision) {
          report.leftOpen++;
          continue;
        }
        await commitConflict(this.store, async () => {
          // 轻量模型执行期间可能已有人工裁决、更新草稿或置顶，过期结论不可提交。
          const current = await this.store.getConflict(conflict.id);
          if (current !== conflict) {
            if (current?.status === "open") report.leftOpen++;
            return;
          }
          const live = await this.store.getEntryById(conflict.existingEntryId);
          if (live?.version !== existing?.version || live?.pinned !== existing?.pinned) {
            report.leftOpen++;
            return;
          }
          if (decision.confidence < 0.75 || (existing?.pinned && !existingRetired)) {
            report.leftOpen++;
            await this.store.updateConflict(conflict.id, cur => ({
              ...cur,
              existingSnapshot: existing ? { ...cur.existingSnapshot, version:existing.version,
                title:existing.title, pinned:existing.pinned, updatedAt:existing.updatedAt } : cur.existingSnapshot,
              autoResolved: false,
              autoDecision: existing?.pinned ? {
                ...decision, reason: `${decision.reason}（涉及置顶铁律，保留人工确认）`.slice(0,160),
              } : decision,
            }));
            return;
          }

          if (decision.verdict === "keep_both") {
            await this.persistIncomingFromConflict(conflict, false);
            await this.store.updateConflict(conflict.id, (cur) => ({
              ...cur,
              status: "resolved",
              resolution: "keep_both",
              autoResolved: true,
              autoDecision: decision,
              resolvedAt: nowIso,
            }));
            report.keepBoth += 1;
          } else if (decision.verdict === "replace") {
            const created = await this.persistIncomingFromConflict(conflict, false);
            if (existing && !existingRetired) {
              await this.supersedeOldEntry(existing, created.id);
            }
            await this.store.updateConflict(conflict.id, (cur) => ({
              ...cur,
              status: "resolved",
              resolution: "keep_new",
              autoResolved: true,
              autoDecision: decision,
              resolvedAt: nowIso,
            }));
            report.replaced += 1;
          } else {
            if (decision.confidence >= 0.85) {
              await this.store.addRejectionFingerprint({
                scope: conflict.scope,
                projectId: conflict.projectId,
                groupId: conflict.groupId,
                botId: conflict.botId,
                title: conflict.incomingDraft.title,
                content: conflict.incomingDraft.content,
                reason: `自动事实裁决保留旧条（${conflict.id}）`,
              });
            }
            await this.store.updateConflict(conflict.id, (cur) => ({
              ...cur,
              status: "resolved",
              resolution: "keep_old",
              autoResolved: true,
              autoDecision: decision,
              resolvedAt: nowIso,
            }));
            report.keptExisting += 1;
          }
        });
      }
    }

    if (report.keepBoth > 0 || report.replaced > 0 || report.keptExisting > 0) {
      this.invalidateSearchCache();
    }
    return report;
  }

  private async refreshStaleEntryToActive(
    entry: MemoryEntryIndexRecord,
    headCommit: string | undefined,
  ): Promise<void> {
    const disk = await this.store.readEntryBody(entry.uri);
    const body = disk?.body ?? entry.overview ?? entry.abstract;
    const next: MemoryEntryIndexRecord = {
      ...entry,
      version: entry.version + 1,
      status: "active",
      ...(headCommit ? { sourceCommit: headCommit.slice(0, 8) } : {}),
      updatedAt: new Date(this.now()).toISOString(),
    };
    delete next.staleReason;
    delete next.staleChangedFiles;
    const saved = await this.store.writeEntry(next, body, entry.version);
    await this.syncEntryTags(saved);
  }

  /**
   * 幂等核验并自愈 stale 条目：
   * 1. 超 30 天未命中非置顶 stale 自动进回收站；
   * 2. preference/experience/convention 或仅关联浅层目录/测试文件导致的误标 stale（0 LLM）自动恢复 active；
   * 3. 关联具体文件已全部删除的非置顶条目（0 LLM）自动归档 superseded；
   * 4. 其余关联代码改动（受 maxLlm <= 8 限流、diff 截断 <= 1500 字符）由轻量 LLM 判定保鲜或归档。
   */
  async verifyStaleEntries(opts?: {
    projectId?: string;
    canonicalRepoRoot?: string;
    headCommit?: string;
    uris?: string[];
    maxLlm?: number;
  }, batch = { failures: 0 }): Promise<AutoGovernStaleReport> {
    // 同步回调和启动巡检共用核验队列，后一轮从最新索引读取冷却标记。
    const task = this.verifyChain.then(() => this.verifyStaleLocked(opts,batch));
    this.verifyChain = task.then(() => undefined, () => undefined);
    return task;
  }

  private async verifyStaleLocked(opts: Parameters<MemoryAutoGovernor["verifyStaleEntries"]>[0],
    batch: {failures:number}): Promise<AutoGovernStaleReport> {
    await this.store.ensureLoaded();
    const uriSet = opts?.uris ? new Set(opts.uris) : undefined;
    const all = await this.store.listEntries();
    const targets = all.filter((entry) => {
      if (entry.status !== "stale") return false;
      if (opts?.projectId && entry.projectId !== opts.projectId) return false;
      if (uriSet && !uriSet.has(entry.uri)) return false;
      return true;
    });

    const report = {
      processed: targets.length,
      refreshed: 0,
      archived: 0,
      leftStale: 0, skippedReviewed: 0,
    };
    if (targets.length === 0) return report;

    const maxLlm = Math.max(0, opts?.maxLlm ?? DEFAULT_STALE_LLM_LIMIT_PER_SYNC);
    let llmUsed = 0;
    let modelTarget: LightweightDistillModelTarget | undefined;
    let modelResolved = false;
    const repoCache = new Map<string, { canonicalRepoRoot?: string; headCommit?: string }>();

    const resolveRepo = async (projectId?: string) => {
      if (opts?.canonicalRepoRoot && opts.headCommit) {
        return { canonicalRepoRoot: opts.canonicalRepoRoot, headCommit: opts.headCommit };
      }
      if (!projectId) return { canonicalRepoRoot:opts?.canonicalRepoRoot, headCommit:opts?.headCommit };
      const cached = repoCache.get(projectId);
      if (cached) return cached;
      const resolved = (await this.resolveProjectRepoRoot?.(projectId).catch(() => undefined)) ?? {};
      const repo = { canonicalRepoRoot:opts?.canonicalRepoRoot ?? resolved.canonicalRepoRoot,
        headCommit:opts?.headCommit ?? resolved.headCommit };
      repoCache.set(projectId, repo);
      return repo;
    };

    const nowMs = this.now();

    for (const entry of targets) {
      if (this.disposed || this.abortController.signal.aborted) break;

      // 规则 0：超过 30 天且最近 30 天未命中的非置顶旧 stale 自动淘汰进回收站
      const updatedMs = Date.parse(entry.updatedAt);
      const lastHitMs = Date.parse(entry.lastHitAt ?? entry.createdAt);
      if (
        !entry.pinned
        && Number.isFinite(updatedMs)
        && Number.isFinite(lastHitMs)
        && nowMs - updatedMs >= STALE_UNHIT_ARCHIVAL_MS
        && nowMs - lastHitMs >= STALE_UNHIT_ARCHIVAL_MS
      ) {
        await this.supersedeOldEntry(entry, undefined, "超过 30 天未命中的旧过期条目，自动归档至回收站");
        report.archived += 1;
        continue;
      }

      const repoInfo = await resolveRepo(entry.projectId);
      const commit = repoInfo.headCommit || "unknown";
      const age = nowMs - Date.parse(entry.staleVerifiedAt ?? "");
      if (entry.staleVerifiedCommit === commit && age >= 0 && age < 7 * 86400_000) {
        report.skippedReviewed++;
        report.leftStale++;
        continue;
      }
      const repoRoot = repoInfo.canonicalRepoRoot;
      const repoExists = repoRoot
        ? await fs.access(repoRoot).then(() => true).catch(() => false)
        : false;

      // 检查关联具体文件是否全部已从仓库删除
      const concretePaths = entry.relatedPaths.filter(isConcreteFilePath);
      let allConcreteFilesDeleted = false;
      if (repoExists && repoRoot && concretePaths.length > 0) {
        const existsFlags = await Promise.all(
          concretePaths.map((rel) => pathExistsInRepo(repoRoot, rel)),
        );
        allConcreteFilesDeleted = existsFlags.every((ok) => !ok);
      }

      if (allConcreteFilesDeleted && !entry.pinned) {
        await this.supersedeOldEntry(entry, undefined, "关联文件已全部从仓库移除，自动归档至回收站");
        report.archived += 1;
        continue;
      }

      // 规则 1：非代码实现类（preference/experience/convention）或浅层目录/纯测试文件误标（0 LLM 自动保鲜）
      const changedFiles = entry.staleChangedFiles ?? [];
      const hasNonTestTarget = !entry.relatedPaths.some(isPureTestFilePath);
      const onlyShallowOrTestNoise =
        (entry.relatedPaths.length > 0 && entry.relatedPaths.every(isShallowDirectoryPath))
        || (hasNonTestTarget && changedFiles.length > 0 && changedFiles.every(isPureTestFilePath));
      if (STALE_EXEMPT_KINDS.has(entry.kind) || onlyShallowOrTestNoise) {
        await this.refreshStaleEntryToActive(entry, repoInfo.headCommit);
        report.refreshed += 1;
        continue;
      }

      if (batch.failures >= 3 || llmUsed >= maxLlm) {
        report.leftStale += 1;
        continue;
      }
      if (!modelResolved) {
        modelTarget = await this.resolveModelTarget();
        modelResolved = true;
      }
      if (!modelTarget) {
        report.leftStale += 1;
        continue;
      }

      llmUsed += 1;
      const diffFiles = (changedFiles.length > 0 ? changedFiles : entry.relatedPaths).slice(0, 6);
      const diffText = repoExists && repoRoot
        ? await readBoundedGitDiff(repoRoot, entry.sourceCommit, diffFiles)
        : "";
      const disk = await this.store.readEntryBody(entry.uri);
      const body = disk?.body ?? entry.overview ?? entry.abstract;
      const prompt = [
        `【记忆条目】kind=${entry.kind}，置顶=${entry.pinned ? "是" : "否"}`,
        `标题：${entry.title}`,
        `正文：${body.slice(0, 600)}`,
        `关联路径：${entry.relatedPaths.join(", ") || "无"}`,
        `变更原因：${entry.staleReason || "代码变更"}`,
        "",
        "【近期 Git Diff 摘要】",
        diffText || "（未能获取详细 diff，请结合变更文件列表与记忆语义保守判断）",
      ].join("\n");

      const parsed = await this.callLlmJson(
        modelTarget,
        STALE_VERIFY_INSTRUCTIONS,
        prompt,
        "memory-auto-stale",
      );
      const verdict = parsed?.verdict;
      batch.failures = verdict === "still_valid" || verdict === "outdated" ? 0 : batch.failures + 1;
      if (batch.failures === 3) console.warn("[memory] 过期核验连续失败三次，本批次停止模型调用");
      const confidence = clampConfidence(parsed?.confidence, 0.5);
      const reason = typeof parsed?.reason === "string" ? parsed.reason.trim().slice(0, 120) : "";

      const live = await this.store.getEntryById(entry.id);
      if (live?.version !== entry.version || live.status !== "stale") {
        if (live?.status === "stale") report.leftStale++;
        continue;
      }
      const verification = { staleVerifiedCommit:commit, staleVerifiedAt:new Date(this.now()).toISOString() };
      if (verdict === "still_valid" && confidence >= 0.7) {
        await this.refreshStaleEntryToActive(entry, repoInfo.headCommit);
        report.refreshed += 1;
      } else if (verdict === "outdated" && confidence >= 0.75) {
        if (entry.pinned) {
          // 置顶铁律不静默删除，追加核验说明留管理员最终确认
          const nextRecord: MemoryEntryIndexRecord = {
            ...entry,
            version: entry.version + 1,
            ...verification,
            staleReason: `[AI核验提示] ${reason || "关联代码已有重大变更，建议人工复核置顶铁律"}`.slice(0, 200),
            updatedAt: new Date(this.now()).toISOString(),
          };
          await this.store.writeEntry(nextRecord, body, entry.version);
          report.leftStale += 1;
        } else {
          await this.supersedeOldEntry(
            entry,
            undefined,
            `自动保鲜核验失效（${reason || "关联实现已变更"}），已归档至回收站`,
          );
          report.archived += 1;
        }
      } else {
        // 失败、超时和非法回复均非有效核验，不写入七天冷却。
        if (verdict === "still_valid" || verdict === "outdated") {
          await this.store.writeEntry({ ...live, ...verification }, body, entry.version);
        }
        report.leftStale += 1;
      }
    }

    if (report.refreshed > 0 || report.archived > 0) {
      this.invalidateSearchCache();
    }
    return report;
  }

  /** 一键/启动执行全量静默自治（冲突裁决 + stale 自动保鲜），进程内互斥去重。 */
  async runAll(opts?: {
    projectId?: string;
    cleanupOnly?: boolean;
    maxConflictLlm?: number;
    maxStaleLlm?: number;
  }): Promise<AutoGovernRunReport> {
    if (this.disposed || this.abortController.signal.aborted) {
      return {
        conflicts: { processed: 0, keepBoth: 0, replaced: 0, keptExisting: 0, leftOpen: 0 },
        stale: { processed: 0, refreshed: 0, archived: 0, leftStale: 0 },
        skippedReason: "disposed",
      };
    }
    const key = JSON.stringify([opts?.projectId,opts?.cleanupOnly === true,opts?.maxConflictLlm,opts?.maxStaleLlm]);
    if (this.inFlightRun) {
      if (this.runKey === key) return this.inFlightRun;
      return { conflicts:{processed:0,keepBoth:0,replaced:0,keptExisting:0,leftOpen:0},
        stale:{processed:0,refreshed:0,archived:0,leftStale:0}, skippedReason:"busy" };
    }
    this.runKey = key;

    const task = (async () => {
      // 同轮冲突与保鲜共用失败计数，独立调用互不影响。
      const batch = { failures: 0 };
      const conflicts = await this.adjudicateOpenConflicts({
        projectId: opts?.projectId,
        maxLlm: opts?.cleanupOnly ? 0 : opts?.maxConflictLlm ?? DEFAULT_CONFLICT_LLM_LIMIT,
      }, batch);
      const stale = await this.verifyStaleEntries({
        projectId: opts?.projectId,
        maxLlm: opts?.cleanupOnly ? 0 : opts?.maxStaleLlm ?? DEFAULT_BACKLOG_STALE_LLM_LIMIT,
      }, batch);
      const report: AutoGovernRunReport = { conflicts, stale };
      if (conflicts.processed > 0 || stale.processed > 0) {
        this.onLog?.(
          `[memory-auto-governor] 静默自治完成：冲突处理 ${conflicts.processed}（共存 ${conflicts.keepBoth} / 替换 ${conflicts.replaced} / 保留旧 ${conflicts.keptExisting} / 留待审 ${conflicts.leftOpen}），保鲜处理 ${stale.processed}（恢复 ${stale.refreshed} / 归档 ${stale.archived} / 留待核 ${stale.leftStale}）`,
        );
      }
      return report;
    })().finally(() => {
      if (this.inFlightRun === task) {
        this.inFlightRun = undefined;
      }
    });

    this.inFlightRun = task;
    return await task;
  }
}
