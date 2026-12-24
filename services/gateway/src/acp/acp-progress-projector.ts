import type { ContentBlock, SessionUpdate } from "@agentclientprotocol/sdk";
import { truncateUtf8Text } from "../agent-runtime-sanitize.js";
import { createAcpError, type AcpAgentProfile, type AcpOutputEvent } from "./acp-profile.js";

interface CompactionState {
  id: string;
  status: string;
  chunks: string[];
  preview: string;
  truncated: boolean;
  error?: string;
}

/**
 * 通用 ACP 过程事件投影器：负责 plan、usage_update、notice 与 contextCompaction。
 * 复用客户端已有契约，并在载荷中统一附带 sourceProtocol: "acp" 与 sourceProvider。
 */
export class AcpProgressProjector {
  private readonly compactions = new Map<string, CompactionState>();

  constructor(
    private readonly profile: AcpAgentProfile,
    private readonly turnId: string,
    private readonly send: (event: AcpOutputEvent) => void,
  ) {}

  update(update: SessionUpdate): void {
    if (this.profile.hooks?.handleExtraSessionUpdate?.(update, (eventType, fields) => this.emit(eventType, fields))) {
      return;
    }

    switch (update.sessionUpdate) {
      case "plan":
        if (update.entries.length > 256 || update.entries.some((entry) => Buffer.byteLength(entry.content) > 12_000)) {
          throw createAcpError(this.profile, "limit");
        }
        this.emit("turn/plan/updated", {
          plan: update.entries.map((entry) => ({
            step: entry.content,
            status: entry.status === "in_progress" ? "inProgress" : entry.status,
          })),
        });
        break;
      case "usage_update":
        this.emit("thread/contextUsage/updated", {
          contextUsage: { usedTokens: update.used, modelContextWindow: update.size },
        });
        break;
      case "notice":
        this.emit(
          update.severity === "error"
            ? "error"
            : update.severity === "warning"
              ? "warning"
              : this.profile.noticeEventType,
          {
            message: truncateUtf8Text([update.title, update.description].filter(Boolean).join("\n"), 12_000).text,
          },
        );
        break;
      case "compaction_update":
      case "compaction_summary_chunk": {
        if (update.compactionId.length > 512) throw createAcpError(this.profile, "limit");
        const id = `${this.turnId}:compaction:${update.compactionId}`;
        const previous = this.compactions.get(id);
        if (!previous && this.compactions.size >= 256) throw createAcpError(this.profile, "limit");
        const item: CompactionState = previous ?? {
          id,
          status: "running",
          chunks: [],
          preview: "",
          truncated: false,
        };
        if (update.sessionUpdate === "compaction_update") {
          // 未知状态不冒充成功；已有终态不能被迟到的进行中更新覆盖。
          const status = ["completed", "failed", "cancelled"].includes(update.status) ? update.status : "running";
          if (item.status === "running" || status !== "running") item.status = status;
          if (update.summary !== undefined) {
            item.chunks = [];
            item.preview = "";
            item.truncated = false;
            this.append(item, (update.summary ?? []).map(blockText).join("\n"));
          }
          if (update.error !== undefined) {
            item.error = update.error == null ? undefined : truncateUtf8Text(update.error, 4000).text;
          }
        } else {
          this.append(item, blockText(update.content));
        }
        this.compactions.set(id, item);
        this.emitCompaction(item);
        break;
      }
    }
  }

  finish(): void {
    for (const item of this.compactions.values()) {
      if (item.status === "running") {
        this.emitCompaction({ ...item, status: "cancelled" });
      }
    }
    this.compactions.clear();
  }

  private append(item: CompactionState, text: string): void {
    if (!text) return;
    item.chunks.push(text);
    if (item.truncated) return;
    const preview = truncateUtf8Text(item.preview + text, 4000);
    item.preview = preview.text;
    item.truncated = preview.truncated;
  }

  private emitCompaction(item: CompactionState): void {
    const ended = item.status !== "running";
    // 流式阶段只更新有界预览，终态才拼接并归档全文，避免每个 token 重写累计摘要。
    this.send({
      eventType: ended ? "item/completed" : "item/started",
      chunk: "",
      jsonPayload: {
        sourceProtocol: "acp",
        sourceProvider: this.profile.provider,
        turnId: this.turnId,
        item: {
          id: item.id,
          type: "contextCompaction",
          status: item.status,
          summary: item.preview,
          summaryTruncated: ended && item.truncated,
          error: item.error,
        },
      },
      ...(ended && item.truncated ? { fullFields: { summary: item.chunks.join("") } } : {}),
    });
  }

  private emit(eventType: string, fields: Record<string, unknown>): void {
    this.send({
      eventType,
      chunk: "",
      jsonPayload: {
        sourceProtocol: "acp",
        sourceProvider: this.profile.provider,
        turnId: this.turnId,
        ...fields,
      },
    });
  }
}

function blockText(block: ContentBlock): string {
  return block.type === "text" ? block.text : "";
}
