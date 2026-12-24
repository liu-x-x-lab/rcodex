import { assistantFileText } from "./assistant-api-attachment.js";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { ServerMessage, SessionOutputPayload, SessionUserInputPayload } from "./protocol.js";
import type { OpenAiCompatibleProviderConfig } from "./provider-config.js";
import type { AssistantTurnResult, RemoteSession, SessionAttachment } from "./session.js";
import { SessionBusyError } from "./session-turn-lock.js";
import type { SessionStore } from "./session-store.js";
import type { SessionHistoryStore } from "./session-history.js";
import type { AssistantSessionRuntime } from "./assistant-session-runtime.js";
import { runAssistantHarness } from "./assistant-api-harness.js";
import { assistantFailure } from "./assistant-api-errors.js";
import type { AssistantApiTools } from "./assistant-api-tools.js";
import type { GatewayMemoryRuntime } from "./gateway-memory-types.js";
import { memoryTurnContext } from "./gateway-memory-runtime.js";

const MAX_TEXT_CHARS = 120_000;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const now = () => new Date().toISOString();
export const isAssistantApiSession = (session: RemoteSession) => session.runtime === "assistant-api";

interface ConversationMessage {
  role: "user" | "assistant";
  text: string;
  attachments?: SessionAttachment[];
}

/** 使用 Gateway 自有历史，不依赖上游 previous_response_id 或 CLI 线程存活。 */
export class AssistantApiSessionService {
  private readonly active = new Map<string, { controller: AbortController; finished: Promise<void> }>();

  constructor(private readonly options: {
    sessions: SessionStore;
    history: SessionHistoryStore;
    files: AssistantSessionRuntime;
    tools: AssistantApiTools;
    emit(message: ServerMessage): void;
    fetch?: typeof fetch;
    gatewayMemory?: GatewayMemoryRuntime;
  }) {}

  restore(session: RemoteSession): void {
    const interrupted = ["starting", "running", "waiting-approval"].includes(session.status);
    const updated = this.options.sessions.updateSession(session.id, (current) => ({
      ...current, activeTurnId: undefined, pendingReconciliationTurnId: undefined,
      status: interrupted ? "cancelled" : current.status, canResume: true, resumeStatus: "resumable",
      interruptionReason: interrupted ? "gateway_restart" : current.interruptionReason,
      ...(interrupted ? { finishedAt: now(), lastTurnFinishedAt: now(), lastUpdatedAt: now() } : {}),
    }));
    if (updated && interrupted) this.status(updated);
  }

  private emit(sessionId: string, type: ServerMessage["type"], payload: unknown): void {
    this.options.emit({ type, sessionId, timestamp: now(), payload } as ServerMessage);
  }

  private status(session: RemoteSession): void {
    this.emit(session.id, "session-status", { sessionId: session.id, status: session.status, session });
  }

  private event(session: RemoteSession, eventType: string, data: Record<string, unknown>): void {
    const jsonPayload = { threadId: session.providerSessionId, turnId: session.activeTurnId, ...data };
    const payload: SessionOutputPayload = {
      sessionId: session.id, stream: "event", chunk: eventType === "item/agentMessage/delta"
        ? String(data.delta ?? "") : JSON.stringify(jsonPayload), format: "jsonl", eventType, jsonPayload,
    };
    this.emit(session.id, "session-output", payload);
  }

  async start(session: RemoteSession, provider: OpenAiCompatibleProviderConfig, prompt: string,
    attachments: SessionAttachment[] = [], clientUserMessageId?: string): Promise<RemoteSession> {
    if (this.active.has(session.id)) throw new SessionBusyError(session.id, "active_session");
    if (this.active.size >= 8) throw new Error("当前对话请求较多，请稍后重试");
    if (!provider.baseUrl || !provider.apiKey) throw new Error("请先配置对话 Provider 的接口地址和 API Key");
    if (!prompt.trim() && !attachments.length) throw new Error("请输入对话内容");
    if (prompt.length > MAX_TEXT_CHARS) throw new Error("本轮消息过长，请分段发送");
    const previous = this.conversation(session.id);
    const controller = new AbortController();
    const turnId = randomUUID();
    const startedAt = now();
    const running: RemoteSession = {
      ...session, runtime: "assistant-api", providerSessionId: `assistant-api:${session.id}`,
      command: "Provider API", args: ["responses"], workspacePath: "", activeTurnId: turnId,
      status: "running", canResume: true, resumeStatus: "resumable", pendingReconciliationTurnId: undefined,
      interruptionReason: undefined,
      modelOverride: session.modelOverride ?? provider.defaultModel, modelLabel: session.modelOverride ?? provider.defaultModel,
      latestPrompt: prompt.trim().slice(0, 500), finishedAt: undefined, startedAt,
      lastTurnStartedAt: startedAt, lastUpdatedAt: startedAt,
    };
    this.options.sessions.saveSession(running);
    this.status(running);
    this.emit(session.id, "session-user-input", { sessionId: session.id, prompt,
      ...(attachments.length ? { attachments } : {}), ...(clientUserMessageId ? { clientUserMessageId } : {}) });
    this.event(running, "turn/started", { turn: { id: turnId, status: "inProgress" } });
    // 下一事件循环才请求上游，确保活动记录和启动确认先就位，快速停止不会漏掉请求。
    const finished = new Promise<void>((resolve) => setImmediate(resolve)).then(() =>
      this.run(running, provider, [...previous, { role: "user", text: prompt, attachments }], controller, clientUserMessageId),
    );
    this.active.set(session.id, { controller, finished });
    return running;
  }

  async interrupt(sessionId: string): Promise<RemoteSession | undefined> {
    const active = this.active.get(sessionId);
    if (active) {
      active.controller.abort();
      await active.finished;
    }
    return this.options.sessions.getSessionById(sessionId);
  }

  cancel(sessionId: string): void { this.active.get(sessionId)?.controller.abort(); }

  private conversation(sessionId: string): ConversationMessage[] {
    // 历史按轮次分页读取，随后按字符预算取后缀，长会话不会每次全量扫描。
    const entries = this.options.history.listRecentConversationEntries(sessionId, 40);
    const result: ConversationMessage[] = [];
    const seen = new Set<string>();
    for (const { message } of entries) {
      if (message.type === "session-user-input") {
        const payload = message.payload as SessionUserInputPayload;
        result.push({ role: "user", text: payload.prompt, attachments: payload.attachments });
      } else if (message.type === "session-output") {
        const payload = message.payload as SessionOutputPayload;
        const item = payload.jsonPayload?.item as { type?: string; id?: string; text?: string } | undefined;
        if (payload.eventType === "item/completed" && item?.type === "agentMessage" && item.text && (!item.id || !seen.has(item.id))) {
          if (item.id) seen.add(item.id);
          result.push({ role: "assistant", text: item.text });
        }
      }
    }
    return result;
  }

  private async messages(sessionId: string, source: ConversationMessage[]): Promise<Record<string, unknown>[]> {
    const selected: ConversationMessage[] = [];
    let chars = 0;
    for (let i = source.length - 1; i >= 0; i--) {
      const message = source[i]!;
      if (chars + message.text.length > MAX_TEXT_CHARS) break;
      selected.unshift(message); chars += message.text.length;
    }
    // 以 user 开始，避免裁剪后留下没有对应提问的 assistant 消息。
    while (selected[0]?.role === "assistant") selected.shift();
    let imageBytes = 0;
    const result: Record<string, unknown>[] = [];
    // 本次请求共用正文预算，先分配给最新一轮，再按原顺序发给模型。
    let remaining = 120_000;
    for (const message of selected.reverse()) {
      if (message.role === "assistant") {
        result.push({ role: "assistant", content: [{ type: "output_text", text: message.text }] }); continue;
      }
      const content: Record<string, unknown>[] = [{ type: "input_text", text: message.text }];
      for (const attachment of message.attachments ?? []) {
        if (attachment.kind === "file") {
          const block = await assistantFileText(this.options.files, sessionId, attachment, remaining);
          remaining -= block.used;
          content.push({ type: "input_text", text: block.text });
          continue;
        }
        const file = this.options.files.resolveAttachmentPath(sessionId, path.basename(attachment.absolutePath));
        const size = (await fs.stat(file)).size;
        imageBytes += size;
        if (imageBytes > MAX_IMAGE_BYTES) throw new Error("当前对话图片总量超过模型内联预算，请开启新对话或缩小图片");
        const data = await fs.readFile(file);
        content.push({ type: "input_image", image_url: `data:${attachment.mimeType};base64,${data.toString("base64")}` });
      }
      result.push({ role: "user", content });
    }
    return result.reverse();
  }

  private async run(session: RemoteSession, provider: OpenAiCompatibleProviderConfig,
    source: ConversationMessage[], controller: AbortController, clientUserMessageId?: string): Promise<void> {
    const itemId = randomUUID();
    let text = "";
    let status: RemoteSession["status"] = "completed";
    let errorMessage: string | undefined;
    const diagnostics: AssistantTurnResult = { turnId: session.activeTurnId!, searchRequired: false, webAllowed: true,
      searchCount: 0, searchSuccessCount: 0, reusedSearchCount: 0, modelRequests: 0, emptyRetries: 0, searchCorrections: 0 };
    this.event(session, "item/started", { item: { id: itemId, type: "agentMessage", text: "" } });
    try {
      controller.signal.throwIfAborted();
      const messages = await this.messages(session.id, source);
      text = await runAssistantHarness({ session, provider, messages, files: this.options.files,
        tools: this.options.tools, prompts: source.filter((m) => m.role === "user").map((m) => m.text),
        signal: controller.signal, diagnostics, fetch: this.options.fetch,
        gatewayMemory: this.options.gatewayMemory,
        memoryContext: memoryTurnContext(session, source.at(-1)!.text, "assistant-api", clientUserMessageId ?? session.activeTurnId),
        currentSession: () => this.options.sessions.getSessionById(session.id),
        beforeMemoryDelivery: () => this.options.history.flush(session.id),
        onText: (delta) => this.event(session, "item/agentMessage/delta", { itemId, delta }),
        event: (type, data) => this.event(session, type, data),
      });
      this.event(session, "item/completed", { item: { id: itemId, type: "agentMessage", text } });
    } catch (error) {
      status = controller.signal.aborted ? "cancelled" : "failed";
      const failure = assistantFailure(error, provider.apiKey);
      errorMessage = failure.message;
      if (status === "failed") {
        diagnostics.error = failure;
        this.event(session, "error", { error: failure, willRetry: false });
      }
    } finally {
      // 先解除执行占用，再通知终态；结束事件的订阅者可以立即发送下一轮。
      this.active.delete(session.id);
      const finishedAt = now();
      const finished = this.options.sessions.updateSession(session.id, (current) => ({ ...current,
        status, assistantTurnResult: diagnostics, activeTurnId: undefined, lastCompletedTurnId: session.activeTurnId, exitCode: status === "completed" ? 0 : 1,
        finishedAt, lastTurnFinishedAt: finishedAt, lastUpdatedAt: finishedAt,
      }));
      if (finished) {
        this.event(session, "turn/completed", { turn: { id: session.activeTurnId,
          status: status === "cancelled" ? "interrupted" : status, ...(errorMessage ? { error: { message: errorMessage } } : {}) } });
        this.status(finished);
        this.emit(session.id, "session-finished", { sessionId: session.id, status, exitCode: finished.exitCode, session: finished });
      }
    }
  }
}
