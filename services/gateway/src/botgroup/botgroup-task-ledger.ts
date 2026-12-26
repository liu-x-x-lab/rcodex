import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { assertValidGroupId, BotGroupValidationError, type BotGroupTaskId, type BotGroupTaskIdentity } from "./botgroup-types.js";
import type { BranchEvidence, SynthesisEvidence } from "./botgroup-action-arbiter.js";
export interface BotGroupTaskLedgerFile {
  schemaVersion: 1;
  groupId: string;
  updatedAt: string;
  revision: number;
  /** 最多 64 项。仅按 4.2 清理可安全移除的旧记录 */
  tasks: Record<BotGroupTaskId, PersistedTaskRecord>;
  /** 独立持久化去重凭据，不依赖看板 300 条/30 天裁剪（最多 200 条，可安全清理时才轮换） */
  deliveredCallbacks: Array<{
    key: string; // `${dispatchId}:${finalMessageSeq}`
    taskId: BotGroupTaskId;
    deliveredAt: string;
    callbackMessageId?: string;
  }>;
}

export type PersistedTaskStatus =
  | "running"
  | "waiting_user"
  | "completed"
  | "failed"
  | "cancelled"
  | "needs_attention"
  | "interrupted_by_restart";

export interface PersistedDispatchIntent {
  intentId: string; // 一次分配，跨重试不变
  waveKey: string;
  sourceTurnId: string; // 初始投递用根消息 ID，后续投递用来源回合 ID
  fromBotId?: string;
  targetBotId: string;
  replyToAskSeq?: number;
  hop: number;
  delivery: "initial" | "queue" | "steer" | "synthesis";
  /** 关联触发本委派的群消息 seq（正式消息落盘后回填） */
  sourceMessageSeq?: number;
  /** 已热注入到本条在途派单意图的人类追加消息 seq 列表（最多保留最近 24 条）。 */
  steeredMessageSeqs?: number[];
  status: "prepared" | "uncertain" | "passed" | "steered" | "dispatched" | "completed" | "failed" | "cancelled" | "interrupted_by_restart";
  resultMessageSeq?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PersistedWaveRecord {
  waveKey: string;
  participantBotIds: string[];
  synthesizerBotId?: string;
  /** 各分支终态结果引用 */
  branchResults: Record<string, BranchEvidence>;
  revision: number;
  synthesisState: "waiting" | "reserved" | "running" | "settled" | "attention";
  synthesisIntentId?: string;
  dispatchedTargets: string[]; // 即使已压缩旧意图也保留本波去重依据
  deferredAskUserBotIds: string[];
  suggestions: Array<{ id: string; kind: "ask_user" | "delegate"; sourceSeq: number; handledAtSeq?: number }>;
  evidence?: SynthesisEvidence;
  synthesisResultSeq?: number;
}

export interface PersistedCallbackRecord {
  dispatchId: string;
  sourceBotId: string;
  sourceThreadId: string;
  sourceMessageId?: string;
  resolvedThreadId?: string;
  receiverEpoch?: string; // 接收端凭据保护期标识，线程重建或保护丢失时失效
  // 来源名称和展示信息从根消息的 dispatchedFrom 引用读取
  wakeSourceBot: boolean;
  autoCallback: boolean;
  /** 当任务终态且满足回传条件时锁定 finalMessageSeq */
  status: "tracking" | "pending_delivery" | "delivered" | "failed";
  manual?: boolean;
  claimId?: string; // 同键单飞，进程重启后只允许对账
  recoveryAttempted?: boolean; // 补发前持久化，防止重复重启反复发送
  finalMessageSeq?: number;
  finalStatus?: "completed" | "failed";
  attempts: number;
  lastErrorCode?: string;
  deliveredAt?: string;
  callbackMessageId?: string;
}

export interface PersistedTaskRecord {
  identity: BotGroupTaskIdentity;
  revision: number; // 任务级比较并交换
  nextWaveOrdinal: number;
  mode: "enforced";
  finalResultSeq?: number;
  scheduleResultReadAt?: string;
  attentionReason?: string;
  status: PersistedTaskStatus;
  /** 归属于本任务的正式结果引用，过程消息不计入 */
  resultMessageSeqs: number[];
  /** 本任务尚未解决的拍板消息 seq 列表 */
  pendingAskSeqs: number[];
  waves: Record<string, PersistedWaveRecord>;
  /** 上限 96 条；写入前自动按波次压缩已结算且无引用的较早历史波次 */
  intents: PersistedDispatchIntent[];
  callback?: PersistedCallbackRecord; // 自动回传
  manualClaims?: Record<string, PersistedCallbackRecord>; // 手动使用独立键，不覆盖自动回传的最终序号
  createdAt: string;
  updatedAt: string;
  recoveryNotifiedAt?: string;
  settledAt?: string;
}

export function summarizeTask(t: PersistedTaskRecord) {
  const {taskId, rootSeq, origin} = t.identity;
  const waves = Object.values(t.waves);
  const total = waves.reduce((n,w) => n + w.participantBotIds.length, 0);
  const completedBranches = waves.reduce((n,w) =>
    n + w.participantBotIds.filter(id => Object.hasOwn(w.branchResults,id)).length, 0);
  return { taskId, rootSeq, origin, status: t.status, completedBranches,
    unfinishedBranches: total - completedBranches,
    waitingSynthesis: waves.some(w => w.synthesisState === "waiting" &&
      w.participantBotIds.every(id => Object.hasOwn(w.branchResults,id))) };
}

export function canContinue(t: PersistedTaskRecord) {
  return ["running", "waiting_user", "interrupted_by_restart"].includes(t.status);
}

export const BOTGROUP_LEDGER_MAX_TASK_INTENTS = 96;
export const BOTGROUP_LEDGER_MAX_RESULT_SEQS = 128;
export const BOTGROUP_LEDGER_MAX_BYTES = 256 * 1024;
const BOTGROUP_LEDGER_ENSURE_CAPACITY_BYTES = 220 * 1024;
const BOTGROUP_LEDGER_COMPACT_INTENT_THRESHOLD = 64;
const BOTGROUP_LEDGER_KEEP_RECENT_WAVES = 4;

const queues = new Map<string, Promise<unknown>>();
const now = () => new Date().toISOString();
export const inFlight = (i: PersistedDispatchIntent) => ["prepared","dispatched","steered","uncertain"].includes(i.status);
function check(ok: unknown, full = false): asserts ok {
  if (!ok) throw new BotGroupValidationError(
    full ? `任务台账容量已满（单任务派单意图最多 ${BOTGROUP_LEDGER_MAX_TASK_INTENTS} 条），请新起一条消息继续` : "任务台账不可用，请核对",
    full ? "botgroup_ledger_full" : "botgroup_ledger_unavailable",
    full ? 409 : 503,
  );
}
function validate(file: BotGroupTaskLedgerFile, group: string) {
  check(file.schemaVersion === 1 && file.groupId === group && Number.isSafeInteger(file.revision) &&
    file.tasks && !Array.isArray(file.tasks) && Array.isArray(file.deliveredCallbacks));
  check(Object.keys(file.tasks).length <= 64 && file.deliveredCallbacks.length <= 200, true);
  for (const t of Object.values(file.tasks)) {
    const id = t.identity;
    check(id.groupId === group && id.taskId === group + ":" + id.rootSeq && file.tasks[id.taskId] === t &&
      Number.isSafeInteger(id.rootSeq) && id.rootSeq > 0 && t.mode === "enforced" && Number.isSafeInteger(t.revision));
    check(id.origin === "human" || id.origin === "dispatch" && id.dispatchId ||
      id.origin === "schedule" && id.scheduleRunId || id.origin === "deploy_verify" && id.deployHandoffId);
    check(["running","waiting_user","completed","failed","cancelled","needs_attention","interrupted_by_restart"].includes(t.status));
    check(Array.isArray(t.intents) && Array.isArray(t.pendingAskSeqs) && Array.isArray(t.resultMessageSeqs));
    check(t.intents.length <= BOTGROUP_LEDGER_MAX_TASK_INTENTS && t.resultMessageSeqs.length <= BOTGROUP_LEDGER_MAX_RESULT_SEQS, true);
    check(new Set(t.intents.map(i => i.intentId)).size === t.intents.length);
    check(t.resultMessageSeqs.every(n=>Number.isSafeInteger(n)&&n>0) &&
      t.pendingAskSeqs.every(n=>t.resultMessageSeqs.includes(n)));
    check(Number.isSafeInteger(t.nextWaveOrdinal) && t.nextWaveOrdinal>0);
    for (const i of t.intents) {
      check(i.intentId && i.sourceTurnId && i.targetBotId && i.waveKey.startsWith(id.taskId + ":w:") &&
        t.waves[i.waveKey]?.waveKey === i.waveKey && ["prepared","uncertain","passed","steered","dispatched",
          "completed","failed","cancelled","interrupted_by_restart"].includes(i.status));
      if (i.steeredMessageSeqs !== undefined) {
        check(
          Array.isArray(i.steeredMessageSeqs)
          && i.steeredMessageSeqs.length <= 24
          && i.steeredMessageSeqs.every((seq) => Number.isSafeInteger(seq) && seq > 0),
        );
      }
    }
    for (const w of Object.values(t.waves)) {
      check(w.waveKey.startsWith(id.taskId + ":w:") && w.participantBotIds.length <= 12 &&
        t.waves[w.waveKey]===w && Number.isSafeInteger(w.revision) &&
        ["waiting","reserved","running","settled","attention"].includes(w.synthesisState));
      for (const b of Object.values(w.branchResults)) check(t.intents.some(i => i.intentId === b.intentId && i.waveKey === w.waveKey));
    }
    if (t.callback?.status==="pending_delivery") {
      check(t.callback.finalMessageSeq===t.finalResultSeq && !!t.finalResultSeq && !t.pendingAskSeqs.length &&
        !t.intents.some(inFlight) && ["completed","failed"].includes(t.status) &&
        t.intents.some(i=>i.resultMessageSeq===t.finalResultSeq) &&
        !!t.callback.receiverEpoch===!!t.callback.resolvedThreadId);
    }
    if (t.callback) check(t.callback.dispatchId === id.dispatchId && t.callback.sourceBotId && t.callback.sourceThreadId &&
      (!t.callback.finalMessageSeq || t.resultMessageSeqs.includes(t.callback.finalMessageSeq)));
  }
}

function waveOrdinal(waveKey: string): number {
  const idx = waveKey.lastIndexOf(":w:");
  if (idx < 0) return Number.MAX_SAFE_INTEGER;
  const parsed = Number(waveKey.slice(idx + 3));
  return Number.isSafeInteger(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

/**
 * 清理已完全结算且无引用锚点的较早历史波次及其关联意图，防止长链路任务触发单任务容量上限。
 * 整波原子移除，保证 waves[*].branchResults 与 intents 的双向引用不变量恒成立。
 */
export function compactSettledHistory(
  t: PersistedTaskRecord,
  incomingIntents = 0,
  preserveWaveKey?: string,
): number {
  const needCompactIntents = t.intents.length + incomingIntents > BOTGROUP_LEDGER_COMPACT_INTENT_THRESHOLD
    || t.intents.length + incomingIntents > BOTGROUP_LEDGER_MAX_TASK_INTENTS;
  const needCompactResults = t.resultMessageSeqs.length >= BOTGROUP_LEDGER_MAX_RESULT_SEQS - 4;
  if (!needCompactIntents && !needCompactResults) return 0;

  const waveKeys = Object.keys(t.waves).sort((a, b) => waveOrdinal(a) - waveOrdinal(b));
  if (waveKeys.length <= BOTGROUP_LEDGER_KEEP_RECENT_WAVES) return 0;

  const protectedWaveKeys = new Set(waveKeys.slice(-BOTGROUP_LEDGER_KEEP_RECENT_WAVES));
  if (preserveWaveKey) protectedWaveKeys.add(preserveWaveKey);

  const protectedSeqs = new Set<number>(t.pendingAskSeqs);
  if (t.finalResultSeq) protectedSeqs.add(t.finalResultSeq);
  if (t.callback?.finalMessageSeq) protectedSeqs.add(t.callback.finalMessageSeq);
  for (const claim of Object.values(t.manualClaims ?? {})) {
    if (claim.finalMessageSeq) protectedSeqs.add(claim.finalMessageSeq);
  }

  const intentsByWave = new Map<string, PersistedDispatchIntent[]>();
  for (const intent of t.intents) {
    const bucket = intentsByWave.get(intent.waveKey) ?? [];
    bucket.push(intent);
    intentsByWave.set(intent.waveKey, bucket);
  }

  const removableWaves = new Set<string>();
  const removableSeqs = new Set<number>();
  let remainingIntents = t.intents.length;
  let remainingResults = t.resultMessageSeqs.length;

  for (const waveKey of waveKeys) {
    const intentsOk = remainingIntents + incomingIntents <= BOTGROUP_LEDGER_COMPACT_INTENT_THRESHOLD;
    const resultsOk = remainingResults < BOTGROUP_LEDGER_MAX_RESULT_SEQS - 8;
    if (intentsOk && resultsOk) break;
    if (protectedWaveKeys.has(waveKey)) continue;

    const wave = t.waves[waveKey];
    if (!wave || wave.synthesisState !== "settled") continue;
    const waveIntents = intentsByWave.get(waveKey) ?? [];
    if (waveIntents.some(inFlight)) continue;
    if (
      (wave.synthesisResultSeq !== undefined && protectedSeqs.has(wave.synthesisResultSeq))
      || waveIntents.some((i) => i.resultMessageSeq !== undefined && protectedSeqs.has(i.resultMessageSeq))
    ) {
      continue;
    }

    removableWaves.add(waveKey);
    remainingIntents -= waveIntents.length;
    for (const i of waveIntents) {
      if (i.resultMessageSeq !== undefined && !protectedSeqs.has(i.resultMessageSeq)) {
        removableSeqs.add(i.resultMessageSeq);
      }
    }
    if (wave.synthesisResultSeq !== undefined && !protectedSeqs.has(wave.synthesisResultSeq)) {
      removableSeqs.add(wave.synthesisResultSeq);
    }
    remainingResults = t.resultMessageSeqs.filter((seq) => !removableSeqs.has(seq)).length;
  }

  if (removableWaves.size === 0) return 0;
  for (const waveKey of removableWaves) {
    delete t.waves[waveKey];
  }
  t.intents = t.intents.filter((i) => !removableWaves.has(i.waveKey));
  if (removableSeqs.size > 0) {
    t.resultMessageSeqs = t.resultMessageSeqs.filter((seq) => !removableSeqs.has(seq));
  }
  return removableWaves.size;
}

export function addWave(t: PersistedTaskRecord, targets: string[], source: string,
  delivery: PersistedDispatchIntent["delivery"], hop: number, synthesizerBotId?: string, seq?: number, preserveWaveKey?: string) {
  compactSettledHistory(t, targets.length, preserveWaveKey);
  const waveKey = t.identity.taskId + ":w:" + t.nextWaveOrdinal++;
  const stamp = now();
  check(new Set(targets).size === targets.length);
  t.waves[waveKey] = { waveKey, participantBotIds: targets, synthesizerBotId, branchResults: {}, revision: 0,
    synthesisState: targets.length > 1 ? "waiting" : "settled", dispatchedTargets: [], deferredAskUserBotIds: [], suggestions: [] };
  const intents = targets.map(targetBotId => ({ intentId: randomUUID(), waveKey, sourceTurnId: source,
    targetBotId, hop, delivery, sourceMessageSeq: seq, status: "prepared" as const, createdAt: stamp, updatedAt: stamp }));
  t.intents.push(...intents);
  return intents;
}

export function settle(t: PersistedTaskRecord) {
  if (!["running","waiting_user"].includes(t.status) || t.intents.some(inFlight)) return;
  if (t.pendingAskSeqs.length) { t.status = "waiting_user"; return; }
  if (Object.values(t.waves).some(w => w.synthesisState !== "settled")) return;
  t.finalResultSeq = [...t.resultMessageSeqs].reverse().find(seq=>
    t.intents.some(i=>i.resultMessageSeq===seq && (i.status==="completed" || i.status==="failed")));
  if (t.callback?.autoCallback && !t.finalResultSeq) {t.status="needs_attention";return;}
  t.status = t.intents.some(i => i.status === "failed") ? "failed" : "completed";
  t.settledAt = now();
  if (t.callback?.autoCallback && t.finalResultSeq) Object.assign(t.callback, {
    status: "pending_delivery", finalMessageSeq: t.finalResultSeq, finalStatus: t.status,
  });
}

export class BotGroupTaskLedger {
  private readonly file: string;
  readonly metrics = {writes:0, maxBytes:0, queueMs:0, replaceMs:0, readMs:0};
  constructor(readonly dir: string, readonly groupId: string) {
    check(path.basename(dir) === assertValidGroupId(groupId));
    this.file = path.join(dir, "task-ledger.json");
  }

  async exists() {
    for (const file of [this.file,this.file+".enabled"]) {
      try { await fs.lstat(file); return true; }
      catch(e) { if ((e as NodeJS.ErrnoException).code!=="ENOENT") throw e; }
    }
    return false;
  }

  async read(initialize = false): Promise<BotGroupTaskLedgerFile> {
    try {
      check((await fs.lstat(this.dir)).isDirectory());
      const stat = await fs.lstat(this.file).catch(e => {
        if (e.code === "ENOENT" && initialize) return undefined;
        throw e;
      });
      if (!stat) {
        const marker = await fs.lstat(this.file + ".enabled").catch(e => {
          if (e.code === "ENOENT") return undefined;
          throw e;
        });
        check(!marker);
        return { schemaVersion: 1, revision: 0, groupId: this.groupId, tasks: {}, deliveredCallbacks: [], updatedAt: now() };
      }
      check(stat.isFile() && stat.size <= BOTGROUP_LEDGER_MAX_BYTES);
      const f = JSON.parse(await fs.readFile(this.file,"utf8"));
      validate(f, this.groupId);
      return f;
    } catch (e) {
      if (e instanceof BotGroupValidationError) throw e;
      throw new BotGroupValidationError("任务台账读取失败", "botgroup_ledger_unavailable", 503);
    }
  }

  // 群目录单写者。始终重读磁盘版本，替换后的不确定错误不会回滚或重放。
  write<T>(fn: (f: BotGroupTaskLedgerFile) => T, initialize = false, reserve = false): Promise<T> {
    const queuedAt=performance.now();
    const job = async () => {
      const started=performance.now();
      this.metrics.queueMs+=started-queuedAt;
      const file = await this.read(initialize);
      this.metrics.readMs+=performance.now()-started;
      const result = fn(file);
      file.revision++;
      file.updatedAt = now();
      validate(file, this.groupId);
      const data = JSON.stringify(file);
      const spare = reserve ? Object.values(file.tasks).reduce((n,t) => n + t.intents.filter(inFlight).length * 384 +
        (t.callback?.status === "tracking" ? 768 : 0), 0) : 0;
      check(Buffer.byteLength(data) + spare <= BOTGROUP_LEDGER_MAX_BYTES, true);
      const tmp = this.file + "." + randomUUID();
      const writing=performance.now();
      try {
        const h = await fs.open(tmp, "wx", 0o600);
        try { await h.writeFile(data); await h.sync(); } finally { await h.close(); }
        await fs.rename(tmp, this.file);
        if (initialize) await fs.writeFile(this.file + ".enabled", "1", {flag:"wx"}).catch(e => {
          if (e.code !== "EEXIST") throw e;
        });
        if (process.platform !== "win32") {
          const d = await fs.open(this.dir, "r");
          try { await d.sync(); } finally { await d.close(); }
        }
      } catch {
        await fs.rm(tmp, { force: true });
        check(false);
      }
      this.metrics.writes++;
      this.metrics.maxBytes=Math.max(this.metrics.maxBytes,Buffer.byteLength(data));
      this.metrics.replaceMs+=performance.now()-writing;
      return result;
    };
    const next = (queues.get(this.file) ?? Promise.resolve()).then(job,job);
    queues.set(this.file,next);
    return next.finally(() => { if (queues.get(this.file) === next) queues.delete(this.file); });
  }

  // 只淘汰无外部来源的已核对终态，保留投放/验收/定时去重依据。
  async ensureCapacity() {
    const full=(f:BotGroupTaskLedgerFile)=>Object.keys(f.tasks).length>=64 || Buffer.byteLength(JSON.stringify(f))>BOTGROUP_LEDGER_ENSURE_CAPACITY_BYTES;
    if (!full(await this.read())) return;
    await this.write(f=>{
      for(const t of Object.values(f.tasks).sort((a,b)=>a.updatedAt.localeCompare(b.updatedAt))) {
        if (!full(f)) break;
        if (t.identity.origin==="human" && ["completed","cancelled","failed"].includes(t.status) &&
          !t.callback && !t.pendingAskSeqs.length && !t.intents.some(inFlight)) delete f.tasks[t.identity.taskId];
      }
      check(!full(f),true);
    });
  }

  async getTask(id: BotGroupTaskId) { return (await this.read()).tasks[id]; }
  async listResultSeqs(id: BotGroupTaskId) { return (await this.getTask(id))?.resultMessageSeqs ?? []; }

  createTask(identity: BotGroupTaskIdentity, targets: string[], source: string, lead?: string, callback?: PersistedCallbackRecord) {
    return this.write(f => {
      const old = f.tasks[identity.taskId];
      if (old) {
        check(JSON.stringify(old.identity) === JSON.stringify(identity) &&
          JSON.stringify(old.intents.filter(i => i.delivery === "initial").map(i => i.targetBotId)) === JSON.stringify(targets));
        return old;
      }
      check(!Object.values(f.tasks).some(t=>
        (identity.dispatchId && identity.dispatchId===t.identity.dispatchId) ||
        (identity.deployHandoffId && identity.deployHandoffId===t.identity.deployHandoffId) ||
        (identity.scheduleRunId && identity.scheduleRunId===t.identity.scheduleRunId)));
      const t: PersistedTaskRecord = { identity, mode: "enforced", status:"running", revision:1, nextWaveOrdinal:1,
        resultMessageSeqs:[], pendingAskSeqs:[], waves:{}, intents:[], createdAt:now(), updatedAt:now(), callback };
      addWave(t,targets,source,"initial",1,lead,identity.rootSeq);
      f.tasks[identity.taskId] = t;
      return t;
    },false,true);
  }

  update<T>(id: BotGroupTaskId, rev: number | undefined, fn: (t: PersistedTaskRecord, f: BotGroupTaskLedgerFile) => T, reserve = false) {
    return this.write(f => {
      const t = f.tasks[id];
      check(t && (rev === undefined || rev === t.revision));
      const result = fn(t,f);
      t.revision++;
      t.updatedAt = now();
      return result;
    },false,reserve);
  }

  retrySynthesis(id: BotGroupTaskId, key: string | undefined, available: Set<string>) {
    return this.write(f => {
      const t = f.tasks[id];
      if (!t) throw new BotGroupValidationError("找不到任务", "synthesis_task_missing", 404);
      const waves = Object.values(t.waves);
      const w = key === undefined ? waves.reverse().find(v => v.synthesisState === "attention")
        : waves.find(v => v.waveKey === key);
      if (["completed","failed","cancelled"].includes(t.status))
        throw new BotGroupValidationError("任务已结束", "synthesis_already_settled", 409);
      if (t.intents.some(inFlight) || (w && w.waveKey !== id+":w:"+(t.nextWaveOrdinal-1)))
        throw new BotGroupValidationError("已有后续进展接管", "synthesis_superseded", 409);
      if (t.status !== "needs_attention" || !w || w.synthesisState !== "attention" ||
          !w.synthesizerBotId || !available.has(w.synthesizerBotId) || !w.participantBotIds.length ||
          !w.participantBotIds.every(bot => w.branchResults[bot]?.botId === bot &&
            ["completed","passed","failed"].includes(w.branchResults[bot]!.status)))
        throw new BotGroupValidationError("当前无法继续汇总", "synthesis_already_settled", 409);
      const old = t.intents.find(i => i.intentId === w.synthesisIntentId && i.delivery === "synthesis");
      // 仅替换失败汇总的槽位，保留公屏失败历史和所有分支，避免旧失败污染最终结算。
      if (old?.status === "failed") {
        t.intents = t.intents.filter(i => i !== old);
        t.resultMessageSeqs = t.resultMessageSeqs.filter(seq => seq !== old.resultMessageSeq);
      }
      delete w.synthesisIntentId;
      delete w.synthesisResultSeq;
      w.synthesisState = "waiting";
      t.status = "running";
      t.revision++;
      t.updatedAt = now();
      return { scope: { ...t.identity, sourceThreadId:t.callback?.sourceThreadId, waveKey:w.waveKey, intents:{} },
        botId:w.synthesizerBotId, branches:Object.values(w.branchResults), hop:old?.hop ?? 2,
        deferredAskUserBotIds:w.deferredAskUserBotIds };
    },false,true);
  }

  recordDispatchIntents(id: BotGroupTaskId, rev: number, targets: string[], source: string, hop: number, lead: string) {
    return this.update(id,rev,t => {
      check(t.status === "running" && !t.intents.some(i => i.sourceTurnId === source && targets.includes(i.targetBotId)));
      return addWave(t,targets,source,"queue",hop,lead);
    },true);
  }

  /** 单次事务内原子校验任务运行态与波次 revision 后创建新波次，避免无关字段推进 t.revision 误丢汇总。 */
  recordDispatchIntentsAtomic(
    id: BotGroupTaskId,
    source: string,
    targets: string[],
    hop: number,
    lead: string,
    expectedWave: { waveKey: string; revision: number },
  ) {
    return this.update(id, undefined, (t) => {
      if (t.status !== "running") {
        throw new BotGroupValidationError("任务已结束或状态已变化，无法继续派单", "botgroup_dispatch_stale_task", 409);
      }
      if (t.waves[expectedWave.waveKey]?.revision !== expectedWave.revision) {
        throw new BotGroupValidationError("派单回合已失效，波次状态已变更", "botgroup_dispatch_stale_wave", 409);
      }
      check(!t.intents.some((i) => i.sourceTurnId === source && targets.includes(i.targetBotId)));
      const intents = addWave(t, targets, source, "queue", hop, lead, undefined, expectedWave.waveKey);
      return { intents, scope: deliveryScope(t, intents) };
    }, true);
  }

  recordOutcome(id: BotGroupTaskId, rev: number | undefined, b: BranchEvidence, ask = false, waitForLeadOnPass = false) {
    return this.update(id,rev,t => {
      const i = t.intents.find(i => i.intentId === b.intentId);
      check(i && i.targetBotId === b.botId);
      if (!inFlight(i) || t.status !== "running" || i.status==="uncertain") return;
      i.status = b.status;
      i.resultMessageSeq = b.resultSeq;
      const w = t.waves[i.waveKey]!;
      if (i.delivery === "synthesis") {
        w.synthesisResultSeq = b.resultSeq;
        w.synthesisState = b.status === "failed" ? "attention" : "settled";
        if (w.synthesisState === "attention") t.status = "needs_attention";
      } else {
        if (waitForLeadOnPass && b.status === "passed") w.synthesisState = "waiting";
        w.branchResults[b.botId] = b;
        w.revision++;
      }
      if (b.resultSeq) {
        if (!t.resultMessageSeqs.includes(b.resultSeq)) {
          compactSettledHistory(t, 0, i.waveKey);
          t.resultMessageSeqs.push(b.resultSeq);
        }
        if (ask) t.pendingAskSeqs.push(b.resultSeq);
      }
      settle(t);
    });
  }

  settleTask(id: BotGroupTaskId, rev: number) { return this.update(id,rev,settle); }

  /** 记录已热注入到当前在途 dispatched 意图的人类追加消息 seq（不改状态、不建波次）。 */
  recordSteeredMessage(id: BotGroupTaskId, intentId: string, seq: number): Promise<boolean> {
    check(Number.isSafeInteger(seq) && seq > 0);
    return this.write((f) => {
      const t = f.tasks[id];
      if (!t || t.status !== "running") return false;
      const i = t.intents.find((item) => item.intentId === intentId);
      if (!i || i.status !== "dispatched") return false;
      const prev = i.steeredMessageSeqs ?? [];
      const merged = [...new Set([...prev, seq])].slice(-24);
      if (merged.length === prev.length && merged.every((v, idx) => v === prev[idx])) {
        return false;
      }
      i.steeredMessageSeqs = merged;
      i.updatedAt = now();
      t.revision++;
      t.updatedAt = now();
      return true;
    });
  }

  async recoverGroup() {
    return (await this.recoverWithSummary()).pendingCallbacks;
  }

  recoverWithSummary(activePendingAskSeqs?: ReadonlySet<number>) {
    return this.write(f => {
      const pending: BotGroupTaskId[] = [];
      const interrupted: ReturnType<typeof summarizeTask>[] = [];
      for (const t of Object.values(f.tasks)) {
        let mutated = false;
        // 与消息索引权威 pendingAsks 对账：剔除已被核销/自愈但台账中悬空的待拍板序号。
        if (activePendingAskSeqs && t.pendingAskSeqs.length > 0) {
          const nextPending = t.pendingAskSeqs.filter((seq) => activePendingAskSeqs.has(seq));
          if (nextPending.length !== t.pendingAskSeqs.length) {
            t.pendingAskSeqs = nextPending;
            mutated = true;
          }
        }
        if (["completed","failed","cancelled"].includes(t.status)) {
          if (mutated) {
            t.revision++;
            t.updatedAt = now();
          }
          if (t.status !== "cancelled" && (t.callback?.status === "pending_delivery" ||
            Object.values(t.manualClaims ?? {}).some(c=>c.status==="pending_delivery"))) pending.push(t.identity.taskId);
          continue;
        }
        if (t.status === "running" || t.intents.some(inFlight)) {
          for (const i of t.intents) if (inFlight(i)) i.status = "interrupted_by_restart";
          t.status = "interrupted_by_restart";
          mutated = true;
        } else if (mutated && t.status === "waiting_user" && t.pendingAskSeqs.length === 0) {
          // 所有悬空待拍板已被核销且无在途意图时解除 waiting_user 卡死，转入 needs_attention 待核对（不误判 completed）。
          t.status = "needs_attention";
          t.attentionReason = "历史待拍板已核销但未启动后续执行，请核对后继续推进";
        }
        if (mutated) {
          t.revision++;
          t.updatedAt = now();
        }
        if (t.status === "interrupted_by_restart" && !t.recoveryNotifiedAt) interrupted.push(summarizeTask(t));
      }
      return {pendingCallbacks:pending, interrupted};
    },true);
  }

  claimCallback(id: BotGroupTaskId, seq: number, recovery: boolean, manual = false) {
    return this.update(id,undefined,(t,f) => {
      check(t.callback && ["completed","failed"].includes(t.status) && t.resultMessageSeqs.includes(seq));
      const key = t.callback.dispatchId + ":" + seq;
      if (f.deliveredCallbacks.some(r => r.key === key)) return;
      const c = t.callback.finalMessageSeq === seq ? t.callback : manual ?
        ((t.manualClaims ??= {})[key] ??= { ...t.callback, claimId: undefined, finalMessageSeq: seq, status: "pending_delivery",
          deliveredAt:undefined,callbackMessageId:undefined,receiverEpoch:undefined,resolvedThreadId:undefined,attempts:0 }) : undefined;
      check(c);
      if (c.status === "delivered" || (c.claimId && !recovery) || (!manual && c.status !== "pending_delivery")) return;
      if (!recovery) c.manual = manual;
      c.claimId = randomUUID();
      c.attempts++;
      return c;
    });
  }

  ackCallback(id: BotGroupTaskId, claim: string, messageId: string) {
    return this.update(id,undefined,(t,f) => {
      const c = [t.callback,...Object.values(t.manualClaims ?? {})].find(v => v?.claimId === claim);
      check(c && c.finalMessageSeq);
      const key = c.dispatchId + ":" + c.finalMessageSeq;
      if (c.status === "delivered") return;
      c.status = "delivered";
      c.deliveredAt = now();
      c.callbackMessageId = messageId;
      f.deliveredCallbacks.push({ key, taskId:id, deliveredAt:c.deliveredAt, callbackMessageId:messageId });
      if (f.deliveredCallbacks.length > 200) f.deliveredCallbacks.shift();
    });
  }
}

export function deliveryScope(t: PersistedTaskRecord, intents = t.intents) {
  return { ...t.identity, waveKey:intents[0]!.waveKey, sourceThreadId:t.callback?.sourceThreadId,
    intents:Object.fromEntries(intents.map(i=>[i.targetBotId,i.intentId])) as Record<string,string> };
}
export function cancelRecord(t: PersistedTaskRecord) {
  // 交棒结果不确定时任务通常已转为 needs_attention，管理员仍需能解除阻塞。
  if (!["running","waiting_user"].includes(t.status) && !t.intents.some(i=>i.status==="uncertain")) return false;
  t.status="cancelled";
  t.settledAt = t.updatedAt = now();
  for (const i of t.intents) if (inFlight(i)) i.status="cancelled";
  return true;
}

/** 汇总启动前持久占位，普通成员不能自行升级为收口人。 */
export async function beginDelivery(l: BotGroupTaskLedger, id: BotGroupTaskId, key: string,
  bot:string, intentId:string | undefined, synthesis:boolean, hop:number) {
  return l.update(id,undefined,t=>{
    const w=t.waves[key];
    check(w && t.status==="running");
    if (synthesis) {
      check(w.synthesisState==="waiting" && w.synthesizerBotId===bot &&
        w.participantBotIds.every(b=>Object.hasOwn(w.branchResults,b)));
      compactSettledHistory(t, 1, key);
      w.synthesisIntentId=randomUUID();
      w.synthesisState="running";
      t.intents.push({intentId:w.synthesisIntentId,delivery:"synthesis",sourceTurnId:key+":"+w.revision,
        waveKey:key,targetBotId:bot,hop,status:"prepared",createdAt:now(),updatedAt:now()});
      intentId=w.synthesisIntentId;
    }
    const i=t.intents.find(i=>i.intentId===intentId && i.waveKey===key && i.targetBotId===bot);
    check(i && i.status==="prepared");
    i.status="dispatched";
    const anchors = [...new Set([
      t.identity.rootSeq,
      ...t.intents.flatMap((intent) => [
        ...(!intent.fromBotId && intent.sourceMessageSeq ? [intent.sourceMessageSeq] : []),
        ...(intent.steeredMessageSeqs ?? []),
      ]),
    ])].sort((a,b)=>a-b);
    return {intentId:i.intentId,w,anchors};
  },true);
}
