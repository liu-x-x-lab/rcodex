import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeJsonFileAtomic } from "./atomic-json-file.js";
import { MAX_PROVIDER_CONFIGS, type StoredProviderConfig } from "./provider-config.js";

type State = "supported" | "unsupported" | "unknown";
type Entry = { state: State; expires: number };
const DAY = 86400000;

export async function limitedText(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Buffer[] = [];
  try {
    while (limit > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value.subarray(0, limit)));
      limit -= value.length;
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    await reader.cancel();
  }
}

async function probe(baseUrl: string, model: string, key: string, request: typeof fetch): Promise<State> {
  try {
    const url = new URL(baseUrl);
    url.pathname = url.pathname.replace(/\/+$/, "") + "/responses";
    const tool = { type: "web_search" };
    const response = await request(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ model, input: "Search for example.com", store: false,
        tools: [tool], tool_choice: tool, max_output_tokens: 16 }),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      return [400, 404, 422, 501].includes(response.status) ? "unsupported" : "unknown";
    }
    const raw = await limitedText(response, 128 * 1024);
    if (!raw.trim().startsWith("{")) return "unsupported";
    const body = JSON.parse(raw);
    return Array.isArray(body?.output) && body.output.some((item: { type?: string; status?: string }) =>
      item?.type === "web_search_call" && item.status !== "failed") ? "supported" : "unsupported";
  } catch {
    // 网络异常和非 JSON 响应均短暂退避，禁止输出含凭据的请求对象。
    return "unknown";
  }
}

export class WebSearchCapabilities {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly sessions = new Map<string, string>();
  private readonly file: string;

  constructor(dir: string, private readonly request: typeof fetch = fetch, private readonly now = Date.now) {
    this.file = join(dir, "provider-capability-cache.json");
    try {
      if (statSync(this.file).size > 128 * 1024) throw new Error("oversize");
      const rows = JSON.parse(readFileSync(this.file, "utf8"));
      for (const [key, row] of Object.entries<Entry>(rows).slice(-MAX_PROVIDER_CONFIGS)) {
        if (["supported", "unsupported", "unknown"].includes(row?.state)
          && Number.isFinite(row.expires) && row.expires > now() && row.expires <= now() + DAY * 7) {
          this.entries.set(key, row);
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("[web] 能力缓存读取失败，将重新探测");
    }
  }

  private save(key: string, state: State, ttl: number) {
    this.entries.delete(key);
    this.entries.set(key, { state, expires: this.now() + ttl });
    if (this.entries.size > MAX_PROVIDER_CONFIGS) this.entries.delete(this.entries.keys().next().value!);
    try {
      writeJsonFileAtomic(this.file, Object.fromEntries(this.entries));
    } catch {
      console.warn("[web] 能力缓存落盘失败，继续使用内存结果");
    }
  }

  route(provider?: StoredProviderConfig, sessionId?: string): boolean {
    if (sessionId) this.sessions.delete(sessionId);
    if (provider?.type !== "openai-compatible" || !provider.enabled || !provider.apiKey
      || !provider.baseUrl || !provider.defaultModel) return false;
    const { id, baseUrl, defaultModel, apiKey } = provider;
    const key = id + ":" + createHash("sha256").update(baseUrl + defaultModel).digest("hex");
    const hit = this.entries.get(key);
    if (hit && hit.expires > this.now()) {
      // 绑定实际启用原生搜索的配置，避免旧会话错误熔断新端点。
      if (sessionId && hit.state === "supported") {
        this.sessions.set(sessionId, key);
        if (this.sessions.size > 4096) this.sessions.delete(this.sessions.keys().next().value!);
      }
      return hit.state === "supported";
    }
    if (!this.pending.has(key) && this.pending.size < MAX_PROVIDER_CONFIGS) {
      const flight = Promise.resolve().then(() => probe(baseUrl, defaultModel, apiKey, this.request))
        .then(state => {
          if (this.entries.get(key) === hit) this.save(key, state, state === "unknown" ? 600000 : DAY * 7);
        }).finally(() => this.pending.delete(key));
      this.pending.set(key, flight);
    }
    return false;
  }

  failure(sessionId: string, message: string, info?: unknown) {
    const key = this.sessions.get(sessionId);
    if (!key || this.entries.get(key)?.state !== "supported") return;
    const text = message + " " + JSON.stringify(info);
    if (!/\bweb_search\b|unsupported tool\s*[:：]?\s*["']?web_search/i.test(text) || /\b(?:401|403|429|5\d\d)\b/.test(text)) return;
    if (/\b4\d\d\b|unsupported tool|not supported|does not support/i.test(text)) {
      this.save(key, "unsupported", DAY);
    }
  }
}

let current: { dir: string; cache: WebSearchCapabilities } | undefined;
export function webCapabilities(dir: string) {
  if (current?.dir !== dir) current = { dir, cache: new WebSearchCapabilities(dir) };
  return current.cache;
}
