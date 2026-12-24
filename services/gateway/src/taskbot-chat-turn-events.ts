import type { PlanSnapshot, ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import { isTokenUsageTimelineEntry } from "./session/bot-turn-usage.js";
import { extractTurnId, isRecord } from "./session/session-payload-helpers.js";
import { sliceReusedTurnEvents } from "./session/session-turn-events.js";
import { extractLatestPlanFromSessionEvents } from "./session/session-plan-snapshot.js";

export function turnIdOf(message: ServerMessage): string | undefined {
  if (message.type === "session-plan-updated") return message.payload.turnId;
  if (message.type !== "session-output") return undefined;
  const json = message.payload.jsonPayload;
  return (json && extractTurnId(json))
    ?? (isRecord(json?.item) ? extractTurnId(json.item) : undefined)
    ?? (isRecord(message.payload) ? extractTurnId(message.payload) : undefined);
}

function sequenceOf(entry: SessionTimelineEntry): number | undefined {
  const row = entry as SessionTimelineEntry & { sequence?: number; seq?: number };
  return row.sequence ?? row.seq;
}

/** 每次原生会话绑定独享；预绑定阶段收集早到事件，确认轮次后才允许投影。 */
export class TaskBotChatTurnEvents {
  private readonly priorIds = new Set<string>();
  private readonly tail?: SessionTimelineEntry;
  private planUpdate?: { turnId?: string; snapshot?: PlanSnapshot };
  readonly priorUsage: SessionTimelineEntry[];
  readonly reusedSession: boolean;
  private readonly priorCount: number;
  private ready = false;
  private turnId?: string;

  constructor(
    prior: SessionTimelineEntry[] | undefined,
    private readonly startedAtMs: number,
    previousId?: string,
  ) {
    // 仅保留尾锚、轮次 ID 和用量基线，不在整个运行期持有旧正文和工具输出。
    this.reusedSession = prior !== undefined;
    this.priorCount = prior?.length ?? 0;
    this.tail = prior?.at(-1);
    this.priorUsage = prior?.filter(isTokenUsageTimelineEntry) ?? [];
    if (previousId) this.priorIds.add(previousId);
    for (const { message } of prior ?? []) {
      const id = turnIdOf(message);
      if (id) this.priorIds.add(id);
    }
  }

  bind(session: RemoteSession): void {
    this.ready = true;
    this.turnId = session.activeTurnId;
    if (!this.turnId && session.lastCompletedTurnId && !this.priorIds.has(session.lastCompletedTurnId)) {
      this.turnId = session.lastCompletedTurnId;
    }
  }

  get nativeTurnId(): string | undefined {
    return this.turnId;
  }

  get awaitingBinding(): boolean {
    return !this.ready;
  }

  accepts(message: ServerMessage): boolean {
    const id = turnIdOf(message);
    if (id) return this.turnId ? id === this.turnId : !this.priorIds.has(id);
    // 老版本无 turnId，拒绝时间戳明确早于本轮锚点的迟到消息。
    return !this.tail || !(Date.parse(message.timestamp) < Date.parse(this.tail.message.timestamp));
  }

  capturePlan(message: ServerMessage): void {
    if (!this.accepts(message)) return;
    this.planUpdate = {
      turnId: turnIdOf(message),
      snapshot: extractLatestPlanFromSessionEvents([{ message }]),
    };
  }

  plan(fallback?: PlanSnapshot): PlanSnapshot | undefined {
    if (!this.ready) return undefined;
    const update = this.planUpdate;
    if (!update || (update.turnId && this.turnId && update.turnId !== this.turnId)) return fallback;
    // 空计划表示显式清空，不能回退到窗口中的上一份计划。
    return update.snapshot;
  }

  select(events: SessionTimelineEntry[]): SessionTimelineEntry[] {
    if (!this.ready) return [];
    const scoped = this.tail ? sliceReusedTurnEvents({
      events,
      priorTailEntry: this.tail,
      priorEventCount: this.priorCount,
      turnStartedAtMs: this.startedAtMs,
      afterAnchorLoss: window => this.afterAnchorLoss(window),
    }) : events;
    return scoped.filter(({ message }) => this.accepts(message));
  }

  private afterAnchorLoss(events: SessionTimelineEntry[]): SessionTimelineEntry[] {
    // 80 条实时窗与 500 条终态窗可能连用户输入都已挤出，不能按旧窗口长度切片。
    const seq = sequenceOf(this.tail!);
    const tailTime = Date.parse(this.tail!.message.timestamp);
    let started = false;
    return events.filter(entry => {
      const { message } = entry;
      const id = turnIdOf(message);
      const at = Date.parse(message.timestamp);
      if (message.type === "session-user-input"
        || (message.type === "session-output" && message.payload.eventType === "turn/started")) {
        started = this.accepts(message) && !(at < this.startedAtMs);
      }
      if (id && this.turnId) return id === this.turnId;
      const next = sequenceOf(entry);
      if (seq !== undefined && next !== undefined) return next > seq;
      return started || (at >= this.startedAtMs && at > tailTime);
    });
  }
}
