import { randomUUID } from "node:crypto";
import type {
  CreateElicitationRequest,
  CreateElicitationResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
} from "@agentclientprotocol/sdk";
import { truncateUtf8Text } from "../agent-runtime-sanitize.js";
import {
  buildAntigravityElicitationResponse,
  parseAntigravityElicitation,
  type ParsedAntigravityElicitation,
} from "../antigravity-acp-elicitation.js";
import type { ApprovalDecision } from "../approval.js";
import type { InputRequestQuestion } from "../input-request.js";
import type { RemoteSession, SessionPermissionMode } from "../session.js";
import type { AcpOutputProjector } from "./acp-output-projector.js";
import { cancelElicitation, cancelPermission, type AcpProcess } from "./acp-process.js";
import { toAcpError, type AcpAgentProfile, type AcpOutputEvent } from "./acp-profile.js";

const MAX_PERMISSION_SUMMARY_BYTES = 1024;
const MAX_PERMISSION_COMMAND_BYTES = 4000;

export interface AcpTurnRef {
  sessionId: string;
  turnId: string;
  providerSessionId: string;
  model?: string;
  modelLabel?: string;
  effectivePermissionMode?: SessionPermissionMode;
}

export type AcpRuntimeEvent =
  | (AcpTurnRef & { type: "model"; model: string })
  | (AcpTurnRef & { type: "output"; output: AcpOutputEvent })
  | (AcpTurnRef & {
      type: "finished";
      status: "completed" | "cancelled" | "failed";
      error?: string;
      rawError?: string;
      interruptionReason?: RemoteSession["interruptionReason"];
    })
  | (AcpTurnRef & {
      type: "approval";
      requestId: string;
      summary: string;
      toolKind?: string;
      command?: string;
      canApprove: boolean;
      canAlwaysApprove: boolean;
    })
  | (AcpTurnRef & { type: "approval-expired"; requestId: string })
  | (AcpTurnRef & {
      type: "input-requested";
      requestId: string;
      toolCallId?: string;
      summary: string;
      questions: InputRequestQuestion[];
    })
  | (AcpTurnRef & { type: "input-expired"; requestId: string });

export interface PendingAcpApproval {
  allow?: string;
  always?: string;
  reject?: string;
  finish(response: RequestPermissionResponse, expired: boolean): void;
}

export interface PendingAcpElicitation {
  parsed: ParsedAntigravityElicitation;
  finish(response: CreateElicitationResponse, expired: boolean): void;
}

export interface AcpActiveTurnState {
  id: string;
  cancelled: boolean;
  cancellation?: Promise<void>;
  finishedEmitted?: boolean;
  onSessionUpdate?: () => void;
  /** 被同会话插话取代的旧轮次不发 finished 事件，避免会话被提前置为 cancelled。 */
  steered?: boolean;
  setupUpdates: number;
  permissionCount: number;
  elicitationCount: number;
  done: Promise<void>;
  settle(): void;
  ready?: AcpTurnRef;
  output?: AcpOutputProjector;
  approvals: Map<string, PendingAcpApproval>;
  elicitations: Map<string, PendingAcpElicitation>;
}

export interface AcpInteractionSlot {
  sessionId: string;
  permissionMode?: SessionPermissionMode;
  process?: AcpProcess;
  active?: AcpActiveTurnState;
}

/**
 * 统一处理 ACP `session/request_permission` 与 `elicitation/create` 阻塞交互回调。
 * 支持 gateway-proxy 自动代答模式、有界摘要/命令截断与超时过期清理。
 */
export function handleAcpPermissionRequest(params: {
  profile: AcpAgentProfile;
  slot: AcpInteractionSlot;
  isCurrentSlot: () => boolean;
  request: RequestPermissionRequest;
  signal: AbortSignal;
  approvalMs: number;
  emit: (event: AcpRuntimeEvent) => void;
}): Promise<RequestPermissionResponse> {
  const { profile, slot, isCurrentSlot, request, signal, approvalMs, emit } = params;
  const active = slot.active;
  const turn = active?.ready;
  // 权限请求诊断：默认不输出任何命令正文，避免 auto/full 高频模式刷爆日志或密钥明文落盘；
  // 仅显式开启调试开关时记录脱敏有界字段（模式、工具类型、标题长度、选项类型）。
  if (
    profile.provider === "deveco-code"
    && process.env.RCODEX_DEVECO_DEBUG_PERMISSION === "1"
  ) {
    console.log(
      `[deveco-permission] mode=${String(slot.permissionMode ?? "ask")} toolKind=${String(request.toolCall?.kind)}`
        + ` titleLength=${(request.toolCall?.title ?? "").length}`
        + ` optionKinds=${JSON.stringify(request.options.slice(0, 32).map((option) => option.kind))}`,
    );
  }
  if (
    !turn
    || !active
    || active.cancelled
    || signal.aborted
    || !isCurrentSlot()
    || turn.providerSessionId !== request.sessionId
    || active.approvals.size >= 16
    || ++active.permissionCount > 128
    || request.options.length === 0
    || request.options.length > 32
  ) {
    return Promise.resolve(cancelPermission);
  }

  const single = (kind: "allow_once" | "allow_always" | "reject_once"): string | undefined => {
    const candidates = request.options.filter((option) => option.kind === kind);
    const id = candidates.length === 1 ? candidates[0]?.optionId : undefined;
    return id && id.length <= 512 && request.options.filter((option) => option.optionId === id).length === 1
      ? id
      : undefined;
  };
  const allow = single("allow_once");
  const always = single("allow_always");
  const reject = single("reject_once");

  // gateway-proxy 模式：full 自动选 allow_always（回退 allow_once），auto 自动选 allow_once，无需人工弹窗。
  if (profile.permissionStrategy.mode === "gateway-proxy") {
    const autoOption =
      slot.permissionMode === "full"
        ? always ?? allow
        : slot.permissionMode === "auto"
          ? allow
          : undefined;
    if (autoOption) {
      return Promise.resolve({ outcome: { outcome: "selected", optionId: autoOption } });
    }
  }

  let tool: { title: string; kind: string; command?: string } | undefined;
  try {
    tool = active.output?.permissionTool(request.toolCall);
  } catch (error) {
    slot.process?.close(toAcpError(profile, error, "failed"));
    return Promise.resolve(cancelPermission);
  }
  const rawSummary = tool?.title?.trim();
  if (!rawSummary || rawSummary === "工具") {
    if (profile.provider === "deveco-code") {
      // 标题缺失时静默取消会让 CLI 视为用户拒绝，记录脱敏摘要原因便于排查。
      console.log(`[deveco-permission] cancel: no summary (toolKind=${tool?.kind ?? "unknown"})`);
    }
    return Promise.resolve(cancelPermission);
  }

  // 超长命令标题按 UTF-8 字节边界截断摘要，并在命令被截断时将有界命令保留到 command 供人工审查。
  const summaryTruncated = truncateUtf8Text(rawSummary, MAX_PERMISSION_SUMMARY_BYTES);
  const summary = summaryTruncated.truncated
    ? `${truncateUtf8Text(rawSummary, MAX_PERMISSION_SUMMARY_BYTES - 3).text}...`
    : summaryTruncated.text;
  const rawCommand =
    tool?.command?.trim()
    || (tool?.kind === "execute" && summaryTruncated.truncated ? rawSummary : undefined);
  const command = rawCommand
    ? truncateUtf8Text(rawCommand, MAX_PERMISSION_COMMAND_BYTES).text
    : undefined;

  const requestId = randomUUID();
  return new Promise((resolve) => {
    const expire = () => finish(cancelPermission, true);
    const timer = setTimeout(expire, approvalMs);
    const finish = (response: RequestPermissionResponse, expired: boolean) => {
      if (!active.approvals.delete(requestId)) return;
      clearTimeout(timer);
      signal.removeEventListener("abort", expire);
      resolve(response);
      if (expired) emit({ ...turn, type: "approval-expired", requestId });
    };
    active.approvals.set(requestId, { allow, always, reject, finish });
    signal.addEventListener("abort", expire, { once: true });
    try {
      emit({
        ...turn,
        type: "approval",
        requestId,
        summary,
        toolKind: tool?.kind,
        command,
        canApprove: Boolean(allow),
        canAlwaysApprove: Boolean(always),
      });
    } catch {
      expire();
    }
  });
}

export function handleAcpElicitationRequest(params: {
  slot: AcpInteractionSlot;
  isCurrentSlot: () => boolean;
  request: CreateElicitationRequest;
  signal: AbortSignal;
  approvalMs: number;
  emit: (event: AcpRuntimeEvent) => void;
}): Promise<CreateElicitationResponse> {
  const { slot, isCurrentSlot, request, signal, approvalMs, emit } = params;
  const active = slot.active;
  const turn = active?.ready;
  const requestSessionId =
    "sessionId" in request && typeof request.sessionId === "string"
      ? request.sessionId
      : undefined;
  if (
    !turn
    || !active
    || active.cancelled
    || signal.aborted
    || !isCurrentSlot()
    || (requestSessionId && turn.providerSessionId !== requestSessionId)
    || active.elicitations.size >= 16
    || ++active.elicitationCount > 64
  ) {
    return Promise.resolve(cancelElicitation);
  }
  const parsed = parseAntigravityElicitation(request);
  if (!parsed) return Promise.resolve(cancelElicitation);

  const toolCallId =
    "toolCallId" in request && typeof request.toolCallId === "string" && request.toolCallId.trim()
      ? request.toolCallId.trim().slice(0, 256)
      : undefined;
  const requestId = randomUUID();
  return new Promise((resolve) => {
    const expire = () => finish(cancelElicitation, true);
    const timer = setTimeout(expire, approvalMs);
    const finish = (response: CreateElicitationResponse, expired: boolean) => {
      if (!active.elicitations.delete(requestId)) return;
      clearTimeout(timer);
      signal.removeEventListener("abort", expire);
      resolve(response);
      if (expired) emit({ ...turn, type: "input-expired", requestId });
    };
    active.elicitations.set(requestId, { parsed, finish });
    signal.addEventListener("abort", expire, { once: true });
    try {
      emit({
        ...turn,
        type: "input-requested",
        requestId,
        ...(toolCallId ? { toolCallId } : {}),
        summary: parsed.summary,
        questions: parsed.questions,
      });
    } catch {
      expire();
    }
  });
}

export function resolvePendingAcpPermission(
  active: AcpActiveTurnState | undefined,
  turnId: string | undefined,
  requestId: string,
  decision: ApprovalDecision,
  useAlways = false,
): boolean {
  const pending = active && active.id === turnId ? active.approvals.get(requestId) : undefined;
  if (
    !pending
    || active?.cancelled
    || (decision === "approved" && (useAlways ? !pending.always : !pending.allow))
  ) {
    return false;
  }
  const optionId =
    decision === "approved" ? (useAlways ? pending.always : pending.allow) : pending.reject;
  pending.finish(
    optionId ? { outcome: { outcome: "selected", optionId } } : cancelPermission,
    false,
  );
  return true;
}

export function resolvePendingAcpElicitation(
  active: AcpActiveTurnState | undefined,
  turnId: string | undefined,
  requestId: string,
  answers: Record<string, string[]>,
  skipped: string[],
  cancel: boolean,
): boolean {
  const pending = active && active.id === turnId ? active.elicitations.get(requestId) : undefined;
  if (!pending || active?.cancelled) return false;
  // 先校验并构造响应，校验失败时抛出 InputRequestError 且不销毁挂起状态，允许用户修正后重新提交。
  const response = buildAntigravityElicitationResponse(pending.parsed, answers, skipped, cancel);
  pending.finish(response, false);
  return true;
}

export function expireAcpTurnInteractions(active: AcpActiveTurnState): void {
  for (const pending of active.approvals.values()) pending.finish(cancelPermission, true);
  for (const pending of active.elicitations.values()) pending.finish(cancelElicitation, true);
}
