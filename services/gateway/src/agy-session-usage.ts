import { stat } from "node:fs/promises";
import path from "node:path";
import type { SessionOutputPayload } from "./protocol.js";
import type { SessionTimelineEntry } from "./session-history.js";

export interface AgyImageUsage { images: number; turns: number; bytes?: number }
export interface AgySessionUsage {
  agyImageUsage?: AgyImageUsage;
  lastContextUsedTokens?: number;
  cumulativePlannerSteps?: number;
  lastTaskRootSeq?: number;
}
export interface AgyTurnUsage {
  images: number;
  bytes: number;
  plannerSteps: number;
  contextUsedTokens?: number;
}

function limit(raw: string | undefined, fallback: number, max = 1000, min = 1) {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? Math.max(min, Math.min(value, max)) : fallback;
}

export function shouldRotateAgy(provider: string, usage?: AgyImageUsage, env = process.env): boolean {
  return provider === "antigravity" && !!usage && (
    usage.images >= limit(env.RCODEX_AGY_IMAGE_SESSION_MAX_IMAGES, 4)
    || (usage.bytes ?? 0) >= limit(env.RCODEX_AGY_IMAGE_SESSION_MAX_BYTES, 1_572_864, 50 * 1024 ** 2, 256 * 1024)
    || usage.turns >= limit(env.RCODEX_AGY_IMAGE_SESSION_MAX_TURNS, 2)
  );
}

// 仅在下一次触发时判断。任务根缺失不能视为同一任务。
export function agyRotationDetail(
  usage: AgySessionUsage & { turnCount: number },
  currentRootSeq: number | undefined,
  maxTurns: number,
  env = process.env,
): string | undefined {
  if (shouldRotateAgy("antigravity", usage.agyImageUsage, env)) {
    return "图片上下文已达上限，开启轻量新会话";
  }
  const sameTask = currentRootSeq !== undefined && currentRootSeq === usage.lastTaskRootSeq;
  const tokens = usage.lastContextUsedTokens ?? 0;
  const hard = limit(env.RCODEX_AGY_HARD_CONTEXT_TOKENS, 300_000, 1_000_000);
  const soft = limit(env.RCODEX_AGY_MAX_CONTEXT_TOKENS, 180_000, hard);
  const steps = limit(env.RCODEX_AGY_MAX_PLANNER_STEPS, 45);
  if (tokens >= hard || (!sameTask && tokens >= soft)) {
    return `上下文已达 ${tokens} tokens（阈值 ${tokens >= hard ? hard : soft}），开启轻量新会话`;
  }
  if (!sameTask && (usage.cumulativePlannerSteps ?? 0) >= steps) {
    return `累计推理已达 ${usage.cumulativePlannerSteps} 步（阈值 ${steps}），开启轻量新会话`;
  }
  const turns = sameTask ? maxTurns + 2 : maxTurns;
  return usage.turnCount >= turns ? `已达连续 ${turns} 轮上限，开启轻量新会话` : undefined;
}

export function advanceAgySessionUsage(
  previous: AgySessionUsage | undefined, turn: AgyTurnUsage, rootSeq?: number,
): AgySessionUsage {
  const prior = previous?.agyImageUsage;
  const images = (prior?.images ?? 0) + turn.images;
  const bytes = (prior?.bytes ?? 0) + turn.bytes;
  return {
    // 首次读图后即使下一轮纯文本，历史图片仍可能重传。
    ...(images ? { agyImageUsage: { images, turns: (prior?.turns ?? 0) + 1, ...(bytes ? { bytes } : {}) } } : {}),
    lastContextUsedTokens: turn.contextUsedTokens ?? previous?.lastContextUsedTokens,
    cumulativePlannerSteps: (previous?.cumulativePlannerSteps ?? 0) + turn.plannerSteps,
    lastTaskRootSeq: rootSeq,
  };
}

function record(value: unknown) {
  return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
}

// 仅保留有界的调用标识、文件路径与水位。实时事件与回合末尾的 500 条滑窗按调用 ID 合并。
export class AgyTurnMeter {
  private readonly reads = new Set<string>();
  private readonly files = new Set<string>();
  private readonly tools = new Set<string>();
  contextUsedTokens?: number;

  private read(id: string, value: unknown) {
    if (typeof value !== "string") return;
    for (const line of value.split("\n")) {
      const file = line.trim().replace(/:\d+$/, "");
      if (!/\.(png|webp|jpe?g|gif|heic|heif|bmp|pdf)$/i.test(file)) continue;
      if (this.reads.size < 1000) this.reads.add(id);
      if (this.files.size < 32 && path.isAbsolute(file) && !/^[\\/]{2}/.test(file)) {
        this.files.add(path.normalize(file));
      }
    }
  }

  observeOutput({ eventType, jsonPayload }: SessionOutputPayload) {
    if (eventType === "thread/contextUsage/updated") {
      const used = record(jsonPayload?.contextUsage)?.usedTokens;
      if (typeof used === "number" && Number.isSafeInteger(used) && used >= 0) this.contextUsedTokens = used;
      return;
    }
    if (eventType === "thread/tokenUsage/updated") {
      // ACP 仅 last 是 slot.contextUsedTokens 快照，turnUsage 为多步合计。
      const usage = record(jsonPayload?.tokenUsage);
      const last = record(usage?.last);
      const tokens = last?.inputTokens;
      if (usage?.turnUsage && typeof tokens === "number" && Number.isSafeInteger(tokens) && tokens > 0
          && last?.outputTokens === 0 && last.cachedInputTokens === 0) this.contextUsedTokens = tokens;
      return;
    }
    if (eventType !== "item/completed") return;
    const item = record(jsonPayload?.item);
    if (!item || typeof item.id !== "string" || !item.id) return;
    if (["dynamicToolCall", "commandExecution", "collabAgentToolCall"].includes(String(item.type))
        && this.tools.size < 1000) this.tools.add(item.id);
    if (item.type !== "dynamicToolCall" || (item.status != null && item.status !== "completed")) return;
    const title = typeof item.title === "string" ? item.title : "";
    if (item.kind !== "read" && item.toolType !== "read" && !/\bread_file\b/i.test(title)) return;
    for (const detail of Array.isArray(item.details) ? item.details : []) {
      if (detail?.key === "path" || detail?.key === "locations") this.read(item.id, detail.body);
    }
    const raw = record(item.rawInput);
    this.read(item.id, raw?.path ?? raw?.Path ?? raw?.file_path);
    this.read(item.id, title.replace(/^(?:File|read_file)\s*:?\s+/i, ""));
  }

  get toolCallCount() { return this.tools.size; }

  countImages(events: readonly SessionTimelineEntry[], task: string, reply: string) {
    const generated = new Set<string>();
    let attachments = 0;
    for (const { message } of events) {
      if (message.type === "session-output") this.observeOutput(message.payload);
      if (message.type === "session-generated-image") generated.add(message.payload.relativePath);
      if (message.type === "session-user-input")
        attachments += message.payload.attachments?.filter(a => a.kind === "image").length ?? 0;
      if (message.type === "session-timeline") {
        for (const item of message.payload.items) {
          if (item.kind !== "tool-call" || item.status !== "completed") continue;
          if (this.reads.size < 1000 && /^(view_image|read_image|open_image)$/i.test(item.name)) {
            this.reads.add(item.callId);
          }
          if (item.detail?.type === "read") this.read(item.callId, item.detail.path);
        }
      }
    }
    const attached = task.match(/（image\/[^，\n]+，/g)?.length ?? 0;
    for (const text of [task, reply]) {
      for (const match of text.matchAll(/\.rcodex\/generated-images\/[^\s"'`<>)]*/g)) {
        generated.add(match[0]);
        if (generated.size >= 1000) return 1000;
      }
    }
    return Math.min(1000, Math.max(attachments, attached) + generated.size + this.reads.size);
  }

  async estimateBytes() {
    const sizes = await Promise.all([...this.files].map(async file => {
      try {
        const info = await stat(file);
        return info.isFile() ? info.size : 0;
      } catch { return 0; }
    }));
    return sizes.reduce((sum, n) => sum + n, 0);
  }
}

export function countAgyImages(events: readonly SessionTimelineEntry[], task: string, reply: string) {
  return new AgyTurnMeter().countImages(events, task, reply);
}

export async function collectAgyTurnImageUsage(
  events: readonly SessionTimelineEntry[], task: string, reply: string, meter = new AgyTurnMeter(),
) {
  const images = meter.countImages(events, task, reply);
  return { images, bytes: await meter.estimateBytes() };
}
