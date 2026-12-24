import { createHash, randomUUID } from "node:crypto";
import { CodexAppServerRequestError, CodexAppServerTransientError } from "./codex-app-server-client.js";
import type { InputRequest } from "./input-request.js";
import type { SessionTimelineEntry } from "./session-history.js";
import { InputRequestStore } from "./input-request-store.js";
import { buildInputAnswerPrompt, InputRequestError, parseAsyncQuestions, parseRpcQuestions,
  redactInputAnswers, validateInputAnswers } from "./structured-input.js";
import { buildCodexElicitationResponse, clearCodexElicitationMeta } from "./session/runtimes/codex-mcp-approval.js";

interface InputSession { id: string; threadId: string; activeTurnId?: string; status: string }
export interface SubmitInputOptions {
  submissionId?: string;
  skippedQuestionIds?: unknown;
  continueAfterTurn?: boolean;
  cancel?: boolean;
}
interface Dependencies {
  getSession(id: string): InputSession | undefined;
  respond(id: string | number, result: Record<string, unknown>): Promise<void>;
  respondClaude?(request: InputRequest, answers: Record<string, string[]>, skipped: string[], cancel: boolean): boolean;
  respondAcpElicitation?(request: InputRequest, answers: Record<string, string[]>, skipped: string[], cancel: boolean): boolean;
  sendAnswer(sessionId: string, prompt: string, followUp: boolean, submissionId: string): Promise<unknown>;
  onChanged(request: InputRequest): void;
  onRpcCompleted(request: InputRequest): void;
}

/** 问答生命周期独立维护；异步问题不改变模型工作状态。 */
export class SessionInputService {
  private readonly submissions = new Map<string, Promise<InputRequest>>();
  constructor(private readonly store: InputRequestStore, private readonly deps: Dependencies) {}

  receiveAsync(sessionId: string, params: Record<string, unknown>, timestamp?: string, historical = false): InputRequest | undefined {
    const item = params.item as Record<string, unknown> | undefined;
    if (!item || item.type !== "agentMessage" || typeof item.id !== "string") return;
    const threadId = typeof params.threadId === "string" ? params.threadId : this.deps.getSession(sessionId)?.threadId ?? "";
    const existing = this.store.findAsync(sessionId, threadId, item.id);
    if (existing) return existing;
    const questions = parseAsyncQuestions(item);
    if (!questions) return;
    const session = this.deps.getSession(sessionId);
    const turnId = typeof params.turnId === "string" ? params.turnId : "";
    const active = !historical && !!turnId && session?.activeTurnId === turnId
      && ["running", "waiting-approval"].includes(session.status);
    const request = this.store.create({ sessionId, threadId, turnId, itemId: item.id,
      transport: "async-message", isBlocking: false, questions,
      summary: questions[0].question, createdAt: timestamp, status: active ? "pending" : "expired" });
    if (!historical) this.deps.onChanged(request);
    return request;
  }

  /** 只恢复已经分页读到的事件，不另扫磁盘；终态问题不重新发待处理提醒。 */
  decorateHistory(sessionId: string, entries: SessionTimelineEntry[]): SessionTimelineEntry[] {
    const bounded = entries.slice(-2000);
    let bytes = 0;
    for (const { message } of bounded) {
      if (message.type !== "session-output" || !["item/started", "item/completed"].includes(message.payload.eventType ?? "")) continue;
      const params = message.payload.jsonPayload as Record<string, unknown> | undefined;
      if (!params || !params.item || (params.item as Record<string, unknown>).delivery !== "async") continue;
      bytes += Buffer.byteLength(JSON.stringify(params));
      if (bytes > 4 * 1024 * 1024) break;
      this.receiveAsync(sessionId, params, message.timestamp, true);
    }
    return entries.map(({ message }) => {
      if (message.type === "input-requested" || message.type === "input-resolved") {
        const request = this.store.getById(message.payload.request.id);
        return request ? { message: { ...message, payload: { ...message.payload, request } } } : { message };
      }
      if (message.type !== "session-output") return { message };
      const params = message.payload.jsonPayload as Record<string, unknown> | undefined;
      const item = params?.item as Record<string, unknown> | undefined;
      if (!item || item.type !== "agentMessage" || typeof item.id !== "string") return { message };
      const request = this.store.findAsync(sessionId, String(params?.threadId ?? this.deps.getSession(sessionId)?.threadId ?? ""), item.id);
      if (!request) return { message };
      return { message: { ...message, payload: { ...message.payload, jsonPayload: { ...params, item: { ...item, inputRequest: request } } } } };
    });
  }

  receiveRpc(sessionId: string, backendRequestId: string | number, params: Record<string, unknown>, transport: InputRequest["transport"] = "server-request"): InputRequest | undefined {
    const questions = parseRpcQuestions(params.questions);
    if (!questions) return;
    const previous = this.store.listBySession(sessionId).find((r) => r.backendRequestId === backendRequestId
      && (r.transport ?? "server-request") === transport);
    if (previous) return previous;
    const owner = this.deps.getSession(sessionId);
    const customSummary = typeof params.summary === "string" && params.summary.trim() ? params.summary.trim() : "";
    const request = this.store.create({ sessionId, backendRequestId, transport,
      ownerThreadId: owner?.threadId, ownerTurnId: owner?.activeTurnId || String(params.turnId ?? ""),
      threadId: String(params.threadId ?? ""), turnId: String(params.turnId ?? ""), itemId: String(params.itemId ?? ""),
      isBlocking: params.isBlocking !== false,
      summary: customSummary || questions.map((q) => q.header).filter(Boolean).join(" / ") || "请补充回答",
      questions });
    this.deps.onChanged(request);
    return request;
  }

  closeInactive(sessionId: string): void {
    const session = this.deps.getSession(sessionId);
    for (const request of this.store.listBySession(sessionId)) {
      if (!["pending", "sending"].includes(request.status)) continue;
      if (session?.activeTurnId === (request.ownerTurnId ?? request.turnId) && ["running", "waiting-approval"].includes(session.status)) continue;
      // 原生确认可能晚于结束事件；发送过的 RPC 保留待核对状态，不能恢复提交按钮。
      this.change(request.id, { status: request.status === "sending" ? "uncertain" : "expired", closedReason: "turn-ended", resolvedAt: new Date().toISOString() });
    }
  }

  connectionReset(sessionId: string): void {
    for (const request of this.store.listBySession(sessionId)) {
      if (request.transport === "async-message" || !["pending", "sending"].includes(request.status)) continue;
      this.change(request.id, { status: request.status === "sending" ? "uncertain" : "expired", closedReason: "connection-lost" });
    }
  }

  observeUserMessage(sessionId: string, params: Record<string, unknown>): void {
    const item = params.item as Record<string, unknown> | undefined;
    if (item?.type !== "userMessage" || typeof item.clientId !== "string") return;
    const request = this.store.listBySession(sessionId).find((r) => r.transport === "async-message"
      && ["sending", "uncertain"].includes(r.status) && r.submissionId === item.clientId
      && r.threadId === params.threadId);
    if (request) this.change(request.id, { status: "submitted", resolvedAt: new Date().toISOString() });
  }

  bindClaudeThread(sessionId: string, threadId: string): void {
    for (const request of this.store.listBySession(sessionId)) {
      if (request.transport === "claude-tool" && request.status === "pending" && request.ownerThreadId !== threadId) {
        this.change(request.id, { threadId, ownerThreadId: threadId });
      }
    }
  }

  resolveNative(sessionId: string, backendRequestId: unknown): void {
    const request = this.store.listBySession(sessionId).find((r) => r.transport !== "async-message" && r.backendRequestId === backendRequestId);
    if (!request || !["pending", "sending", "uncertain"].includes(request.status)) return;
    const answered = request.status !== "pending" && !!request.submissionId;
    const resolved = this.change(request.id, { status: answered ? "submitted" : "expired",
      resolvedAt: new Date().toISOString(), closedReason: answered ? undefined : "server-resolved" });
    if (resolved) this.deps.onRpcCompleted(resolved);
  }

  async submit(sessionId: string, requestId: string, rawAnswers: unknown, options: SubmitInputOptions = {}): Promise<InputRequest> {
    const request = this.store.getById(requestId);
    const session = this.deps.getSession(sessionId);
    if (!request || request.sessionId !== sessionId || !session) throw new InputRequestError("input_request_not_found", "这条问题已不存在", 404);
    const cancel = options.cancel === true;
    const isInProcessCallback = request.transport === "claude-tool" || request.transport === "acp-elicitation";
    const supportsCancel = isInProcessCallback || request.transport === "codex-elicitation";
    if (cancel && !supportsCancel) throw new InputRequestError("input_cancel_unsupported", "此问题不支持取消", 400);
    const { answers, skippedQuestionIds } = cancel ? { answers: {}, skippedQuestionIds: [] }
      : validateInputAnswers(request.questions, rawAnswers, options.skippedQuestionIds ?? []);
    if (cancel && request.status === "cancelled") return request;
    const fingerprint = createHash("sha256").update(requestId + JSON.stringify({ answers, skippedQuestionIds })).digest("hex");
    const submissionId = options.submissionId ?? randomUUID();
    if (typeof submissionId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(submissionId)) throw new InputRequestError("invalid_submission_id", "提交标识不正确", 400);
    if (request.status === "submitted" && request.submissionId === submissionId && request.answerFingerprint === fingerprint) return request;
    const inFlight = this.submissions.get(requestId);
    if (inFlight && request.submissionId === submissionId && request.answerFingerprint === fingerprint) return inFlight;
    if (["submitted", "sending", "uncertain", "cancelled"].includes(request.status)) throw new InputRequestError("input_request_unavailable",
      request.status === "uncertain" ? "上次回答的发送结果尚未确认，请先检查会话消息" : "这条问题已提交或正在发送，请刷新后查看");
    const asyncMessage = request.transport === "async-message";
    const active = session.threadId === request.threadId && session.activeTurnId === request.turnId && session.status === "running";
    const followUp = asyncMessage && options.continueAfterTurn === true;
    if (followUp && ["starting", "running", "waiting-approval"].includes(session.status)) throw new InputRequestError("input_request_turn_changed", "当前任务仍在进行，请在任务结束后继续回答");
    if (session.threadId !== (request.ownerThreadId ?? request.threadId) || (asyncMessage ? !active && !followUp
      : request.status !== "pending" || !["running", "waiting-approval"].includes(session.status) || session.activeTurnId !== (request.ownerTurnId ?? request.turnId))) {
      this.closeInactive(sessionId);
      throw new InputRequestError("input_request_turn_changed", "问题所在的任务已结束或切换，请刷新后选择继续回答");
    }
    if (!asyncMessage && request.backendRequestId === undefined) throw new InputRequestError("input_request_disconnected", "问题连接已失效");
    if (isInProcessCallback) {
      // 同进程 SDK / ACP 回调同步认领；输入校验失败保留 pending 供用户修正，认领失败明确过期。
      const previousStatus = request.status;
      this.change(requestId, { status: "sending", submissionId, answerFingerprint: fingerprint,
        answers: redactInputAnswers(request.questions, answers), skippedQuestionIds });
      let accepted: boolean | undefined;
      try {
        accepted = request.transport === "acp-elicitation"
          ? this.deps.respondAcpElicitation?.(request, answers, skippedQuestionIds, cancel)
          : this.deps.respondClaude?.(request, answers, skippedQuestionIds, cancel);
      } catch (error) {
        if (error instanceof InputRequestError) {
          this.change(requestId, {
            status: previousStatus,
            submissionId: undefined,
            answerFingerprint: undefined,
            answers: undefined,
            skippedQuestionIds: undefined,
          });
          throw error;
        }
        // 异常可能发生在回调认领之后，不能自动重发，也不能永久停在 sending。
        const uncertain = this.change(requestId, { status: "uncertain", closedReason: "connection-lost" });
        if (uncertain) this.deps.onRpcCompleted(uncertain);
        throw new InputRequestError("input_answer_unconfirmed", "回答可能已发送，请先检查会话消息，避免重复发送", 503);
      }
      if (!accepted) {
        const expired = this.change(requestId, { status: "expired", closedReason: "connection-lost", resolvedAt: new Date().toISOString() });
        if (expired) this.deps.onRpcCompleted(expired);
        throw new InputRequestError("input_request_disconnected", "问题连接已失效，请让模型重新提问");
      }
      const resolved = this.change(requestId, { status: cancel ? "cancelled" : "submitted", resolvedAt: new Date().toISOString(),
        closedReason: cancel ? "user-cancelled" : undefined })!;
      this.deps.onRpcCompleted(resolved);
      return resolved;
    }
    const previousStatus = request.status;
    this.change(requestId, { status: "sending", submissionId, answerFingerprint: fingerprint,
      answers: redactInputAnswers(request.questions, answers), skippedQuestionIds });
    const send = this.deliver(request, answers, skippedQuestionIds, submissionId, followUp, previousStatus, cancel);
    this.submissions.set(requestId, send);
    try { return await send; } finally { this.submissions.delete(requestId); }
  }

  private async deliver(request: InputRequest, answers: Record<string, string[]>, skipped: string[], submissionId: string,
    followUp: boolean, previousStatus: InputRequest["status"], cancel = false): Promise<InputRequest> {
    try {
      if (request.transport === "async-message") {
        await this.deps.sendAnswer(request.sessionId, buildInputAnswerPrompt(request.questions, answers, skipped), followUp, submissionId);
        return this.change(request.id, { status: "submitted", resolvedAt: new Date().toISOString(), closedReason: undefined })!;
      }
      if (request.transport === "codex-elicitation") {
        const result = buildCodexElicitationResponse(request, answers, skipped, cancel);
        await this.deps.respond(request.backendRequestId!, result);
        clearCodexElicitationMeta(request.id);
        const resolved = this.change(request.id, {
          status: cancel ? "cancelled" : "submitted",
          resolvedAt: new Date().toISOString(),
          closedReason: cancel ? "user-cancelled" : undefined,
        })!;
        // 同步恢复 waiting-approval 会话到 running（仅在无其它阻塞审批/提问时）。
        this.deps.onRpcCompleted(resolved);
        return resolved;
      }
      await this.deps.respond(request.backendRequestId!, { answers: Object.fromEntries(
        request.questions.map((q) => [q.id, { answers: answers[q.id] ?? [] }])) });
      // JSON-RPC response 没有响应回包；原生 resolved 才确认，不能把 socket 写入当作消费完成。
      return this.store.getById(request.id)!;
    } catch (error) {
      if (error instanceof InputRequestError) {
        this.change(request.id, {
          status: previousStatus,
          submissionId: undefined,
          answerFingerprint: undefined,
          answers: undefined,
          skippedQuestionIds: undefined,
        });
        throw error;
      }
      const current = this.store.getById(request.id)!;
      if (current.status === "submitted") return current;
      const definitelyUnsent = error instanceof CodexAppServerRequestError || error instanceof CodexAppServerTransientError && !error.requestSent;
      this.change(request.id, { status: definitelyUnsent ? previousStatus : "uncertain",
        ...(definitelyUnsent ? { submissionId: undefined, answerFingerprint: undefined, answers: undefined } : {}) });
      this.closeInactive(request.sessionId);
      throw new InputRequestError(definitelyUnsent ? "input_answer_not_sent" : "input_answer_unconfirmed",
        definitelyUnsent ? "回答未发送成功，请保留内容后重试" : "回答可能已发送，请先检查会话消息，避免重复发送", 503);
    }
  }
  private change(id: string, patch: Partial<InputRequest>): InputRequest | undefined {
    const request = this.store.update(id, patch);
    if (request) {
      if (["submitted", "cancelled", "expired"].includes(request.status)) {
        clearCodexElicitationMeta(request.id);
      }
      this.deps.onChanged(request);
    }
    return request;
  }
}
