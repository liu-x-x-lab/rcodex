import type { BotGroupQueuedSummary } from "./botgroup-delivery.js";
import type {
  BotGroupLiveMemberActivity,
  BotGroupMemberPublicView,
  BotGroupMemberSessionBinding,
  BotGroupSessionSummary,
} from "./botgroup-types.js";

export function buildEffectiveLiveActivities(
  groupId: string,
  activities: Iterable<BotGroupLiveMemberActivity>,
  queues: ReadonlyMap<string, BotGroupQueuedSummary>,
  members?: readonly BotGroupMemberPublicView[],
): BotGroupLiveMemberActivity[] {
  const effective = new Map([...activities].map((activity) => [activity.botId, activity]));
  for (const [botId, queue] of queues) {
    const activity = effective.get(botId);
    if (activity) {
      // 待办只补充数量，不替换在途轮次的状态、会话 ID 或来源消息。
      effective.set(botId, { ...activity, queuedCount: queue.count });
      continue;
    }
    const member = members?.find((item) => item.botId === botId);
    effective.set(botId, {
      groupId,
      botId,
      botName: member?.name ?? botId,
      botAvatar: member?.avatar,
      role: member?.role,
      model: member?.model,
      stage: "chat",
      status: "queued",
      ...(queue.count > 1 ? { queuedCount: queue.count - 1 } : {}),
      label: "排队等待执行…",
      sourceMessageSeqs: queue.sourceMessageSeqs,
      updatedAt: queue.updatedAt,
    });
  }
  return [...effective.values()];
}

function queuedTaskCount(activity: BotGroupLiveMemberActivity): number {
  return (activity.status === "queued" ? 1 : 0) + (activity.queuedCount ?? 0);
}

export function summarizeGroupLiveActivities(activities: readonly BotGroupLiveMemberActivity[]) {
  const running = activities.filter((item) => item.status !== "queued");
  const approval = running.find((item) => item.status === "waiting_approval");
  const waitingInput = running.find((item) => item.status === "waiting_input");
  const queuedWorkerCount = activities.reduce((count, activity) => count + queuedTaskCount(activity), 0);
  const active = running.length > 0 ? running : activities;
  const names = active.slice(0, 2).map((item) => item.botName).join("、");
  const suffix = queuedWorkerCount > 0 ? `（另有 ${queuedWorkerCount} 项排队）` : "";
  let activeWorkerSummary: string | undefined;
  if (approval) {
    activeWorkerSummary = `待你审批：${approval.botName} 请求执行敏感操作`;
  } else if (waitingInput) {
    activeWorkerSummary = `待你回答：${waitingInput.botName} 请求补充信息`;
  } else if (running.length === 1) {
    activeWorkerSummary = `${names} · ${running[0]!.label || "正在处理…"}${suffix}`;
  } else if (running.length > 1) {
    activeWorkerSummary = `${names} 等 ${running.length} 位成员协作中…${suffix}`;
  } else if (active.length > 0) {
    activeWorkerSummary = active.length === 1
      ? `${names} · 排队等待执行…`
      : `${names} 等 ${active.length} 位排队中…`;
  }
  return {
    activeWorkerCount: activities.length,
    activeWorkerSummary,
    pendingApprovalCount: running.filter((item) => item.status === "waiting_approval").length,
    pendingInputCount: running.filter((item) => item.status === "waiting_input").length,
    runningWorkerCount: running.length,
    queuedWorkerCount,
  };
}

export function projectQueuedGroupSessions(
  entries: Map<string, BotGroupSessionSummary>,
  activities: readonly BotGroupLiveMemberActivity[],
  bindings: Readonly<Record<string, BotGroupMemberSessionBinding>>,
  members: ReadonlyMap<string, { handle: string; role: BotGroupSessionSummary["botRole"] }>,
  bots: ReadonlyMap<string, { name: string; provider: BotGroupSessionSummary["provider"]; model?: string }>,
): void {
  for (const live of activities) {
    const count = queuedTaskCount(live);
    const sessionId = live.sessionId?.trim() || bindings[live.botId]?.sessionId?.trim();
    const entry = sessionId ? entries.get(sessionId) : undefined;
    if (entry) {
      if (count === 0) continue;
      if (live.status === "queued" && !["running", "starting", "waiting_approval", "waiting_input"].includes(entry.status)) {
        entry.status = "queued";
      }
      entry.queuedTaskCount = count;
      if (live.updatedAt > entry.updatedAt) entry.updatedAt = live.updatedAt;
      continue;
    }
    const pendingId = `queued:${live.botId}`;
    const member = members.get(live.botId);
    const bot = bots.get(live.botId);
    entries.set(pendingId, {
      sessionId: pendingId,
      botId: live.botId,
      botName: bot?.name ?? member?.handle ?? live.botName,
      botHandle: member?.handle ?? live.botId,
      botRole: member?.role ?? live.role,
      provider: bot?.provider,
      model: live.model ?? bot?.model,
      status: live.status === "running" ? "starting" : live.status,
      isCurrentBinding: true,
      isPendingSession: true,
      turnCount: 0,
      ...(count > 0 ? { queuedTaskCount: count } : {}),
      startedAt: live.startedAt,
      updatedAt: live.updatedAt,
    });
  }
}
