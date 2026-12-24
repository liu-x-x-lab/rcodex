import type { SessionUpdate, ToolCallUpdate } from "@agentclientprotocol/sdk";
import { truncateUtf8Text } from "../agent-runtime-sanitize.js";
import {
  createAcpError,
  type AcpAgentProfile,
  type AcpOutputEvent,
  type AcpTurnToolInterceptor,
} from "./acp-profile.js";
import { AcpProgressProjector } from "./acp-progress-projector.js";
import { projectAcpTool, updateAcpTool, type AcpToolState } from "./acp-tool-projector.js";

export const MAX_ACP_TURN_BYTES = 32 * 1024 * 1024;
export const MAX_ACP_TURN_UPDATES = 8192;

/**
 * 通用 ACP 单轮输出投影状态机。
 * 统一负责单轮流量上限（8192 条 / 32 MB）、UTF-8 安全流式分块、思考/正文/工具落盘与扩展元工具拦截。
 */
export class AcpOutputProjector {
  private count = 0;
  private bytes = 0;
  private messageIndex = 0;
  private text: string[] = [];
  private reasoning: string[] = [];
  private reasoningIndex = 0;
  private readonly tools = new Map<string, AcpToolState>();
  private readonly toolInterceptor?: AcpTurnToolInterceptor;
  private readonly progress: AcpProgressProjector;

  constructor(
    private readonly profile: AcpAgentProfile,
    private readonly turnId: string,
    private readonly send: (event: AcpOutputEvent) => void,
  ) {
    this.toolInterceptor = profile.hooks?.createToolInterceptor?.();
    this.progress = new AcpProgressProjector(profile, turnId, send);
  }

  update(update: SessionUpdate): void {
    // 按本次输入计费，状态更新不重复计算已经保存的全文；单轮累计放宽至 32 MB，避免多文件大 Diff 误杀正常编码轮次。
    if (
      ++this.count > MAX_ACP_TURN_UPDATES
      || (this.bytes += Buffer.byteLength(JSON.stringify(update))) > MAX_ACP_TURN_BYTES
    ) {
      throw createAcpError(this.profile, "limit");
    }

    if (update.sessionUpdate === "agent_thought_chunk" && update.content.type === "text") {
      this.flushText();
      this.reasoning.push(update.content.text);
      this.stream("item/reasoning/textDelta", `${this.turnId}:reasoning:${this.reasoningIndex}`, update.content.text);
      return;
    }
    if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
      this.flushReasoning("completed");
      if (!update.content.text) return;
      this.text.push(update.content.text);
      this.stream("item/agentMessage/delta", this.messageId, update.content.text);
      return;
    }
    if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
      this.flushText();
      this.flushReasoning("completed");
      this.updateTool(update);
      return;
    }
    this.progress.update(update);
  }

  permissionTool(update: ToolCallUpdate): { title: string; kind: string; command?: string } {
    if ((this.bytes += Buffer.byteLength(JSON.stringify(update))) > MAX_ACP_TURN_BYTES) {
      throw createAcpError(this.profile, "limit");
    }
    const state = updateAcpTool(this.profile, update, this.tools.get(update.toolCallId));
    if (update.toolCallId && update.toolCallId.length <= 512) {
      this.tools.set(update.toolCallId, state);
    }
    return { title: state.title, kind: state.kind, command: state.command };
  }

  finish(status: "completed" | "failed" | "cancelled"): void {
    this.flushText();
    this.flushReasoning(status);
    for (const [id, state] of this.tools) {
      if (state.status === "completed" || state.status === "failed") continue;
      this.sendTool(id, { ...state, status: status === "completed" ? "failed" : status }, "item/completed");
    }
    this.tools.clear();
    this.toolInterceptor?.reset();
    this.progress.finish();
  }

  private get messageId(): string {
    return `${this.turnId}:message:${this.messageIndex}`;
  }

  private stream(eventType: string, itemId: string, text: string): void {
    // 只分块当前增量，不反复拼接累计正文；终态预览上限不限制实时输出。
    const bytes = Buffer.from(text);
    for (let offset = 0; offset < bytes.length; ) {
      let end = Math.min(offset + 12_000, bytes.length);
      while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end--;
      this.emit(eventType, { itemId }, bytes.subarray(offset, end).toString());
      offset = end;
    }
  }

  private flushText(): void {
    if (!this.text.length) return;
    const full = this.text.join("");
    const preview = truncateUtf8Text(full, 12_000);
    this.emit(
      "item/completed",
      {
        item: {
          id: this.messageId,
          type: "agentMessage",
          text: preview.text,
          ...(preview.truncated ? { textTruncated: true } : {}),
        },
      },
      "",
      preview.truncated ? full : undefined,
    );
    this.messageIndex++;
    this.text = [];
  }

  private flushReasoning(status: string): void {
    if (!this.reasoning.length) return;
    const full = this.reasoning.join("");
    const preview = truncateUtf8Text(full, 12_000);
    this.emit(
      "item/reasoning/completed",
      {
        itemId: `${this.turnId}:reasoning:${this.reasoningIndex++}`,
        text: preview.text,
        status,
        textTruncated: preview.truncated,
      },
      "",
      preview.truncated ? full : undefined,
    );
    this.reasoning = [];
  }

  private updateTool(update: ToolCallUpdate): void {
    if (!update.toolCallId || update.toolCallId.length > 512) return;
    if (
      this.toolInterceptor?.intercept(update, (eventType, fields, chunk, fullText) =>
        this.emit(eventType, fields, chunk, fullText),
      )
    ) {
      return;
    }
    const previous = this.tools.get(update.toolCallId);
    const state = updateAcpTool(this.profile, update, previous);
    this.tools.set(update.toolCallId, state);
    this.sendTool(
      update.toolCallId,
      state,
      state.status === "completed" || state.status === "failed"
        ? "item/completed"
        : previous
          ? "item/updated"
          : "item/started",
    );
  }

  private sendTool(id: string, state: AcpToolState, eventType: string): void {
    const { item, fullFields } = projectAcpTool(`${this.turnId}:tool:${id}`, state);
    this.send({
      eventType,
      chunk: "",
      jsonPayload: {
        sourceProtocol: "acp",
        sourceProvider: this.profile.provider,
        turnId: this.turnId,
        item,
      },
      fullFields,
    });
  }

  private emit(
    eventType: string,
    fields: Record<string, unknown>,
    chunk = "",
    fullText?: string,
  ): void {
    this.send({
      eventType,
      chunk,
      jsonPayload: {
        sourceProtocol: "acp",
        sourceProvider: this.profile.provider,
        turnId: this.turnId,
        ...fields,
      },
      ...(fullText === undefined ? {} : { fullText }),
    });
  }
}
