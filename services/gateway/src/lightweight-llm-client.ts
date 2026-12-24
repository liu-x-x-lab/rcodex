import type { LlmRequestInput, LlmTelemetryJumpTarget } from "./llm-request-telemetry-store.js";
import { streamAssistantResponse, type AssistantApiResult } from "./assistant-api-client.js";
import type { StoredProviderConfig } from "./provider-config.js";

const MAX_RESPONSE_BODY_BYTES = 256 * 1024;

export interface LightweightLlmUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
}

export interface LightweightLlmUsageMeta {
  providerId?: string;
  providerName?: string;
  providerType?: string;
  model: string;
}

export interface LightweightLlmCallResult {
  text: string;
  usage?: LightweightLlmUsage;
  meta: LightweightLlmUsageMeta;
}

export interface LightweightLlmCallInput {
  telemetry?: {
    sourceType: "router" | "memory" | "draft"; operation: string; sourceLabel?: string; actorName?: string;
    workspaceName?: string; locationDetail?: string; operationLabel?: string;
    sessionId?: string; botId?: string; groupId?: string; jumpTarget?: LlmTelemetryJumpTarget;
  };
  provider: StoredProviderConfig;
  model: string;
  instructions: string;
  userPrompt: string;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  maxTokens?: number;
  temperature?: number;
  reasoningEffort?: string;
  userAgent?: string;
  onUsage?: (usage: LightweightLlmUsage, meta: LightweightLlmUsageMeta) => void;
}

interface ProtocolAttemptResult {
  text: string;
  usage?: LightweightLlmUsage;
}

function toNonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseOpenAiChatUsage(payload: unknown): LightweightLlmUsage | undefined {
  if (!isRecord(payload) || !isRecord(payload.usage)) return undefined;
  const u = payload.usage;
  const promptDetails = isRecord(u.prompt_tokens_details)
    ? u.prompt_tokens_details
    : isRecord(u.input_tokens_details)
      ? u.input_tokens_details
      : undefined;
  const completionDetails = isRecord(u.completion_tokens_details)
    ? u.completion_tokens_details
    : isRecord(u.output_tokens_details)
      ? u.output_tokens_details
      : undefined;

  const inputTokens = toNonNegativeInt(u.prompt_tokens ?? u.input_tokens);
  const outputTokens = toNonNegativeInt(u.completion_tokens ?? u.output_tokens);
  const cachedInputTokens = Math.min(
    inputTokens,
    toNonNegativeInt(
      promptDetails?.cached_tokens ?? u.prompt_cache_hit_tokens ?? u.cached_tokens,
    ),
  );
  const reasoningOutputTokens = toNonNegativeInt(completionDetails?.reasoning_tokens);
  const explicitTotal = toNonNegativeInt(u.total_tokens);
  const totalTokens = explicitTotal > 0 ? explicitTotal : inputTokens + outputTokens;
  if (totalTokens <= 0 && inputTokens <= 0 && outputTokens <= 0) {
    return undefined;
  }
  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningOutputTokens,
    totalTokens,
  };
}

function parseAnthropicMessagesUsage(payload: unknown): LightweightLlmUsage | undefined {
  if (!isRecord(payload) || !isRecord(payload.usage)) return undefined;
  const u = payload.usage;
  const uncachedInput = toNonNegativeInt(u.input_tokens);
  const cacheCreation = toNonNegativeInt(u.cache_creation_input_tokens);
  const cachedInputTokens = toNonNegativeInt(u.cache_read_input_tokens);
  // 与 UsageLedger 契约对齐：inputTokens 统计含缓存命中在内的总输入量，effectiveTokens 会扣减 cachedInputTokens。
  const inputTokens = uncachedInput + cacheCreation + cachedInputTokens;
  const outputTokens = toNonNegativeInt(u.output_tokens);
  const totalTokens = inputTokens + outputTokens;
  if (totalTokens <= 0) return undefined;
  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningOutputTokens: 0,
    totalTokens,
  };
}

function parseResponsesApiUsage(
  usage: AssistantApiResult["usage"] | undefined,
): LightweightLlmUsage | undefined {
  if (!usage) return undefined;
  const inputTokens = toNonNegativeInt(usage.inputTokens);
  const outputTokens = toNonNegativeInt(usage.outputTokens);
  const cachedInputTokens = Math.min(inputTokens, toNonNegativeInt(usage.cachedInputTokens));
  const totalTokens = inputTokens + outputTokens;
  if (totalTokens <= 0) return undefined;
  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningOutputTokens: toNonNegativeInt(usage.reasoningTokens),
    totalTokens,
  };
}

function buildApiEndpoints(baseUrl: string, suffix: string): string[] {
  const normalized = baseUrl.replace(/\/+$/, "");
  const cleanSuffix = suffix.replace(/^\/+/, "");
  if (/\/v\d+$/i.test(normalized)) {
    return [`${normalized}/${cleanSuffix}`];
  }
  return [`${normalized}/v1/${cleanSuffix}`, `${normalized}/${cleanSuffix}`];
}

function extractChatCompletionText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return "";
  const first = choices[0] as { message?: { content?: unknown }; text?: unknown } | undefined;
  const content = first?.message?.content ?? first?.text;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
          return String((part as { text: string }).text);
        }
        return "";
      })
      .join("");
  }
  return "";
}

const ANTHROPIC_THINKING_MAX_TOKENS_CAP = 12_288;

const ANTHROPIC_THINKING_BUDGET_BY_EFFORT: Record<string, number> = {
  minimal: 1024,
  low: 1024,
  medium: 2048,
  high: 4096,
  xhigh: 6144,
  ultra: 6144,
  max: 6144,
};

function normalizeLightweightReasoningEffort(effort?: string): string | undefined {
  if (typeof effort !== "string") return undefined;
  const trimmed = effort.trim();
  if (!trimmed || trimmed.toLowerCase() === "default") return undefined;
  return trimmed;
}

function resolveOpenAiReasoningEffort(effort?: string): string | undefined {
  const normalized = normalizeLightweightReasoningEffort(effort);
  if (!normalized) return undefined;
  return normalized.toLowerCase() === "off" ? "none" : normalized;
}

function resolveAnthropicThinkingBudget(effort?: string): number | undefined {
  const normalized = normalizeLightweightReasoningEffort(effort);
  if (!normalized) return undefined;
  const lower = normalized.toLowerCase();
  if (lower === "off" || lower === "none") return undefined;
  return ANTHROPIC_THINKING_BUDGET_BY_EFFORT[lower] ?? 2048;
}

function isResponsesRejectedParamError(error: unknown): boolean {
  return error instanceof Error && /^模型请求失败（HTTP (?:400|422)）/.test(error.message);
}

function extractHttpErrorStatus(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined;
  const match =
    /_http_(\d{3})\b/.exec(error.message) ??
    /HTTP\s+(\d{3})/.exec(error.message);
  if (!match) return undefined;
  const code = Number(match[1]);
  return Number.isFinite(code) ? code : undefined;
}

function isNonFallbackHttpStatus(status: number | undefined): boolean {
  // 鉴权/权限/限流属于账号或配额错误，不应静默换协议重试放大请求或掩盖主错误。
  return status === 401 || status === 403 || status === 429;
}

function isEndpointUnavailableStatus(status: number | undefined): boolean {
  return status === 404 || status === 405 || status === 501;
}

/**
 * 轻量 HTTP JSON POST 公共循环：
 * 当携带推理强度参数却收到上游 400/422 且调用未取消时，剥离推理参数原地重试 1 次（不影响 401/403/429/5xx）。
 */
class EmptyCompletion extends Error {
  constructor(readonly errorCode: string, readonly usage?: LightweightLlmUsage) { super(errorCode); }
}

async function postJsonWithReasoningFallback(input: {
  urls: string[];
  headers: Record<string, string>;
  buildBody: (withReasoning: boolean) => Record<string, unknown>;
  hasReasoning: boolean;
  errorPrefix: string;
  emptyError: string;
  parseResult: (parsed: unknown) => ProtocolAttemptResult | undefined;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<ProtocolAttemptResult> {
  let downgraded = false;
  let lastError: unknown;
  for (const url of input.urls) {
    if (input.signal.aborted) break;
    while (!input.signal.aborted) {
      const useReasoning = input.hasReasoning && !downgraded;
      try {
        const response = await (input.fetchImpl ?? fetch)(url, {
          method: "POST",
          headers: input.headers,
          body: JSON.stringify(input.buildBody(useReasoning)),
          signal: input.signal,
        });
        if (!response.ok) {
          if (
            useReasoning
            && (response.status === 400 || response.status === 422)
            && !input.signal.aborted
          ) {
            downgraded = true;
            continue;
          }
          lastError = new Error(`${input.errorPrefix}_http_${response.status}`);
          break;
        }
        const rawText = (await response.text()).slice(0, MAX_RESPONSE_BODY_BYTES);
        if (!rawText.trim()) throw new EmptyCompletion(input.emptyError);
        const parsed = JSON.parse(rawText) as unknown;
        const result = input.parseResult(parsed);
        if (result && result.text.trim()) {
          return result;
        }
        // 已得到成功响应，重试其它协议会再次计费。
        const usage = input.errorPrefix === "chat_completions" ? parseOpenAiChatUsage(parsed) : parseAnthropicMessagesUsage(parsed);
        const choice = isRecord(parsed) && Array.isArray(parsed.choices) ? parsed.choices[0] : undefined;
        const exhausted = choice?.finish_reason === "length" && (usage?.reasoningOutputTokens || choice.message?.reasoning_content);
        throw new EmptyCompletion(exhausted ? "reasoning_exhausted" : input.emptyError, usage);
      } catch (err) {
        if (err instanceof EmptyCompletion) throw err;
        lastError = err;
        break;
      }
    }
  }
  throw lastError ?? new Error(input.emptyError);
}

/** 标准 OpenAI-Compatible `/chat/completions` 非流式调用。 */
async function requestChatCompletionsText(input: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  instructions: string;
  userPrompt: string;
  maxTokens: number;
  temperature: number;
  reasoningEffort?: string;
  userAgent: string;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<ProtocolAttemptResult> {
  const urls = buildApiEndpoints(input.baseUrl, "chat/completions");
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "user-agent": input.userAgent,
  };
  if (input.apiKey?.trim()) {
    headers.authorization = `Bearer ${input.apiKey.trim()}`;
  }
  const openAiEffort = resolveOpenAiReasoningEffort(input.reasoningEffort);
  return postJsonWithReasoningFallback({
    urls,
    headers,
    hasReasoning: Boolean(openAiEffort),
    buildBody: (withReasoning) => ({
      model: input.model,
      messages: [
        { role: "system", content: input.instructions },
        { role: "user", content: input.userPrompt },
      ],
      max_tokens: input.maxTokens,
      temperature: input.temperature,
      ...(withReasoning && openAiEffort ? { reasoning_effort: openAiEffort } : {}),
      stream: false,
    }),
    errorPrefix: "chat_completions",
    emptyError: "chat_completions_empty",
    parseResult: (parsed) => {
      const text = extractChatCompletionText(parsed);
      return text.trim() ? { text, usage: parseOpenAiChatUsage(parsed) } : undefined;
    },
    signal: input.signal,
    fetchImpl: input.fetchImpl,
  });
}

/** Anthropic Messages API 非流式调用。 */
async function requestAnthropicMessagesText(input: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  instructions: string;
  userPrompt: string;
  maxTokens: number;
  temperature: number;
  reasoningEffort?: string;
  userAgent: string;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<ProtocolAttemptResult> {
  const urls = buildApiEndpoints(input.baseUrl, "messages");
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "anthropic-version": "2023-06-01",
    "user-agent": input.userAgent,
  };
  if (input.apiKey?.trim()) {
    headers["x-api-key"] = input.apiKey.trim();
    headers.authorization = `Bearer ${input.apiKey.trim()}`;
  }
  const thinkingBudget = resolveAnthropicThinkingBudget(input.reasoningEffort);
  return postJsonWithReasoningFallback({
    urls,
    headers,
    hasReasoning: thinkingBudget !== undefined,
    buildBody: (withReasoning) => {
      const baseBody = {
        model: input.model,
        system: input.instructions,
        messages: [{ role: "user", content: input.userPrompt }],
      };
      if (withReasoning && thinkingBudget !== undefined) {
        // Anthropic 启用 extended thinking 时禁止传 temperature，且 max_tokens 需高于 budget_tokens。
        return {
          ...baseBody,
          max_tokens: Math.min(ANTHROPIC_THINKING_MAX_TOKENS_CAP, thinkingBudget + input.maxTokens),
          thinking: { type: "enabled", budget_tokens: thinkingBudget },
        };
      }
      return {
        ...baseBody,
        max_tokens: input.maxTokens,
        temperature: input.temperature,
      };
    },
    errorPrefix: "anthropic_messages",
    emptyError: "anthropic_messages_empty",
    parseResult: (parsed) => {
      const content = isRecord(parsed) ? parsed.content : undefined;
      const text = Array.isArray(content)
        ? content
            .map((part) =>
              isRecord(part) && part.type === "text" && typeof part.text === "string"
                ? part.text
                : "",
            )
            .join("")
        : "";
      return text.trim() ? { text, usage: parseAnthropicMessagesUsage(parsed) } : undefined;
    },
    signal: input.signal,
    fetchImpl: input.fetchImpl,
  });
}

/** OpenAI Responses 流式文本调用（用于仅支持 responses 协议的网关）。 */
async function requestResponsesApiText(input: {
  firstText?: () => void;
  baseUrl: string;
  apiKey?: string;
  model: string;
  instructions: string;
  userPrompt: string;
  maxTokens: number;
  reasoningEffort?: string;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<ProtocolAttemptResult> {
  if (!input.apiKey?.trim()) {
    throw new Error("responses_requires_api_key");
  }
  const openAiEffort = resolveOpenAiReasoningEffort(input.reasoningEffort);
  const runStream = async (reasoningEffort?: string): Promise<ProtocolAttemptResult> => {
    let output = "";
    let streamedUsage: AssistantApiResult["usage"] | undefined;
    const result = await streamAssistantResponse({
      telemetry: false,
      baseUrl: input.baseUrl,
      apiKey: input.apiKey!,
      model: input.model,
      instructions: input.instructions,
      messages: [{ role: "user", content: input.userPrompt }],
      tools: [],
      ...(reasoningEffort ? { reasoningEffort } : {}),
      maxOutputTokens: input.maxTokens,
      signal: input.signal,
      fetch: input.fetchImpl,
      onText: (delta) => {
        if (delta && !output) input.firstText?.();
        output += delta;
      },
      onUsage: (usage) => {
        streamedUsage = usage;
      },
    }).catch(error => {
      if (error?.code === "response_incomplete" || streamedUsage) {
        throw new EmptyCompletion("response_incomplete", parseResponsesApiUsage(streamedUsage));
      }
      throw error;
    });
    if (!output.trim()) throw new EmptyCompletion("responses_empty", parseResponsesApiUsage(result.usage ?? streamedUsage));
    return {
      text: output,
      usage: parseResponsesApiUsage(result.usage ?? streamedUsage),
    };
  };

  try {
    return await runStream(openAiEffort);
  } catch (err) {
    if (openAiEffort && !input.signal.aborted && isResponsesRejectedParamError(err)) {
      return await runStream(undefined);
    }
    throw err;
  }
}

function estimateFallbackLightweightUsage(
  instructions: string,
  userPrompt: string,
  outputText: string,
): LightweightLlmUsage {
  const inputBytes = Buffer.byteLength(`${instructions}\n${userPrompt}`, "utf8");
  const outputBytes = Buffer.byteLength(outputText, "utf8");
  const inputTokens = Math.max(1, Math.ceil(inputBytes / 3));
  const outputTokens = Math.max(1, Math.ceil(outputBytes / 3));
  return {
    inputTokens,
    cachedInputTokens: 0,
    outputTokens,
    reasoningOutputTokens: 0,
    totalTokens: inputTokens + outputTokens,
  };
}

/**
 * 按 Provider 协议自动尝试轻量文本生成（chat/completions、Anthropic messages、OpenAI responses），
 * 并返回文本与提取到的真实 Token 用量（上游未返回 usage 时按 bytes/3 兜底估算）。
 * 若首选协议失败且未中止，自动降级尝试兼容协议。
 */
async function runLightweightProvider(
  input: LightweightLlmCallInput,
  timing: { started: number; streaming: boolean; ttftMs?: number },
): Promise<LightweightLlmCallResult> {
  if (!input.provider.baseUrl?.trim()) {
    throw new Error("lightweight_provider_missing_base_url");
  }
  const rawDisplayName =
    "displayName" in input.provider && typeof input.provider.displayName === "string"
      ? input.provider.displayName.trim()
      : "";
  const rawProviderName =
    "providerName" in input.provider && typeof input.provider.providerName === "string"
      ? input.provider.providerName.trim()
      : "";
  const rawLegacyName =
    "name" in input.provider && typeof input.provider.name === "string"
      ? input.provider.name.trim()
      : "";
  const meta: LightweightLlmUsageMeta = {
    providerId: input.provider.id,
    providerName: rawDisplayName || rawProviderName || rawLegacyName || input.provider.id,
    providerType: input.provider.type,
    model: input.model,
  };
  const reqParams = {
    firstText: () => { timing.ttftMs ??= Date.now() - timing.started; },
    baseUrl: input.provider.baseUrl,
    apiKey: input.provider.apiKey,
    model: input.model,
    instructions: input.instructions,
    userPrompt: input.userPrompt,
    maxTokens: input.maxTokens ?? 240,
    temperature: input.temperature ?? 0.3,
    reasoningEffort: input.reasoningEffort,
    userAgent: input.userAgent ?? "rCodex-Gateway/lightweight-llm",
    signal: input.signal,
    fetchImpl: input.fetchImpl,
  };
  const modelApi = "modelApi" in input.provider ? input.provider.modelApi : undefined;
  const attempts =
    input.provider.type === "claude-code"
      ? [requestAnthropicMessagesText, requestChatCompletionsText, requestResponsesApiText]
      : modelApi === "openai-responses"
        ? [requestResponsesApiText, requestChatCompletionsText]
        : [requestChatCompletionsText, requestResponsesApiText];

  let firstError: unknown;
  let lastError: unknown;
  for (const attempt of attempts) {
    if (input.signal.aborted) break;
    try {
      timing.streaming = attempt === requestResponsesApiText;
      timing.ttftMs = undefined;
      const result = await attempt(reqParams);
      if (result.text.trim()) {
        const effectiveUsage =
          result.usage ??
          estimateFallbackLightweightUsage(input.instructions, input.userPrompt, result.text);
        input.onUsage?.(effectiveUsage, meta);
        return {
          text: result.text,
          usage: effectiveUsage,
          meta,
        };
      }
    } catch (err) {
      if (err instanceof EmptyCompletion) {
        if (err.usage) input.onUsage?.(err.usage, meta);
        throw err;
      }
      if (firstError === undefined) firstError = err;
      lastError = err;
      if (input.signal.aborted) break;
      if (isNonFallbackHttpStatus(extractHttpErrorStatus(err))) {
        throw err;
      }
    }
  }
  const firstStatus = extractHttpErrorStatus(firstError);
  if (firstError !== undefined && !isEndpointUnavailableStatus(firstStatus)) {
    throw firstError;
  }
  throw lastError ?? firstError ?? new Error("lightweight_llm_empty_output");
}

/** 轻量文本生成便捷封装（兼容仅需文本的调用方，同时透传 onUsage 用量回调）。 */
export async function callLightweightProviderText(
  input: LightweightLlmCallInput,
): Promise<string> {
  const result = await callLightweightProvider(input);
  return result.text;
}

let observer: ((request: LlmRequestInput) => void) | undefined;
export function setLightweightTelemetryObserver(next?: typeof observer) { observer = next; }

export async function callLightweightProvider(input: LightweightLlmCallInput): Promise<LightweightLlmCallResult> {
  const timing = { started: Date.now(), streaming: false, ttftMs: undefined as number | undefined };
  let result: LightweightLlmCallResult | undefined;
  let code: number | undefined;
  let empty: EmptyCompletion | undefined;
  if (input.reasoningEffort === undefined && ["memory","router"].includes(input.telemetry?.sourceType ?? "")) {
    input = { ...input, reasoningEffort: "off" };
  }
  try {
    result = await runLightweightProvider(input, timing);
    return result;
  } catch (error) {
    if (error instanceof EmptyCompletion) empty = error;
    code = extractHttpErrorStatus(error);
    throw error;
  } finally {
    if (observer) {
      const t = input.telemetry;
      const duration = Math.max(0, Date.now()-timing.started);
      const generationMs = timing.ttftMs === undefined ? undefined : Math.max(0, duration-timing.ttftMs);
      const usage = result?.usage ?? empty?.usage;
      const jumpTarget = t?.jumpTarget ?? (t?.groupId ? { kind: "botgroup", id: t.groupId }
        : t?.botId ? { kind: "taskbot", id: t.botId } : t?.sessionId ? { kind: "session", id: t.sessionId } : undefined);
      try {
        observer({ sourceType: t?.sourceType ?? "draft", operation: t?.operation ?? "draft", sourceLabel: t?.sourceLabel ?? "草稿",
          workspaceName: t?.workspaceName, locationDetail: t?.locationDetail, operationLabel: t?.operationLabel,
          actorName: t?.actorName, jumpTarget, runtimeEngine: "lightweight", provider: input.provider.type,
          providerName: result?.meta.providerName ?? input.provider.displayName, model: input.model,
          status: result ? "ok" : input.signal.aborted ? "cancelled" : "error",
          errorCode: result ? undefined : empty ? empty.errorCode : code ? "http_" + code : input.signal.aborted ? "aborted" : "request_failed",
          streaming: timing.streaming, reasoningEffort: input.reasoningEffort, ttftMs: timing.ttftMs, totalDurationMs: duration,
          generationMs, tokensPerSecond: generationMs && usage ? usage.outputTokens * 1000 / generationMs : undefined,
          pricingMode: "api", inputTokens: usage?.inputTokens, outputTokens: usage?.outputTokens,
          cachedInputTokens: usage?.cachedInputTokens, totalTokens: usage?.totalTokens, reasoningTokens: usage?.reasoningOutputTokens });
      } catch { console.warn("[telemetry] 轻量请求指标记录失败"); }
    }
  }
}
