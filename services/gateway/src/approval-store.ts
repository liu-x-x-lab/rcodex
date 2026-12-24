import { randomUUID } from "node:crypto";
import {
  buildApprovalRuleCommandPreview,
  type ApprovalDecision,
  type ApprovalPermissionMetadata,
  type ApprovalRequest,
  type ApprovalRule,
} from "./approval.js";
import {
  approvalRequestStableKey,
  deduplicateApprovalRules,
} from "./approval-dedupe.js";
import { normalizeWorkspacePath } from "./workspace-path.js";

function nowIso(): string {
  return new Date().toISOString();
}

function preferNonEmpty(next: string | undefined, current: string | undefined): string | undefined {
  return next?.trim() ? next : current;
}

export interface CreateApprovalInput {
  sessionId: string;
  threadId?: string;
  turnId?: string;
  itemId?: string;
  backendRequestId?: string | number;
  summary: string;
  reason: string;
  source: "stdout" | "stderr" | "event";
  requestMethod?: string;
  command?: string;
  cwd?: string;
  sourceEventType?: string;
  rawEvent?: string;
  permissionMetadata?: ApprovalPermissionMetadata;
  autoApproved?: boolean;
}

export class ApprovalStore {
  private readonly approvals = new Map<string, ApprovalRequest>();
  private readonly rules = new Map<string, ApprovalRule>();

  constructor(
    seedApprovals: ApprovalRequest[] = [],
    seedRules: ApprovalRule[] = [],
    private readonly onSessionChange?: (sessionId: string, approvals: ApprovalRequest[]) => void,
    private readonly onRulesChange?: (rules: ApprovalRule[]) => void,
  ) {
    for (const approval of seedApprovals) {
      this.approvals.set(approval.id, approval);
    }

    const deduplicatedRules = deduplicateApprovalRules(seedRules);
    for (const rule of deduplicatedRules.rules) {
      this.rules.set(rule.id, rule);
    }
    // 旧版本曾按命令生成多条同范围规则；启动时一次性收敛并覆盖持久化文件。
    if (deduplicatedRules.changed) {
      this.onRulesChange?.(this.listRules());
    }
  }

  pendingSessionIds(): Set<string> {
    const ids = new Set<string>();
    for (const approval of this.approvals.values()) if (approval.status === "pending") ids.add(approval.sessionId);
    return ids;
  }

  listApprovalsBySession(sessionId: string): ApprovalRequest[] {
    return Array.from(this.approvals.values()).filter((approval) => approval.sessionId === sessionId);
  }

  getApprovalById(approvalId: string): ApprovalRequest | undefined {
    return this.approvals.get(approvalId);
  }

  getPendingApprovalBySession(sessionId: string): ApprovalRequest | undefined {
    return this.listApprovalsBySession(sessionId).find((approval) => approval.status === "pending");
  }

  listRules(): ApprovalRule[] {
    return Array.from(this.rules.values());
  }

  findMatchingRule(input: {
    workspacePath: string;
    requestMethod?: string;
    command?: string;
  }): ApprovalRule | undefined {
    const workspacePath = normalizeWorkspacePath(input.workspacePath);
    const requestMethod = input.requestMethod ?? "";

    return this.listRules().find((rule) => {
      if (rule.workspacePath !== workspacePath) {
        return false;
      }
      // `总是允许` 当前按“同项目 + 同请求类型”生效。
      // 这里故意不再比较命令指纹，避免命令参数稍有变化就完全失去复用价值。
      return rule.requestMethod === requestMethod;
    });
  }

  createRule(input: {
    workspacePath: string;
    requestMethod?: string;
    command?: string;
  }): ApprovalRule {
    const workspacePath = normalizeWorkspacePath(input.workspacePath);
    const existing = this.findMatchingRule({
      ...input,
      workspacePath,
    });
    if (existing) {
      return existing;
    }

    const rule: ApprovalRule = {
      id: randomUUID(),
      workspacePath,
      requestMethod: input.requestMethod ?? "",
      // 自动授权已经不按命令精确匹配，但仍然要把来源命令留下来，
      // 方便诊断页默认展示这条规则最初是因为什么操作创建的。
      commandPreview: buildApprovalRuleCommandPreview(input.command),
      createdAt: nowIso(),
    };

    this.rules.set(rule.id, rule);
    this.onRulesChange?.(this.listRules());
    return rule;
  }

  deleteRule(ruleId: string): boolean {
    const deleted = this.rules.delete(ruleId);
    if (deleted) {
      this.onRulesChange?.(this.listRules());
    }
    return deleted;
  }

  createApproval(input: CreateApprovalInput): ApprovalRequest {
    const stableKey = approvalRequestStableKey(input);
    const existing = stableKey
      ? this.listApprovalsBySession(input.sessionId).find((approval) => (
          approval.status === "pending"
          && approvalRequestStableKey(approval) === stableKey
        ))
      : undefined;
    if (existing) {
      const mergedApproval: ApprovalRequest = {
        ...existing,
        threadId: preferNonEmpty(input.threadId, existing.threadId),
        turnId: preferNonEmpty(input.turnId, existing.turnId),
        itemId: preferNonEmpty(input.itemId, existing.itemId),
        summary: preferNonEmpty(input.summary, existing.summary) ?? existing.summary,
        reason: preferNonEmpty(input.reason, existing.reason) ?? existing.reason,
        source: input.source,
        requestMethod: preferNonEmpty(input.requestMethod, existing.requestMethod),
        command: preferNonEmpty(input.command, existing.command),
        cwd: preferNonEmpty(input.cwd, existing.cwd),
        sourceEventType: preferNonEmpty(input.sourceEventType, existing.sourceEventType),
        rawEvent: preferNonEmpty(input.rawEvent, existing.rawEvent),
        permissionMetadata: input.permissionMetadata ?? existing.permissionMetadata,
        autoApproved: existing.autoApproved || input.autoApproved || false,
      };
      this.approvals.set(existing.id, mergedApproval);
      this.notifySessionChange(existing.sessionId);
      return mergedApproval;
    }

    const approval: ApprovalRequest = {
      id: randomUUID(),
      sessionId: input.sessionId,
      threadId: input.threadId,
      turnId: input.turnId,
      itemId: input.itemId,
      backendRequestId: input.backendRequestId,
      status: "pending",
      summary: input.summary,
      reason: input.reason,
      source: input.source,
      requestMethod: input.requestMethod,
      command: input.command,
      cwd: input.cwd,
      sourceEventType: input.sourceEventType,
      rawEvent: input.rawEvent,
      permissionMetadata: input.permissionMetadata,
      autoApproved: input.autoApproved ?? false,
      createdAt: nowIso(),
    };

    this.approvals.set(approval.id, approval);
    this.notifySessionChange(approval.sessionId);
    return approval;
  }

  resolveApproval(approvalId: string, decision: ApprovalDecision, note?: string): ApprovalRequest | undefined {
    const existingApproval = this.approvals.get(approvalId);

    if (!existingApproval) {
      return undefined;
    }

    const resolvedApproval: ApprovalRequest = {
      ...existingApproval,
      status: decision,
      resolvedAt: nowIso(),
      decisionNote: note,
    };

    this.approvals.set(approvalId, resolvedApproval);
    this.notifySessionChange(resolvedApproval.sessionId);
    return resolvedApproval;
  }

  deleteBySession(sessionId: string): void {
    for (const approval of this.listApprovalsBySession(sessionId)) {
      this.approvals.delete(approval.id);
    }
    this.notifySessionChange(sessionId);
  }

  private notifySessionChange(sessionId: string): void {
    this.onSessionChange?.(sessionId, this.listApprovalsBySession(sessionId));
  }
}
