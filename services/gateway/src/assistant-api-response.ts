const MAX_TEXT = 1024 * 1024;
const MAX_RETAINED = 2 * 1024 * 1024;

/** 缺失计量保留 null；缓存 Token 是输入的子集，不重复计入总量。 */
export function assistantResponseUsage(response: Record<string, any>) {
  const finite = (value: unknown): number | null => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
  return { inputTokens: finite(response.usage?.input_tokens), outputTokens: finite(response.usage?.output_tokens),
    ...(response.usage?.output_tokens_details?.reasoning_tokens != null
      ? { reasoningTokens: finite(response.usage.output_tokens_details.reasoning_tokens) } : {}),
    cachedInputTokens: finite(response.usage?.input_tokens_details?.cached_tokens) };
}

/** 只合并已经完成的项目；断流时绝不把半截工具参数交给执行器。 */
export class AssistantResponseAccumulator {
  private readonly items = new Map<number, Record<string, any>>();
  private readonly finalText = new Map<string, string>();
  private readonly emitted = new Map<string, string>();
  private textChars = 0;
  private retainedChars = 0;
  private deltas = 0;

  constructor(private readonly onText: (text: string) => void) {}

  private key(event: Record<string, any>): string {
    return `${event.output_index ?? 0}:${event.content_index ?? 0}`;
  }

  private send(key: string, delta: string): void {
    if (!delta) return;
    this.textChars += delta.length;
    if (this.textChars > MAX_TEXT || (!this.emitted.has(key) && this.emitted.size >= 256)) throw new Error("本轮回复过长，请缩小问题范围后重试");
    this.emitted.set(key, (this.emitted.get(key) ?? "") + delta);
    this.onText(delta);
  }

  accept(event: Record<string, any>): void {
    if (["response.output_text.delta", "response.refusal.delta"].includes(event.type)) {
      this.deltas++;
      this.send(this.key(event), String(event.delta ?? ""));
    } else if (["response.output_text.done", "response.refusal.done"].includes(event.type)) {
      const key = this.key(event), value = String(event.text ?? event.refusal ?? "");
      this.retainedChars += value.length - (this.finalText.get(key)?.length ?? 0);
      this.finalText.set(key, value);
    } else if (event.type === "response.output_item.done" && event.item && Number.isSafeInteger(event.output_index)) {
      this.retainedChars -= this.items.has(event.output_index) ? JSON.stringify(this.items.get(event.output_index)).length : 0;
      this.retainedChars += JSON.stringify(event.item).length;
      this.items.set(event.output_index, event.item);
    }
    if (this.items.size > 128 || this.finalText.size > 256 || this.retainedChars > MAX_RETAINED) {
      throw new Error("模型响应累计内容过大");
    }
  }

  complete(response: Record<string, any>) {
    const indexed = new Map(this.items);
    if (Array.isArray(response.output)) response.output.forEach((item, index) => {
      if (!item || typeof item !== "object") throw new Error("模型响应项目格式不完整");
      const previous = indexed.get(index);
      if (previous?.id && item.id && previous.id !== item.id) throw new Error("模型响应项目片段不一致");
      indexed.set(index, item);
    });
    const ordered = [...indexed.entries()].sort(([a], [b]) => a - b);
    const output = ordered.map(([, item]) => item);
    if (output.length > 128 || JSON.stringify(output).length > MAX_RETAINED) throw new Error("模型响应累计内容过大");
    ordered.forEach(([index, item]) => {
      if (item.type !== "message" || !Array.isArray(item.content)) return;
      item.content.forEach((part: Record<string, any>, partIndex: number) => {
        if (part.type === "output_text" || part.type === "refusal") {
          this.finalText.set(`${index}:${partIndex}`, String(part.text ?? part.refusal ?? ""));
        }
      });
    });
    if (this.finalText.size > 256) throw new Error("模型响应累计内容过大");
    // 按项目/内容顺序补齐终态正文。已有增量必须是终态的前缀，避免重复输出。
    for (const [key, full] of [...this.finalText].sort(([a], [b]) => {
      const [ai, ac] = a.split(":").map(Number), [bi, bc] = b.split(":").map(Number);
      return ai! - bi! || ac! - bc!;
    })) {
      const sent = this.emitted.get(key) ?? "";
      if (!full.startsWith(sent)) throw new Error("模型响应正文片段不一致，请重试");
      this.send(key, full.slice(sent.length));
    }
    const seen = new Map<string, { id: string; name: string; arguments: string }>();
    output.filter((item) => item.type === "function_call").forEach((item) => {
      if (typeof item.call_id !== "string" || !item.call_id || typeof item.name !== "string"
          || !item.name || typeof item.arguments !== "string" || (item.status && item.status !== "completed")) throw new Error("模型工具调用不完整，请重试");
      const prior = seen.get(item.call_id);
      if (prior && (prior.name !== item.name || prior.arguments !== item.arguments)) throw new Error("模型工具调用片段不一致");
      seen.set(item.call_id, { id: item.call_id, name: item.name, arguments: item.arguments });
    });
    const uniqueOutput = output.filter((item, index) => item.type !== "function_call"
      || output.findIndex((other) => other.type === "function_call" && other.call_id === item.call_id) === index);
    return { output: uniqueOutput, calls: [...seen.values()], usage: assistantResponseUsage(response), diagnostics: { deltaEvents: this.deltas, textChars: this.textChars,
      outputTypes: [...new Set(output.map((item) => String(item.type).slice(0, 80)))].slice(0, 16) } };
  }
}
