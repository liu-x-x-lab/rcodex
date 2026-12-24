import { workspaceBase } from "./llm-location.js";
import { streamAssistantResponse } from "./assistant-api-client.js";
import { evidenceCandidates, evidenceInput } from "./project-memory-curation.js";
import type { StoredProviderConfig } from "./provider-config.js";
import type { MemoryJob, MemoryStoreApi, MemoryUsage } from "./gateway-memory-types.js";
import { buildMemoryCuratorInput, parseMemoryCandidates } from "./gateway-memory-extraction.js";
export { buildMemoryCuratorInput, parseMemoryCandidates } from "./gateway-memory-extraction.js";

export const UNKNOWN_MEMORY_USAGE: MemoryUsage = { inputTokens: null, outputTokens: null, cachedInputTokens: null };
export interface MemoryProviderAccess {
  list(): StoredProviderConfig[];
  get(id: string): StoredProviderConfig | undefined;
}
export function availableMemoryModels(provider: StoredProviderConfig): string[] {
  return [...new Set([...provider.models, provider.defaultModel].filter(Boolean))].slice(0, 256);
}
export function canCurateMemory(provider: StoredProviderConfig | undefined): boolean {
  return Boolean(provider?.type === "openai-compatible" && provider.enabled && provider.baseUrl?.trim() && provider.apiKey?.trim());
}
export class GatewayMemoryCurator {
  private running: Promise<void> | undefined;
  private timer: NodeJS.Timeout | undefined;
  private recoveryTimer: NodeJS.Timeout | undefined;
  private wakePending = false;
  private controller: AbortController | undefined;
  private stopped = false;
  constructor(private readonly store: MemoryStoreApi, private readonly providers: MemoryProviderAccess,
    private readonly options: { fetch?: typeof fetch; delayMs?: number; recoveryMs?: number; evidenceAllowed?: (job: MemoryJob) => Promise<boolean> } = {}) {}

  start(): void {
    this.stopped = false;
    clearInterval(this.recoveryTimer);
    // 月预算恢复或配置外的环境恢复不一定伴随新输入，以低频轮询重新检查持久队列。
    this.recoveryTimer = setInterval(() => this.wake(), this.options.recoveryMs ?? 60_000);
    this.recoveryTimer.unref();
    this.wake();
  }
  wake(): void {
    if (this.stopped) return;
    this.wakePending = true;
    if (this.running || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.runDrain();
    }, this.options.delayMs ?? 2000);
    this.timer.unref();
  }
  async flush(): Promise<void> {
    clearTimeout(this.timer); this.timer = undefined;
    if (!this.running && !this.stopped) this.runDrain();
    await this.running;
  }
  async stop(): Promise<void> {
    this.stopped = true; clearTimeout(this.timer); this.timer = undefined;
    this.wakePending = false;
    clearInterval(this.recoveryTimer); this.recoveryTimer = undefined;
    this.controller?.abort(); await this.running?.catch(() => undefined);
  }
  /** 配置或遗忘变更会中止外部请求；最后一笔 usage 仍由持久任务记录。 */
  cancelCurrent(): void { this.controller?.abort(); }

  private runDrain(): Promise<void> {
    if (this.running) return this.running;
    this.wakePending = false;
    const task = this.drain().catch(() => {
      console.warn("[gateway-memory] curator_drain_failed");
    }).finally(() => {
      this.running = undefined;
      // claim 查询结束前的新 enqueue 可能看不到；完成后保留一次额外唤醒，仍单并发执行。
      if (this.wakePending && !this.stopped) this.wake();
    });
    this.running = task;
    return task;
  }

  private async drain(): Promise<void> {
    // 单次唤醒最多处理20项，避免大量历史导入长时间独占后台。
    for (let i = 0; i < 20 && !this.stopped; i++) {
      const job = await this.store.claimJob();
      if (!job) return;
      if (this.stopped) {
        // claim 已取得任务但关闭信号先到，不再开启新的外部请求。
        await this.store.finishJob({ id: job.id, state: "paused", usage: { ...UNKNOWN_MEMORY_USAGE }, errorCode: "memory_request_interrupted" });
        return;
      }
      await this.process(job);
    }
    if (!this.stopped) this.wakePending = true;
  }

  private async process(job: MemoryJob): Promise<void> {
    let usage = { ...UNKNOWN_MEMORY_USAGE };
    const recordUsage = (next: MemoryUsage) => {
      // SSE 可能先给部分计量，后续缺字段不应把已知消耗重新变成未知；累计值不重复相加。
      usage = { inputTokens: next.inputTokens ?? usage.inputTokens, outputTokens: next.outputTokens ?? usage.outputTokens,
        cachedInputTokens: next.cachedInputTokens ?? usage.cachedInputTokens };
    };
    const controller = this.controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90_000); timeout.unref();
    try {
      const settings = await this.store.getSettings();
      const provider = this.providers.get(job.providerId);
      if (settings.revision !== job.policyRevision) throw new Error("memory_policy_changed");
      if (!provider || !canCurateMemory(provider) || !availableMemoryModels(provider).includes(job.model)) {
        await this.store.finishJob({ id: job.id, state: "paused", usage, errorCode: "memory_model_unavailable" });
        return;
      }
      const request = async (bounded: { instructions: string; content: string }) => {
        let text = "";
        const result = await streamAssistantResponse({
        telemetry: { sourceType:"memory", sourceLabel:"记忆提炼",
          workspaceName: workspaceBase(job.evidenceWindow?.workspacePath),
          locationDetail: [workspaceBase(job.evidenceWindow?.workspacePath),job.source.sessionId ? "会话记忆提炼" : "导入记忆提炼"].filter(Boolean).join(" · "),
          jumpTarget: job.source.sessionId ? { kind:"session", id:job.source.sessionId } : undefined, operation:"memory_curate", runtimeEngine:"lightweight" },
        baseUrl: provider.baseUrl!, apiKey: provider.apiKey!,
          model: job.model, instructions: bounded.instructions, messages: [{ role: "user", content: bounded.content }], tools: [],
          maxOutputTokens: settings.maxOutputTokens, signal: controller.signal, fetch: this.options.fetch,
          onText: delta => { text += delta; }, onUsage: recordUsage });
        if (result.usage) recordUsage(result.usage);
        if (result.calls.length) throw new Error("memory_invalid_output");
        return text;
      };
      if (job.evidenceWindow) {
        const zero = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
        if (settings.mode !== "automatic" || !await this.options.evidenceAllowed?.(job)) {
          await this.store.finishJob({ id: job.id, state: "discarded", errorCode: "memory_evidence_expired", usage: zero }); return;
        }
        const bounded = evidenceInput(job, settings.maxInputTokens);
        if (!bounded.fits) { await this.store.finishJob({ id: job.id, state: "completed", candidates: [], usage: zero }); return; }
        const candidates = evidenceCandidates(await request(bounded),job);
        if (!await this.options.evidenceAllowed?.(job)) {
          await this.store.finishJob({ id: job.id, state: "discarded", errorCode: "memory_evidence_expired", usage }); return;
        }
        await this.store.finishJob({ id: job.id, state: "completed", candidates, usage }); return;
      }
      const queries = (job.captureTurns ?? [{ text: job.text }]).slice(-6).reverse();
      const references = await Promise.all(queries.map(turn => this.store.searchEntries({
        query: turn.text.slice(0, 500), projectId: job.projectId, limit: 8,
      })));
      const existing = [...new Map(references.flat().map(entry => [entry.id, entry])).values()].slice(0, 8);
      // 旧条目只作冲突定位，不作为本次新证据；其内容同样不可信。
      const bounded = buildMemoryCuratorInput(job.text, job.projectId, existing, settings.maxInputTokens,
        job.reason === "automatic" ? job.captureTurns ?? [{ text: job.text, source: job.source }] : undefined);
      if (job.reason === "import" && bounded.input !== job.text) throw new Error("memory_input_budget_exceeded");
      if (!bounded.input) {
        // 没有可在预算内完整判断的发言，不开启外部调用，也不保留未知用量预留。
        await this.store.finishJob({ id: job.id, state: "completed", candidates: [],
          usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 } });
        return;
      }
      const text = await request(bounded);
      const candidates = parseMemoryCandidates(text, { ...job, text: bounded.input,
        ...(bounded.captureTurns === undefined ? {} : { captureTurns: bounded.captureTurns }) }, bounded.existing);
      await this.store.finishJob({ id: job.id, state: "completed", candidates, usage });
    } catch (error) {
      const code = controller.signal.aborted ? "memory_request_interrupted"
        : error instanceof SyntaxError ? "memory_invalid_output"
        : error instanceof Error && ["memory_policy_changed", "memory_invalid_output", "memory_input_budget_exceeded", "memory_input_budget_too_small"].includes(error.message)
          ? error.message : "memory_model_request_failed";
      await this.store.finishJob({ id: job.id, state: code === "memory_policy_changed" ? "discarded" : "failed", usage, errorCode: code });
    } finally { clearTimeout(timeout); if (this.controller === controller) this.controller = undefined; }
  }
}
