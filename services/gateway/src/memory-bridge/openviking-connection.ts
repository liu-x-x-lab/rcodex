import { buildMemoryTags } from "./memory-bridge-types.js";
import { toFrontmatterMeta, type MemoryGovernanceStore } from "./memory-governance-store.js";
import { classifyOpenVikingError, isOpenVikingResourceError, OpenVikingClient } from "./openviking-client.js";

const STARTUP_RETRY_DELAYS_MS = [2_000, 5_000];

export async function probeOpenViking(client: OpenVikingClient, timeoutMs: number) {
  const health = await client.health({ timeoutMs });
  if (!health.healthy) return health;
  const userNamespace = await client.discoverUserNamespace(timeoutMs);
  return { ...health, userNamespace };
}

export class OpenVikingConnection {
  userNamespace?: string;
  revision = 0;
  private probeSucceeded = false;
  private timer?: ReturnType<typeof setTimeout>;
  private inFlight?: Promise<void>;
  private compensatingRevision?: number;
  private startupRetries?: number;
  private active = false;
  private disposed = false;

  constructor(
    private readonly client: OpenVikingClient,
    private readonly store: MemoryGovernanceStore,
    private readonly invalidateSearch: () => void,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  start(): Promise<void> {
    this.revision += 1;
    this.userNamespace = undefined;
    this.probeSucceeded = false;
    this.clearTimer();
    this.inFlight = undefined;
    this.active = !this.disposed && this.client.isConfigured();
    this.startupRetries = 0;
    return this.probe();
  }

  dispose(): void {
    this.revision += 1;
    this.active = false;
    this.disposed = true;
    this.clearTimer();
  }

  canAccessRemoteUri(uri: string): boolean {
    if (!uri.startsWith("viking://user/")) return true;
    const namespace = this.userNamespace ?? (this.probeSucceeded ? "default" : undefined);
    return namespace !== undefined && uri.startsWith(`viking://user/${namespace}/`);
  }

  onHealthChange(): void {
    if (this.client.isDegraded()) {
      this.scheduleNextProbe();
    } else if (this.active) {
      if (this.startupRetries === undefined) this.clearTimer();
      this.invalidateSearch();
    }
  }

  probe(): Promise<void> {
    if (this.disposed || !this.client.isConfigured()) return Promise.resolve();
    if (this.inFlight) return this.inFlight;
    this.clearTimer();
    const revision = this.revision;
    const active = this.client.getConfig();
    const probeClient = new OpenVikingClient({ config: active, fetchImpl: this.fetchImpl });
    const timeoutMs = Math.max(2_500, Math.min(active.requestTimeoutMs || 3_000, 5_000));

    // 探活不能用公开 /health 的成功提前重置业务客户端；端点和身份确认后再一次性提交。
    this.inFlight = probeOpenViking(probeClient, timeoutMs).then((result) => {
      if (!result.healthy) throw new Error("服务返回异常状态（healthy=false）");
      this.acceptProbe(result, revision);
    }).catch((error: unknown) => {
      if (this.revision === revision) this.client.recordProbeFailure(classifyOpenVikingError(error).message);
    }).finally(() => {
      if (this.revision !== revision) return;
      this.inFlight = undefined;
      this.scheduleNextProbe();
    });
    return this.inFlight;
  }

  acceptProbe(
    result: { version?: string; userNamespace?: string },
    revision: number,
  ): void {
    if (this.disposed || this.revision !== revision) return;
    this.startupRetries = undefined;
    this.userNamespace = result.userNamespace;
    this.probeSucceeded = true;
    this.client.recordProbeSuccess(result.version);
    this.clearTimer();
    this.invalidateSearch();
    if (this.compensatingRevision === revision) return;
    this.compensatingRevision = revision;
    void this.compensatePending(revision).catch(() => undefined).finally(() => {
      if (this.compensatingRevision === revision) this.compensatingRevision = undefined;
    });
  }

  private scheduleNextProbe(): void {
    if (!this.active || this.timer || this.inFlight || !this.client.isDegraded()) return;
    const delayMs = this.startupRetries === undefined
      ? undefined
      : STARTUP_RETRY_DELAYS_MS[this.startupRetries];
    if (delayMs === undefined) {
      this.startupRetries = undefined;
    } else {
      this.startupRetries = (this.startupRetries ?? 0) + 1;
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.client.isDegraded() || this.startupRetries !== undefined) void this.probe();
    }, delayMs ?? Math.max(this.client.getConfig().circuitCooldownMs, 30_000));
    this.timer.unref?.();
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private async compensatePending(revision: number): Promise<void> {
    const entries = await this.store.listEntries();
    const pending = entries.filter((entry) => entry.syncPending && this.canAccessRemoteUri(entry.uri)).slice(0, 20);
    for (const entry of pending) {
      const disk = await this.store.readEntryBody(entry.uri);
      if (this.revision !== revision || !this.client.isAvailable()) return;
      if (!disk) continue;
      try {
        await this.client.writeContent({
          uri: entry.uri,
          content: disk.raw,
          mode: "replace",
          wait: false,
          tags: buildMemoryTags(toFrontmatterMeta(entry)),
          tagMode: "replace",
        });
      } catch (error) {
        // 资源异常保留本条的待同步状态，连接异常则留待下一轮恢复。
        if (isOpenVikingResourceError(error)) continue;
        break;
      }
      if (this.revision !== revision) return;
      if (await this.store.getEntryById(entry.id) === entry) {
        await this.store.writeEntry({ ...entry, syncPending: false }, disk.body);
      }
    }
  }
}
