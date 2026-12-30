import type { BotGroupDeliveryCoordinator } from "./botgroup-delivery.js";
import { mapWithConcurrency, type BotGroupLiveMemberActivity } from "./botgroup-types.js";

const BOTGROUP_INTERRUPT_SESSION_TIMEOUT_MS = 7000;
const INTERRUPT_CONCURRENCY = 16;
const SILENCE_WARNING = "动作已受理，但后台命令持续静默，疑似子进程未退出，建议点击强制打断";

export interface InterruptOptions {
  botId?: string;
  resetSession?: boolean;
  reason?: "interrupt" | "reset_context" | "delete_group" | "forced_interrupt" | "service_destroy";
}

interface Binding {
  groupId: string;
  botId: string;
  activityKey: string;
}

interface Dependencies {
  bindings: Map<string, Binding>;
  controllers: Map<string, AbortController>;
  live: Map<string, Map<string, BotGroupLiveMemberActivity>>;
  delivery: Pick<BotGroupDeliveryCoordinator, "getActiveBotIds" | "interruptBot" | "interruptGroup">;
  interruptSession(sessionId: string): Promise<unknown>;
  flush(groupId: string): void;
  nowIso(): string;
  timeoutMs?: number;
  silenceMs?: number;
}

export class BotGroupInterruptCoordinator {
  // 同群同成员由 enqueueBotTurn 串行化，注册期仅覆盖 startSession。
  private readonly inFlightStartByBotKey = new Map<string, AbortController>();
  private readonly watches = new Map<string, { groupId: string; timer: NodeJS.Timeout; label?: string }>();

  constructor(private readonly deps: Dependencies) {}

  beginStart(groupId: string, botId: string) {
    const key = groupId + ":" + botId;
    const controller = new AbortController();
    this.inFlightStartByBotKey.set(key, controller);
    return {
      signal: controller.signal,
      end: () => {
        if (this.inFlightStartByBotKey.get(key) === controller) this.inFlightStartByBotKey.delete(key);
      },
    };
  }

  unbind(sessionId: string, activityKey: string): void {
    if (this.deps.bindings.get(sessionId)?.activityKey === activityKey) this.deps.bindings.delete(sessionId);
  }

  async interruptSession(sessionId: string, binding: Binding): Promise<boolean> {
    const current = this.deps.bindings.get(sessionId);
    if (current && current.activityKey !== binding.activityKey) return false;
    const { groupId, botId, activityKey } = binding;
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<boolean>(resolve => {
        timer = setTimeout(() => resolve(true), this.deps.timeoutMs ?? BOTGROUP_INTERRUPT_SESSION_TIMEOUT_MS);
      });
      const timedOut = await Promise.race([this.deps.interruptSession(sessionId).then(() => false), timeout]);
      if (timedOut) console.warn("[botgroup] 会话中断超时", { groupId, botId, sessionId, timedOut });
      return timedOut;
    } catch {
      console.warn("[botgroup] 会话中断失败", { groupId, botId, sessionId });
      return false;
    } finally {
      clearTimeout(timer);
      this.unbind(sessionId, activityKey);
    }
  }

  async interrupt(groupId: string, { botId, reason = "interrupt" }: InterruptOptions = {}) {
    const { delivery, bindings, live, controllers } = this.deps;
    const matches = (id: string) => !botId || botId === id;
    const bots = new Set([...delivery.getActiveBotIds(groupId)].filter(matches));
    const targets = [...bindings].filter(([, b]) => b.groupId === groupId && matches(b.botId));
    for (const [, binding] of targets) bots.add(binding.botId);
    const prefix = groupId + ":";
    for (const map of [controllers, this.inFlightStartByBotKey]) {
      for (const [key, controller] of [...map]) {
        const id = key.slice(prefix.length);
        if (!key.startsWith(prefix) || !matches(id)) continue;
        bots.add(id);
        map.delete(key);
        controller.abort(reason);
      }
    }
    if (botId) delivery.interruptBot(groupId, botId);
    else delivery.interruptGroup(groupId);

    // 先断开流式路由并刷新快照。底层回收结束后再按 activityKey 核对迟到的绑定。
    for (const [id, binding] of targets) this.unbind(id, binding.activityKey);
    const activities = live.get(groupId);
    if (activities) {
      for (const [key, activity] of activities) {
        if (!matches(activity.botId)) continue;
        this.stopWatching(key);
        activities.delete(key);
      }
      if (!activities.size) live.delete(groupId);
    }
    this.deps.flush(groupId);
    const results = await mapWithConcurrency(targets, INTERRUPT_CONCURRENCY,
      ([id, binding]) => this.interruptSession(id, binding));
    return { bots, interruptedCount: bots.size, timedOutCount: results.filter(Boolean).length };
  }

  // 只提醒，不自动结束命令，也不提前消费工具动作。定时器随对应 live 条目释放。
  watchAccepted(groupId: string, key: string): void {
    if (this.watches.has(key) || !this.deps.live.get(groupId)?.has(key)) return;
    const timer = setTimeout(() => {
      const watch = this.watches.get(key);
      const activity = this.deps.live.get(groupId)?.get(key);
      if (watch?.timer !== timer || !activity || activity.status !== "running") return;
      watch.label = activity.label;
      activity.label = SILENCE_WARNING;
      activity.updatedAt = this.deps.nowIso();
      this.deps.flush(groupId);
    }, this.deps.silenceMs ?? 60_000);
    timer.unref();
    this.watches.set(key, { groupId, timer });
  }

  updated(key: string): void {
    const watch = this.watches.get(key);
    if (!watch) return;
    const activity = this.deps.live.get(watch.groupId)?.get(key);
    if (activity?.label === SILENCE_WARNING && watch.label !== undefined) {
      activity.label = watch.label;
      activity.updatedAt = this.deps.nowIso();
      this.deps.flush(watch.groupId);
    }
    watch.label = undefined;
    watch.timer.refresh();
  }

  stopWatching(key: string): void {
    clearTimeout(this.watches.get(key)?.timer);
    this.watches.delete(key);
  }

  dispose(): void {
    for (const key of this.watches.keys()) this.stopWatching(key);
    for (const controller of this.inFlightStartByBotKey.values()) controller.abort("service_destroy");
    this.inFlightStartByBotKey.clear();
  }
}
