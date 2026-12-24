import type { SessionTimelineEntry } from "../session-history.js";

function buildSessionEventFingerprint(entry: SessionTimelineEntry | undefined): string {
  if (!entry) return "";
  const entryRec = entry as unknown as Record<string, unknown>;
  const seqVal = entryRec.sequence ?? entryRec.seq;
  if (typeof seqVal === "number" && Number.isFinite(seqVal)) {
    return `seq:${seqVal}`;
  }
  const msg = entry.message as unknown as Record<string, unknown> | undefined;
  if (!msg) return "";
  const type = typeof msg.type === "string" ? msg.type : "";
  const ts = typeof msg.timestamp === "string" ? msg.timestamp : "";
  const payload = (
    msg.payload && typeof msg.payload === "object" ? msg.payload : undefined
  ) as Record<string, unknown> | undefined;
  const eventType = typeof payload?.eventType === "string" ? payload.eventType : "";
  const jsonPayload = (
    payload?.jsonPayload && typeof payload.jsonPayload === "object" ? payload.jsonPayload : undefined
  ) as Record<string, unknown> | undefined;
  const item = (
    jsonPayload?.item && typeof jsonPayload.item === "object" ? jsonPayload.item : undefined
  ) as Record<string, unknown> | undefined;
  const itemId = typeof item?.id === "string" ? item.id : "";
  const turnId = typeof jsonPayload?.turnId === "string" ? jsonPayload.turnId : "";
  return `${type}|${ts}|${eventType}|${turnId}|${itemId}`;
}

/**
 * 复用原生会话（continueSession）后精准截取本轮新增事件：
 * 1. 优先按对象引用、sequence 或复合指纹从后往前匹配上一轮尾部锚点（兼容 decorateHistory 浅拷贝返回的新对象）；
 * 2. 若旧锚点已被 500 条滑动窗口挤出，改从后往前定位本轮开始时刻后的最后一条 session-user-input / turn/started 边界，
 *    彻底杜绝历史事件达到上限 500 时 `events.slice(500) === []` 静默吞掉整轮回复的致命缺陷；
 * 3. 仅在窗口未截断（events.length 严格大于 priorEventCount）时才按计数兜底。
 */
export function sliceReusedTurnEvents(input: {
  events: SessionTimelineEntry[];
  priorTailEntry?: SessionTimelineEntry;
  priorEventCount: number;
  turnStartedAtMs: number;
  /** 调用方可在锚点完全滑出时按已确认的轮次、序号等证据取增量。 */
  afterAnchorLoss?: (events: SessionTimelineEntry[]) => SessionTimelineEntry[];
}): SessionTimelineEntry[] {
  const { events, priorTailEntry, priorEventCount, turnStartedAtMs } = input;
  if (events.length === 0) return [];

  if (priorTailEntry) {
    const refIdx = events.lastIndexOf(priorTailEntry);
    if (refIdx >= 0) {
      return events.slice(refIdx + 1);
    }
    const targetFp = buildSessionEventFingerprint(priorTailEntry);
    if (targetFp) {
      for (let i = events.length - 1; i >= 0; i -= 1) {
        if (buildSessionEventFingerprint(events[i]) === targetFp) {
          return events.slice(i + 1);
        }
      }
    }
  }

  if (input.afterAnchorLoss) return input.afterAnchorLoss(events);

  const minBoundaryMs = Number.isFinite(turnStartedAtMs) ? turnStartedAtMs - 2_000 : 0;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const msg = events[i]?.message as unknown as Record<string, unknown> | undefined;
    if (!msg) continue;
    const type = typeof msg.type === "string" ? msg.type : "";
    const payload = (
      msg.payload && typeof msg.payload === "object" ? msg.payload : undefined
    ) as Record<string, unknown> | undefined;
    const eventType = typeof payload?.eventType === "string" ? payload.eventType : "";
    const isTurnBoundary =
      type === "session-user-input"
      || type === "user-input"
      || type === "session-input"
      || (type === "session-output" && eventType === "turn/started");
    if (!isTurnBoundary) continue;
    const tsMs = typeof msg.timestamp === "string" ? Date.parse(msg.timestamp) : Number.NaN;
    if (!Number.isFinite(tsMs) || tsMs >= minBoundaryMs) {
      return events.slice(i + 1);
    }
  }

  if (priorEventCount > 0 && events.length > priorEventCount) {
    return events.slice(priorEventCount);
  }
  return [];
}
