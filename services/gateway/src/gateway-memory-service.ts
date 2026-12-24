import { createHash, randomUUID } from "node:crypto";
import type { LegacyMemoryMode } from "./memory-bridge/memory-governance-types.js";
import { GatewayMemoryCurator, availableMemoryModels, buildMemoryCuratorInput, canCurateMemory, type MemoryProviderAccess } from "./gateway-memory-curator.js";
import type { GatewayMemoryRuntime, MemoryEntry, MemorySettings, MemoryStoreApi, MemoryTurnContext, PreparedMemory } from "./gateway-memory-types.js";
import { MemoryValidationError, estimateMemoryTokens, hasProjectSpecificMemory, limitMemoryText, manualMemorySource, memoryInteger, memoryRecord,
  memoryString, redactMemorySecrets, validateMemoryEntry } from "./gateway-memory-validation.js";
import { boundedMemoryEntry, MEMORY_REFERENCE_OVERHEAD } from "./gateway-memory-reference.js";
import { isLowSignalMemoryText, MEMORY_CAPTURE_MAX_BYTES, MEMORY_CAPTURE_QUIET_MS } from "./gateway-memory-capture-policy.js";
import { GatewayMemoryDistiller } from "./gateway-memory-distiller.js";
import { currentEvidenceFilter, evidenceAllowed, projectCapture } from "./project-memory-service.js";
import type { EvidenceAccess, ProjectMemoryRuntime } from "./project-memory-runtime.js";
import { refuseCapture } from "./project-memory-choice.js";
import { evidenceKey } from "./project-memory-curation.js";

interface MemoryTurnBudget {
  sessionId: string; revision: number; touchedAt: number; reservedTokens: number; deliveredTokens: number;
  entries: Map<string, number>; invalidatedIds: Set<string>; deliveredIds: Set<string>;
}

export class GatewayMemoryService implements GatewayMemoryRuntime {
  readonly curator: GatewayMemoryCurator;
  readonly distiller: GatewayMemoryDistiller;
  readonly projectCapture?: ProjectMemoryRuntime;
  private readonly legacyMode: LegacyMemoryMode;
  private unavailable: string | null = null;
  private readonly deliveryQueues = new Map<string, Promise<void>>();
  private readonly turnBudgets = new Map<string, MemoryTurnBudget>();
  constructor(readonly store: MemoryStoreApi, private readonly providers: MemoryProviderAccess,
    private readonly runtimeOptions: { fetch?: typeof fetch; delayMs?: number; captureQuietMs?: number; distillIntervalMs?: number; projectEvidence?: EvidenceAccess; legacyMode?: LegacyMemoryMode } = {}) {
    this.legacyMode = runtimeOptions.legacyMode ?? "legacy";
    this.curator = new GatewayMemoryCurator(store, providers, { ...runtimeOptions, evidenceAllowed: job => evidenceAllowed(job,store,runtimeOptions.projectEvidence) });
    this.distiller = new GatewayMemoryDistiller(store, { intervalMs: runtimeOptions.distillIntervalMs });
    if (runtimeOptions.projectEvidence && this.legacyMode === "legacy") {
      this.projectCapture = projectCapture(store,runtimeOptions.projectEvidence,() => this.curator.wake());
    }
  }
  async initialize(): Promise<void> {
    if (this.legacyMode === "disabled") return;
    try {
      await this.store.ready();
      if (this.legacyMode === "legacy") {
        await this.store.recoverJobs();
        this.curator.start();
        this.distiller.start();
      }
    }
    catch { this.unavailable = "记忆存储不可用，请确认 Node.js 22.13 或以上版本及数据目录权限"; }
  }
  async close(): Promise<void> { this.distiller.stop(); await this.projectCapture?.idle(); await this.curator.stop(); await this.store.close(); }
  async disableProjectCapture(sessionId: string, providerId: string, workspacePath: string): Promise<void> {
    if (!this.projectCapture) return;
    this.projectCapture.forgetSession(sessionId);
    await this.projectCapture.idle();
    const project = await this.store.resolveProject(sessionId,workspacePath);
    if (project) await this.store.cancelProjectEvidence(evidenceKey({ sessionId,providerId,projectId:project.id }),false);
  }
  async configuration() {
    if (this.unavailable) return { available: false, config: null, error: this.unavailable };
    return { available: true, config: await this.store.getSettings() };
  }
  async options() {
    return {
      providers: this.providers.list().filter(canCurateMemory).map(p => ({ id: p.id, displayName: p.displayName,
        models: availableMemoryModels(p), defaultModel: p.defaultModel })),
      projects: await this.store.listProjects(),
    };
  }
  private assertLegacyWritable(): void {
    if (this.legacyMode !== "legacy") {
      throw new MemoryValidationError("旧版记忆写入已下线，请前往记忆共治中心操作", "legacy_memory_retired", 410);
    }
  }
  async configure(value: unknown) {
    this.assertLegacyWritable();
    const body = memoryRecord(value), current = await this.store.getSettings();
    const revision = memoryInteger(body.revision, 1, Number.MAX_SAFE_INTEGER);
    const patch: Partial<Omit<MemorySettings, "revision">> = {};
    if (body.mode !== undefined) {
      if (!["off", "manual", "automatic"].includes(String(body.mode))) throw new MemoryValidationError("记忆模式不正确");
      patch.mode = body.mode as MemorySettings["mode"];
    }
    for (const key of ["providerId", "model"] as const) if (body[key] !== undefined) {
      patch[key] = body[key] === null || body[key] === "" ? null : memoryString(body[key], 256);
    }
    if (body.allowedProviderIds !== undefined) throw new MemoryValidationError("记忆已统一用于当前 Gateway，请刷新设置页面");
    for (const [key, min, max] of [
      ["maxContextTokens", 256, 4000], ["maxSessionTokens", 512, 16000], ["monthlyTokenBudget", 1000, 100000000],
      ["maxInputTokens", 3000, 12000], ["maxOutputTokens", 256, 4000],
    ] as const) if (body[key] !== undefined) {
      // 月额度0表示不限；单次输入、输出与召回预算仍保留原有边界。
      patch[key] = key === "monthlyTokenBudget" && body[key] === 0 ? 0 : memoryInteger(body[key], min, max);
    }
    let next = { ...current, ...patch };
    // 初次开启复用已有模型配置；保存之后固定该模型，失效时不静默换服务。
    if (next.mode === "automatic" && !next.providerId && !next.model) {
      const provider = this.providers.list().find(p => canCurateMemory(p) && availableMemoryModels(p).length);
      if (provider) { patch.providerId = provider.id; patch.model = provider.defaultModel || availableMemoryModels(provider)[0]!; next = { ...next, ...patch }; }
    }
    if (next.maxSessionTokens < next.maxContextTokens) throw new MemoryValidationError("会话累计预算不能小于单轮预算");
    if (next.providerId || next.model || next.mode === "automatic") {
      const p = next.providerId ? this.providers.get(next.providerId) : undefined;
      if (!p || !canCurateMemory(p) || !next.model || !availableMemoryModels(p).includes(next.model)) {
        if (next.mode !== "off") throw new MemoryValidationError("请选择可用的整理 Provider 和其模型");
      }
    }
    const config = await this.store.updateSettings(patch, revision);
    this.projectCapture?.clear();
    this.curator.cancelCurrent(); this.curator.wake();
    return { available: true, config };
  }
  private empty(revision = 0, projectId: string | null = null, available = false): PreparedMemory {
    return { available, referenceText: "", entries: [], estimatedTokens: 0, projectId, policyRevision: revision };
  }
  private async permitted(context: MemoryTurnContext): Promise<MemorySettings | null> {
    if (this.unavailable || context.memoryDisabled) return null;
    const settings = await this.store.getSettings();
    if (settings.mode === "off") return null;
    return settings;
  }
  async isEnabled(): Promise<boolean> {
    if (this.unavailable || this.legacyMode !== "legacy") return false;
    const settings = await this.store.getSettings();
    return settings.mode !== "off";
  }
  private async withinSession<T>(sessionId: string, run: () => Promise<T>): Promise<T> {
    const prior = this.deliveryQueues.get(sessionId) ?? Promise.resolve();
    const task = prior.catch(() => undefined).then(run), settled = task.then(() => undefined, () => undefined);
    this.deliveryQueues.set(sessionId, settled);
    try { return await task; }
    finally { if (this.deliveryQueues.get(sessionId) === settled) this.deliveryQueues.delete(sessionId); }
  }
  private turnBudget(context: MemoryTurnContext, revision: number): MemoryTurnBudget {
    const key = `${context.sessionId}:${context.sourceId}`, now = Date.now();
    for (const [id, turn] of this.turnBudgets) if (now - turn.touchedAt > 3600000) this.turnBudgets.delete(id);
    let turn = this.turnBudgets.get(key);
    if (!turn || turn.revision !== revision) {
      if (this.turnBudgets.size >= 2048) this.turnBudgets.delete(this.turnBudgets.keys().next().value!);
      turn = { sessionId: context.sessionId, revision, touchedAt: now, reservedTokens: 0, deliveredTokens: 0,
        entries: new Map(), invalidatedIds: new Set(), deliveredIds: new Set() };
      this.turnBudgets.set(key, turn);
    }
    turn.touchedAt = now; return turn;
  }
  async validatePrepared(context: MemoryTurnContext, prepared: PreparedMemory): Promise<boolean> {
    try {
      const settings = await this.permitted(context);
      if (!settings || settings.revision !== prepared.policyRevision || !prepared.available) return false;
      return (await this.store.resolveProject(context.sessionId, context.workspacePath))?.id === (prepared.projectId ?? undefined);
    } catch { return false; }
  }
  async resetContext(sessionId: string, preserveReferences = false): Promise<void> {
    await this.withinSession(sessionId, async () => {
      const current = preserveReferences ? await this.store.getContextState(sessionId) : null;
      // 压缩摘要可能仍保留历史事实，只重置额度；稳定ID用于未来的纠错/遗忘通知。
      await this.store.setContextState(sessionId, current ? { ...current, estimatedTokens: 0 } : null);
      for (const [key, turn] of this.turnBudgets) if (turn.sessionId === sessionId) this.turnBudgets.delete(key);
    });
  }

  async prepare(context: MemoryTurnContext): Promise<PreparedMemory> {
    if (this.legacyMode !== "legacy") return this.empty();
    return this.reference(context, context.prompt, true);
  }
  async search(context: MemoryTurnContext, query: string): Promise<PreparedMemory> {
    if (this.legacyMode !== "legacy") return this.empty();
    return this.reference(context, memoryString(query, 1000), false);
  }
  private async reference(context: MemoryTurnContext, query: string, includePreferences: boolean): Promise<PreparedMemory> {
    return this.withinSession(context.sessionId, () => this.buildReference(context, query, includePreferences));
  }
  private async buildReference(context: MemoryTurnContext, query: string, includePreferences: boolean): Promise<PreparedMemory> {
    const settings = await this.permitted(context);
    if (!settings) return this.empty();
    const turn = this.turnBudget(context, settings.revision);
    const project = context.workspacePath
      ? await this.store.ensureWorkspaceProject(context.sessionId, context.workspacePath)
      : await this.store.resolveProject(context.sessionId);
    const projectId = project?.id ?? null;
    const [matched, preferences, state] = await Promise.all([
      this.store.searchEntries({ query: limitMemoryText(query, 1200), projectId, limit: 16 }),
      includePreferences ? this.store.searchEntries({ query: "", projectId: null, limit: 8 }) : Promise.resolve([]),
      context.runtime !== "assistant-api" ? this.store.getContextState(context.sessionId) : Promise.resolve(null),
    ]);
    const versions = new Map((state?.entries ?? []).map(e => [e.id, e.version]));
    const all = new Map<string, MemoryEntry>();
    const currentFile = currentEvidenceFilter(context.workspacePath, this.runtimeOptions.projectEvidence);
    // 已进入长会话的事实被修改或遗忘时，失效通知优先于普通召回。
    const invalidated: string[] = [];
    if (state) for (const old of state.entries.slice(-128)) {
      const current = await this.store.getEntry(old.id);
      const usable = current && await currentFile(current);
      if (!usable || !current || current.version !== old.version || (current.scope === "project" && current.projectId !== projectId)) {
        if (!turn.invalidatedIds.has(old.id)) invalidated.push(old.id);
        if (current && usable && (current.scope === "personal" || current.projectId === projectId)) all.set(current.id, current);
      }
    }
    for (const row of preferences.filter(e => e.kind === "preference")) all.set(row.id, row);
    for (const row of matched) if (!all.has(row.id) && await currentFile(row)) all.set(row.id, row);
    const singleBudget = Math.min(settings.maxContextTokens, context.contextWindow ? Math.floor(context.contextWindow * .05) : Infinity);
    const sessionBudget = Math.min(settings.maxSessionTokens, context.contextWindow ? Math.floor(context.contextWindow * .1) : Infinity);
    const remaining = context.runtime !== "assistant-api"
      ? sessionBudget - (state?.estimatedTokens ?? 0) - (turn.reservedTokens - turn.deliveredTokens) : singleBudget;
    // prepare 与同轮所有 memory_search 共用预留，尚未ACK也不能重复拿额度。
    const budget = Math.max(0, Math.min(singleBudget - turn.reservedTokens, remaining));
    const output = this.empty(settings.revision, projectId, true);
    output.deliveryId = randomUUID();
    let text = invalidated.length ? `先前参考中的以下记忆已失效，不再用于判断目标或操作：${invalidated.join(",")}。\n` : "";
    const contentBudget = Math.max(0, budget - MEMORY_REFERENCE_OVERHEAD);
    if (estimateMemoryTokens(text) > contentBudget) return { ...output, needsNewSession: true };
    for (const entry of all.values()) {
      if (output.entries.length >= 8) break;
      if (turn.entries.get(entry.id) === entry.version || (versions.get(entry.id) === entry.version && !invalidated.includes(entry.id))) continue;
      if (!versions.has(entry.id) && versions.size + output.entries.length >= 128) continue;
      const block = boundedMemoryEntry(entry, contentBudget - estimateMemoryTokens(text));
      if (!block) {
        if (invalidated.includes(entry.id)) return { ...output, needsNewSession: true };
        continue;
      }
      text += block; output.entries.push({ id: entry.id, version: entry.version });
    }
    output.referenceText = text;
    output.invalidatedIds = invalidated;
    output.estimatedTokens = text ? estimateMemoryTokens(text) + MEMORY_REFERENCE_OVERHEAD : 0;
    turn.reservedTokens += output.estimatedTokens;
    for (const item of output.entries) turn.entries.set(item.id, item.version);
    for (const id of invalidated) turn.invalidatedIds.add(id);
    return output;
  }
  async delivered(context: MemoryTurnContext, prepared: PreparedMemory): Promise<void> {
    if (this.legacyMode !== "legacy") return;
    await this.withinSession(context.sessionId, () => this.recordDelivered(context, prepared));
  }
  private async recordDelivered(context: MemoryTurnContext, prepared: PreparedMemory): Promise<void> {
    const settings = await this.permitted(context);
    if (!settings || settings.revision !== prepared.policyRevision || !prepared.available) return;
    const turn = this.turnBudget(context, settings.revision);
    if (prepared.deliveryId && turn.deliveredIds.has(prepared.deliveryId)) return;
    const turnId = context.turnId ?? context.sourceId;
    await this.store.recordUse({ sessionId: context.sessionId, turnId, providerId: context.providerId,
      entries: prepared.entries, estimatedTokens: prepared.estimatedTokens });
    if (context.runtime !== "assistant-api" && prepared.estimatedTokens) {
      const current = await this.store.getContextState(context.sessionId);
      const entries = new Map((current?.entries ?? []).map(e => [e.id, e]));
      for (const id of prepared.invalidatedIds ?? []) entries.delete(id);
      for (const item of prepared.entries) entries.set(item.id, item);
      await this.store.setContextState(context.sessionId, {
        entries: [...entries.values()].slice(-128), estimatedTokens: (current?.estimatedTokens ?? 0) + prepared.estimatedTokens,
      });
    }
    if (prepared.deliveryId) turn.deliveredIds.add(prepared.deliveryId);
    turn.deliveredTokens += prepared.estimatedTokens;
    if (context.structuredAnswer) return;
    // 已确切匹配的短答只走选择任务，不能再拆成一份缺失方案的用户输入。
    if (this.projectCapture?.acknowledge(context, prepared, settings)) return;
    if (settings.mode !== "automatic" || context.learningDisabled) return;
    const prompt = redactMemorySecrets(context.prompt).trim();
    const captureKey = createHash("sha256").update(JSON.stringify([
      context.sessionId, context.providerId, prepared.projectId, settings.revision,
    ])).digest("hex");
    if (refuseCapture(prompt)) {
      await this.store.discardCaptureJobs(captureKey); return;
    }
    if (!prompt || isLowSignalMemoryText(prompt)) return;
    await this.enqueue(prompt, prepared.projectId, "automatic", {
      eventId: context.sourceId, sessionId: context.sessionId, turnId, role: "user",
      excerpt: limitMemoryText(prompt, 1000), observedAt: new Date().toISOString(),
    }, settings, captureKey);
  }
  private async enqueue(text: string, projectId: string | null, reason: "automatic" | "import",
    source: import("./gateway-memory-types.js").MemorySource, settings?: MemorySettings, captureKey?: string) {
    const cfg = settings ?? await this.store.getSettings();
    if (cfg.mode === "off" || (reason === "automatic" && cfg.mode !== "automatic")) throw new MemoryValidationError("记忆整理当前未开启");
    const provider = cfg.providerId ? this.providers.get(cfg.providerId) : undefined;
    if (!provider || !canCurateMemory(provider) || !cfg.model || !availableMemoryModels(provider).includes(cfg.model)) throw new MemoryValidationError("整理模型不可用，请检查记忆设置");
    // 自动捕获先持久保留完整发言，再统一按模型预算选整轮；过长输入不截断成事实。
    if (reason === "automatic" && estimateMemoryTokens(text) > MEMORY_CAPTURE_MAX_BYTES) {
      if (captureKey) await this.store.discardCaptureJobs(captureKey);
      return null;
    }
    const input = reason === "automatic" ? redactMemorySecrets(text)
      : buildMemoryCuratorInput(redactMemorySecrets(text), projectId, [], cfg.maxInputTokens).input;
    if (reason === "import" && input !== redactMemorySecrets(text)) throw new MemoryValidationError("资料超过本次整理输入预算，请分批整理");
    const job = await this.store.enqueueJob({
      dedupeKey: createHash("sha256").update(`${source.eventId}:${reason}`).digest("hex"),
      text: input, source: { ...source, excerpt: limitMemoryText(input, 1000) }, projectId,
      reason, policyRevision: cfg.revision, providerId: provider.id, model: cfg.model,
      reservedTokens: cfg.maxInputTokens + cfg.maxOutputTokens,
      ...(reason === "automatic" && captureKey ? { captureKey,
        captureTurns: [{ text: input, source: { ...source, excerpt: limitMemoryText(input, 1000) } }],
        readyAt: new Date(Date.now() + (this.runtimeOptions.captureQuietMs ?? MEMORY_CAPTURE_QUIET_MS)).toISOString(),
      } : {}),
    });
    if (!job) {
      if (reason === "import") throw new MemoryValidationError("待整理队列已满或来源已遗忘，本次资料未入队", "memory_queue_full", 429);
      return null;
    }
    this.curator.wake(); return job;
  }
  async importText(value: unknown) {
    this.assertLegacyWritable();
    const input = memoryRecord(value), text = redactMemorySecrets(memoryString(input.text, 30000));
    const projectId = input.projectId ? memoryString(input.projectId, 128) : null;
    if (projectId && !(await this.store.listProjects()).some(p => p.id === projectId)) throw new MemoryValidationError("项目不存在");
    return { job: await this.enqueue(text, projectId, "import", manualMemorySource("document", text)) };
  }
  async remember(context: MemoryTurnContext, text: string): Promise<MemoryEntry> {
    this.assertLegacyWritable();
    const settings = await this.permitted(context);
    if (!settings || context.learningDisabled) throw new MemoryValidationError("当前会话未启用 Gateway 记忆写入");
    // 自动学习不能变成模型随意写权限；工具入口必须有当前用户明确意图。
    if (!/(记住|记下来|保存.*记忆|remember|memorize)/iu.test(context.prompt)
      || /(?:不要|别|不用|无需|不必).{0,8}(?:记住|记下来|保存)|(?:do not|don't|never)\s+(?:remember|memorize)/iu.test(context.prompt)) {
      throw new MemoryValidationError("请由用户明确要求保存记忆");
    }
    text = memoryString(text, 2000);
    if (!redactMemorySecrets(context.prompt).includes(text)) throw new MemoryValidationError("记忆内容必须有本轮用户原文依据，不能扩写事实");
    const project = await this.store.resolveProject(context.sessionId, context.workspacePath);
    if (!project && hasProjectSpecificMemory(context.prompt)) throw new MemoryValidationError("请先关联项目，再保存该项目的专属记忆");
    return this.store.saveEntry(validateMemoryEntry({ kind: "decision", scope: project ? "project" : "personal",
      projectId: project?.id ?? null, subject: text.slice(0, 60), text, aliases: [] }, {
      eventId: context.sourceId, role: "user", sessionId: context.sessionId, turnId: context.turnId,
      excerpt: limitMemoryText(redactMemorySecrets(context.prompt), 1000), observedAt: new Date().toISOString(),
    }), undefined, undefined, settings.revision);
  }
  async forget(context: MemoryTurnContext, id: string, expectedVersion: number): Promise<void> {
    this.assertLegacyWritable();
    const settings = await this.permitted(context);
    if (!settings || context.learningDisabled || !/(忘掉|忘记|删除.*记忆|forget)/iu.test(context.prompt)
      || /(?:不要|别|不用|无需|不必|不需要).{0,8}(?:忘|删除|移除)|(?:do\s+not|don['’]t|never).{0,12}\bforget\b/iu.test(context.prompt)) {
      throw new MemoryValidationError("请由用户明确要求忘记这条记忆");
    }
    const entry = await this.store.getEntry(id), project = await this.store.resolveProject(context.sessionId, context.workspacePath);
    if (!entry || (entry.scope === "project" && entry.projectId !== project?.id)) throw new MemoryValidationError("记忆不存在或不属于当前项目", "memory_not_found", 404);
    await this.store.forgetEntry(id, expectedVersion, settings.revision); this.curator.cancelCurrent();
  }
  async save(value: unknown, id?: string): Promise<MemoryEntry> {
    this.assertLegacyWritable();
    const body = memoryRecord(value), entry = validateMemoryEntry(body);
    if (entry.projectId && !(await this.store.listProjects()).some(p => p.id === entry.projectId)) throw new MemoryValidationError("项目不存在");
    const result = await this.store.saveEntry(entry, id, id ? memoryInteger(body.version, 1, Number.MAX_SAFE_INTEGER) : undefined);
    if (id) this.curator.cancelCurrent();
    return result;
  }
  async remove(id: string, version: number): Promise<void> {
    this.assertLegacyWritable();
    await this.store.forgetEntry(id, version); this.curator.cancelCurrent();
  }
}
