import { startCall, type CallMeta } from "./llm-call-observer.js";
import { AssistantResponseAccumulator, assistantResponseUsage } from "./assistant-api-response.js";

export interface AssistantApiTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  call(args: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
}

export interface AssistantApiResult {
  output: Record<string, unknown>[];
  calls: Array<{ id: string; name: string; arguments: string }>;
  diagnostics: { deltaEvents: number; textChars: number; outputTypes: string[] };
  usage?: { inputTokens: number | null; outputTokens: number | null; cachedInputTokens: number | null; reasoningTokens?: number | null };
}

const MAX_FRAME_CHARS = 2 * 1024 * 1024;

/** 只接受完整 Responses SSE；HTTP 200 或提前断流不等于成功。 */
export async function streamAssistantResponse(input: {
  telemetry?: CallMeta | false;
  baseUrl: string;
  apiKey: string;
  model: string;
  instructions: string;
  messages: Record<string, unknown>[];
  tools: AssistantApiTool[];
  reasoningEffort?: string;
  serviceTier?: string;
  maxOutputTokens?: number;
  signal: AbortSignal;
  onText(delta: string): void;
  onAccepted?(): Promise<void>;
  onUsage?(usage: NonNullable<AssistantApiResult["usage"]>): void;
  fetch?: typeof fetch;
}): Promise<AssistantApiResult> {
  const call = input.telemetry === false ? undefined : startCall(input.telemetry ?? {
    sourceType:"session", sourceLabel:"模型对话", operation:"responses", runtimeEngine:"lightweight",
  }, input.model, true);
  let failure = "request_failed";
  const controller = new AbortController();
  const abort = () => controller.abort(input.signal.reason);
  input.signal.addEventListener("abort", abort, { once: true });
  if (input.signal.aborted) abort();
  let idle: NodeJS.Timeout | undefined;
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => controller.abort(new Error("模型响应等待超时，请稍后重试")), 120_000);
    idle.unref();
  };
  touch();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await (input.fetch ?? fetch)(`${input.baseUrl.replace(/\/$/, "")}/responses`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${input.apiKey}`,
        "content-type": "application/json",
        accept: "text/event-stream",
        "user-agent": "rCodex-Gateway/assistant-api",
      },
      body: JSON.stringify({
        model: input.model, instructions: input.instructions, input: input.messages,
        store: false, stream: true,
        ...(input.maxOutputTokens !== undefined ? { max_output_tokens: input.maxOutputTokens } : {}),
        ...(input.reasoningEffort ? { reasoning: { effort: input.reasoningEffort } } : {}),
        ...(input.serviceTier ? { service_tier: input.serviceTier === "fast" ? "priority" : input.serviceTier } : {}),
        ...(input.tools.length ? { tools: input.tools.map((tool) => ({
          type: "function", name: tool.name, description: tool.description, parameters: tool.parameters, strict: false,
        })) } : {}),
      }),
      signal: controller.signal,
    });
    if (response.ok && !response.body) {
      failure = "response_incomplete";
      throw Object.assign(new Error("模型响应为空"), { code: failure });
    }
    if (!response.ok || !response.body) {
      failure = "http_" + response.status;
      // 错误正文也有上限，避免代理返回大型 HTML 后整体读入内存。
      const errorReader = response.body?.getReader();
      let detail = "";
      if (errorReader) {
        try {
          while (detail.length < 4096) {
            const chunk = await errorReader.read();
            if (chunk.done) break;
            detail += new TextDecoder().decode(chunk.value).slice(0, 4096 - detail.length);
          }
        } finally { await errorReader.cancel().catch(() => undefined); }
      }
      // 不把上游可能反射的凭据写入事件历史。
      throw new Error(`模型请求失败（HTTP ${response.status}）：${detail.replaceAll(input.apiKey, "[已隐藏]")}`);
    }
    // 请求已被上游接受；后续断流/停止不抹掉本轮已经送达的用户纠正。
    await input.onAccepted?.();
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const accumulator = new AssistantResponseAccumulator(delta => { call?.firstText(); input.onText(delta); });
    let completed: AssistantApiResult | undefined;
    const consume = (frame: string) => {
      const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart()).join("\n");
      if (!data || data === "[DONE]") return;
      const event = JSON.parse(data) as Record<string, any>;
      if (event.response?.usage) {
        call?.usage(event.response.usage);
        input.onUsage?.(assistantResponseUsage(event.response));
      }
      if (event.type === "response.incomplete" || event.response?.status === "incomplete") {
        failure = "response_incomplete";
        throw Object.assign(new Error("模型响应未完整完成"), { code: failure });
      }
      if (["error", "response.failed"].includes(event.type)) {
        throw new Error(String(event.error?.message ?? event.response?.error?.message ?? "模型响应未完整完成"));
      }
      accumulator.accept(event);
      if (event.type === "response.completed") {
        if (event.response?.status && event.response.status !== "completed") throw new Error("模型响应未完整完成");
        completed = accumulator.complete(event.response ?? {});
      }
    };
    while (!completed) {
      const chunk = await reader.read();
      touch();
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      // 先分帧，再检查未完成帧，允许同一网络包包含多个完整事件。
      let separator: RegExpMatchArray | null;
      while ((separator = buffer.match(/\r?\n\r?\n/))) {
        const index = separator.index!;
        if (index > MAX_FRAME_CHARS) throw new Error("模型响应单条事件过大");
        consume(buffer.slice(0, index));
        buffer = buffer.slice(index + separator[0].length);
        if (completed) break;
      }
      if (buffer.length > MAX_FRAME_CHARS) throw new Error("模型响应单条事件过大");
      if (chunk.done) {
        if (buffer.trim()) consume(buffer);
        break;
      }
    }
    if (!completed) {
      failure = "response_incomplete";
      throw Object.assign(new Error("模型连接提前结束，回复未完成，请重试"), { code: failure });
    }
    call?.finish();
    return completed;
  } finally {
    call?.finish(input.signal.aborted ? "aborted" : failure);
    clearTimeout(idle);
    input.signal.removeEventListener("abort", abort);
    await reader?.cancel().catch(() => undefined);
  }
}
