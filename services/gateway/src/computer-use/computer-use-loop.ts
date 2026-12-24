import type { ComputerUseSession } from "./computer-use-session.js";
import type { ComputerActionHistoryEntry, ComputerUseProviderAdapter } from "./computer-use-provider-adapter.js";
import { ComputerUseError } from "./computer-use-errors.js";
const terminal = new Set(["completed", "failed", "expired", "stopped"]);
const MAX_RECENT_ACTIONS = 10;
export class ComputerUseLoop {
  private running?: Promise<void>;
  private modelAbort?: AbortController;
  private stopped = false;
  private epoch = 0;
  private wake?: () => void;
  private completionSummary?: string;
  constructor(private readonly session: ComputerUseSession, private readonly adapter: ComputerUseProviderAdapter,
    private readonly task: { prompt: string; providerId: string; model: string }, private readonly maxTurns = 100) {
    if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > 300) throw new ComputerUseError("COMPUTER_USE_CONTROL_REQUIRED");
  }
  getSummary(): string | undefined { return this.completionSummary ?? this.session.snapshot().summary; }
  run(): Promise<void> { if (!this.running) this.running = this.perform(); return this.running; }
  async stop(): Promise<void> {
    this.stopped = true;
    this.modelAbort?.abort();
    this.wake?.();
    this.wake = undefined;
    try {
      await this.running;
    } catch {
      // 终态异常已在 perform() 中触发 session.finish("failed")，stop() 需幂等吸收，避免 DELETE/shutdown 误报 502。
    }
  }
  private async perform(): Promise<void> {
    const unsubscribe = this.session.subscribe(snapshot => {
      this.epoch++;
      if (snapshot.status !== "agent_running") this.modelAbort?.abort();
      this.wake?.(); this.wake = undefined;
    });
    let turn = 0;
    const recentActions: ComputerActionHistoryEntry[] = [];
    try {
      while (!this.stopped && !terminal.has(this.session.snapshot().status)) {
        if (this.session.snapshot().status !== "agent_running") { await new Promise<void>(resolve => { this.wake = resolve; }); continue; }
        if (turn >= this.maxTurns) { await this.session.finish("expired"); break; }
        const frames = this.session.observeAgent();
        if (!frames.length) { await this.session.agentAction({ type: "screenshot" }); continue; }
        const epoch = this.epoch, controller = new AbortController(); this.modelAbort = controller;
        const currentTurn = ++turn;
        const historySnapshot = recentActions.map(entry => ({ turn: entry.turn, action: structuredClone(entry.action) }));
        let decision: Awaited<ReturnType<ComputerUseProviderAdapter["next"]>>;
        const timer = setTimeout(() => controller.abort(), 60000);
        try {
          decision = await Promise.race([
            this.adapter.next({ ...this.task, frame: frames[frames.length - 1], turn: currentTurn, recentActions: historySnapshot }, controller.signal),
            new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(new ComputerUseError("COMPUTER_USE_VM_FAILED")), { once: true }))]);
        } catch (error) {
          if (this.stopped || epoch !== this.epoch || this.session.snapshot().status !== "agent_running") continue;
          throw error;
        } finally { clearTimeout(timer); this.modelAbort = undefined; }
        // 接管和交还可能在一次模型响应期间完成；epoch阻止旧结果在同名状态下复活。
        if (this.stopped || epoch !== this.epoch || this.session.snapshot().status !== "agent_running") continue;
        if (decision.kind === "completed") {
          this.completionSummary = decision.summary;
          await this.session.finish("completed", decision.summary ? { summary: decision.summary } : undefined);
          break;
        }
        if (decision.kind === "human") { await this.session.requestHumanInput(decision.risk); continue; }
        for (const action of decision.actions) {
          if (epoch !== this.epoch || this.session.snapshot().status !== "agent_running") break;
          await this.session.agentAction(action);
          recentActions.push({ turn: currentTurn, action: structuredClone(action) });
          if (recentActions.length > MAX_RECENT_ACTIONS) {
            recentActions.splice(0, recentActions.length - MAX_RECENT_ACTIONS);
          }
        }
      }
    } catch (error) {
      if (this.stopped || terminal.has(this.session.snapshot().status)) return;
      console.warn("[computer-use-loop] failed", {
        providerId: this.task.providerId,
        model: this.task.model,
        turn,
        code: error instanceof ComputerUseError ? error.code : "unknown",
      });
      await this.session.finish("failed");
      throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
    } finally { unsubscribe(); this.modelAbort?.abort(); this.wake = undefined; }
  }
}
