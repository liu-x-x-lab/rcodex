import {sealOptions} from "./botgroup-review-decision.js";
import type {ReviewOption} from "./botgroup-work-review.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { BOTGROUP_MAX_DELEGATES_PER_TURN, BotGroupValidationError, type BotGroupMemberBinding, type BotGroupTaskOrigin } from "./botgroup-types.js";
import {
  computeAllowedDelegateTargetBotIds,
  getDelegateTargetBlockReason,
} from "./botgroup-action-arbiter.js";
import {
  parseAskUserOptions,
  resolveAutonomousTargetMember,
  truncateHandoffTaskSummary,
} from "./botgroup-autonomous.js";
import {
  validateOnAllSettledSpec,
  type BotGroupWaveAutoForwardSpec,
} from "./botgroup-scheduling-coalesce.js";

export const RCODEX_BOTGROUP_MCP_SERVER_NAME = "rcodex_botgroup";
export interface BotGroupActionContext {
  onAccepted?: () => void;
  onSessionUpdate?: () => void;
  allowDirect?:boolean;
  reviewReminder?:string;
  reviewInput?:{workId:string;revision:number};
  reserve?: (turnId:string,targets:string[],args:Record<string,unknown>)=>Promise<string>;
  groupId: string;
  botId: string;
  members: BotGroupMemberBinding[];
  nameByBotId: Map<string, string>;
  allowDelegate: boolean;
  allowAskUser: boolean;
  /** enforced 模式下因缺少 orchestrate.delegate / approval.request 被拒时标记，以返回 capability_denied / 403。 */
  delegateCapabilityDenied?: boolean;
  askUserCapabilityDenied?: boolean;
  /** 与仲裁器共用纯函数计算的可委派目标白名单，供工具层同步预检。 */
  allowedTargetBotIds?: ReadonlySet<string>;
  /** 本轮允许委派的最大目标数（min(BOTGROUP_MAX_DELEGATES_PER_TURN, remainingHops)）。 */
  maxDelegateCount?: number;
  origin?: BotGroupTaskOrigin;
  allowedVerifyTargets?: ReadonlySet<string>;
  wave?: {
    participantBotIds: readonly string[];
    isExplicitSynthesisTurn: boolean;
    alreadyDispatchedTargets?: ReadonlySet<string>;
  };
}
export type BotGroupAction =
  | { action: "delegate"; receiptId?:string; handoffs: Array<{ to: string; task: string }>; onAllSettled?: BotGroupWaveAutoForwardSpec }
  | { action: "ask_user"; sealed?:ReviewOption[]; review?:{workId:string;revision:number}; question: string; options: string[] };

/** MCP 动作拒绝原因只保留安全枚举，供同回合补偿与诊断使用。 */
export type BotGroupActionToolRejection =
  | "invalid_scope"
  | "capability_denied"
  | "delegate_not_allowed"
  | "ask_user_not_allowed"
  | "invalid_handoffs"
  | "invalid_ask_user"
  | "invalid_review" | "invalid_options" | "invalid_next_action"
  | "review_disabled" | "action_conflict"
  | "unknown_operation"
  | "parallel_branch_active"
  | "duplicate_wave_target"
  | "scheduled_or_verify"
  | "hop_limit";

const REPAIRABLE_REJECTION_CODES = new Set<BotGroupActionToolRejection>([
  "invalid_handoffs",
  "invalid_ask_user", "invalid_review", "invalid_options", "invalid_next_action",
]);

type Turn = BotGroupActionContext & {
  turnId: string;
  expiresAt: number;
  action?: BotGroupAction;
  attempted?: boolean;
  rejection?: BotGroupActionToolRejection;
  rejectedOperation?: string;
  rejectedTargets?: Array<{ botId: string; reason: string }>;
  sessionId?: string;
  closed?: boolean;
  reservation?: {key:string; pending:Promise<string>};
};

// 只在本次群调用的异步链内挂载，普通会话和子任务不能凭请求字段自行开启。
const scope = new AsyncLocalStorage<{ policy: BotGroupActionToolPolicy; turn: Turn }>();
// 仅捕获本轮活动回调，复用 ACP 进程时不沿用旧轮次的异步上下文。
export function actionSessionUpdateListener() {
  return scope.getStore()?.turn.onSessionUpdate;
}

export function actionMcpServers(sessionId: string) {
  const current = scope.getStore();
  return current?.policy.servers(sessionId, current.turn) ?? {};
}

export class BotGroupActionToolPolicy {
  private readonly turns = new Map<string, Turn>();
  private readonly secret = randomBytes(32);
  constructor(private readonly options: { internalUrl: string; now?: () => number }) {}
  private now() {
    return this.options.now?.() ?? Date.now();
  }

  // 长驻 MCP 进程复用会话签名。每轮另需匹配动态提示中的随机编号，旧调用不能落入下一轮。
  private signature(sessionId: string, turn: Turn) {
    return createHmac("sha256", this.secret)
      .update(JSON.stringify([sessionId, turn.groupId, turn.botId]))
      .digest("base64url");
  }

  private bind(sessionId: string, turn: Turn) {
    const now = this.now();
    if (turn.closed || turn.expiresAt <= now) return false;
    if (turn.sessionId) return turn.sessionId === sessionId && this.turns.get(sessionId) === turn;
    for (const [id, item] of this.turns) if (item.expiresAt <= now) this.turns.delete(id);
    if (this.turns.size >= 256 || this.turns.has(sessionId)) return false;
    turn.sessionId = sessionId;
    this.turns.set(sessionId, turn);
    return true;
  }

  private recordRejection(
    turn: Turn,
    code: BotGroupActionToolRejection,
    meta?: { operation?: string; targets?: Array<{ botId: string; reason: string }> },
  ) {
    turn.attempted = true;
    // 同一回合内硬拒绝代表权限/作用域/波次/跳数边界，不能被后续参数错误“洗白”。
    if (!turn.rejection || !REPAIRABLE_REJECTION_CODES.has(code) || REPAIRABLE_REJECTION_CODES.has(turn.rejection)) {
      turn.rejection = code;
      if (meta?.operation) turn.rejectedOperation = meta.operation;
      if (meta?.targets && meta.targets.length > 0) turn.rejectedTargets = meta.targets;
      else if (meta?.operation) delete turn.rejectedTargets;
    }
  }

  private extractRejectedTargets(turn: Turn, rawHandoffs: unknown, reason: string): Array<{ botId: string; reason: string }> {
    if (!Array.isArray(rawHandoffs)) return [];
    const targets: Array<{ botId: string; reason: string }> = [];
    for (const item of rawHandoffs) {
      if (typeof item?.to !== "string" || !item.to.trim()) continue;
      const member = resolveAutonomousTargetMember(item.to, turn.members, turn.nameByBotId, turn.botId);
      targets.push({ botId: member?.botId ?? item.to.trim(), reason });
    }
    return targets;
  }

  // 续聊失效或切号重建时，先关闭旧会话入口，再允许新进程绑定。
  prepareFreshSession() {
    const current = scope.getStore();
    if (current?.policy !== this) return;
    const { turn } = current;
    if (turn.sessionId && this.turns.get(turn.sessionId) === turn) this.turns.delete(turn.sessionId);
    delete turn.sessionId;
    // 工具动作已经在旧会话中通过鉴权并写入内存，续聊失败时仍属于同一回合，不能随会话重建丢失。
    // 若旧会话只有失败调用，则清掉失败标记，让新会话仍可按权限正常重试。
    if (!turn.action) {
      delete turn.rejection;
      delete turn.rejectedOperation;
      delete turn.rejectedTargets;
    }
    delete turn.attempted;
  }

  async run<T extends { sessionId: string }>(
    context: BotGroupActionContext,
    reuseSessionId: string | undefined,
    execute: (turnId: string) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T & {
    toolAction?: BotGroupAction;
    toolRejected?: boolean;
    toolRejection?: BotGroupActionToolRejection;
    toolRejectedOperation?: string;
    toolRejectedTargets?: Array<{ botId: string; reason: string }>;
  }> {
    const turn: Turn = { ...context, turnId: randomUUID(), expiresAt: this.now() + 30 * 60_000 };
    const close = () => {
      turn.closed = true;
      if (turn.sessionId && this.turns.get(turn.sessionId) === turn) this.turns.delete(turn.sessionId);
    };
    if (signal?.aborted) close();
    signal?.addEventListener("abort", close, { once: true });
    try {
      if (reuseSessionId) this.bind(reuseSessionId, turn);
      const result = await scope.run({ policy: this, turn }, () => execute(turn.turnId));
      if (turn.reservation) await turn.reservation.pending.catch(()=>undefined);
      // action 只可能来自本次已鉴权的 turn；即使最终 session ID 因 failover 变化，也必须带回动作。
      if (turn.action) return { ...result, toolAction: turn.action };
      return turn.attempted
        ? {
            ...result,
            toolRejected: true,
            ...(turn.rejection ? { toolRejection: turn.rejection } : {}),
            ...(turn.rejectedOperation ? { toolRejectedOperation: turn.rejectedOperation } : {}),
            ...(turn.rejectedTargets?.length ? { toolRejectedTargets: turn.rejectedTargets } : {}),
          }
        : result;
    } finally {
      close();
      signal?.removeEventListener("abort", close);
    }
  }

  servers(
    sessionId: string,
    turn: Turn,
  ): Record<string, { command: string; args: string[]; env: Record<string, string> }> {
    if (!this.bind(sessionId, turn)) return {};
    const ts = import.meta.url.endsWith(".ts");
    const entry = fileURLToPath(
      new URL(ts ? "./botgroup-action-mcp-server.ts" : "./botgroup-action-mcp-server.js", import.meta.url),
    );
    return {
      [RCODEX_BOTGROUP_MCP_SERVER_NAME]: {
        command: process.execPath,
        args: ts ? ["--import", import.meta.resolve("tsx"), entry] : [entry],
        env: {
          RCODEX_BOTGROUP_ACTION_BASE_URL: this.options.internalUrl,
          RCODEX_BOTGROUP_ACTION_INTERNAL_TOKEN: this.signature(sessionId, turn),
          RCODEX_BOTGROUP_ACTION_SESSION_ID: sessionId,
        },
      },
    };
  }

  submit(sessionId: string, token: string, operation: unknown, args: Record<string, unknown>) {
    const turn = this.turns.get(sessionId);
    if (!turn || turn.expiresAt <= this.now()) return { ok: false, error: "no_active_turn" };
    const expected = Buffer.from(this.signature(sessionId, turn));
    const actual = Buffer.from(token);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      return { ok: false, error: "unauthorized" };
    if (args.turnId !== turn.turnId) return { ok: false, error: "no_active_turn" };
    // 只记录本轮已鉴权调用，过期请求不得影响新轮次的权限。
    turn.attempted = true;
    const reject = (error: BotGroupActionToolRejection, detail: string) => {
      this.recordRejection(turn, error, { operation: String(operation) });
      return { ok: false as const, error, detail };
    };
    const accept = (action: BotGroupAction) => {
      delete turn.rejection;
      delete turn.rejectedOperation;
      delete turn.rejectedTargets;
      turn.action = action;
      turn.onAccepted?.();
    };
    if ("groupId" in args || "botId" in args || "senderBotId" in args) {
      const op = typeof operation === "string" ? operation : undefined;
      this.recordRejection(turn, "invalid_scope", op ? {
        operation: op,
        targets: op === "botgroup_delegate" ? this.extractRejectedTargets(turn, args.handoffs, "invalid_scope") : undefined,
      } : undefined);
      return { ok: false as const, error: "invalid_scope" as const };
    }
    if (operation === "botgroup_delegate") {
      if (!turn.allowDelegate) {
        if (turn.delegateCapabilityDenied) {
          this.recordRejection(turn, "capability_denied", {
            operation: "botgroup_delegate",
            targets: this.extractRejectedTargets(turn, args.handoffs, "capability_denied"),
          });
          return {
            ok: false as const,
            error: "capability_denied" as const,
            statusCode: 403 as const,
            capability: "orchestrate.delegate" as const,
            allowedTargetBotIds: [],
          };
        }
        this.recordRejection(turn, "delegate_not_allowed", {
          operation: "botgroup_delegate",
          targets: this.extractRejectedTargets(turn, args.handoffs, "delegate_not_allowed"),
        });
        return { ok: false as const, error: "delegate_not_allowed" as const, allowedTargetBotIds: [] };
      }
      const availableMemberIds = new Set(turn.members.map((m) => m.botId));
      const eligibilityCtx = {
        senderBotId: turn.botId,
        availableMemberIds,
        origin: turn.origin,
        allowedVerifyTargets: turn.allowedVerifyTargets,
        wave: turn.wave,
      };
      const allowedTargetBotIds = turn.allowedTargetBotIds
        ? new Set(turn.allowedTargetBotIds)
        : computeAllowedDelegateTargetBotIds(eligibilityCtx);
      const validMembers = turn.members
        .filter((m) => allowedTargetBotIds.has(m.botId))
        .map((m) => ({
          handle: m.handle,
          isLead: m.isLead,
          name: turn.nameByBotId.get(m.botId),
        }));
      const maxDelegateCount = Math.min(
        BOTGROUP_MAX_DELEGATES_PER_TURN,
        Math.max(0, turn.maxDelegateCount ?? BOTGROUP_MAX_DELEGATES_PER_TURN),
      );
      if (maxDelegateCount <= 0) {
        this.recordRejection(turn, "hop_limit", {
          operation: "botgroup_delegate",
          targets: this.extractRejectedTargets(turn, args.handoffs, "hop_limit"),
        });
        return { ok: false as const, error: "hop_limit" as const, validMembers, allowedTargetBotIds: [...allowedTargetBotIds], maxDelegateCount: 0 };
      }
      const invalid = {
        ok: false as const,
        error: "invalid_handoffs" as const,
        validMembers,
        allowedTargetBotIds: [...allowedTargetBotIds],
      };
      if (
        !Array.isArray(args.handoffs) ||
        !args.handoffs.length ||
        args.handoffs.length > BOTGROUP_MAX_DELEGATES_PER_TURN
      ) {
        this.recordRejection(turn, "invalid_handoffs", {
          operation: "botgroup_delegate",
          targets: this.extractRejectedTargets(turn, args.handoffs, "invalid_handoffs"),
        });
        return invalid;
      }
      const handoffs: Array<{ to: string; task: string }> = [];
      const seen = new Set<string>();
      for (const item of args.handoffs) {
        if (typeof item?.to !== "string" || typeof item.task !== "string" || !item.task.trim()) {
          this.recordRejection(turn, "invalid_handoffs", {
            operation: "botgroup_delegate",
            targets: this.extractRejectedTargets(turn, args.handoffs, "invalid_handoffs"),
          });
          return invalid;
        }
        const member = resolveAutonomousTargetMember(item.to, turn.members, turn.nameByBotId, turn.botId);
        if (!member) {
          this.recordRejection(turn, "invalid_handoffs", {
            operation: "botgroup_delegate",
            targets: [{ botId: item.to.trim(), reason: "invalid_handoffs" }],
          });
          return invalid;
        }
        const blockReason = getDelegateTargetBlockReason(member.botId, item.task, eligibilityCtx)
          ?? (!allowedTargetBotIds.has(member.botId) ? "invalid_target" : undefined);
        if (blockReason) {
          const code: BotGroupActionToolRejection =
            blockReason === "self_target" || blockReason === "invalid_target" || blockReason === "empty_task" || blockReason === "duplicate_target"
              ? "invalid_handoffs"
              : blockReason;
          this.recordRejection(turn, code, {
            operation: "botgroup_delegate",
            targets: [{ botId: member.botId, reason: code }],
          });
          return {
            ok: false as const,
            error: code,
            rejectedTarget: member.handle,
            validMembers,
            allowedTargetBotIds: [...allowedTargetBotIds],
          };
        }
        if (seen.has(member.botId)) continue;
        seen.add(member.botId);
        handoffs.push({ to: member.handle, task: truncateHandoffTaskSummary(item.task.trim()) });
      }
      if (handoffs.length > maxDelegateCount) {
        this.recordRejection(turn, "hop_limit", {
          operation: "botgroup_delegate",
          targets: this.extractRejectedTargets(turn, args.handoffs, "hop_limit"),
        });
        return {
          ok: false as const,
          error: "hop_limit" as const,
          validMembers,
          allowedTargetBotIds: [...allowedTargetBotIds],
          maxDelegateCount,
        };
      }
      const onAllSettledCheck = validateOnAllSettledSpec({
        raw: args.onAllSettled,
        handoffTargetBotIds: seen,
        senderBotId: turn.botId,
        members: turn.members,
        nameByBotId: turn.nameByBotId,
        eligibilityCtx,
        allowedTargetBotIds,
      });
      if (!onAllSettledCheck.ok) {
        this.recordRejection(turn, "invalid_handoffs", {
          operation: "botgroup_delegate",
          targets: [{ botId: String((args.onAllSettled as { to?: unknown } | undefined)?.to ?? "onAllSettled"), reason: onAllSettledCheck.error }],
        });
        return {
          ok: false as const,
          error: "invalid_handoffs" as const,
          detail: onAllSettledCheck.error,
          validMembers,
          allowedTargetBotIds: [...allowedTargetBotIds],
        };
      }
      if (!turn.reserve && args.handoffs.some(h => h?.review !== undefined)) {
        return reject("review_disabled", "本轮未启用交付评审，请移除 handoffs 中的 review 后重新派单。");
      }
      if (turn.reserve) {
        const key = JSON.stringify(args);
        if (turn.reservation && turn.reservation.key !== key) {
          return reject("action_conflict", "本轮已有派单正在受理，请勿提交其他动作。");
        }
        if (!turn.reservation) {
          const pending = turn.reserve(turn.turnId,[...seen],args).then(receiptId=>{
            if (turn.closed) throw new Error("turn_closed");
            accept({ action: "delegate", handoffs, receiptId, onAllSettled: onAllSettledCheck.spec });
            return receiptId;
          });
          turn.reservation = {key,pending};
          void pending.catch(()=>{ delete turn.reservation; });
        }
        return {ok:false, pending:turn.reservation.pending, resolved:handoffs.map(h=>h.to)};
      }
      accept({
        action: "delegate",
        handoffs,
        ...(onAllSettledCheck.spec ? { onAllSettled: onAllSettledCheck.spec } : {}),
      });
      return {
        ok: true as const,
        status: "accepted" as const,
        resolved: handoffs.map((h) => h.to),
        ...(onAllSettledCheck.spec ? { onAllSettled: { to: onAllSettledCheck.spec.toHandle ?? onAllSettledCheck.spec.toBotId } } : {}),
        ...(onAllSettledCheck.ignoredReason ? { onAllSettledIgnored: onAllSettledCheck.ignoredReason } : {}),
      };
    }
    if (operation !== "botgroup_ask_user") {
      this.recordRejection(turn, "unknown_operation", {
        operation: typeof operation === "string" ? operation : "unknown_operation",
      });
      return { ok: false as const, error: "unknown_operation" as const };
    }
    if (!turn.allowAskUser) {
      if (turn.askUserCapabilityDenied) {
        this.recordRejection(turn, "capability_denied", { operation: "botgroup_ask_user" });
        return {
          ok: false as const,
          error: "capability_denied" as const,
          statusCode: 403 as const,
          capability: "approval.request" as const,
        };
      }
      this.recordRejection(turn, "ask_user_not_allowed", { operation: "botgroup_ask_user" });
      return { ok: false as const, error: "ask_user_not_allowed" as const };
    }
    const options = parseAskUserOptions(args.options);
    if (
      typeof args.question !== "string" ||
      !args.question.trim() ||
      args.question.length > 1200 ||
      !Array.isArray(args.options) ||
      args.options.length > 6 ||
      !args.options.every((o) => typeof o === "string" && o.trim()) ||
      !options ||
      options.length < 2
    ) {
      this.recordRejection(turn, "invalid_ask_user", { operation: "botgroup_ask_user" });
      return { ok: false as const, error: "invalid_ask_user" as const };
    }
    if (turn.reservation) return reject("action_conflict", "本轮已提交派单，不能再发起拍板。");
    const ref = args.review as Record<string, unknown> | undefined;
    if (!turn.reviewInput && (ref !== undefined || args.nextActions !== undefined)) {
      return reject("invalid_review", "当前为普通拍板轮次，不允许传入 review 或 nextActions。请移除这两个字段，仅传 turnId、question、options 重新调用。");
    }
    let sealed: ReviewOption[] | undefined;
    if (turn.reviewInput) {
      if (!ref) return reject("invalid_review", "评审终裁轮次须传入 review，包含 workId、revision 和 purpose。");
      if (ref.workId !== turn.reviewInput.workId) return reject("invalid_review", "review.workId 与当前评审任务不匹配，请使用本轮提供的 workId。");
      if (ref.revision !== turn.reviewInput.revision) return reject("invalid_review", "review.revision 与当前评审版本不匹配，请使用本轮提供的 revision。");
      if (ref.purpose !== "final") return reject("invalid_review", "评审终裁的 review.purpose 必须为 final。");
      if (JSON.stringify(args.options) !== JSON.stringify(options)) {
        return reject("invalid_options", "评审选项必须互不重复且无首尾空白，请核对 options 和选项序号。");
      }
      try { sealed = sealOptions(turn, options, args.nextActions); }
      catch (error) {
        if (!(error instanceof BotGroupValidationError)) throw error;
        return reject("invalid_next_action", "请移除 nextActions，或在允许直派时仅绑定一个有效的 optionIndex、可派成员 to 和非空 task，kind 必须为 delegate。");
      }
    }
    accept({ action: "ask_user", ...(turn.reviewInput ? { review: turn.reviewInput, sealed } : {}), question: args.question.trim(), options });
    return { ok: true as const, status: "accepted" as const };
  }
}
