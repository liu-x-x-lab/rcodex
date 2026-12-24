import type { LlmRequestInput } from "./llm-request-telemetry-store.js";

export type CallMeta = Pick<LlmRequestInput,"sourceType"|"sourceLabel"|"operation"|"actorName"|"workspaceName"|"operationLabel"|"locationDetail"|"jumpTarget"|"runtimeEngine"|"reasoningEffort"> & { provider?: string };
let observer: ((row: LlmRequestInput) => void) | undefined;
export function setCallObserver(next?: typeof observer) { observer = next; }

// 只摘取计量字段，不持有原始请求、响应或异常信息。
export function startCall(meta: CallMeta, model: string, streaming = false) {
  const started = Date.now();
  let first: number | undefined;
  let finished = false;
  let tokens: Partial<Pick<LlmRequestInput, "inputTokens"|"outputTokens"|"cachedInputTokens"|"reasoningTokens">> = {};
  return {
    firstText() { first ??= Date.now() - started; },
    usage(raw: unknown) {
      if (!raw || typeof raw !== "object") return;
      const u = raw as Record<string,any>;
      const cached = u.cache_read_input_tokens;
      const anthropic = typeof cached === "number" && typeof u.input_tokens === "number";
      tokens = {
        inputTokens: anthropic ? u.input_tokens + cached + (typeof u.cache_creation_input_tokens === "number" ? u.cache_creation_input_tokens : 0)
          : u.inputTokens ?? u.input_tokens ?? u.prompt_tokens,
        outputTokens: u.outputTokens ?? u.output_tokens ?? u.completion_tokens,
        cachedInputTokens: u.cachedInputTokens ?? u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens ?? cached,
        reasoningTokens: u.completion_tokens_details?.reasoning_tokens ?? u.output_tokens_details?.reasoning_tokens,
      };
    },
    finish(errorCode?: string) {
      if (finished || !observer) return;
      finished = true;
      const provider = meta.provider ?? "openai-compatible";
      const totalDurationMs = Date.now() - started;
      const generationMs = first === undefined ? undefined : totalDurationMs - first;
      try {
        observer({ ...meta, ...tokens, model, streaming, provider, providerName: provider,
          pricingMode: meta.runtimeEngine === "lightweight" ? "api" : "unknown",
          totalDurationMs, generationMs, ttftMs: first,
          tokensPerSecond: generationMs && tokens.outputTokens ? tokens.outputTokens * 1000 / generationMs : undefined,
          status: !errorCode ? "ok" : errorCode === "aborted" ? "cancelled" : "error", errorCode });
      } catch { console.warn("[telemetry] 模型调用计量失败"); }
    },
  };
}

// 测速探针已按最后一个有效文本分片完成计时，不能再用连接关闭时间重算速率。
export function observeBenchmark(row: LlmRequestInput) {
  try { observer?.(row); }
  catch { console.warn("[telemetry] 模型测速计量失败"); }
}
