import { approvalCategory, outputPhase, pushContent, pushText, type PushDetail } from "./push-text-sanitizer.js";
import type { DetailMode } from "./push-device-store.js";
import { createHash } from "node:crypto";
import { PushDeviceStore, validId, type TargetType } from "./push-device-store.js";
import type { ServerMessage } from "./protocol.js";

const copy = {
  waiting_approval: ["approval_requested", "approval", "需要你的审批", "有 1 项操作等待确认，点击查看"],
  waiting_decision: ["botgroup_ask_user", "ask", "协作群等待拍板", "有新的方案选项待确认，点击处理"],
  completed: ["task_finished", "task", "任务已完成", "后台任务已结束，点击查看结果"],
  failed: ["task_failed", "task", "任务执行中断", "有任务执行异常，点击查看详情"],
} as const;
// 隐私模式和缺少主体时始终使用通用标题。
const titles = { session: "会话任务", taskbot: "智能体任务", botgroup: "协作群任务" };
const labels = {
  running: "任务进行中",
  waiting_approval: "等待审批",
  waiting_decision: "等待拍板",
  completed: "已完成",
  failed: "执行中断",
};
type Status = keyof typeof labels;
interface Identity {
  installationId: string;
  installationSecret: string;
  gatewayId?: string;
}
type Target = { deviceToken: string; environment: string };
const digest = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 40);
function remember<T>(map: Map<string, T>, key: string, value: T, limit = 64) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value!);
}

function count(value?: number) {
  return value && Number.isInteger(value) && value > 0 ? Math.min(value, 99) : undefined;
}

type LivePayload = {
  liveActivity: {
    attributes?: { spaceName?: string };
    contentState: { stepText?: string; actorName?: string; activeWorkers?: number; pendingCount?: number;
      stepCurrent?: number; stepTotal?: number };
  };
};

// 每个批次独立构建，降级只改本批载荷，保留事件时间戳和设备绑定。
function legacyPayload(payload: object) {
  if (!("liveActivity" in payload)) return false;
  const { attributes, contentState: state } = (payload as LivePayload).liveActivity;
  const long = state.stepText && [...state.stepText].length > 48;
  if (!attributes?.spaceName && !state.actorName && !state.activeWorkers && !state.pendingCount &&
      state.stepCurrent === undefined && !long) return false;
  if (attributes) delete attributes.spaceName;
  delete state.actorName;
  delete state.activeWorkers;
  delete state.pendingCount;
  delete state.stepCurrent;
  delete state.stepTotal;
  if (long) state.stepText = pushText(state.stepText, 48);
  return true;
}

export class ApnsPushService {
  private relayL2BlockedUntil = 0;
  private pendingApprovals = new Map<string, Map<string, string>>();
  private active = new Map<string, { id: string; at: number }>();
  private recent = new Map<string, number>();
  private rates = new Map<string, number[]>();
  private ended = new Map<string, { at: number; startedAt?: number; status: "completed" | "failed" }>();
  private startedAt = new Map<string, number>();
  private planMeta = new Map<string, { completed: number; total: number; currentStep: string }>();
  private steps = new WeakMap<object, { at: number; stamp: number; status: Status; pendingCount?: number }>();
  private queues = new Map<string, Promise<void>>();
  private pending = 0;
  private endpoint?: URL;
  constructor(
    readonly store: PushDeviceStore,
    url: string | undefined,
    private identity: () => Promise<Identity>,
    private request: typeof fetch = fetch,
    private now = Date.now,
    private resolveTaskBotName?: (id: string) => Promise<string | undefined>,
    private resolveGroupName?: (id: string) => Promise<string | undefined>,
    private runningChats?: (id: string) => number,
  ) {
    if (url && new URL(url).protocol === "https:") this.endpoint = new URL("/relay/push/apns", url);
  }
  get configured() {
    return !!this.endpoint;
  }
  presence(connection: string, id?: string) {
    if (validId(id)) remember(this.active, connection, { id, at: this.now() });
    else this.active.delete(connection);
  }
  session(
    message: ServerMessage,
    lookup: (id: string) => { internalOrigin?: string; title?: string; workspacePath?: string } | undefined,
    bot: (id: string) => string | undefined,
  ) {
    if (
      !this.configured ||
      ![
        "session-started",
        "session-status",
        "session-output",
        "session-plan-updated",
        "approval-requested",
        "approval-resolved",
        "session-finished",
      ].includes(message.type)
    )
      return;
    if (
      message.type === "session-output" &&
      !this.store.activities().length
    )
      return;
    const id =
      (message.type === "session-started" || message.type === "session-finished" || message.type === "session-status")
        ? message.payload.session.id
        : (message.sessionId ??
          ("sessionId" in message.payload && typeof message.payload.sessionId === "string"
            ? message.payload.sessionId
            : undefined));
    if (!id) return;
    const session =
      message.type === "session-finished" ||
      message.type === "session-started" ||
      message.type === "session-status"
        ? message.payload.session
        : lookup(id);
    if (!session || session.internalOrigin === "botgroup" || session.internalOrigin === "ai-draft") return;
    const owner = session.internalOrigin ? bot(id) : undefined;
    if (session.internalOrigin === "taskbot" && !owner) return;
    const type = owner ? "taskbot" : "session";
    const key = type + ":" + (owner ?? id);
    const spaceName = owner ? undefined : session.workspacePath?.split(/[\\/]/).filter(Boolean).at(-1);
    const detail: PushDetail = owner ? {} : {
      title: session.title?.trim() || spaceName, spaceName,
    };
    let approvals = this.pendingApprovals.get(key);
    // 同一智能体可并行多个对话，开始或结束只清理本会话的审批。
    const prefix = id + "\0";
    if (approvals && (message.type === "session-started" || message.type === "session-finished")) {
      for (const item of approvals.keys()) if (item.startsWith(prefix)) approvals.delete(item);
      if (!approvals.size) this.pendingApprovals.delete(key);
    }
    if (message.type === "session-started" && !approvals?.size) {
      this.planMeta.delete(key);
      remember(this.startedAt, key, Math.floor(this.now() / 1000));
    }
    if (message.type === "session-plan-updated") {
      const steps = message.payload.steps;
      if (steps.length && steps.length <= 512) {
        const current = steps.find(step => step.status === "inProgress") ?? steps.find(step => step.status === "pending");
        remember(this.planMeta, key, {
          total: steps.length,
          completed: steps.filter(step => step.status === "completed").length,
          currentStep: pushText(current?.step, 72, ""),
        });
      } else this.planMeta.delete(key);
    }
    const emit = (s: Status, alert = true) => this.notify(type, owner ?? id, s, alert, labels[s], detail);
    if (message.type === "approval-requested") {
      const approval = message.payload.approval;
      approvals ??= new Map<string, string>();
      remember(approvals, prefix + approval.id, approvalCategory(approval));
      remember(this.pendingApprovals, key, approvals);
    } else if (message.type === "approval-resolved") {
      if (!approvals?.delete(prefix + message.payload.approval.id)) return;
      if (!approvals.size) this.pendingApprovals.delete(key);
    }
    // 审批期间输出和计划更新不能把锁屏状态提前改回运行中。
    if (approvals?.size) {
      if (message.type !== "approval-requested" && message.type !== "approval-resolved" &&
          message.type !== "session-started" && message.type !== "session-finished") return;
      detail.pendingCount = approvals.size;
      detail.approval = [...approvals.values()].at(-1);
      return emit("waiting_approval", message.type === "approval-requested");
    }
    if (message.type === "session-output") {
      const phase = outputPhase(message.payload.eventType, message.payload.jsonPayload?.command);
      return this.notify(type, owner ?? id, "running", false, phase, detail);
    }
    if (message.type === "session-finished") {
      const status = message.payload.status;
      if (status === "completed" || status === "failed") emit(status);
      else if (status === "cancelled") emit("failed", false);
      this.planMeta.delete(key);
      this.startedAt.delete(key);
      return;
    }
    if (message.type !== "session-status" || message.payload.status === "running") return emit("running");
  }

  // 短任务可能在手机回传更新令牌之前结束，补发终态，避免锁屏卡片停在运行中。
  bound(targetType: TargetType, targetId: string) {
    const end = this.ended.get(targetType + ":" + targetId);
    if (end && this.now() - end.at < 300000) this.notify(targetType, targetId, end.status, false);
  }

  notify(
    targetType: TargetType,
    targetId: string,
    status: Status,
    alert = true,
    phaseLabel = labels[status],
    detail: PushDetail = {},
  ) {
    if (!this.endpoint || !validId(targetId) || !this.store.devices().length) return;
    const now = this.now(),
      key = targetType + ":" + targetId;
    const terminal = status === "completed" || status === "failed";
    const seconds = Math.floor(now / 1000);
    if (status === "running" && !this.startedAt.has(key)) remember(this.startedAt, key, seconds);
    const startedAtEpochSec = this.startedAt.get(key) ?? (terminal && !alert ? this.ended.get(key)?.startedAt : undefined);
    const plan = this.planMeta.get(key);
    const stepCurrent = plan?.completed ?? detail.stepCurrent;
    const stepTotal = plan?.total ?? detail.stepTotal;
    const progress = stepTotal && stepCurrent !== undefined ? Math.floor(100 * stepCurrent / stepTotal) : undefined;
    const workers = count(detail.activeWorkers);
    const pendingCount = count(detail.pendingCount ?? detail.optionCount);
    const content = pushContent(status, detail, plan,
      startedAtEpochSec === undefined ? undefined : Math.max(0, seconds - startedAtEpochSec));
    if (terminal) {
      this.startedAt.delete(key);
      this.planMeta.delete(key);
    }
    // 仅摘要通知与远程启动需要查名，普通输出帧不读配置文件。
    let name: Promise<string> | undefined;
    const subject = () => name ??= (async () => {
      try {
        const title = targetType === "taskbot" && this.resolveTaskBotName ? await this.resolveTaskBotName(targetId)
          : targetType === "botgroup" ? detail.groupName ?? (this.resolveGroupName && await this.resolveGroupName(targetId))
          : detail.title;
        return pushText(title, 48, titles[targetType]);
      } catch {
        console.warn("[push] 任务名称不可用");
        return titles[targetType];
      }
    })();
    const attributes = async (mode: DetailMode, gatewayId?: string) => {
      const title = mode === "private" ? titles[targetType] : await subject();
      const space = mode === "summary" ? pushText(detail.spaceName, 24, "") : "";
      return { targetType, targetId, title, gatewayId,
        ...(space && space !== title && detail.spaceName !== detail.title ? { spaceName: space } : {}) };
    };
    const foreground = (id: string) =>
      [...this.active.values()].some((c) => c.id === id && now - c.at < 30000);
    // 群空闲快照也会触发 completed，仅为有对应开始记录的任务发结束提醒。
    if (alert && status !== "running" && !(targetType === "botgroup" && status === "completed" && startedAtEpochSec === undefined)) {
      const [eventType, prefix, title, body] = copy[status];
      const collapseId = prefix + ":" + (targetId.length > 54 ? digest(targetId) : targetId);
      const notificationKey =
        status === "waiting_approval" && targetId.length <= 88 ? "pending:" + targetId : collapseId;
      if (now - (this.recent.get(collapseId) ?? -Infinity) >= 3000) {
        const batches: Record<DetailMode, Target[]> = { summary: [], private: [] };
        for (const d of this.store.devices()) {
          if (foreground(d.deviceId)) continue;
          const times = (this.rates.get(d.deviceId) ?? []).filter((t) => now - t < 60000);
          if (times.length >= 15) continue;
          remember(this.rates, d.deviceId, [...times, now], 64);
          batches[d.detailMode].push({ deviceToken: d.deviceToken, environment: d.environment });
        }
        for (const mode of ["summary", "private"] as const) {
          const targets = batches[mode];
          if (!targets.length) continue;
          remember(this.recent, collapseId, now);
          this.enqueue("alert:" + key, targets, mode, async (gatewayId) => ({
            pushType: "alert",
            collapseId,
            priority: 10,
            expirationEpochSec: Math.floor(now / 1000) + 3600,
            alert: {
              title: mode === "private" ? title : pushText(await subject() + " · " + content.suffix, 64, title),
              body: mode === "private" ? body : pushText(content.body, 120, body),
              sound: "default",
              route: { eventType, targetType, targetId, notificationKey, gatewayId },
            },
          }));
        }
      }
    }
    const devices = this.store.devices();
    const phase = status === "running" && targetType === "botgroup"
      ? workers ? workers + "人协作" : detail.memberName ? pushText(detail.memberName, 24) + " · 处理中" : "协作处理中"
      : phaseLabel;
    const groups = new Map<string, Target[]>();
    const starts = this.store.startsFor(targetType, targetId);
    if (terminal) {
      if (starts.length) remember(this.ended, key, { at: now, status, startedAt: startedAtEpochSec }, 64);
      this.store.finish(targetType, targetId);
    } else this.ended.delete(key);
    const fresh =
      terminal || this.pending >= 64 ? [] : this.store.reserveStarts(targetType, targetId, foreground);
    for (const a of [...this.store.activities().filter((a) => a.tokenKind === "update"), ...fresh]) {
      if (a.targetId !== targetId || a.targetType !== targetType) continue;
      const token = a.activityPushToken;
      const prev = this.steps.get(a);
      const mode = devices.find(d => d.deviceId === a.deviceId)?.detailMode ?? "private";
      const visibleCount = mode === "summary" ? pendingCount : undefined;
      if (
        prev &&
        (prev.status === "completed" ||
          prev.status === "failed" ||
          (prev.status === status && prev.pendingCount === visibleCount && now - prev.at < (status === "running" ? 8000 : 3000)))
      )
        continue;
      if (a.tokenKind === "start" && (prev || terminal)) continue;
      // ActivityKit 按秒判序，同秒的审批和终态也必须晚于上一帧。
      const start = starts.find((r) => r.deviceId === a.deviceId);
      const stamp = Math.max(
        Math.floor(now / 1000),
        this.ended.has(key) ? Math.floor(this.ended.get(key)!.at / 1000) + 1 : 0,
        (prev?.stamp ?? (start ? Math.floor(start.updatedAt / 1000) : 0)) + 1,
      );
      this.steps.set(a, { at: now, stamp, status, pendingCount: visibleCount });
      const event = a.tokenKind === "start" ? "start" : terminal ? "end" : "update";
      const group = event + ":" + stamp + ":" + mode;
      const targets = groups.get(group) ?? [];
      targets.push({ deviceToken: token, environment: a.environment });
      groups.set(group, targets);
    }
    for (const [group, targets] of groups) {
      const [event, ts, privacy] = group.split(":");
      const mode = privacy === "summary" ? "summary" : "private";
      const timestamp = Number(ts);
      for (let i = 0; i < targets.length; i += 20)
        this.enqueue(
          "live:" + key,
          targets.slice(i, i + 20),
          mode,
          async (gatewayId) => ({
            pushType: "liveactivity",
            priority: status === "running" && event === "update" ? 5 : 10,
            liveActivity: {
              event,
              timestamp,
              ...(terminal ? { dismissalDate: timestamp + 1800 } : {}),
              ...(event === "start"
                ? {
                    attributesType: "RcodexTaskAttributes",
                    attributes: await attributes(mode, gatewayId),
                  }
                : {}),
              contentState: {
                status, progress, startedAtEpochSec, updatedAtEpochSec: timestamp,
                phaseLabel: mode === "private" ? labels[status] : pushText(phase, 32, labels[status]),
                ...(mode === "summary" ? {
                  stepText: content.step ? pushText(content.step, 72) : undefined,
                  actorName: pushText(detail.memberName, 20, "") || undefined,
                  activeWorkers: workers ?? (targetType === "taskbot" && !terminal ? count(this.runningChats?.(targetId)) : undefined),
                  pendingCount, stepCurrent, stepTotal,
                } : {}),
              },
            },
          }),
          terminal,
          event === "start"
            ? () => {
                const devices = this.store.devices();
                const bound = this.store.activities();
                return this.store
                  .startsFor(targetType, targetId)
                  .filter(
                    (a) =>
                      devices.some(
                        (d) => d.deviceId === a.deviceId && d.liveActivityStartToken === a.activityPushToken,
                      ) &&
                      !bound.some(
                        (b) =>
                          b.deviceId === a.deviceId && b.targetType === targetType && b.targetId === targetId,
                      ),
                  );
              }
            : undefined,
        );
    }
  }

  // 同目标串行发送，发送前再核对注册表，注销后不发送排队中的通知。
  private enqueue(
    key: string,
    targets: Target[],
    mode: DetailMode,
    build: (gatewayId?: string) => Promise<object>,
    end = false,
    starts?: () => ReturnType<PushDeviceStore["startsFor"]>,
  ) {
    if (this.pending >= 64) {
      console.warn("[push] 队列已满");
      return;
    }
    this.pending++;
    const live = key.startsWith("live:");
    const bindings = () =>
      live
        ? [...this.store.activities(), ...(starts?.() ?? [])]
            .filter((a) => key === "live:" + a.targetType + ":" + a.targetId)
            .map((a) => [a.activityPushToken, a] as const)
        : this.store.devices().map((d) => [d.deviceToken, d] as const);
    const original = new Map<string, object>(bindings());
    const stillBound = () =>
      new Set(
        bindings()
          .filter(([token, row]) => original.get(token) === row)
          .map(([token]) => token),
      );
    const next = (this.queues.get(key) ?? Promise.resolve())
      .then(async () => {
        const auth = await this.identity();
        const payload = await build(validId(auth.gatewayId) ? auth.gatewayId : undefined);
        if (this.now() < this.relayL2BlockedUntil) legacyPayload(payload);
        const send = async () => {
          // 异步取名期间可能切换隐私模式，活动令牌本身不会变化，发送前必须再核对设备。
          const allowed = stillBound();
          const devices = this.store.devices();
          for (const [token, row] of bindings()) {
            if (!devices.some(d => d.deviceId === row.deviceId && d.detailMode === mode)) allowed.delete(token);
          }
          const current = targets.filter((t) => allowed.has(t.deviceToken));
          if (!current.length) return;
          const response = await this.request(this.endpoint!, {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(10000),
            headers: {
              "content-type": "application/json",
              "x-rcodex-installation-id": auth.installationId,
              "x-rcodex-installation-secret": auth.installationSecret,
            },
            body: JSON.stringify({
              ...payload,
              targets: current,
            }),
          });
          return { current, response };
        };
        let sent = await send();
        if (sent?.response.status === 400 && legacyPayload(payload)) {
          this.relayL2BlockedUntil = this.now() + 600_000;
          await sent.response.body?.cancel();
          sent = await send();
        }
        if (!sent) return;
        const { current, response } = sent;
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          throw new Error("push_rejected");
        }
        const reader = response.body.getReader();
        const chunks: Buffer[] = [];
        let size = 0;
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 16384) {
            await reader.cancel();
            throw new Error("push_response_limit");
          }
          chunks.push(Buffer.from(value));
        }
        const result = JSON.parse(Buffer.concat(chunks).toString());
        if (result.ok !== true || !Array.isArray(result.invalidTokens))
          throw new Error("invalid_push_response");
        const valid = stillBound();
        this.store.invalidate(
          new Set(
            current
              .filter(
                (t) => valid.has(t.deviceToken) && (end || result.invalidTokens.includes(t.deviceToken)),
              )
              .map((t) => t.deviceToken),
          ),
          live,
        );
        if (result.failed) console.warn("[push] 部分推送未送达");
      })
      .catch(() => console.warn("[push] 推送转发失败"))
      .finally(() => {
        this.pending--;
        if (this.queues.get(key) === next) this.queues.delete(key);
      });
    this.queues.set(key, next);
  }
  drain() {
    return Promise.all(this.queues.values());
  }
}
