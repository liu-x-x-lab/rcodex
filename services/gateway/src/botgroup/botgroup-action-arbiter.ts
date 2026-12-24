import type { BotGroupTaskId, BotGroupTaskOrigin } from "./botgroup-types.js";
export type ActionSourceKind = "mcp_tool" | "text_block" | "action_repair" | "auto_infer";

export interface CandidateActionInput {
  source: ActionSourceKind;
  action: "reply" | "delegate" | "ask_user";
  handoffs: Array<{ botId: string; task: string }>;
  question?: string;
  options?: string[];
}

export interface BranchEvidence {
  botId: string;
  intentId: string;
  status: "completed" | "failed" | "passed";
  resultSeq?: number; // 无正文的失败或跳过以意图和状态作证
}
export interface SynthesisEvidence {
  taskId: BotGroupTaskId;
  waveKey: string;
  revision: number;
  turnId: string;
  senderBotId: string;
  consumedThroughSeq: number;
  included: readonly BranchEvidence[]; // 实际提交的最终输入中保留的分支证据
  handledSuggestionIds: readonly string[];
  completedAtSeq?: number; // 免去新一轮汇总还须有成功落盘的有效汇总
}
export interface WaveArbitrationSnapshot {
  taskId: BotGroupTaskId;
  revision: number;
  fanInEnabled: boolean;
  pendingSuggestionIds: readonly string[];
  waveKey: string;
  /** 本波次参与的全部成员 */
  participantBotIds: readonly string[];
  /** 当前仍处于 running / queued 的其他并行分支成员 */
  otherActiveBranchBotIds: readonly string[];
  /** 本波次指定的汇总收口人（如 PM / Lead / 派发发起人） */
  synthesizerBotId?: string;
  /** 仅由协调器授予，不能由候选动作自行声明 */
  isExplicitSynthesisTurn: boolean;
  /** 本波次已向下游派发过的目标集合（防同波多上游重复派同一下游） */
  alreadyDispatchedTargets: ReadonlySet<string>;
  /** 本波次各成员已知的终态结果记录（用于覆盖核验） */
  branchOutcomes: ReadonlyMap<string, BranchEvidence>;
}

export interface ArbitrationContext {
  taskId: BotGroupTaskId;
  origin: BotGroupTaskOrigin;
  autonomousEnabled: boolean;
  senderBotId: string;
  availableMemberIds: ReadonlySet<string>;
  currentHop: number;
  maxHops: number;
  turnInterrupted: boolean;
  recoveryOnly?: boolean;
  planOnly?: boolean;
  wave?: WaveArbitrationSnapshot;
  /** 本轮提示词中本成员实际已读取到的连续消息最大 seq（用于收口覆盖校验） */
  senderConsumedThroughSeq: number;
  synthesis?: SynthesisEvidence;
  remainingHops: number; // 已扣除在途预留
  allowedVerifyTargets?: ReadonlySet<string>;
}

export type DelegateTargetBlockReason =
  | "empty_task"
  | "self_target"
  | "invalid_target"
  | "parallel_branch_active"
  | "duplicate_wave_target"
  | "duplicate_target"
  | "scheduled_or_verify";

export interface DelegateTargetEligibilityContext {
  senderBotId: string;
  availableMemberIds: ReadonlySet<string>;
  origin?: BotGroupTaskOrigin;
  allowedVerifyTargets?: ReadonlySet<string>;
  wave?: {
    participantBotIds: readonly string[];
    isExplicitSynthesisTurn: boolean;
    alreadyDispatchedTargets?: ReadonlySet<string>;
  };
}

/** 计算单个委派目标的确定性拦截原因；工具层预检与仲裁器共用此纯函数防规则漂移。 */
export function getDelegateTargetBlockReason(
  targetBotId: string,
  task: string,
  ctx: DelegateTargetEligibilityContext,
): DelegateTargetBlockReason | undefined {
  if (!task.trim()) return "empty_task";
  if (!ctx.availableMemberIds.has(targetBotId)) return "invalid_target";
  if (targetBotId === ctx.senderBotId) return "self_target";
  // 显式汇总轮允许向本波参与者发起下一轮复审/返工，仅普通并行分支禁止互相派单。
  if (ctx.wave && !ctx.wave.isExplicitSynthesisTurn && ctx.wave.participantBotIds.includes(targetBotId)) {
    return "parallel_branch_active";
  }
  if (ctx.wave?.alreadyDispatchedTargets?.has(targetBotId)) return "duplicate_wave_target";
  if (ctx.origin === "deploy_verify" && !ctx.allowedVerifyTargets?.has(targetBotId)) {
    return "scheduled_or_verify";
  }
  return undefined;
}

/** 返回当前上下文允许委派的目标 botId 集合（与具体任务文案无关）。 */
export function computeAllowedDelegateTargetBotIds(
  ctx: DelegateTargetEligibilityContext,
): Set<string> {
  const allowed = new Set<string>();
  for (const botId of ctx.availableMemberIds) {
    if (!getDelegateTargetBlockReason(botId, "_", ctx)) {
      allowed.add(botId);
    }
  }
  return allowed;
}

export interface ArbitrationDecision {
  effectiveAction: "reply" | "delegate" | "ask_user";
  /** 准予进入 prepareHandoffs 与 Ledger 落盘的最终委派列表 */
  approvedHandoffs: Array<{ botId: string; task: string }>;
  /** 因并行阶段禁止提前派单而被降级为「待汇总建议」的目标（记录供收口人可见，不直接执行） */
  deferredHandoffSuggestions: Array<{ botId: string; task: string; reason: string }>;
  /** ask_user 是否应延后至 Fan-in 汇总轮合并拍板 */
  deferAskUserToFanIn: boolean;
  question?: string;
  options?: string[];
  /** 审计轨迹（供单测与灰度旁路对比） */
  audit: {
    source: ActionSourceKind;
    downgradedReason?: "interrupted" | "autonomous_disabled" | "scheduled_or_verify" | "parallel_branch_active" | "hop_limit" | "duplicate_wave_target" | "invalid_input" | "uncovered" | "stale_wave" | "invalid_target" | "recovery_only" | "plan_only";
    droppedTargets: Array<{ botId: string; reason: string }>;
  };
}

export interface FanInCoverageCheck {
  /** 是否允许免去独立汇总轮（须有有效汇总与全部必需分支的输入证据） */
  canSkipIndependentSynthesis: boolean;
  next: "wait" | "synthesize" | "settled" | "attention";
  /** 尚未被收口人覆盖的分支 ID 列表 */
  uncoveredBranchBotIds: string[];
  /** 应传给独立汇总轮的分支终态摘要索引 */
  settledBranchRefs: BranchEvidence[];
}

export class BotGroupActionArbiter {
  evaluateFanInCoverage(w: WaveArbitrationSnapshot, e?: SynthesisEvidence): FanInCoverageCheck {
    const valid = e && e.taskId === w.taskId && e.waveKey === w.waveKey && e.revision === w.revision &&
      e.turnId && e.senderBotId === w.synthesizerBotId;
    const refs = [...w.branchOutcomes.values()];
    const missing = w.participantBotIds.filter(id => id !== w.synthesizerBotId && !(
      valid && e.included.some(b => {
        const actual = w.branchOutcomes.get(id);
        return actual && b.botId === id && b.intentId === actual.intentId && b.status === actual.status &&
          b.resultSeq === actual.resultSeq && (b.status !== "completed" || !!b.resultSeq);
      })
    ));
    const pending = w.otherActiveBranchBotIds.length || w.participantBotIds.some(id => !w.branchOutcomes.has(id));
    const covered = valid && !missing.length && w.pendingSuggestionIds.every(id => e.handledSuggestionIds.includes(id));
    const next = pending ? "wait" : !w.fanInEnabled || !w.synthesizerBotId ||
      refs.some(b => b.status === "completed" && !b.resultSeq) ? "attention"
      : covered && e?.completedAtSeq ? "settled" : "synthesize";
    return { next, canSkipIndependentSynthesis: next === "settled", uncoveredBranchBotIds: missing, settledBranchRefs: refs };
  }

  arbitrate(c: CandidateActionInput, x: ArbitrationContext): ArbitrationDecision {
    const d: ArbitrationDecision = {
      effectiveAction: "reply",
      approvedHandoffs: [],
      deferredHandoffSuggestions: [],
      deferAskUserToFanIn: false,
      audit: { source: c.source, droppedTargets: [] },
    };
    const dropAll = (targets: ReadonlyArray<{ botId: string }>, reason: string) => {
      for (const item of targets) d.audit.droppedTargets.push({ botId: item.botId, reason });
    };
    const deny = (reason: ArbitrationDecision["audit"]["downgradedReason"]) => {
      d.audit.downgradedReason = reason;
      return d;
    };
    if (x.turnInterrupted) {
      if (c.handoffs.length) dropAll(c.handoffs, "interrupted");
      return deny("interrupted");
    }
    if (!x.autonomousEnabled) {
      if (c.handoffs.length) dropAll(c.handoffs, "autonomous_disabled");
      return deny("autonomous_disabled");
    }
    if (!x.availableMemberIds.has(x.senderBotId)) {
      if (c.handoffs.length) dropAll(c.handoffs, "invalid_target");
      return deny("invalid_target");
    }
    if (c.action === "reply") return d;
    if (x.recoveryOnly && c.action === "delegate") {
      dropAll(c.handoffs, "recovery_only");
      return deny("recovery_only");
    }
    if (x.planOnly && c.action === "delegate") {
      dropAll(c.handoffs, "plan_only");
      return deny("plan_only");
    }
    if (x.origin === "schedule" || (x.origin === "deploy_verify" && c.source === "auto_infer")) {
      if (c.handoffs.length) dropAll(c.handoffs, "scheduled_or_verify");
      return deny("scheduled_or_verify");
    }
    const w = x.wave;
    if (w && w.taskId !== x.taskId) {
      if (c.handoffs.length) dropAll(c.handoffs, "stale_wave");
      return deny("stale_wave");
    }
    const ask = c.action === "ask_user";
    if (ask ? !c.question?.trim() || c.handoffs.length || c.options?.some(o => !o.trim())
      : c.action !== "delegate" || !c.handoffs.length || c.handoffs.length > 3 || c.question) {
      if (c.handoffs.length) dropAll(c.handoffs, "invalid_input");
      return deny("invalid_input");
    }
    const seen = new Set<string>();
    const targets: Array<{ botId: string; task: string }> = [];
    for (const h of c.handoffs) {
      if (seen.has(h.botId)) {
        d.audit.droppedTargets.push({ botId: h.botId, reason: "duplicate_target" });
        continue;
      }
      const blockReason = getDelegateTargetBlockReason(h.botId, h.task, {
        senderBotId: x.senderBotId,
        availableMemberIds: x.availableMemberIds,
        origin: x.origin,
        allowedVerifyTargets: x.allowedVerifyTargets,
        wave: w,
      });
      if (blockReason) {
        d.audit.droppedTargets.push({ botId: h.botId, reason: blockReason });
        continue;
      }
      seen.add(h.botId);
      targets.push(h);
    }
    if (!ask && !targets.length) {
      const reasons = new Set(d.audit.droppedTargets.map((item) => item.reason));
      return deny(
        reasons.has("duplicate_wave_target")
          ? "duplicate_wave_target"
          : reasons.has("parallel_branch_active")
            ? "parallel_branch_active"
            : reasons.has("scheduled_or_verify")
              ? "scheduled_or_verify"
              : "invalid_target",
      );
    }
    if (w && (w.participantBotIds.length > 1 || w.isExplicitSynthesisTurn)) {
      if (!w.isExplicitSynthesisTurn) {
        d.deferAskUserToFanIn = ask;
        d.deferredHandoffSuggestions = targets.filter(h => h.botId !== w.synthesizerBotId)
          .map(h => ({ ...h, reason: "parallel_branch_active" }));
        if (!ask) dropAll(targets, "parallel_branch_active");
        return deny("parallel_branch_active");
      }
      if (
        w.synthesizerBotId !== x.senderBotId
        || !x.synthesis
        || x.synthesis.taskId !== w.taskId
        || x.synthesis.waveKey !== w.waveKey
        || x.synthesis.revision !== w.revision
      ) {
        if (!ask) dropAll(targets, "stale_wave");
        return deny("stale_wave");
      }
      // 当前轮尚未落库，临时占位只用于验证输入覆盖，不能作为已完成证据。
      if (!this.evaluateFanInCoverage(w, { ...x.synthesis, completedAtSeq: 1 }).canSkipIndependentSynthesis) {
        if (!ask) dropAll(targets, "uncovered");
        return deny("uncovered");
      }
    }
    if (!ask && (x.currentHop >= x.maxHops || targets.length > x.remainingHops)) {
      dropAll(targets, "hop_limit");
      return deny("hop_limit");
    }
    return { ...d, effectiveAction: c.action, approvedHandoffs: targets, question: c.question, options: c.options };
  }
}
