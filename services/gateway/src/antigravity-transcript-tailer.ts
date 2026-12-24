import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { requestTimestamp } from "./llm-request-telemetry-store.js";

export const validConversationId = (id: unknown): id is string =>
  typeof id === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(id);
const MAX_BYTES = 2 * 1024 * 1024;
type Cursor = { offset: number; lastStepIndex: number; ino: number; dev: number };

export function parseStep(line: string) {
  try {
    // 不展开原始对象，游标和返回值都不携带正文或思考内容。
    const { type, step_index: index, created_at, model, input_tokens: raw = 0,
      cache_read_tokens: cached = 0, output_tokens: output = 0 } = JSON.parse(line);
    if (type !== "PLANNER_RESPONSE" || !Number.isSafeInteger(index) || index < 0
      || typeof model !== "string" || !/^[\w.:-]{1,128}$/.test(model)
      || ![raw,cached,output].every(n => Number.isSafeInteger(n) && n >= 0)) return;
    const timestamp = requestTimestamp(created_at);
    const totalTokens = raw + cached + output;
    if (!timestamp || !Number.isSafeInteger(totalTokens) || !totalTokens) return;
    return { index: Number(index), timestamp, model, inputTokens: Number(raw + cached),
      cachedInputTokens: Number(cached), outputTokens: Number(output), totalTokens: Number(totalTokens) };
  } catch { return; }
}
export type PlannerStep = NonNullable<ReturnType<typeof parseStep>>;

export class AntigravityTranscriptTailer {
  private cursors = new Map<string, Cursor>();

  async read(home: string, id: string, since = -Infinity, until = Infinity): Promise<PlannerStep[]> {
    if (!home || !validConversationId(id)) return [];
    try {
      const file = resolve(home, "brain", id, ".system_generated", "logs", "transcript.jsonl");
      const stat = await lstat(file);
      // realpath 同时拒绝上级目录链接；打开后再核对文件身份。
      if (!stat.isFile() || await realpath(file) !== file) return [];
      const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const { size, ino, dev } = await handle.stat();
        if (ino !== stat.ino || dev !== stat.dev || await realpath(file) !== file) return [];
        const old = this.cursors.get(file);
        const cursor = old && old.ino === ino && old.dev === dev && old.offset <= size
          ? { ...old } : { offset: 0, lastStepIndex: -1, ino, dev };
        const start = Math.max(cursor.offset, size - MAX_BYTES);
        const buf = Buffer.alloc(size - start);
        const { bytesRead } = await handle.read(buf, 0, buf.length, start);
        // 按字节推进，只消费完整行。截断到末尾窗口时第一行可能不完整。
        let pos = start > cursor.offset ? buf.indexOf(10) + 1 : 0;
        if (start > cursor.offset && !pos) return [];
        const steps: PlannerStep[] = [];
        while (pos < bytesRead) {
          const end = buf.indexOf(10, pos);
          if (end < 0) break;
          const step = parseStep(buf.toString("utf8", pos, end));
          // 下一轮可能已经开始，保留它的第一行供下次消费。
          if (step && Date.parse(step.timestamp) > until) break;
          pos = end + 1;
          if (!step || step.index <= cursor.lastStepIndex) continue;
          cursor.lastStepIndex = step.index;
          if (Date.parse(step.timestamp) >= since) steps.push(step);
        }
        cursor.offset = start + pos;
        this.cursors.delete(file);
        this.cursors.set(file, cursor);
        if (this.cursors.size > 500) this.cursors.delete(this.cursors.keys().next().value!);
        return steps;
      } finally { await handle.close(); }
    } catch { return []; }
  }
}
