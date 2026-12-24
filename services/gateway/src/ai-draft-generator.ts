import { workspaceBase } from "./llm-location.js";
import type http from "node:http";
import os from "node:os";
import { parseLenientJsonObject } from "./botgroup/botgroup-autonomous.js";
import {
  callLightweightProvider,
  type LightweightLlmUsage,
} from "./lightweight-llm-client.js";
import type { ProviderType, StoredProviderConfig } from "./provider-config.js";
import type {
  RemoteSession,
  SessionProvider,
  SessionReasoningEffort,
} from "./session.js";
import {
  finalAnswerFromSessionEvents,
  resolveSessionFailureReason,
} from "./session-final-answer.js";
import type { SessionTimelineEntry } from "./session-history.js";
import type { TaskBotCuratorProviderAccess } from "./taskbot-memory-curator.js";
import type { TaskBotSessionManager } from "./taskbot-service.js";
import type { LightweightLlmUsageRecord } from "./usage-ledger.js";

export const AI_DRAFT_FAST_PATH_TIMEOUT_MS = 25_000;
export const AI_DRAFT_FAST_PATH_HIGH_EFFORT_TIMEOUT_MS = 50_000;
export const AI_DRAFT_FALLBACK_PATH_TIMEOUT_MS = 45_000;
export const AI_DRAFT_FALLBACK_PATH_HIGH_EFFORT_TIMEOUT_MS = 55_000;
export const AI_DRAFT_MAX_TOKENS = 2_048;
export const AI_DRAFT_TEMPERATURE = 0.35;
export const AI_DRAFT_MAX_PROMPT_CHARS = 12_000;
export const AI_DRAFT_MAX_INSTRUCTIONS_CHARS = 8_000;
export const AI_DRAFT_MAX_OUTPUT_CHARS = 32_768;
export const AI_DRAFT_RATE_LIMIT_WINDOW_MS = 60_000;
export const AI_DRAFT_RATE_LIMIT_MAX_REQUESTS = 6;

let aiDraftInFlight = false;
const aiDraftRequestTimestamps: number[] = [];

/** 仅供单元测试重置进程内单并发锁与 60s 滑动窗限流状态。 */
export function resetAiDraftGuardsForTests(): void {
  aiDraftInFlight = false;
  aiDraftRequestTimestamps.length = 0;
}

export class AiDraftGenerationError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(message: string, code: string, statusCode: number) {
    super(message);
    this.name = "AiDraftGenerationError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface AiDraftModelSelection {
  provider?: SessionProvider | string;
  providerConfigId?: string;
  model?: string;
  reasoningEffort?: SessionReasoningEffort;
}

export type AiDraftSessionAccess = Pick<
  TaskBotSessionManager,
  | "startSession"
  | "hideSession"
  | "waitForSessionTerminal"
  | "listRecentSessionEvents"
  | "interruptSession"
>;

export interface GenerateAiDraftJsonInput {
  instructions: string;
  userPrompt: string;
  title?: string;
  selection?: AiDraftModelSelection;
  providers: TaskBotCuratorProviderAccess;
  sessions?: AiDraftSessionAccess;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onUsage?: (record: LightweightLlmUsageRecord) => void;
  fallbackWorkspacePath?: string;
  fastTimeoutMs?: number;
  fallbackTimeoutMs?: number;
  maxTokens?: number;
  temperature?: number;
  now?: () => number;
}

export interface AiDraftJsonResult {
  data: Record<string, unknown>;
  rawText: string;
  path: "fast" | "fallback";
  providerType: ProviderType;
  providerConfigId: string;
  model?: string;
  usage?: LightweightLlmUsage;
}

export interface ResolvedAiDraftProviderPlan {
  path: "fast" | "fallback";
  provider: StoredProviderConfig;
  model?: string;
  reasoningEffort?: string;
}

function hasValidHttpBaseUrl(baseUrl: string | undefined): boolean {
  const trimmed = typeof baseUrl === "string" ? baseUrl.trim() : "";
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const HIGH_REASONING_EFFORTS = new Set(["high", "xhigh", "ultra", "max"]);

export function isHighReasoningEffort(effort?: string): boolean {
  const normalized = typeof effort === "string" ? effort.trim().toLowerCase() : "";
  return normalized ? HIGH_REASONING_EFFORTS.has(normalized) : false;
}

export function resolveAiDraftFastTimeoutMs(
  plan: Pick<ResolvedAiDraftProviderPlan, "reasoningEffort">,
  overrideMs?: number,
): number {
  if (overrideMs !== undefined) return overrideMs;
  return isHighReasoningEffort(plan.reasoningEffort)
    ? AI_DRAFT_FAST_PATH_HIGH_EFFORT_TIMEOUT_MS
    : AI_DRAFT_FAST_PATH_TIMEOUT_MS;
}

export function resolveAiDraftFallbackTimeoutMs(
  plan: Pick<ResolvedAiDraftProviderPlan, "reasoningEffort">,
  overrideMs?: number,
): number {
  if (overrideMs !== undefined) return overrideMs;
  return isHighReasoningEffort(plan.reasoningEffort)
    ? AI_DRAFT_FALLBACK_PATH_HIGH_EFFORT_TIMEOUT_MS
    : AI_DRAFT_FALLBACK_PATH_TIMEOUT_MS;
}

function normalizeReasoningEffort(effort: unknown): string | undefined {
  if (typeof effort !== "string") return undefined;
  const trimmed = effort.trim();
  if (!trimmed || trimmed.toLowerCase() === "default") return undefined;
  return trimmed;
}

function resolveModelForProvider(
  provider: StoredProviderConfig,
  requestedModel?: string,
): string | undefined {
  const trimmed = typeof requestedModel === "string" ? requestedModel.trim() : "";
  if (trimmed) return trimmed;
  const def = typeof provider.defaultModel === "string" ? provider.defaultModel.trim() : "";
  if (def) return def;
  const first = Array.isArray(provider.models) ? provider.models.find((m) => m.trim()) : undefined;
  return first?.trim() || undefined;
}

function sessionProviderForStoredType(type: ProviderType): SessionProvider {
  if (type === "openai-compatible") return "codex";
  return type;
}

function canUseFallbackSession(
  provider: StoredProviderConfig,
  sessions?: AiDraftSessionAccess,
): boolean {
  return Boolean(sessions && provider.enabled);
}

function canUseFastPath(provider: StoredProviderConfig, requestedModel?: string): boolean {
  return Boolean(
    provider.enabled
    && hasValidHttpBaseUrl(provider.baseUrl)
    && resolveModelForProvider(provider, requestedModel),
  );
}

/**
 * 解析 AI 草稿生成的执行通道与目标 Provider：
 * - 若调用方指定了已启用的 Provider：有合法 HTTP baseUrl 走 Fast Path，无 baseUrl 的本地 CLI/OAuth Provider 直接走 Fallback Path；
 * - 未指定或所选已失效时，全站优先挑选首个可用 HTTP Provider（Fast Path），无 HTTP Provider 时回退至首个可用本地 CLI/OAuth Provider（Fallback Path）；
 * - 全站无任何可用 Provider（或仅本地 CLI 可用但未注入会话管理器）时抛出 422 `ai_draft_provider_unavailable`。
 */
export function resolveAiDraftProviderPlan(input: {
  selection?: AiDraftModelSelection;
  providers: TaskBotCuratorProviderAccess;
  sessions?: AiDraftSessionAccess;
}): ResolvedAiDraftProviderPlan {
  const enabledProviders = input.providers.list().filter((p) => p.enabled);
  const requestedConfigId = input.selection?.providerConfigId?.trim() || undefined;
  const requestedProviderType = input.selection?.provider?.trim() || undefined;
  const requestedModel = input.selection?.model?.trim() || undefined;
  const reasoningEffort = normalizeReasoningEffort(input.selection?.reasoningEffort);

  let selected: StoredProviderConfig | undefined;
  if (requestedConfigId) {
    const exact = input.providers.get(requestedConfigId);
    if (exact?.enabled) {
      selected = exact;
    }
  }
  if (!selected && requestedProviderType) {
    selected = enabledProviders.find((p) => p.type === requestedProviderType);
  }

  if (selected) {
    if (hasValidHttpBaseUrl(selected.baseUrl)) {
      const model = resolveModelForProvider(selected, requestedModel);
      if (model) {
        return { path: "fast", provider: selected, model, reasoningEffort };
      }
    }
    if (canUseFallbackSession(selected, input.sessions)) {
      return {
        path: "fallback",
        provider: selected,
        model: resolveModelForProvider(selected, requestedModel),
        reasoningEffort,
      };
    }
  }

  const fallbackHttp = enabledProviders.find((p) => canUseFastPath(p));
  if (fallbackHttp) {
    return {
      path: "fast",
      provider: fallbackHttp,
      model: resolveModelForProvider(fallbackHttp),
    };
  }

  const fallbackCli = enabledProviders.find((p) => canUseFallbackSession(p, input.sessions));
  if (fallbackCli) {
    return {
      path: "fallback",
      provider: fallbackCli,
      model: resolveModelForProvider(fallbackCli),
    };
  }

  throw new AiDraftGenerationError(
    "当前没有可用的模型 Provider，请先启用模型源或改用手动填写。",
    "ai_draft_provider_unavailable",
    422,
  );
}

/**
 * 将 HTTP 请求/响应断连信号绑定为标准 AbortSignal。
 * 注意 Node.js 中正常读取完 body 后 `req.on("close")` 也会触发，因此需结合 `!res.writableFinished` 判断是否为提前断连。
 */
export function createHttpDisconnectAbortController(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): { controller: AbortController; dispose: () => void } {
  const controller = new AbortController();
  const abort = () => {
    if (!controller.signal.aborted) {
      controller.abort();
    }
  };
  const onReqAborted = () => abort();
  const onResClose = () => {
    if (!res.writableFinished) {
      abort();
    }
  };
  req.on("aborted", onReqAborted);
  res.on("close", onResClose);
  return {
    controller,
    dispose: () => {
      req.off("aborted", onReqAborted);
      res.off("close", onResClose);
    },
  };
}

function createTimedLinkedAbortSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): {
  signal: AbortSignal;
  wasTimedOut: () => boolean;
  wasCallerAborted: () => boolean;
  dispose: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;
  let callerAborted = Boolean(externalSignal?.aborted);

  const onExternalAbort = () => {
    callerAborted = true;
    if (!controller.signal.aborted) {
      controller.abort();
    }
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    if (!controller.signal.aborted) {
      controller.abort();
    }
  }, Math.max(100, timeoutMs));

  return {
    signal: controller.signal,
    wasTimedOut: () => timedOut && !callerAborted,
    wasCallerAborted: () => callerAborted,
    dispose: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

interface DraftParseLogContext {
  channel: "fast" | "fallback";
  providerType?: ProviderType;
  model?: string;
  sessionId?: string;
}

const DRAFT_WARN_PREVIEW_CHARS = 200;

function redactDraftPreview(text: string): string {
  return text
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1***")
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{12,}|ghp_[A-Za-z0-9]{12,})/g, "***")
    .replace(/\s+/g, " ")
    .trim();
}

function warnDraftParseFailure(
  rawText: string,
  logContext: DraftParseLogContext | undefined,
  reason: "empty_output" | "invalid_json",
): void {
  const chars = [...rawText];
  const headPreview = redactDraftPreview(chars.slice(0, DRAFT_WARN_PREVIEW_CHARS).join(""));
  const tailPreview = chars.length > DRAFT_WARN_PREVIEW_CHARS
    ? redactDraftPreview(chars.slice(-DRAFT_WARN_PREVIEW_CHARS).join(""))
    : headPreview;
  console.warn("[ai-draft] 结构化 JSON 解析失败:", {
    channel: logContext?.channel ?? "unknown",
    ...(logContext?.providerType ? { providerType: logContext.providerType } : {}),
    ...(logContext?.model ? { model: logContext.model } : {}),
    ...(logContext?.sessionId ? { sessionId: logContext.sessionId } : {}),
    reason,
    rawLength: rawText.length,
    headPreview,
    tailPreview,
  });
}

function extractFencedCodeBlocks(text: string): { jsonBlocks: string[]; otherBlocks: string[] } {
  const jsonBlocks: string[] = [];
  const otherBlocks: string[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const openIdx = text.indexOf("```", cursor);
    if (openIdx < 0) break;
    const lineEndIdx = text.indexOf("\n", openIdx + 3);
    const header = (lineEndIdx >= 0 ? text.slice(openIdx + 3, lineEndIdx) : text.slice(openIdx + 3))
      .trim()
      .toLowerCase();
    const bodyStart = lineEndIdx >= 0 ? lineEndIdx + 1 : openIdx + 3;
    const closeIdx = text.indexOf("```", bodyStart);
    const block = (closeIdx >= 0 ? text.slice(bodyStart, closeIdx) : text.slice(bodyStart)).trim();
    if (block) {
      if (header === "json" || header === "jsonc" || header === "json5") {
        jsonBlocks.push(block);
      } else {
        otherBlocks.push(block);
      }
    }
    if (closeIdx < 0) break;
    cursor = closeIdx + 3;
  }
  return { jsonBlocks, otherBlocks };
}

function extractBalancedJsonObjects(text: string): string[] {
  const candidates: string[] = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let startIdx = -1;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) {
        startIdx = i;
      }
      depth += 1;
      continue;
    }
    if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && startIdx >= 0) {
        candidates.push(text.slice(startIdx, i + 1));
        startIdx = -1;
      }
    }
  }

  if (depth > 0 && startIdx >= 0) {
    candidates.push(text.slice(startIdx));
  }
  return candidates;
}

function pickBestParsedObject(candidates: readonly string[]): Record<string, unknown> | undefined {
  let emptyFallback: Record<string, unknown> | undefined;
  for (const candidate of candidates) {
    const parsed = parseLenientJsonObject(candidate);
    if (!parsed) continue;
    if (Object.keys(parsed).length > 0) {
      return parsed;
    }
    emptyFallback ??= parsed;
  }
  return emptyFallback;
}

export function tryParseDraftJsonObject(rawText: string): Record<string, unknown> | undefined {
  const bounded = rawText.slice(0, AI_DRAFT_MAX_OUTPUT_CHARS).trim();
  if (!bounded) return undefined;

  // 1. 优先从 fenced 代码块（json 块优先，其次通用代码块）提取合法 JSON 对象
  const { jsonBlocks, otherBlocks } = extractFencedCodeBlocks(bounded);
  for (const block of [...jsonBlocks, ...otherBlocks]) {
    const direct = parseLenientJsonObject(block);
    if (direct && Object.keys(direct).length > 0) return direct;
    const fromBlock = pickBestParsedObject(extractBalancedJsonObjects(block));
    if (fromBlock) return fromBlock;
  }

  // 2. 再按括号配对扫描全文本中的候选对象，跳过前后说明里的 {placeholder} 干扰
  const balancedCandidates = extractBalancedJsonObjects(bounded);
  const fromBalanced = pickBestParsedObject(balancedCandidates);
  if (fromBalanced) return fromBalanced;

  // 3. 兜底整段容错解析
  return parseLenientJsonObject(bounded);
}

function extractDraftCandidatesFromEvents(events: SessionTimelineEntry[]): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (raw: string | undefined): void => {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    candidates.push(trimmed);
  };

  // 1. 优先采用终答提取器结果
  pushUnique(finalAnswerFromSessionEvents(events, { allowLegacyFallback: true }));

  // 2. 倒序遍历本轮全部非 commentary 的 agentMessage 段落（兼容多段 ACP 输出末段非 JSON）
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const msg = events[i]?.message;
    if (msg?.type !== "session-output" || msg.payload.eventType !== "item/completed") {
      continue;
    }
    const item = msg.payload.jsonPayload?.item;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (rec.type !== "agentMessage" || rec.phase === "commentary") continue;
    if (typeof rec.text === "string") {
      pushUnique(rec.text);
    }
  }

  // 3. 回退拼接 item/agentMessage/delta 流式增量（按 itemId 分组倒序，解决截断或缺少 completed）
  const deltasByItemId = new Map<string, string[]>();
  const allDeltas: string[] = [];
  for (const entry of events) {
    const msg = entry?.message;
    if (msg?.type !== "session-output" || msg.payload.eventType !== "item/agentMessage/delta") {
      continue;
    }
    const chunk = typeof msg.payload.chunk === "string" ? msg.payload.chunk : "";
    if (!chunk) continue;
    allDeltas.push(chunk);
    const rawItemId = msg.payload.jsonPayload?.itemId;
    const itemId = typeof rawItemId === "string" && rawItemId.trim() ? rawItemId : "__default__";
    const list = deltasByItemId.get(itemId);
    if (list) {
      list.push(chunk);
    } else {
      deltasByItemId.set(itemId, [chunk]);
    }
  }
  for (const parts of [...deltasByItemId.values()].reverse()) {
    pushUnique(parts.join(""));
  }
  if (allDeltas.length > 0) {
    pushUnique(allDeltas.join(""));
  }

  return candidates;
}

function parseDraftJsonOutput(
  rawText: string,
  logContext?: DraftParseLogContext,
): Record<string, unknown> {
  const bounded = rawText.slice(0, AI_DRAFT_MAX_OUTPUT_CHARS);
  if (!bounded.trim()) {
    warnDraftParseFailure(bounded, logContext, "empty_output");
    throw new AiDraftGenerationError(
      "模型返回内容为空，请重试或切换模型。",
      "ai_draft_empty_output",
      502,
    );
  }
  const parsed = tryParseDraftJsonObject(bounded);
  if (!parsed) {
    warnDraftParseFailure(bounded, logContext, "invalid_json");
    throw new AiDraftGenerationError(
      "模型返回内容不是合法的结构化 JSON，请重试或切换模型。",
      "ai_draft_parse_failed",
      502,
    );
  }
  return parsed;
}

async function runFastPath(
  plan: ResolvedAiDraftProviderPlan,
  input: GenerateAiDraftJsonInput,
): Promise<AiDraftJsonResult> {
  const timeoutMs = resolveAiDraftFastTimeoutMs(plan, input.fastTimeoutMs);
  const linked = createTimedLinkedAbortSignal(timeoutMs, input.signal);
  try {
    if (linked.wasCallerAborted()) {
      throw new AiDraftGenerationError("请求已取消", "ai_draft_aborted", 499);
    }
    const model = plan.model ?? resolveModelForProvider(plan.provider);
    if (!model) {
      throw new AiDraftGenerationError(
        "当前所选 HTTP Provider 未配置可用模型。",
        "ai_draft_provider_unavailable",
        422,
      );
    }
    const result = await callLightweightProvider({
      telemetry: { sourceType: "draft", operation: "draft", sourceLabel: "AI 草稿", workspaceName: workspaceBase(input.fallbackWorkspacePath), locationDetail: "AI 草稿 · 草稿生成" },
      provider: plan.provider,
      model,
      instructions: input.instructions.slice(0, AI_DRAFT_MAX_INSTRUCTIONS_CHARS),
      userPrompt: input.userPrompt.slice(0, AI_DRAFT_MAX_PROMPT_CHARS),
      signal: linked.signal,
      fetchImpl: input.fetchImpl,
      maxTokens: input.maxTokens ?? AI_DRAFT_MAX_TOKENS,
      temperature: input.temperature ?? AI_DRAFT_TEMPERATURE,
      ...(plan.reasoningEffort ? { reasoningEffort: plan.reasoningEffort } : {}),
      userAgent: "rCodex-Gateway/ai-draft",
      onUsage: (usage, meta) => {
        input.onUsage?.({
          channel: "ai-draft",
          providerId: meta.providerId,
          providerName: meta.providerName,
          providerType: meta.providerType,
          model: meta.model,
          usage,
        });
      },
    });
    if (linked.wasCallerAborted()) {
      throw new AiDraftGenerationError("请求已取消", "ai_draft_aborted", 499);
    }
    const data = parseDraftJsonOutput(result.text, {
      channel: "fast",
      providerType: plan.provider.type,
      model,
    });
    return {
      data,
      rawText: result.text,
      path: "fast",
      providerType: plan.provider.type,
      providerConfigId: plan.provider.id,
      model,
      usage: result.usage,
    };
  } catch (error) {
    if (error instanceof AiDraftGenerationError) throw error;
    if (linked.wasCallerAborted()) {
      throw new AiDraftGenerationError("请求已取消", "ai_draft_aborted", 499);
    }
    if (linked.wasTimedOut()) {
      throw new AiDraftGenerationError(
        `AI 草稿生成超时（Fast Path ${Math.round(timeoutMs / 1000)}s），请重试或切换其他模型。`,
        "ai_draft_timeout",
        504,
      );
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new AiDraftGenerationError(
      `模型调用失败：${detail}`,
      "ai_draft_upstream_failed",
      502,
    );
  } finally {
    linked.dispose();
  }
}

async function runFallbackSessionPath(
  plan: ResolvedAiDraftProviderPlan,
  input: GenerateAiDraftJsonInput,
): Promise<AiDraftJsonResult> {
  const sessions = input.sessions;
  if (!sessions) {
    throw new AiDraftGenerationError(
      "当前环境未挂载本地会话执行器，无法回退本地 CLI 模型。",
      "ai_draft_provider_unavailable",
      422,
    );
  }
  const timeoutMs = resolveAiDraftFallbackTimeoutMs(plan, input.fallbackTimeoutMs);
  const linked = createTimedLinkedAbortSignal(timeoutMs, input.signal);
  const sessionProvider = sessionProviderForStoredType(plan.provider.type);
  const supportsExplicitAskPermission =
    sessionProvider !== "claude-code" && sessionProvider !== "pi-agent";
  const hiddenInstructions = [
    input.instructions.slice(0, AI_DRAFT_MAX_INSTRUCTIONS_CHARS),
    "【只读一次性草稿约束】仅输出单个合法 JSON 对象（不要输出前导/尾随说明、反问或思考过程）；严禁反问管理员、严禁调用任何读写/命令/检索工具；Markdown 字符串值内如含双引号须使用 \\\" 转义或改用中文引号「」“”。",
  ].join("\n\n");

  let createdSession: RemoteSession | undefined;
  let interruptRequested = false;
  const interruptOnce = async (): Promise<void> => {
    if (!createdSession || interruptRequested) return;
    interruptRequested = true;
    await sessions.interruptSession(createdSession.id).catch(() => undefined);
  };
  try {
    if (linked.wasCallerAborted()) {
      throw new AiDraftGenerationError("请求已取消", "ai_draft_aborted", 499);
    }
    createdSession = await sessions.startSession({
      sessionType: "development",
      workspacePath: input.fallbackWorkspacePath?.trim() || os.tmpdir(),
      prompt: input.userPrompt.slice(0, AI_DRAFT_MAX_PROMPT_CHARS),
      hiddenInstructions,
      title: (input.title?.trim() || "[AI 草稿]").slice(0, 80),
      provider: sessionProvider,
      providerConfigId: plan.provider.id,
      runtimeConfig: {
        ...(plan.model ? { model: plan.model } : {}),
        ...(plan.reasoningEffort ? { reasoningEffort: plan.reasoningEffort } : {}),
        ...(supportsExplicitAskPermission ? { permissionMode: "ask" as const } : {}),
      },
      memoryMode: "disabled",
      scheduleToolsEnabled: false,
      memoryToolsEnabled: false,
      internalOrigin: "ai-draft",
      disableDynamicSkills: true,
      approvalDelegationPolicy: "patrol-readonly",
      hiddenAt: new Date().toISOString(),
    });
    sessions.hideSession?.(createdSession.id);

    if (linked.signal.aborted) {
      await interruptOnce();
      if (linked.wasCallerAborted()) {
        throw new AiDraftGenerationError("请求已取消", "ai_draft_aborted", 499);
      }
      throw new AiDraftGenerationError(
        `AI 草稿生成超时（Fallback Path ${Math.round(timeoutMs / 1000)}s），请重试或改用其他模型。`,
        "ai_draft_timeout",
        504,
      );
    }

    let terminal: RemoteSession;
    try {
      terminal = await sessions.waitForSessionTerminal(createdSession.id, {
        idleTimeoutMs: timeoutMs,
        maxWallClockMs: timeoutMs,
        abortSignal: linked.signal,
      });
    } catch (waitError) {
      await interruptOnce();
      throw waitError;
    }

    if (linked.wasCallerAborted()) {
      await interruptOnce();
      throw new AiDraftGenerationError("请求已取消", "ai_draft_aborted", 499);
    }
    if (linked.wasTimedOut()) {
      await interruptOnce();
      throw new AiDraftGenerationError(
        `AI 草稿生成超时（Fallback Path ${Math.round(timeoutMs / 1000)}s），请重试或改用其他模型。`,
        "ai_draft_timeout",
        504,
      );
    }
    if (terminal.status === "waiting-approval") {
      await interruptOnce();
      throw new AiDraftGenerationError(
        "本地只读草稿会话触发了审批阻塞，请改用其他模型或手动填写。",
        "ai_draft_upstream_failed",
        502,
      );
    }
    if (terminal.status === "cancelled") {
      throw new AiDraftGenerationError("请求已取消", "ai_draft_aborted", 499);
    }

    const events = sessions.listRecentSessionEvents(terminal.id, 200);
    if (terminal.status === "failed") {
      const reason = resolveSessionFailureReason(terminal, events) || "本地模型执行失败";
      throw new AiDraftGenerationError(
        `本地模型调用失败：${reason}`,
        "ai_draft_upstream_failed",
        502,
      );
    }

    const logContext: DraftParseLogContext = {
      channel: "fallback",
      providerType: plan.provider.type,
      ...(plan.model ? { model: plan.model } : {}),
      sessionId: terminal.id,
    };
    const candidates = extractDraftCandidatesFromEvents(events);
    if (candidates.length === 0) {
      warnDraftParseFailure("", logContext, "empty_output");
      throw new AiDraftGenerationError(
        "模型返回内容为空，请重试或切换模型。",
        "ai_draft_empty_output",
        502,
      );
    }

    let matchedRawText: string | undefined;
    let parsedData: Record<string, unknown> | undefined;
    for (const candidate of candidates) {
      const parsed = tryParseDraftJsonObject(candidate);
      if (parsed) {
        matchedRawText = candidate;
        parsedData = parsed;
        break;
      }
    }
    if (!parsedData || !matchedRawText) {
      warnDraftParseFailure(candidates[0]!, logContext, "invalid_json");
      throw new AiDraftGenerationError(
        "模型返回内容不是合法的结构化 JSON，请重试或切换模型。",
        "ai_draft_parse_failed",
        502,
      );
    }
    return {
      data: parsedData,
      rawText: matchedRawText,
      path: "fallback",
      providerType: plan.provider.type,
      providerConfigId: plan.provider.id,
      ...(plan.model ? { model: plan.model } : {}),
    };
  } catch (error) {
    if (error instanceof AiDraftGenerationError) throw error;
    if (linked.wasCallerAborted()) {
      await interruptOnce();
      throw new AiDraftGenerationError("请求已取消", "ai_draft_aborted", 499);
    }
    if (linked.wasTimedOut()) {
      await interruptOnce();
      throw new AiDraftGenerationError(
        `AI 草稿生成超时（Fallback Path ${Math.round(timeoutMs / 1000)}s），请重试或改用其他模型。`,
        "ai_draft_timeout",
        504,
      );
    }
    const detail = error instanceof Error ? error.message : String(error);
    if (detail === "session_terminal_wait_timeout") {
      throw new AiDraftGenerationError(
        `AI 草稿生成超时（Fallback Path ${Math.round(timeoutMs / 1000)}s），请重试或改用其他模型。`,
        "ai_draft_timeout",
        504,
      );
    }
    throw new AiDraftGenerationError(
      `本地模型调用失败：${detail}`,
      "ai_draft_upstream_failed",
      502,
    );
  } finally {
    linked.dispose();
  }
}

/**
 * 一次性结构化 JSON 草稿生成统一入口（Fast HTTP Path + Fallback CLI/OAuth Session Path）：
 * 确保前端 ModelPickerPopover 任意已启用模型均可无死点调用。
 */
export async function generateAiDraftJson(
  input: GenerateAiDraftJsonInput,
): Promise<AiDraftJsonResult> {
  if (input.signal?.aborted) {
    throw new AiDraftGenerationError("请求已取消", "ai_draft_aborted", 499);
  }
  if (aiDraftInFlight) {
    throw new AiDraftGenerationError(
      "当前已有 AI 草稿生成任务正在执行，请稍候或取消当前生成后再试。",
      "ai_draft_in_progress",
      429,
    );
  }

  const nowMs = (input.now ?? Date.now)();
  const windowStart = nowMs - AI_DRAFT_RATE_LIMIT_WINDOW_MS;
  while (aiDraftRequestTimestamps.length > 0 && aiDraftRequestTimestamps[0]! <= windowStart) {
    aiDraftRequestTimestamps.shift();
  }
  if (aiDraftRequestTimestamps.length >= AI_DRAFT_RATE_LIMIT_MAX_REQUESTS) {
    throw new AiDraftGenerationError(
      `AI 草稿生成过于频繁（每分钟最多 ${AI_DRAFT_RATE_LIMIT_MAX_REQUESTS} 次），请稍后再试。`,
      "ai_draft_rate_limited",
      429,
    );
  }

  const plan = resolveAiDraftProviderPlan({
    selection: input.selection,
    providers: input.providers,
    sessions: input.sessions,
  });

  aiDraftRequestTimestamps.push(nowMs);
  aiDraftInFlight = true;
  try {
    return plan.path === "fast"
      ? await runFastPath(plan, input)
      : await runFallbackSessionPath(plan, input);
  } finally {
    aiDraftInFlight = false;
  }
}
