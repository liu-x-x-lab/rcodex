import type { LocalCliHistoryIndexer } from "./local-cli-history-indexer.js";
import type { LlmRequestTelemetryStore } from "../llm-request-telemetry-store.js";
import type { PluginLiveSessionTelemetry, PluginLiveTpsTracker, PluginTelemetryServiceOptions } from "../user-plugins/telemetry-service.js";
import { LocalCliTelemetryCollector } from "./local-cli-telemetry-collector.js";
import type { LocalCliUsageStep } from "./local-cli-telemetry-types.js";

const HOLD_MS = 5_000;
const IDLE_MS = 15_000;

function displayedRate(rate: number, age: number): number {
  if (age <= HOLD_MS) return rate;
  if (age >= IDLE_MS) return 0;
  // 每次都从原始采样值计算，避免轮询频率影响衰减速度。
  const progress = (age - HOLD_MS) / (IDLE_MS - HOLD_MS);
  const value = rate * 0.5 * (1 + Math.cos(Math.PI * progress));
  return value < 0.1 ? 0 : Number(value.toFixed(2));
}

export class LocalLive {
  private rows = new Map<string, PluginLiveSessionTelemetry>();
  private deltas = new Map<string, number>();
  private collector?: LocalCliTelemetryCollector;
  constructor(private sessions: PluginTelemetryServiceOptions["listSessions"],
    private requests: LlmRequestTelemetryStore, private tracker: PluginLiveTpsTracker,
    readonly history?: LocalCliHistoryIndexer) {}

  get enabled() { return !!this.collector; }
  setEnabled(enabled: boolean) {
    if (enabled === this.enabled) return;
    if (enabled) {
      this.collector = new LocalCliTelemetryCollector(this.sessions, s => this.record(s), () => this.flush());
      this.collector.start();
      this.history?.start();
    } else {
      this.collector?.stop();
      this.history?.stop();
      this.collector = undefined;
      this.rows.clear();
      this.deltas.clear();
      this.tracker.clearLocal();
    }
  }

  private record(s: LocalCliUsageStep) {
    const id = s.stableId;
    const tps = s.durationMs > 0 ? Number((s.outputTokens * 1000 / s.durationMs).toFixed(2)) : 0;
    const request = this.requests.record({
      timestamp: s.timestamp, status: "ok", sourceType: "local", sourceLabel: "本机", operation: "turn",
      runtimeEngine: s.engine, provider: s.provider, providerName: s.provider, model: s.model,
      streaming: false, pricingMode: "unknown", totalDurationMs: s.durationMs, tokensPerSecond: tps,
      inputTokens: s.inputTokens, cachedInputTokens: s.cachedInputTokens, outputTokens: s.outputTokens,
      reasoningTokens: s.reasoningTokens, totalTokens: s.totalTokens,
    });
    const old = this.rows.get(id);
    const row: PluginLiveSessionTelemetry = old ?? {
      id, title: s.engine + " CLI", sourceType: "local", sourceLabel: "本机", workspaceName: "",
      provider: request.provider, providerName: request.providerName, status: "running", updatedAt: s.timestamp,
      currentTps: 0, peakTps: 0, avgTps: 0, sparkline: [],
      usage: { input: 0, cachedInput: 0, output: 0, reasoning: 0, total: 0, costUsd: 0 },
    };
    if (s.timestamp >= row.updatedAt) {
      row.model = request.model;
      row.updatedAt = s.timestamp;
      row.currentTps = tps;
    }
    row.sparkline = [...row.sparkline.slice(-29), tps];
    row.peakTps = Math.max(row.peakTps, tps);
    row.avgTps = row.sparkline.reduce((sum, value) => sum + value, 0) / row.sparkline.length;
    row.usage.input += request.inputTokens;
    row.usage.cachedInput += request.cachedInputTokens;
    row.usage.output += request.outputTokens;
    row.usage.reasoning += request.reasoningTokens ?? 0;
    row.usage.total += request.totalTokens;
    row.usage.costUsd += request.estimatedCostUsd ?? 0;
    this.rows.delete(id);
    this.rows.set(id, row);
    this.deltas.set(id, (this.deltas.get(id) ?? 0) + request.outputTokens);
    if (this.rows.size > 30) {
      const first = this.rows.keys().next().value!;
      this.rows.delete(first);
      this.deltas.delete(first);
    }
  }

  private flush() {
    for (const [id, delta] of this.deltas) {
      const row = this.rows.get(id);
      if (row) this.tracker.publishLocal(row, delta);
    }
    this.deltas.clear();
  }

  live(now: number) {
    const result: PluginLiveSessionTelemetry[] = [];
    for (const row of this.rows.values()) {
      const age = now - Date.parse(row.updatedAt);
      if (age > 600000) { this.rows.delete(row.id); continue; }
      result.push({ ...row, status: age <= IDLE_MS ? "running" : "idle", currentTps: displayedRate(row.currentTps, age) });
    }
    return result;
  }
}
