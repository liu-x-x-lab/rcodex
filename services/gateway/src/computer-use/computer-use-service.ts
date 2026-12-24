import { ComputerUseLoop } from "./computer-use-loop.js";
import { ComputerUseProviderAdapter, type ComputerModel } from "./computer-use-provider-adapter.js";
import { randomUUID } from "node:crypto";
import type { ApprovalStore } from "../approval-store.js";
import type { SessionStore } from "../session-store.js";
import type { SessionEventPublisher } from "../session/session-event-publisher.js";
import { ComputerUseSession, type ComputerUseSnapshot } from "./computer-use-session.js";
import { computerUseSessionBridge, sanitizeComputerUseSnapshot } from "./computer-use-session-bridge.js";
import type { ComputerUseErrorCode } from "./computer-use-errors.js";
import { ComputerUseError } from "./computer-use-errors.js";
import { record, validComputerId, type DisplaySize } from "./computer-action.js";
import type { VmRuntime, VmResourceLimits } from "../vm/vm-runtime.js";
import type { VmExecutor } from "../vm/vm-agent-client.js";
export type ComputerUseMode = "direct" | "manual" | "loop";
export interface CreateComputerUseRequest {
  gatewaySessionId?: string;
  taskBotId?: string;
  threadId?: string;
  mode?: ComputerUseMode;
  initialUrl?: string;
  incognito?: boolean;
  prompt?: string; providerId?: string; model?: string;
  networkPolicy: { allowedHosts: string[] }; persistentBrowserSpaceId: string | null;
}
export interface ComputerUseServiceDeps {
  runtime: VmRuntime; enabled: boolean; limits: VmResourceLimits; store: SessionStore; approvals: ApprovalStore;
  publisher: Pick<SessionEventPublisher, "emitApprovalRequested" | "emitApprovalResolved"> & {
    emitComputerUseUpdated?: (snapshot: ComputerUseSnapshot) => void;
  };
  canAccess: (ownerId: string, gatewaySessionId: string) => boolean;
  executorFactory: (vmId: string, sessionId: string, options?: {
    initialUrl?: string;
    persistentBrowserSpaceId?: string;
    incognito?: boolean;
  }) => Promise<VmExecutor>;
  modelFactory?: (providerId: string, model: string) => ComputerModel;
  resolveTaskBotSession?: (taskBotId: string, threadId?: string) => Promise<{ botId: string; threadId: string; sessionId: string }>;
  getTaskBotSessionId?: (taskBotId: string, threadId?: string) => Promise<{ botId: string; threadId: string; sessionId?: string }>;
  findTaskBotBySessionId?: (gatewaySessionId: string) => { taskBotId: string; threadId: string } | undefined;
  clearPersistentProfile?: (spaceId: string) => Promise<void>;
  display?: DisplaySize; onCleanupFailure: (sessionId: string) => void;
  // 网络出口和加密持久卷未就绪时，不能只接受策略却暗中绕过。
  networkReady?: boolean; persistentReady?: boolean;
}
const TERMINAL_STATES = new Set(["completed", "failed", "expired", "stopped"]);
const PERSISTENT_SPACE_ID_RE = /^bot-[A-Za-z0-9][A-Za-z0-9_-]{1,96}$/;
export function validTaskBotOrThreadId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{1,127}$/.test(value);
}
export interface ComputerUseHandle { ownerId: string; session: ComputerUseSession; display: DisplaySize; taskBotId?: string }
export class ComputerUseService {
  private readonly sessions = new Map<string, ComputerUseHandle>();
  private readonly creating = new Set<string>();
  private closed = false;
  private readonly loops = new Map<string, ComputerUseLoop>();
  constructor(private readonly deps: ComputerUseServiceDeps) {}
  async capabilities() {
    const capabilities = await this.deps.runtime.capabilities(), enabled = this.deps.enabled && !this.closed;
    const available = enabled && capabilities.available;
    const vncAvailable = available && capabilities.vncAvailable === true;
    const persistentProfile = available && capabilities.persistentProfile === true;
    return {
      ...capabilities,
      enabled,
      available,
      vncAvailable,
      persistentProfile,
      streamTransport: (vncAvailable ? "vnc" : "jpeg") as "vnc" | "jpeg",
    };
  }
  isWaitingHumanInput(gatewaySessionId: string, computerSessionId: string): boolean {
    if (this.closed) return false;
    const handle = this.sessions.get(computerSessionId);
    if (!handle) return false;
    const snapshot = handle.session.snapshot();
    return snapshot.gatewaySessionId === gatewaySessionId && snapshot.status === "waiting_user";
  }
  get(ownerId: string, id: string): ComputerUseHandle {
    const handle = this.sessions.get(id);
    if (!handle || handle.ownerId !== ownerId || !this.deps.canAccess(ownerId, handle.session.snapshot().gatewaySessionId))
      throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    return handle;
  }
  getSnapshot(ownerId: string, id: string): ComputerUseSnapshot {
    return sanitizeComputerUseSnapshot(this.get(ownerId, id).session.snapshot());
  }
  subscribeSession(ownerId: string, id: string, listener: (snapshot: ComputerUseSnapshot) => void): () => void {
    return this.get(ownerId, id).session.subscribe(listener);
  }
  findLatestForGatewaySession(ownerId: string, gatewaySessionId: string): ComputerUseSnapshot | null {
    if (!validComputerId(ownerId) || !validComputerId(gatewaySessionId)
      || !this.deps.canAccess(ownerId, gatewaySessionId)
      || !this.deps.store.getSessionById(gatewaySessionId)) {
      return null;
    }
    let latestTerminal: ComputerUseSnapshot | undefined;
    for (const handle of this.sessions.values()) {
      if (handle.ownerId !== ownerId) continue;
      const snapshot = handle.session.snapshot();
      if (snapshot.gatewaySessionId !== gatewaySessionId) continue;
      if (!TERMINAL_STATES.has(snapshot.status)) {
        return sanitizeComputerUseSnapshot(snapshot);
      }
      latestTerminal = sanitizeComputerUseSnapshot(snapshot);
    }
    if (latestTerminal) return latestTerminal;
    const stored = this.deps.store.getSessionById(gatewaySessionId)?.computerUse;
    return stored ? sanitizeComputerUseSnapshot(stored) : null;
  }
  async create(ownerId: string, raw: unknown, trustedMeta?: { taskBotId?: string }) {
    if (!this.deps.enabled || this.closed) throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    const input = parseCreate(raw);
    if (!validComputerId(ownerId)) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    let gatewaySessionId = input.gatewaySessionId;
    let resolvedTaskBotId = input.taskBotId ?? trustedMeta?.taskBotId;
    if (!gatewaySessionId) {
      if (!input.taskBotId || !this.deps.resolveTaskBotSession) {
        throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
      }
      try {
        const resolved = await this.deps.resolveTaskBotSession(input.taskBotId, input.threadId);
        gatewaySessionId = resolved.sessionId;
        resolvedTaskBotId = resolved.botId;
      } catch (error) {
        const statusCode = typeof (error as { statusCode?: unknown })?.statusCode === "number"
          ? (error as { statusCode: number }).statusCode
          : undefined;
        const mapped: ComputerUseErrorCode = statusCode === 404
          ? "COMPUTER_USE_NOT_FOUND"
          : statusCode === 400
            ? "COMPUTER_USE_CONTROL_REQUIRED"
            : "COMPUTER_USE_UNAVAILABLE";
        throw new ComputerUseError(mapped);
      }
    } else if (!resolvedTaskBotId) {
      resolvedTaskBotId = this.deps.findTaskBotBySessionId?.(gatewaySessionId)?.taskBotId;
    }
    if (!validComputerId(gatewaySessionId) || !this.deps.canAccess(ownerId, gatewaySessionId)
      || !this.deps.store.getSessionById(gatewaySessionId)) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    const existing = this.deps.store.getSessionById(gatewaySessionId)?.computerUseSessionId;
    if (existing || this.creating.has(gatewaySessionId) || this.creating.size >= this.deps.limits.maxConcurrent)
      throw new ComputerUseError("COMPUTER_USE_BUSY");
    if ((!this.deps.networkReady && input.networkPolicy.allowedHosts.length) || (!this.deps.persistentReady && input.persistentBrowserSpaceId))
      throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    this.creating.add(gatewaySessionId);
    let vmId: string | undefined;
    try {
      const mode: ComputerUseMode = input.mode ?? (input.providerId && input.model ? "loop" : "manual");
      const vm = await this.deps.runtime.create({ ownerId, persistentBrowserSpaceId: input.persistentBrowserSpaceId ?? undefined }); vmId = vm.id;
      if (this.closed || !this.deps.canAccess(ownerId, gatewaySessionId)) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
      const model = mode === "loop" ? this.deps.modelFactory?.(input.providerId!, input.model!) : undefined;
      const candidateSpaceId = resolvedTaskBotId && input.incognito !== true ? `bot-${resolvedTaskBotId}` : undefined;
      const derivedProfileSpaceId = candidateSpaceId && PERSISTENT_SPACE_ID_RE.test(candidateSpaceId)
        ? candidateSpaceId
        : undefined;
      const id = randomUUID();
      const executor = await this.deps.executorFactory(vm.id, id, {
        ...(input.initialUrl ? { initialUrl: input.initialUrl } : {}),
        ...(derivedProfileSpaceId ? { persistentBrowserSpaceId: derivedProfileSpaceId } : {}),
        ...(input.incognito === true ? { incognito: true } : {}),
      });
      const bridge = computerUseSessionBridge(gatewaySessionId, id, this.deps.store, this.deps.approvals, this.deps.publisher);
      const session = new ComputerUseSession({ sessionId: id, gatewaySessionId, ownerId, vmId: vm.id,
        runtime: this.deps.runtime, executor, display: this.deps.display ?? { width: 1280, height: 900 }, limits: this.deps.limits,
        ...bridge, onCleanupFailure: this.deps.onCleanupFailure });
      this.prune();
      this.sessions.set(id, {
        ownerId,
        session,
        display: this.deps.display ?? { width: 1280, height: 900 },
        ...(resolvedTaskBotId ? { taskBotId: resolvedTaskBotId } : {}),
      });
      if (mode === "loop" && model) this.loops.set(id, new ComputerUseLoop(session,
        new ComputerUseProviderAdapter(model, this.deps.display ?? { width: 1280, height: 900 }),
        { prompt: input.prompt ?? "浏览器任务", providerId: input.providerId!, model: input.model! },
        this.deps.limits.maxActions));
      bridge.onState(session.snapshot()); return session.snapshot();
    } catch (error) {
      if (vmId) await this.deps.runtime.destroy(vmId);
      throw error instanceof ComputerUseError ? error : new ComputerUseError("COMPUTER_USE_VM_FAILED");
    } finally { this.creating.delete(gatewaySessionId); }
  }
  getActive(ownerId: string, gatewaySessionId: string): ComputerUseSnapshot | null {
    if (!validComputerId(ownerId) || !validComputerId(gatewaySessionId)
      || !this.deps.canAccess(ownerId, gatewaySessionId)
      || !this.deps.store.getSessionById(gatewaySessionId)) {
      return null;
    }
    for (const handle of this.sessions.values()) {
      if (handle.ownerId !== ownerId) continue;
      const snapshot = handle.session.snapshot();
      if (snapshot.gatewaySessionId === gatewaySessionId && !TERMINAL_STATES.has(snapshot.status)) {
        return sanitizeComputerUseSnapshot(snapshot);
      }
    }
    return null;
  }
  async getActiveByTaskBot(ownerId: string, taskBotId: string, threadId?: string): Promise<ComputerUseSnapshot | null> {
    if (!validTaskBotOrThreadId(taskBotId) || (threadId !== undefined && !validTaskBotOrThreadId(threadId))
      || !this.deps.getTaskBotSessionId) {
      return null;
    }
    try {
      const resolved = await this.deps.getTaskBotSessionId(taskBotId, threadId);
      if (!resolved.sessionId) return null;
      return this.getActive(ownerId, resolved.sessionId);
    } catch {
      return null;
    }
  }
  async hasActiveForTaskBot(ownerId: string, taskBotId: string): Promise<boolean> {
    if (!validComputerId(ownerId) || !validTaskBotOrThreadId(taskBotId)) return false;
    for (const handle of this.sessions.values()) {
      if (handle.ownerId !== ownerId) continue;
      const snap = handle.session.snapshot();
      if (TERMINAL_STATES.has(snap.status)) continue;
      if (handle.taskBotId === taskBotId || this.deps.findTaskBotBySessionId?.(snap.gatewaySessionId)?.taskBotId === taskBotId) {
        return true;
      }
    }
    const active = await this.getActiveByTaskBot(ownerId, taskBotId);
    return Boolean(active);
  }
  async clearTaskBotBrowserState(ownerId: string, taskBotId: string): Promise<void> {
    if (!validComputerId(ownerId)) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    if (!validTaskBotOrThreadId(taskBotId)) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    const spaceId = `bot-${taskBotId}`;
    if (!PERSISTENT_SPACE_ID_RE.test(spaceId)) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
    if (!this.deps.enabled || this.closed || !this.deps.clearPersistentProfile) {
      throw new ComputerUseError("COMPUTER_USE_UNAVAILABLE");
    }
    if (await this.hasActiveForTaskBot(ownerId, taskBotId)) {
      throw new ComputerUseError("COMPUTER_USE_BUSY");
    }
    await this.deps.clearPersistentProfile(spaceId);
  }
  humanApproval(ownerId: string, gatewayId: string, approvalId: string) {
    const approval = this.deps.approvals.getApprovalById(approvalId);
    if (approval?.requestMethod !== "computer-use-human-input") return undefined;
    if (approval.sessionId !== gatewayId || !approval.itemId) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    this.get(ownerId, approval.itemId); return approval;
  }
  async rejectHuman(ownerId: string, taskId: string, approvalId: string) {
    const h = this.get(ownerId, taskId); await h.session.revokeInput();
    const approval = this.deps.approvals.resolveApproval(approvalId, "rejected");
    if (approval) this.deps.publisher.emitApprovalResolved(h.session.snapshot().gatewaySessionId, approval, "rejected");
    return approval;
  }
  async start(ownerId: string, id: string) {
    const h = this.get(ownerId, id); await h.session.start();
    const loop = this.loops.get(id);
    if (loop) void loop.run().catch(() => this.deps.onCleanupFailure(id));
    return h.session.snapshot();
  }
  async remove(ownerId: string, id: string): Promise<void> {
    const h = this.get(ownerId, id);
    const loop = this.loops.get(id);
    // 先触发 loop.stop() 置 stopped 并中止模型请求，再由 session.finish() 中断在途动作并销毁 VM；无论成功或失败均确保句柄释放。
    const stopPromise = loop?.stop();
    try {
      await h.session.finish();
    } finally {
      await stopPromise;
      if (this.loops.get(id) === loop) this.loops.delete(id);
      if (this.sessions.get(id) === h) this.sessions.delete(id);
    }
  }
  private prune(): void {
    for (const [id, h] of this.sessions) if (this.sessions.size >= 32 && ["completed", "failed", "expired", "stopped"].includes(h.session.snapshot().status)) { this.sessions.delete(id); this.loops.delete(id); }
    if (this.sessions.size >= 32) throw new ComputerUseError("COMPUTER_USE_BUSY");
  }
  async shutdown(): Promise<void> {
    this.closed = true;
    const loops = [...this.loops.values()];
    const sessions = [...this.sessions.values()];
    const stopPromises = loops.map(loop => loop.stop());
    try {
      const results = await Promise.allSettled(sessions.map(h => h.session.finish()));
      await Promise.allSettled(stopPromises);
      if (results.some(r => r.status === "rejected")) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    } finally {
      this.loops.clear();
      this.sessions.clear();
    }
  }
}
const INITIAL_URL_HOST_RE = /^https?:\/\/[A-Za-z0-9.-]{1,253}(?::\d{1,5})?(?:[/?#][^\r\n]*)?$/;
export function normalizeComputerInitialUrl(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || raw.includes("\0") || raw.length > 2048) {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || !INITIAL_URL_HOST_RE.test(trimmed)) {
    throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  return trimmed;
}
export function parseCreate(raw: unknown): CreateComputerUseRequest {
  const fail = (): never => { throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED"); };
  if (!record(raw)) return fail();
  const allowedKeys = new Set([
    "gatewaySessionId", "taskBotId", "threadId", "mode", "initialUrl", "incognito",
    "prompt", "providerId", "model", "networkPolicy", "persistentBrowserSpaceId",
  ]);
  const requiredCommon = ["networkPolicy", "persistentBrowserSpaceId"];
  if (!Object.keys(raw).every(k => allowedKeys.has(k)) || !requiredCommon.every(k => Object.hasOwn(raw, k))) return fail();
  const hasGateway = Object.hasOwn(raw, "gatewaySessionId");
  const hasTaskBot = Object.hasOwn(raw, "taskBotId");
  const hasThread = Object.hasOwn(raw, "threadId");
  if (hasGateway === hasTaskBot || (hasThread && !hasTaskBot)) return fail();
  if (hasGateway && !validComputerId(raw.gatewaySessionId)) return fail();
  if (hasTaskBot && !validTaskBotOrThreadId(raw.taskBotId)) return fail();
  if (hasThread && raw.threadId !== undefined && !validTaskBotOrThreadId(raw.threadId)) return fail();
  if (raw.mode !== undefined && raw.mode !== "direct" && raw.mode !== "manual" && raw.mode !== "loop") return fail();
  if (raw.incognito !== undefined && typeof raw.incognito !== "boolean") return fail();
  const mode: ComputerUseMode = (raw.mode as ComputerUseMode | undefined)
    ?? ((raw.providerId !== undefined || raw.model !== undefined) ? "loop" : "manual");
  const initialUrl = normalizeComputerInitialUrl(raw.initialUrl);
  if (raw.prompt !== undefined && (typeof raw.prompt !== "string" || raw.prompt.length > 16000)) return fail();
  if (raw.providerId !== undefined && (typeof raw.providerId !== "string" || raw.providerId.length > 128)) return fail();
  if (raw.model !== undefined && (typeof raw.model !== "string" || raw.model.length > 128)) return fail();
  if (mode === "loop") {
    if (typeof raw.prompt !== "string" || !raw.prompt.trim()
      || typeof raw.providerId !== "string" || !raw.providerId
      || typeof raw.model !== "string" || !raw.model) return fail();
  }
  if ((raw.persistentBrowserSpaceId !== null && !validComputerId(raw.persistentBrowserSpaceId))
    || !record(raw.networkPolicy) || Object.keys(raw.networkPolicy).length !== 1 || !Array.isArray(raw.networkPolicy.allowedHosts)
    || raw.networkPolicy.allowedHosts.length > 32 || !raw.networkPolicy.allowedHosts.every(v => typeof v === "string"
      && v.length <= 253 && /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(v))) return fail();
  const cloned = structuredClone(raw) as unknown as CreateComputerUseRequest;
  cloned.mode = mode;
  if (initialUrl !== undefined) cloned.initialUrl = initialUrl;
  else delete cloned.initialUrl;
  if (mode !== "loop" && !cloned.prompt?.trim()) {
    cloned.prompt = mode === "direct" ? "智能体浏览器控制" : "浏览器操作";
  }
  return cloned;
}
