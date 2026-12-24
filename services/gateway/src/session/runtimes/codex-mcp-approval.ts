import type { CreateElicitationRequest } from "@agentclientprotocol/sdk";
import type { ApprovalRequest, ApprovalDecision } from "../../approval.js";
import {
  buildAntigravityElicitationResponse,
  parseAntigravityElicitation,
  type ParsedAntigravityElicitation,
} from "../../antigravity-acp-elicitation.js";
import type { InputRequest } from "../../input-request.js";
import { sessionTypeOf, type RemoteSession } from "../../session.js";
import { InputRequestError } from "../../structured-input.js";
import type { SessionManagerContext } from "../session-manager-context.js";
import type { JsonRpcServerRequest } from "../session-manager-types.js";
import { isRecord } from "../session-payload-helpers.js";
import { getProviderSessionId, isActiveSessionStatus, nowIso } from "../session-runtime-config.js";

export const MCP_REQUEST = "mcpServer/elicitation/request";
const MAX_PENDING_CODEX_ELICITATIONS = 512;
const sending = new WeakMap<ApprovalRequest, { closed: boolean }>();

type CodexElicitationMeta =
  | { kind: "form"; parsed: ParsedAntigravityElicitation }
  | { kind: "url"; url: string };

const pendingElicitations = new Map<string, CodexElicitationMeta>();

function rememberPendingElicitation(requestId: string, meta: CodexElicitationMeta): void {
  if (pendingElicitations.size >= MAX_PENDING_CODEX_ELICITATIONS) {
    const oldest = pendingElicitations.keys().next().value;
    if (oldest) pendingElicitations.delete(oldest);
  }
  pendingElicitations.set(requestId, meta);
}

/** 构造 Codex `mcpServer/elicitation/request` 非空表单/URL 提问的标准 MCP 回包。 */
export function buildCodexElicitationResponse(
  request: InputRequest,
  answers: Record<string, string[]>,
  skipped: string[],
  cancel: boolean,
): Record<string, unknown> {
  if (cancel) {
    return response(false);
  }
  const meta = pendingElicitations.get(request.id);
  if (!meta) {
    throw new InputRequestError("input_request_disconnected", "问题上下文已失效，请让模型重新提问");
  }
  if (meta.kind === "url") {
    const picked = answers.confirm?.[0] ?? "";
    const accepted = picked === "已打开并继续";
    return { action: accepted ? "accept" : "decline", content: accepted ? {} : null, _meta: null };
  }
  const built = buildAntigravityElicitationResponse(meta.parsed, answers, skipped, false);
  if (built.action !== "accept") {
    return response(false);
  }
  return { action: "accept", content: built.content ?? {}, _meta: null };
}

export function clearCodexElicitationMeta(requestId: string): void {
  pendingElicitations.delete(requestId);
}

function response(accepted: boolean) {
  return { action: accepted ? "accept" : "decline", content: accepted ? {} : null, _meta: null };
}

function tryHandleNonApprovalElicitation(
  ctx: SessionManagerContext,
  session: RemoteSession,
  message: JsonRpcServerRequest,
): boolean {
  const params = message.params ?? {};
  const meta = isRecord(params._meta) ? params._meta : {};
  // mcp_tool_call 类仍维持原有安全红线：非空表单/URL 不允许借由交互或批准代填。
  if (meta.codex_approval_kind === "mcp_tool_call") return false;
  if (params.mode === "form") {
    const parsed = parseAntigravityElicitation(params as unknown as CreateElicitationRequest);
    if (!parsed) return false;
    const request = ctx.sessionInputs.receiveRpc(
      session.id,
      message.id,
      {
        ...params,
        summary: parsed.summary,
        questions: parsed.questions.map((q) => ({
          id: q.id,
          header: q.header,
          question: q.question,
          isOther: q.isOther,
          isSecret: q.isSecret,
          ...(q.multiSelect ? { multiSelect: true } : {}),
          options: q.options,
        })),
      },
      "codex-elicitation",
    );
    if (!request) return false;
    rememberPendingElicitation(request.id, { kind: "form", parsed });
    if (request.isBlocking && request.status === "pending") {
      const waiting = ctx.sessionStore.updateSession(session.id, (current) => ({
        ...current,
        activeTurnId: current.activeTurnId || request.turnId,
        status: "waiting-approval",
        lastUpdatedAt: nowIso(),
      }));
      if (waiting) ctx.events.emitSessionStatus(waiting);
    }
    return true;
  }
  if (params.mode === "url" && typeof params.url === "string") {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(params.url);
    } catch {
      return false;
    }
    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") return false;
    const promptText = typeof params.message === "string" && params.message.trim()
      ? `${params.message.trim()}\n链接：${parsedUrl.toString()}`
      : `请确认是否访问外部链接：${parsedUrl.toString()}`;
    const request = ctx.sessionInputs.receiveRpc(
      session.id,
      message.id,
      {
        ...params,
        summary: "需要外部链接确认",
        questions: [
          {
            id: "confirm",
            header: "外部链接确认",
            question: promptText,
            isOther: false,
            isSecret: false,
            options: [
              { label: "已打开并继续", description: "" },
              { label: "拒绝", description: "" },
            ],
          },
        ],
      },
      "codex-elicitation",
    );
    if (!request) return false;
    rememberPendingElicitation(request.id, { kind: "url", url: parsedUrl.toString() });
    if (request.isBlocking && request.status === "pending") {
      const waiting = ctx.sessionStore.updateSession(session.id, (current) => ({
        ...current,
        activeTurnId: current.activeTurnId || request.turnId,
        status: "waiting-approval",
        lastUpdatedAt: nowIso(),
      }));
      if (waiting) ctx.events.emitSessionStatus(waiting);
    }
    return true;
  }
  return false;
}

export async function receiveMcpApproval(ctx: SessionManagerContext, session: RemoteSession | undefined,
  message: JsonRpcServerRequest) {
  const params = message.params ?? {};
  const meta = isRecord(params._meta) ? params._meta : {};
  const schema = params.requestedSchema;
  const server = params.serverName;
  const tool = meta.tool_name;
  const baseEligible = Boolean(
    session && isActiveSessionStatus(session.status) && sessionTypeOf(session) !== "assistant"
    && typeof params.threadId === "string" && params.threadId.trim()
    && session.approvalDelegationPolicy !== "patrol-readonly"
    && !(params.threadId === getProviderSessionId(session) && session.activeTurnId
      && params.turnId != null && params.turnId !== session.activeTurnId),
  );
  if (baseEligible && session && tryHandleNonApprovalElicitation(ctx, session, message)) {
    return;
  }
  // 仅空表单 MCP 工具确认走 approval 卡片；其余非受支持或受限请求显式拒绝，防止静默挂起。
  if (!baseEligible || !session
    || params.mode !== "form" || meta.codex_approval_kind !== "mcp_tool_call"
    || typeof server !== "string" || !/^[\w.-]{1,128}$/.test(server)
    || typeof tool !== "string" || !/^[\w.-]{1,128}$/.test(tool)
    || !isRecord(schema) || schema.type !== "object" || !isRecord(schema.properties)
    || Array.isArray(schema.properties) || Object.keys(schema.properties).length || (schema.required != null &&
      (!Array.isArray(schema.required) || schema.required.length))) {
    try {
      await ctx.appServerClient.respond(message.id, response(false));
    } catch {
      console.warn("[gateway] MCP 请求拒绝回包失败，连接可能已关闭");
    }
    return;
  }
  // 重复投递时保留原记录及其发送状态，不能再发一次确认。
  const existing = ctx.approvalStore.listApprovalsBySession(session.id).find(a =>
    a.status === "pending" && String(a.backendRequestId) === String(message.id));
  if (existing?.requestMethod === MCP_REQUEST) return;
  // 存储按会话和 RPC 编号去重，异类冲突不能合并覆盖已有审批。
  if (existing) {
    console.warn("[gateway] MCP 请求编号与其他待审批请求冲突");
    return;
  }
  // MCP 工具参数可能携带凭据，不保存原始事件，也不复用历史授权或工作区规则。
  const approval = ctx.approvalStore.createApproval({
    sessionId: session.id, backendRequestId: message.id, requestMethod: MCP_REQUEST,
    threadId: params.threadId as string, turnId: typeof params.turnId === "string" ? params.turnId : undefined,
    source: "event", summary: `调用 MCP 工具 ${server} / ${tool}`, reason: "仅授权本次工具调用",
    permissionMetadata: { allowedDecisions: ["approved", "rejected"] },
  });
  const waiting = ctx.sessionStore.updateSession(session.id, current => ({
    ...current, status: "waiting-approval", lastUpdatedAt: nowIso(),
  }));
  if (waiting) ctx.events.emitSessionStatus(waiting);
  ctx.events.emitApprovalRequested(session.id, approval);
}

function settle(ctx: SessionManagerContext, approval: ApprovalRequest, decision: ApprovalDecision, note?: string) {
  if (ctx.approvalStore.getApprovalById(approval.id)?.status !== "pending") return;
  const resolved = ctx.approvalStore.resolveApproval(approval.id, decision, note);
  if (!resolved) return;
  const id = approval.sessionId;
  ctx.events.emitApprovalResolved(id, resolved, decision);
  // 拒绝一个工具不等于取消整个轮次，仍有其它阻塞请求时保留等待状态。
  const pending = ctx.approvalStore.listApprovalsBySession(id).find(a => a.status === "pending");
  if (pending) ctx.events.emitApprovalRequested(id, pending);
  else if (ctx.getSessionById(id)?.status === "waiting-approval" &&
    !ctx.inputRequestStore.listBySession(id).some(r => r.isBlocking && ["pending", "sending", "uncertain"].includes(r.status))) {
    const resumed = ctx.sessionStore.updateSession(id, s => ({ ...s, status: "running", lastUpdatedAt: nowIso() }));
    if (resumed) ctx.events.emitSessionStatus(resumed);
  }
  return resolved;
}

export async function answerMcpApproval(ctx: SessionManagerContext, approval: ApprovalRequest,
  decision: ApprovalDecision, note?: string) {
  if (sending.has(approval)) return;
  const flight = { closed: false };
  sending.set(approval, flight);
  try {
    await ctx.appServerClient.respond(approval.backendRequestId!, response(decision === "approved"));
  } catch (error) {
    // 只在原生端已明确关闭时清卡，单纯发送失败仍允许重试。
    if (flight.closed) settle(ctx, approval, "rejected", "native-request-closed");
    throw error;
  } finally {
    sending.delete(approval);
  }
  return settle(ctx, approval, decision, note);
}

export function closeMcpApproval(ctx: SessionManagerContext, sessionId: string, requestId: unknown) {
  const pending = ctx.approvalStore.listApprovalsBySession(sessionId).find(a =>
    a.status === "pending" && a.requestMethod === MCP_REQUEST && a.backendRequestId === requestId);
  // 本机发送回包期间也可能先收到 resolved，交给发送方按实际决定结算。
  if (!pending) return;
  const flight = sending.get(pending);
  if (flight) flight.closed = true;
  else settle(ctx, pending, "rejected", "native-request-closed");
}
