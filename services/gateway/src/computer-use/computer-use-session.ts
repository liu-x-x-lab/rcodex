import { parseComputerAction, validComputerId, type DisplaySize } from "./computer-action.js";
import { ControlLease, type ControlLeaseSnapshot } from "./control-lease.js";
import { ComputerUseError, invalidControl } from "./computer-use-errors.js";
import { sanitizeCompletionSummary } from "./computer-use-provider-adapter.js";
import type { VmRuntime } from "../vm/vm-runtime.js";
import { vmLimits, type VmResourceLimits } from "../vm/vm-runtime.js";
import type { VmExecutor } from "../vm/vm-agent-client.js";
import { VmFrameCache, type ComputerUseState, type ScreenFrame, type UserInputFrame, parseVmStreamFrame } from "../vm/vm-stream-protocol.js";
export type HumanInputRisk = "login" | "mfa" | "captcha" | "payment" | "download" | "user_request";
export interface ComputerUseSnapshot {
  sessionId: string; gatewaySessionId: string; status: ComputerUseState;
  control: "agent" | "user" | "none"; expiresAt: string; sensitiveInput: boolean; reason?: string; summary?: string;
}
export interface ComputerUseSessionOptions {
  sessionId: string; gatewaySessionId: string; ownerId: string; vmId: string;
  runtime: VmRuntime; executor: VmExecutor; display: DisplaySize;
  now?: () => number; limits?: Partial<VmResourceLimits>;
  onState?: (snapshot: ComputerUseSnapshot) => void;
  onHumanInput?: (risk: HumanInputRisk) => void;
  onCleanupFailure: (sessionId: string) => void;
}
const terminal = new Set<ComputerUseState>(["completed", "failed", "expired", "stopped"]);
export class ComputerUseSession {
  private state: ComputerUseState = "created";
  private readonly now: () => number;
  private readonly lease: ControlLease;
  private readonly limits: VmResourceLimits;
  private readonly expiresAt: number;
  private pending?: Promise<unknown>;
  private viewPending?: Promise<import("../vm/vm-stream-protocol.js").ScreenFrame>;
  private abort?: AbortController;
  private cleanup?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private actions = 0;
  private sinceObservation = 0;
  private sensitive = false;
  private lastActiveAt: number;
  private idlePaused = false;
  readonly frames: VmFrameCache;
  private readonly onLoss = () => {
    void this.finish("failed").catch(() => { /* finish 已通知清理失败 */ });
  };
  private readonly listeners = new Set<(snapshot: ComputerUseSnapshot) => void>();
  private risk?: HumanInputRisk;
  private completionSummary?: string;
  constructor(private readonly options: ComputerUseSessionOptions) {
    if (![options.sessionId, options.gatewaySessionId, options.ownerId, options.vmId].every(validComputerId))
      throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    this.now = options.now ?? Date.now;
    this.limits = vmLimits(options.limits); this.lastActiveAt = this.now();
    this.expiresAt = this.lastActiveAt + this.limits.taskTimeoutMs;
    this.lease = new ControlLease(this.now, this.expiresAt);
    const disconnected = options.executor.disconnected;
    this.frames = new VmFrameCache(disconnected ? 1 : 2);
    if (disconnected?.aborted) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    disconnected?.addEventListener("abort", this.onLoss, { once: true });
    this.timer = setInterval(() => {
      void this.tick().catch(() => this.options.onCleanupFailure(this.options.sessionId));
    }, 1000); this.timer.unref();
  }
  snapshot(): ComputerUseSnapshot {
    return { sessionId: this.options.sessionId, gatewaySessionId: this.options.gatewaySessionId,
      status: this.state, control: this.state === "agent_running" ? "agent" : this.state === "user_control" ? "user" : "none",
      expiresAt: new Date(this.expiresAt).toISOString(), sensitiveInput: this.sensitive,
      ...(this.risk ? { reason: ({ login: "需要登录", mfa: "需要身份验证", captcha: "需要验证码", payment: "需要确认付款", download: "需要确认下载", user_request: "等待接管" })[this.risk] } : {}),
      ...(this.state === "completed" && this.completionSummary ? { summary: this.completionSummary } : {}) };
  }
  private setState(state: ComputerUseState): void { this.state = state; this.lastActiveAt = this.now(); this.options.onState?.(this.snapshot()); for (const listener of this.listeners) listener(this.snapshot()); }
  private owner(ownerId: string): void {
    if (ownerId !== this.options.ownerId) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
  }
  async start(): Promise<void> {
    if (this.state !== "created") return invalidControl();
    if (this.now() >= this.expiresAt) { await this.finish("expired"); return invalidControl(); }
    this.setState("starting");

    try {
      await this.run(async signal => {
        await this.options.runtime.start(this.options.vmId);
        if (!await this.options.executor.health(signal)) throw new Error();
      });
      if (this.snapshot().status === "starting") this.setState("agent_running");
    } catch {
      if (this.snapshot().status === "stopped") return;
      await this.finish("failed"); throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
  }
  async requestHumanInput(risk: HumanInputRisk): Promise<void> {
    if (!["login", "mfa", "captcha", "payment", "download", "user_request"].includes(risk)
      || this.state !== "agent_running") return invalidControl();
    // 同步封住 Agent 入口，再等已提交动作完成，避免接管与动作并发。
    this.risk = risk;
    this.setState("waiting_user");
    await this.pending;
    if (this.snapshot().status === "waiting_user") this.options.onHumanInput?.(risk);
  }
  async takeover(ownerId: string): Promise<ControlLeaseSnapshot> {
    this.owner(ownerId);
    await this.tick();
    // 用户主动接管直接暂停进入 waiting_user 再授租约，不触发 onHumanInput 发送全局审批提醒。
    if (this.state === "agent_running") {
      this.risk = "user_request";
      this.setState("waiting_user");
    }
    await this.pending;
    if (this.state !== "waiting_user") return invalidControl();
    if (this.idlePaused) {
      try {
        await this.run(async signal => {
          await this.options.runtime.resume(this.options.vmId);
          if (!await this.options.executor.health(signal)) throw new Error();
          this.idlePaused = false;
        });
      } catch { await this.finish("failed"); throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
    }
    if (this.snapshot().status !== "waiting_user") return invalidControl();
    const lease = this.lease.acquire(ownerId);
    this.sensitive = true; this.frames.setSensitive(true); this.setState("user_control");
    return lease;
  }
  renew(ownerId: string, leaseId: string): ControlLeaseSnapshot {
    this.owner(ownerId); this.checkLeaseState(); return this.lease.renew(ownerId, leaseId);
  }
  /** 仅检验当前连接持有的租约是否合法且处于 user_control；refresh=true 时同步刷新活跃时间与租约续期。 */
  verifyControlLease(ownerId: string, leaseId: string, refresh = false): boolean {
    try {
      this.owner(ownerId);
      this.checkLeaseState();
      if (refresh) {
        this.lease.renew(ownerId, leaseId);
        this.lastActiveAt = this.now();
      } else {
        this.lease.validate(ownerId, leaseId);
      }
      return true;
    } catch {
      return false;
    }
  }
  async input(ownerId: string, frame: UserInputFrame): Promise<void> {
    this.owner(ownerId); this.checkLeaseState();
    if (frame.sessionId !== this.options.sessionId) throw new ComputerUseError("COMPUTER_USE_NOT_FOUND");
    // 不排队敏感输入；出现背压即撤销租约，防止旧输入跨控制权执行。
    if (this.pending) { this.waitForUser(); throw new ComputerUseError("COMPUTER_USE_LEASE_INVALID"); }
    const validated = parseVmStreamFrame(frame, this.options.display);
    if (validated.type !== "user-input") return invalidControl();
    this.lease.consume(ownerId, validated.leaseId, validated.seq);
    const action = validated.event;
    this.lastActiveAt = this.now();
    try { await this.run(async signal => {
      this.checkLeaseState(); this.lease.validate(ownerId, validated.leaseId);
      await this.options.executor.execute(action, signal);
    }); }
    catch { await this.finish("failed"); throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
  }
  async release(ownerId: string, leaseId: string): Promise<void> {
    this.owner(ownerId); this.checkLeaseState(); this.lease.validate(ownerId, leaseId);
    if (this.pending) throw new ComputerUseError("COMPUTER_USE_BUSY");
    this.lease.revoke(); this.setState("handoff_back");
    await this.pending;
    if (this.state !== "handoff_back") return invalidControl();
    try {
      const frame = await this.run(async signal => {
        if (!await this.options.executor.health(signal)) throw new Error();
        return this.options.executor.screenshot(signal);
      });
      if (this.state !== "handoff_back") return;
      this.sensitive = false; this.frames.setSensitive(false); this.frames.push(frame);
      this.risk = undefined; this.sinceObservation = 0; this.setState("agent_running");
    } catch { this.waitForUser(); throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
  }
  async agentAction(value: unknown): Promise<void> {
    await this.tick();
    if (this.state !== "agent_running" || this.pending || this.sensitive) return invalidControl();
    if (this.actions >= this.limits.maxActions) { await this.finish("expired"); return invalidControl(); }
    const action = parseComputerAction(value, this.options.display);
    try {
      await this.run(async signal => {
        // 每次动作后观察；Task 5 不得把人工模式截图送入模型。
        if (this.state !== "agent_running") return;
        if (action.type !== "screenshot") await this.options.executor.execute(action, signal);
        this.actions++; this.sinceObservation++;
        if (this.state === "agent_running") {
          const frame = await this.options.executor.screenshot(signal);
          if (this.state === "agent_running") { this.frames.push(frame); this.sinceObservation = 0; }
        }
      });
    } catch { await this.finish("failed"); throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
  }
  observeAgent() {
    if (this.state !== "agent_running" || this.sensitive || this.sinceObservation >= 5) return invalidControl();
    return this.frames.snapshot();
  }
  /** 宿主机 CLI 直控观察入口：仅允许在非敏感期的 agent_running 状态抓帧或区域放大。 */
  async agentObserve(options?: { fresh?: boolean; region?: [number, number, number, number] }): Promise<ScreenFrame> {
    await this.tick();
    if (this.state !== "agent_running" || this.sensitive) {
      throw new ComputerUseError(
        this.sensitive || this.state === "waiting_user" || this.state === "user_control"
          ? "COMPUTER_USE_SENSITIVE_INPUT_BLOCKED"
          : "COMPUTER_USE_CONTROL_REQUIRED",
      );
    }
    if (options?.region) {
      await this.agentAction({ type: "zoom", region: options.region });
      const zoomed = this.frames.snapshot().at(-1);
      if (!zoomed) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
      return zoomed;
    }
    if (options?.fresh === false) {
      const cached = this.frames.snapshot().at(-1);
      if (cached) return cached;
    }
    await this.agentAction({ type: "screenshot" });
    const latest = this.frames.snapshot().at(-1);
    if (!latest) throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    return latest;
  }
  /** 宿主机 CLI 直控动作入口：复用互斥锁、白名单、配额与敏感期封禁，支持关闭即时截图以加速多步序列。 */
  async agentAct(value: unknown, options?: { captureAfter?: boolean }): Promise<ScreenFrame | null> {
    await this.tick();
    if (this.state !== "agent_running" || this.pending || this.sensitive) {
      throw new ComputerUseError(
        this.sensitive || this.state === "waiting_user" || this.state === "user_control"
          ? "COMPUTER_USE_SENSITIVE_INPUT_BLOCKED"
          : "COMPUTER_USE_CONTROL_REQUIRED",
      );
    }
    if (this.actions >= this.limits.maxActions) {
      await this.finish("expired");
      return invalidControl();
    }
    const action = parseComputerAction(value, this.options.display);
    const captureAfter = options?.captureAfter !== false || action.type === "screenshot" || action.type === "zoom";
    let captured: ScreenFrame | null = null;
    try {
      await this.run(async (signal) => {
        if (this.state !== "agent_running") return;
        if (action.type !== "screenshot") {
          await this.options.executor.execute(action, signal);
        }
        this.actions++;
        if (captureAfter) {
          if (this.state === "agent_running") {
            const frame = await this.options.executor.screenshot(signal);
            if (this.state === "agent_running") {
              this.frames.push(frame);
              this.sinceObservation = 0;
              captured = frame;
            }
          }
        } else {
          this.sinceObservation++;
        }
      });
      return captured;
    } catch {
      await this.finish("failed");
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    }
  }
  subscribe(listener: (snapshot: ComputerUseSnapshot) => void): () => void {
    if (this.listeners.size >= 8) throw new ComputerUseError("COMPUTER_USE_BUSY");
    this.listeners.add(listener); return () => { this.listeners.delete(listener); };
  }
  async captureView(signal: AbortSignal) {
    if (!["agent_running", "waiting_user", "user_control"].includes(this.state) || this.idlePaused || this.pending) return undefined;
    if (this.viewPending) return undefined;
    const pending = this.options.executor.screenshot(signal); this.viewPending = pending;
    try {
      const frame = await pending;
      if (terminal.has(this.state) || signal.aborted) return undefined;
      return frame;
    } finally { if (this.viewPending === pending) this.viewPending = undefined; }
  }
  async revokeInput(uncertain = false): Promise<void> {
    if (terminal.has(this.state)) return;
    if (uncertain || this.pending) await this.finish("failed"); else this.waitForUser();
  }
  disconnect(ownerId: string): void { this.owner(ownerId); this.lease.disconnect(ownerId); }
  reconnect(ownerId: string, leaseId: string): void { this.owner(ownerId); this.checkLeaseState(); this.lease.reconnect(ownerId, leaseId); }
  async relayDisconnected(): Promise<void> {
    if (terminal.has(this.state)) return;
    // 存在未确认动作时，不能只切换界面状态；先终止 VM 才能保证动作不继续。
    if (this.pending) { await this.finish("failed"); return; }
    this.waitForUser();
  }
  async recoverAfterRestart(): Promise<void> { await this.finish("failed"); }
  async tick(): Promise<void> {
    if (terminal.has(this.state)) return;
    if (this.now() >= this.expiresAt) { await this.finish("expired"); return; }
    if (this.lease.expire() && this.state === "user_control") this.waitForUser();
    if (this.state === "waiting_user" && !this.pending && !this.idlePaused
      && this.now() - this.lastActiveAt >= this.limits.idleTimeoutMs) {
      try { await this.run(async () => {
        await this.options.runtime.pause(this.options.vmId); this.idlePaused = true;
      }); } catch { await this.finish("failed"); throw new ComputerUseError("COMPUTER_USE_VM_FAILED"); }
    }
  }
  private checkLeaseState(): void {
    if (this.now() >= this.expiresAt) {
      this.lease.revoke();
      throw new ComputerUseError("COMPUTER_USE_LEASE_INVALID");
    }
    if (this.lease.expire() && this.state === "user_control") this.waitForUser();
    if (this.state !== "user_control") throw new ComputerUseError("COMPUTER_USE_LEASE_INVALID");
  }
  private waitForUser(): void {
    this.lease.revoke(); this.sensitive = true; this.frames.setSensitive(true);
    if (!terminal.has(this.state)) this.setState("waiting_user");
  }
  async finish(state: "completed" | "failed" | "expired" | "stopped" = "stopped", options?: { summary?: string }): Promise<void> {
    if (this.cleanup) return this.cleanup;
    if (state === "completed") {
      this.risk = undefined;
      this.completionSummary = sanitizeCompletionSummary(options?.summary);
    }
    this.options.executor.disconnected?.removeEventListener("abort", this.onLoss);
    this.lease.revoke(); this.abort?.abort(); this.frames.setSensitive(true);
    clearInterval(this.timer); this.timer = undefined; this.setState(state);
    this.cleanup = this.options.runtime.destroy(this.options.vmId).catch(() => {
      this.options.onCleanupFailure(this.options.sessionId);
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    });
    return this.cleanup;
  }
  private async run<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.pending) throw new ComputerUseError("COMPUTER_USE_BUSY");
    const controller = new AbortController(); this.abort = controller;
    let timer: NodeJS.Timeout | undefined;
    // 只允许一个观测在途；动作保留入口后等待观测结束，不缓存或重放敏感输入。
    const execute = async () => { await this.viewPending; controller.signal.throwIfAborted(); return operation(controller.signal); };
    const promise = Promise.race([execute(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new ComputerUseError("COMPUTER_USE_VM_FAILED")); }, this.limits.actionTimeoutMs);
    })]);
    this.pending = promise;
    try { return await promise; }
    finally { clearTimeout(timer); if (this.pending === promise) { this.pending = undefined; this.abort = undefined; } }
  }
}
