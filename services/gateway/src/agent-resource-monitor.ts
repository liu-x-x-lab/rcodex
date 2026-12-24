import { ProcessTreeSampler, type ProcessMetrics } from "./process-tree-sampler.js";
import { isActiveSessionStatus } from "./session/session-runtime-config.js";
import type { RemoteSession } from "./session.js";
import type { PluginSessionAttributionResolver } from "./user-plugins/telemetry-service.js";

export interface RuntimeInstance {
  instanceId: string; kind: "session_runtime" | "shared_runtime" | "warm_standby" | "in_process";
  provider: string; providerId?: string; pid: number | null; accountId?: string; sessionId?: string;
  owner: object; threads?: Set<string>; busy: boolean; idleSince?: number;
  // 进程重启时更新起点；进程内 SDK 则使用本次实例的创建时刻。
  startedAt?: number;
  uptimeMs?: number;
  lastActivityAt?: string;
  release?: () => boolean | Promise<boolean>;
}
interface Dependencies {
  instances(): RuntimeInstance[];
  sessions(): RemoteSession[];
  approvals(): Set<string>;
  hasInput(id: string): boolean;
  hasBackground?(id: string): boolean;
  attribution: PluginSessionAttributionResolver;
  patterns?(): string[];
  sampler?: ProcessTreeSampler;
}
export interface ReleaseRequest {
  mode: "execute" | "dry_run"; scope: "all_idle" | "instance"; instanceIds?: string[]; minIdleMs?: number;
}
const empty = { selfRssBytes: null, totalRssBytes: null, mcpRssBytes: null, cpuPercent: null, childCount: 0, mcpCount: 0 };
const label = (v?: string) => v && !/[\\/@=\r\n]|bearer|token|sk-/i.test(v) ? v.slice(0,64) : undefined;
function sum(values: (number | null)[]) {
  const known = values.filter((v): v is number => v !== null);
  return known.length || !values.length ? known.reduce((a,b) => a+b,0) : null;
}

export class AgentResourceMonitor {
  private sampler: ProcessTreeSampler;
  private metrics = new Map<number, ProcessMetrics>();
  private sampledAt = 0;
  private attempted = 0;
  private stale = false;
  private flight?: Promise<void>;
  private releasing = false;
  constructor(private deps: Dependencies) { this.sampler = deps.sampler ?? new ProcessTreeSampler(); }

  private async scan() {
    const abort = new AbortController();
    const roots = new Set(this.deps.instances().flatMap(i => i.pid ? [i.pid] : []));
    this.attempted = Date.now();
    const timer = setTimeout(() => abort.abort(), 2500);
    try {
      this.metrics = await Promise.race([
        this.sampler.sample(roots, abort.signal, this.deps.patterns?.()),
        new Promise<never>((_, reject) => abort.signal.addEventListener("abort", () => reject(new Error("timeout")), { once: true })),
      ]);
      this.sampledAt = Date.now();
      this.stale = false;
    } catch {
      abort.abort();
      this.stale = true;
    } finally { clearTimeout(timer); }
  }

  // 只缓存 OS 指标。所有权、交互和活跃态始终重读，不能用界面上的旧快照做释放决策。
  private inspect(minIdle: number) {
    const sessions = this.deps.sessions();
    const byId = new Map(sessions.map(s => [s.id, s]));
    const approvals = this.deps.approvals();
    const instances = this.deps.instances();
    const now = Date.now();
    return instances.map(instance => {
      const { kind, sessionId, pid } = instance;
      const session = sessionId ? byId.get(sessionId) : undefined;
      const shared = kind === "shared_runtime";
      const linked = shared ? sessions.filter(s => (s.provider ?? "codex") === "codex" && (
        (s.providerSessionId && instance.threads?.has(s.providerSessionId)) ||
        ((!s.providerConfigId || s.providerConfigId === instance.providerId) &&
        (!s.codexAccountId || s.codexAccountId === (instance.accountId ?? "default"))))) : session ? [session] : [];
      let since = instance.idleSince ?? now;
      for (const s of linked) since = Math.max(since, Date.parse(s.finishedAt ?? s.lastUpdatedAt) || 0);
      const idleMs = Math.max(0, now - since);
      const waiting = linked.some(s => approvals.has(s.id) || s.status === "waiting-approval") ? "pending_approval"
        : linked.some(s => this.deps.hasInput(s.id)) ? "pending_input" : undefined;
      const running = instance.busy || (!!sessionId && !session) || linked.some(s => s.activeTurnId || isActiveSessionStatus(s.status) || this.deps.hasBackground?.(s.id));
      const blockedReason = kind === "in_process" ? "in_process" : waiting ??
        (running || !instance.release ? shared ? "shared_busy" : "active_turn" : idleMs < minIdle ? "cooldown" : undefined);
      const status = waiting ? "waiting_approval" : running ? "running" : "idle";
      return { instance, session, linked, idleMs: running || waiting ? 0 : idleMs, status, blockedReason,
        metrics: (pid && this.metrics.get(pid)) || empty };
    });
  }

  async list(refresh = false) {
    if (!this.flight && Date.now() - this.attempted >= (refresh ? 1000 : 5000)) {
      this.flight = this.scan().finally(() => { this.flight = undefined; });
    }
    await this.flight;
    const current = this.inspect(30000);
    const attrs = this.deps.attribution(current.flatMap(r => r.session ? [r.session] : []));
    const now = Date.now();
    const items = current.map(({ instance, session, linked, status, blockedReason, idleMs, metrics }) => {
      const { instanceId, provider, kind, pid, accountId, sessionId } = instance;
      const a = sessionId ? attrs.get(sessionId) : undefined;
      // 展示时间独立于释放保护阈值，缓存仅复用 OS 指标，不冻结时长。
      const started = instance.startedAt ?? (instance.uptimeMs !== undefined ? now - instance.uptimeMs : undefined);
      const uptimeMs = started === undefined ? undefined : Math.max(0, now - started);
      let latest = Math.max(started ?? 0, instance.idleSince ?? 0, Date.parse(instance.lastActivityAt ?? "") || 0);
      for (const s of linked) {
        latest = Math.max(latest, Date.parse(s.lastUpdatedAt) || 0, Date.parse(s.finishedAt ?? "") || 0,
          Date.parse(s.lastTurnStartedAt ?? "") || 0);
      }
      const lastActivityAt = latest ? new Date(Math.min(now, latest)).toISOString() : undefined;
      return { instanceId, provider, kind, pid, accountId, sessionId, status, blockedReason, releasable: !blockedReason, idleMs, uptimeMs, lastActivityAt,
        sessionIds: kind === "shared_runtime" ? linked.map(s => s.id) : undefined,
        sourceType: session?.scheduleId ? "schedule" : a?.groupId ? "botgroup" : a?.botId ? "taskbot" : "session",
        botId: a?.botId, botName: label(a?.botName), groupId: a?.groupId, groupName: label(a?.groupName),
        title: label(session?.title), model: label(session?.modelOverride ?? session?.modelLabel), ...metrics };
    });
    const eligible = items.filter(i => i.releasable);
    const degraded = this.stale || !["linux","darwin"].includes(process.platform) || items.some(i => i.pid && i.totalRssBytes === null);
    return { ok: true, sampledAt: new Date(this.sampledAt || this.attempted).toISOString(), stale: this.stale,
      metricsMode: degraded ? "degraded" : "full", items, summary: {
        totalInstances: items.length, runningCount: items.filter(i => i.status === "running").length,
        idleCount: items.filter(i => i.status === "idle").length, releasableCount: eligible.length,
        warmStandbyCount: items.filter(i => i.kind === "warm_standby").length,
        mcpProcessCount: items.reduce((a,i) => a+i.mcpCount,0), totalRssBytes: sum(items.map(i => i.totalRssBytes)),
        releasableRssBytes: sum(eligible.filter(i => i.kind !== "shared_runtime").map(i => i.totalRssBytes)), totalCpuPercent: sum(items.map(i => i.cpuPercent)),
      } };
  }

  async release(input: ReleaseRequest) {
    if (this.releasing) return undefined;
    this.releasing = true;
    try {
      const all = input.scope === "all_idle";
      const minIdle = Math.max(input.minIdleMs ?? 30000, all || input.instanceIds?.length !== 1 ? 30000 : 0);
      const released = [], skipped = [], errors = [];
      const initial = new Map(this.inspect(minIdle).map(row => [row.instance.instanceId, row]));
      const ids = all ? initial.keys() : new Set(input.instanceIds);
      // 批量只含同步独占钩子，复查到关闭之间不让出事件循环。异步共享钩子仅允许单例。
      const checked = new Map(this.inspect(minIdle).map(row => [row.instance.instanceId, row]));
      for (const instanceId of ids) {
        const first = initial.get(instanceId);
        if (!first || first.blockedReason || (first.instance.kind === "shared_runtime" && (all || input.instanceIds?.length !== 1))) {
          skipped.push({ instanceId, reason: first?.blockedReason ?? (first ? "shared_runtime" : "not_found") });
          continue;
        }
        const { owner, pid, sessionId, provider } = first.instance;
        const next = checked.get(instanceId);
        try {
          if (!next || next.blockedReason || next.instance.owner !== owner || next.instance.pid !== pid) {
            skipped.push({ instanceId, reason: next?.blockedReason ?? "instance_changed" });
            continue;
          }
          if (input.mode === "execute") {
            const result = next.instance.release!();
            if (!(typeof result === "boolean" ? result : await result)) {
              skipped.push({ instanceId, reason: "instance_changed" });
              continue;
            }
          }
          released.push({ instanceId, pid, provider, sessionId, rssBytes: next.metrics.totalRssBytes });
        } catch { errors.push({ instanceId, message: "运行时释放失败" }); }
      }
      if (input.mode === "execute" && released.length) this.attempted = 0;
      return { ok: true, mode: input.mode, estimatedReclaimBytes: sum(released.map(i => i.rssBytes)), released, skipped, errors };
    } finally { this.releasing = false; }
  }
}
