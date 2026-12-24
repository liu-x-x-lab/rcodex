import type { ApprovalStore } from "../approval-store.js";
import type { SessionStore } from "../session-store.js";
import type { SessionEventPublisher } from "../session/session-event-publisher.js";
import type { ComputerUseSnapshot, HumanInputRisk } from "./computer-use-session.js";
import { sanitizeCompletionSummary } from "./computer-use-provider-adapter.js";

export interface ComputerUseUpdatedEvent {
  type: "computer-use-updated";
  timestamp: string;
  payload: {
    gatewaySessionId: string;
    taskBotId?: string;
    threadId?: string;
    snapshot: ComputerUseSnapshot;
  };
}

export function sanitizeComputerUseSnapshot(snapshot: ComputerUseSnapshot): ComputerUseSnapshot {
  const summary = snapshot.status === "completed" ? sanitizeCompletionSummary(snapshot.summary) : undefined;
  return {
    sessionId: snapshot.sessionId,
    gatewaySessionId: snapshot.gatewaySessionId,
    status: snapshot.status,
    control: snapshot.control,
    expiresAt: snapshot.expiresAt,
    sensitiveInput: snapshot.sensitiveInput,
    ...(snapshot.reason ? { reason: snapshot.reason } : {}),
    ...(summary ? { summary } : {}),
  };
}

const riskText: Record<HumanInputRisk, string> = { login: "需要登录", mfa: "需要身份验证", captcha: "需要验证码",
  payment: "需要确认付款", download: "需要确认下载", user_request: "已暂停，等待接管" };
// 仅投影固定结构和风险枚举；租约、输入正文和画面永远不进入普通会话历史。
export function computerUseSessionBridge(gatewaySessionId: string, computerSessionId: string,
  store: SessionStore, approvals: ApprovalStore,
  publisher: Pick<SessionEventPublisher, "emitApprovalRequested" | "emitApprovalResolved"> & {
    emitComputerUseUpdated?: (snapshot: ComputerUseSnapshot) => void;
  }) {
  let approvalId: string | undefined;
  return {
    onState(snapshot: ComputerUseSnapshot): void {
      if (snapshot.gatewaySessionId !== gatewaySessionId || snapshot.sessionId !== computerSessionId) return;
      const sanitized = sanitizeComputerUseSnapshot(snapshot);
      store.updateComputerUseSnapshot(gatewaySessionId, sanitized);
      if (approvalId && snapshot.status !== "waiting_user") {
        const approved = snapshot.status === "user_control";
        const resolved = approvals.getApprovalById(approvalId)?.status === "pending"
          ? approvals.resolveApproval(approvalId, approved ? "approved" : "rejected") : undefined;
        if (resolved) publisher.emitApprovalResolved(gatewaySessionId, resolved, approved ? "approved" : "rejected");
        approvalId = undefined;
      }
      publisher.emitComputerUseUpdated?.(sanitized);
    },
    onHumanInput(risk: HumanInputRisk): void {
      const request = approvals.createApproval({ sessionId: gatewaySessionId, itemId: computerSessionId,
        summary: "浏览器任务需要人工接管", reason: riskText[risk], source: "event",
        requestMethod: "computer-use-human-input", sourceEventType: "computer-use-human-input",
        permissionMetadata: { allowedDecisions: ["approved", "rejected"] } });
      approvalId = request.id; publisher.emitApprovalRequested(gatewaySessionId, request);
    },
  };
}
