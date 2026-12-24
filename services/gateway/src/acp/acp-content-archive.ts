import type { AgentContentStore } from "../agent-content-store.js";
import type { TimelineContentReference, TimelineItem } from "../agent-runtime-event.js";
import type { AcpOutputEvent } from "./acp-profile.js";

/** 一轮内复用未变化的长字段引用，避免纯状态更新重复写入全文。 */
export class AcpContentArchive {
  private readonly sessions = new Map<string, Map<string, { text: string; ref: TimelineContentReference }>>();

  constructor(private readonly store?: AgentContentStore) {}

  clear(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  project(
    sessionId: string,
    turnId: string,
    output: AcpOutputEvent,
  ): Omit<AcpOutputEvent, "fullText" | "fullFields"> {
    const { fullText, fullFields, ...preview } = output;
    const data = { ...preview.jsonPayload };
    const item = data.item as Record<string, unknown> | undefined;
    const id = typeof item?.id === "string"
      ? item.id
      : typeof data.itemId === "string"
        ? data.itemId
        : undefined;
    if (!id) return preview;

    if (fullText) {
      const ref = this.capture(sessionId, turnId, id, "text", fullText);
      if (ref) {
        if (item) data.item = { ...item, textContent: ref };
        else data.textContent = ref;
      }
    }

    if (item && fullFields) {
      const next = { ...item };
      if (Array.isArray(item.details)) {
        next.details = item.details.map((detail) => {
          const text = fullFields[detail.key];
          if (typeof text !== "string") return detail;
          const ref = this.capture(sessionId, turnId, id, detail.key, text);
          return { ...detail, ...(ref ? { content: ref } : {}) };
        });
      }
      if (typeof fullFields.summary === "string") {
        const ref = this.capture(sessionId, turnId, id, "summary", fullFields.summary);
        if (ref) next.summaryContent = ref;
      }
      if (Array.isArray(next.changes) && Array.isArray(next.details)) {
        const refs = new Map(next.details.map((detail) => [detail.key, detail.content?.contentRef]));
        next.changes = next.changes.map((change) => ({
          ...change,
          ...(refs.get(change.detailKey) ? { diffContentRef: refs.get(change.detailKey) } : {}),
        }));
      }
      data.item = next;
    }

    return { ...preview, jsonPayload: data };
  }

  private capture(
    sessionId: string,
    turnId: string,
    itemId: string,
    field: string,
    text: string,
  ): TimelineContentReference | undefined {
    if (!this.store) return undefined;
    const key = JSON.stringify([turnId, itemId, field]);
    const cached = this.sessions.get(sessionId)?.get(key);
    if (cached?.text === text) return cached.ref;

    const at = new Date().toISOString();
    const item: TimelineItem = {
      itemId: key,
      sessionId,
      turnId,
      kind: "assistant-message",
      status: "completed",
      text,
      createdAt: at,
      updatedAt: at,
      firstSequence: 0,
      lastSequence: 0,
    };
    try {
      const saved = this.store.capture(
        {
          type: "timeline",
          eventId: key,
          sessionId,
          turnId,
          occurredAt: at,
          mutation: { operation: "create", itemId: key, item },
        },
        item,
        ["text"],
      );
      const ref = saved.contentRefs?.text;
      if (ref) {
        const cache = this.sessions.get(sessionId) ?? new Map();
        cache.set(key, { text, ref });
        this.sessions.set(sessionId, cache);
      }
      return ref;
    } catch {
      // 客户端根据 truncated 且无引用显示全文未保留，不能让存储故障伪装成完整输出。
      return undefined;
    }
  }
}
