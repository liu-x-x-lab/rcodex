import { ProbeError, SYSTEM, USER, type Probe, type SpeedMeter } from "./model-speed-test-types.js";

type Protocol = "messages" | "responses" | "chat/completions";

// 只解析已知协议的文本与计量字段，错误体不能进入客户端、缓存或日志。
function consume(raw: string, meter: SpeedMeter, stream: boolean) {
  const data = JSON.parse(raw);
  if (data.error || data.type === "error" || data.type === "response.failed" || data.status === "failed")
    throw new ProbeError("upstream_error");
  meter.usage(data.usage ?? data.message?.usage ?? data.response?.usage);
  if (stream) {
    if (data.type === "response.output_text.delta") meter.delta(data.delta);
    else if (data.type === "content_block_delta" && data.delta?.type === "text_delta") meter.delta(data.delta.text);
    else if (data.type === "response.reasoning_text.delta" || data.type === "response.reasoning_summary_text.delta")
      meter.thinkingDelta(data.delta);
    else if (data.type === "content_block_delta" && data.delta?.type === "thinking_delta")
      meter.thinkingDelta(data.delta.thinking);
    else {
      const delta = data.choices?.[0]?.delta;
      meter.thinkingDelta(delta?.reasoning_content ?? delta?.reasoning);
      meter.delta(delta?.content);
    }
    return data.type === "response.completed" || data.type === "response.incomplete" || data.type === "message_stop";
  }
  meter.delta(data.choices?.[0]?.message?.content ?? data.output_text);
  for (const item of data.output ?? [data]) {
    for (const part of item.content ?? []) if (part.type === "text" || part.type === "output_text") meter.delta(part.text);
  }
  return true;
}

async function readResponse(response: Response, meter: SpeedMeter) {
  if (!response.body) throw new ProbeError("upstream_error");
  const stream = response.headers.get("content-type")?.toLowerCase().includes("text/event-stream");
  if (!stream) meter.result.mode = "api_non_stream";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "", size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      size += value?.byteLength ?? 0;
      if (size > 512 * 1024) throw new ProbeError("upstream_error");
      buffer += decoder.decode(value, { stream: !done });
      if (stream) {
        const events = (done ? buffer + "\n\n" : buffer).split(/\r?\n\r?\n/);
        buffer = events.pop()!;
        for (const event of events) {
          const raw = event.split(/\r?\n/).filter(line => line.startsWith("data:"))
            .map(line => line.slice(5).trimStart()).join("\n").trim();
          if (raw && (raw === "[DONE]" || consume(raw, meter, true))) return;
        }
      }
      if (done) {
        if (!stream) consume(buffer, meter, false);
        return;
      }
    }
  } finally { await reader.cancel(); }
}

export async function apiProbe({ provider, model, modelApi, signal, meter }: Probe) {
  const claude = provider.type === "claude-code";
  if (!provider.apiKey) throw new ProbeError("auth_failed");
  const root = (provider.baseUrl || (claude ? "https://api.anthropic.com" : "")).replace(/\/+$/, "");
  const base = /\/v\d+$/i.test(root) ? root : root + "/v1";
  const protocols: Protocol[] = claude ? ["messages"] : modelApi?.includes("responses")
    ? ["responses", "chat/completions"] : ["chat/completions", "responses"];
  const headers = { "Content-Type": "application/json", Authorization: "Bearer " + provider.apiKey,
    ...(claude ? { "x-api-key": provider.apiKey, "anthropic-version": "2023-06-01" } : {}) };
  for (const protocol of protocols) {
    const user = { role: "user", content: USER };
    const core = { model, stream: true, ...(protocol === "responses"
      ? { instructions: SYSTEM, input: USER, max_output_tokens: 96 }
      : { max_tokens: 96, ...(claude ? { system: SYSTEM, messages: [user] }
        : { messages: [{ role: "system", content: SYSTEM }, user] }) }) };
    const options = protocol === "responses" ? { reasoning: { effort: "low" } }
      : claude ? {} : { stream_options: { include_usage: true } };
    for (const body of [{ ...core, temperature: 0.2, ...options }, core]) {
      signal.throwIfAborted();
      const response = await fetch(base + "/" + protocol, {
        method: "POST", signal, redirect: "error", headers, body: JSON.stringify(body),
      });
      if (response.ok) return readResponse(response, meter);
      await response.body?.cancel();
      const status = response.status;
      if (status === 404 || status === 405) break;
      if ((status === 400 || status === 422) && body !== core) continue;
      throw new ProbeError(status === 401 || status === 403 ? "auth_failed"
        : status === 429 ? "rate_limited" : "upstream_error");
    }
  }
  throw new ProbeError("model_unavailable");
}
