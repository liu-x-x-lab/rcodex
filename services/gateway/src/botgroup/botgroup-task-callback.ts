import { BotGroupTaskLedger, type PersistedCallbackRecord, type PersistedTaskRecord } from "./botgroup-task-ledger.js";
import type { BotGroupMessage, BotGroupTaskId, BotGroupDispatchedFromMeta } from "./botgroup-types.js";
import { findLeafSteps } from "./botgroup-task-board-projector.js";
import type { TaskBotGroupCallbackMeta, TaskBotGroupCallbackArtifactRef } from "../taskbot-types.js";
import type { BotGroupBoardTask, BotGroupTaskCallbackState } from "./botgroup-task-board-types.js";
import type { BotGroupTaskBoardStore } from "./botgroup-task-board-store.js";
import type { BotGroupStore } from "./botgroup-store.js";
import { BotGroupValidationError } from "./botgroup-types.js";

export type CallbackInput = {
  source: NonNullable<BotGroupBoardTask["dispatchedFrom"]>;
  meta: Omit<TaskBotGroupCallbackMeta, "wokeSourceBot" | "deliveredMode" | "threadFallbackToPrimary">;
  summary: string;
  wake: boolean;
  protection?: { key:string; resolvedThreadId:string; receiverEpoch:string };
};
export type CallbackReceipt = Pick<TaskBotGroupCallbackMeta,
  "dispatchId" | "status" | "mode" | "finalMessageSeq" | "wokeSourceBot" | "deliveredMode" | "threadFallbackToPrimary"
> & {
  sourceBotId: string;
  sourceBotName: string;
  sourceThreadId: string;
  resolvedThreadId: string;
  callbackMessageId: string;
  deliveredAt: string;
};
type Result = { callback: CallbackReceipt; idempotent: boolean; taskCallbackState: BotGroupTaskCallbackState };
type Options = { messageSeq?: number; summary?: string; wakeSourceBot?: boolean; force?: boolean };
const invalid = () => new BotGroupValidationError("请选择派单任务中的有效回复", "botgroup_callback_invalid");

export function canAutoCallback(task: BotGroupBoardTask, pending: Set<number>) {
  return task.dispatchedFrom?.autoCallback === true && task.steps.length > 0
    && (task.autoStatus === "done" || (task.autoStatus === "attention" && task.attentionReason === "error_interrupted"))
    && task.attentionReason !== "waiting_user"
    && ![task.rootSeq, ...task.mergedMessageSeqs].some(seq => pending.has(seq))
    && task.steps.every(step => (step.state === "done" || step.state === "error") && !pending.has(step.seq ?? -1));
}

export class BotGroupTaskCallbacks {
  receive?: (input: CallbackInput) => Promise<CallbackReceipt>;
  private readonly inFlight = new Map<string, Promise<Result>>();
  constructor(private readonly boards: BotGroupTaskBoardStore, private readonly store: BotGroupStore,
    private readonly busy: (id: string) => boolean) {}

  protect?: (id:string,threadId:string,key:string,epoch?:string,release?:boolean)=>
    Promise<{resolvedThreadId:string;receiverEpoch:string;receipt?:CallbackReceipt}>;

  private ledger(id:string) {return new BotGroupTaskLedger(this.store.groupDir(id),id);}
  private async owned(groupId:string, root:number) {
    const l=this.ledger(groupId);
    if (!await l.exists()) return;
    return l.getTask(`${groupId}:${root}`);
  }

  async notifyTask(groupId:string,id:BotGroupTaskId,recovery=false) {
    const t=await this.ledger(groupId).getTask(id);
    const c=t?.callback;
    if(recovery && this.receive && this.protect) {
      for(const manual of Object.values(t.manualClaims??{})) {
        if(manual.status==="pending_delivery" && manual.finalMessageSeq)
          await this.sendOwned(t,manual.finalMessageSeq,{},true).catch(()=>console.warn("[群回传] 人工回执待核对",groupId));
      }
    }
    if (!c?.autoCallback || c.status!=="pending_delivery" || !c.finalMessageSeq || !this.receive || !this.protect) return;
    return this.sendOwned(t,c.finalMessageSeq,c.manual ? {} : undefined,recovery);
  }

  private async sendOwned(t:PersistedTaskRecord,seq:number,options?:Options,recovery=false):Promise<Result> {
    const {groupId,taskId,rootSeq}=t.identity;
    const c=t.callback!;
    const key=c.dispatchId+":"+seq;
    const lock=groupId+":"+key;
    const existing=this.inFlight.get(lock);
    if (existing) return {...await existing,idempotent:true};
    const l=this.ledger(groupId);
    const mode=options?"manual":"auto";
    const run=async():Promise<Result>=>{
      const group=await this.store.getGroup(groupId);
      if (!group || !this.protect || !this.receive || !t.resultMessageSeqs.includes(seq)) throw invalid();
      const lookup=async(n:number)=>(await this.store.queryMessages(groupId,{aroundSeq:n,limit:1})).messages.find(m=>m.seq===n);
      const root=await lookup(rootSeq);
      const msg=await lookup(seq);
      const source=root?.meta?.dispatchedFrom as BotGroupDispatchedFromMeta|undefined;
      if (!root || !source || source.dispatchId!==c.dispatchId || source.sourceBotId!==c.sourceBotId ||
        source.sourceThreadId!==c.sourceThreadId || !msg || msg.meta?.taskId!==taskId ||
        (msg.senderType!=="bot" && msg.meta.handoffTerminal!=="failed")) throw invalid();
      const pending=(await this.store.getMessageIndex(groupId)).pendingAsks;
      if (pending?.some(a=>t.resultMessageSeqs.includes(a.seq))) throw invalid();
      const claim=await l.claimCallback(taskId,seq,recovery,!!options);
      const boardId="bt_"+groupId+"_"+rootSeq;
      if (!claim) {
        const prior=(await this.boards.lookupCallbackTask(groupId,boardId,seq))?.callbackState;
        const receipt=prior?.receipts?.find(r=>r.finalMessageSeq===seq);
        if (!prior || !receipt) throw invalid();
        return {callback:receipt,idempotent:true,taskCallbackState:prior};
      }
      const update=(fn:(record:PersistedCallbackRecord)=>void)=>l.update(taskId,undefined,t=>{
        const record=t.callback?.finalMessageSeq===seq?t.callback:t.manualClaims?.[key];
        if (!record || record.claimId!==claim.claimId) throw invalid();
        fn(record);
      });
      if (recovery && claim.manual && !claim.receiverEpoch) {
        await update(r=>{r.status="failed";r.lastErrorCode="manual_unconfirmed";delete r.claimId});
        throw invalid();
      }
      let bound;
      try {
        bound=await this.protect(c.sourceBotId,claim.resolvedThreadId??c.sourceThreadId,lock,claim.receiverEpoch);
      } catch(e) {
        await update(r=>{r.status="failed";r.lastErrorCode="receiver_unavailable";delete r.claimId});
        throw e;
      }
      const {resolvedThreadId,receiverEpoch}=bound;
      let receipt=bound.receipt;
      if (!receipt) {
        if (recovery && (claim.manual || claim.recoveryAttempted)) {
          await update(r=>{r.status="failed";r.lastErrorCode="recovery_unconfirmed";delete r.claimId});
          throw invalid();
        }
        await update(r=>{
          r.resolvedThreadId=resolvedThreadId;
          r.receiverEpoch=receiverEpoch;
          if (recovery) r.recoveryAttempted=true;
        });
        const raw=options?.summary?.trim() || msg.content.trim() || "请查看群消息附件";
        try {
          receipt=await this.receive({source,summary:raw.slice(0,4000),wake:options?options.wakeSourceBot!==false:c.wakeSourceBot,
            protection:{key:lock,resolvedThreadId,receiverEpoch},
            meta:{groupId,groupName:group.name,dispatchId:c.dispatchId,rootMessageSeq:rootSeq,finalMessageSeq:seq,
              finalSenderName:msg.senderName,taskTitle:root.content.slice(0,100),artifacts:callbackArtifacts(msg),truncated:Boolean(msg.truncated)||raw.length>4000,
              callbackDepth:1,status:t.status==="failed"?"failed":"completed",mode}});
        } catch(e) {
          await update(r=>{r.status="failed";r.lastErrorCode="delivery_failed";delete r.claimId});
          throw e;
        }
      }
      await l.ackCallback(taskId,claim.claimId!,receipt.callbackMessageId);
      await this.protect(c.sourceBotId,resolvedThreadId,lock,receiverEpoch,true)
        .catch(()=>console.warn("[群回传] 保护待释放",groupId));
      const state:BotGroupTaskCallbackState={status:"delivered",mode,lastFinalSeq:seq,deliveredAt:receipt.deliveredAt,
        sourceMessageId:receipt.callbackMessageId,deliveredKeys:[key],receipts:[receipt]};
      // 看板只做投影，写入失败不会撤销台账确认。
      const taskCallbackState=await this.boards.syncGroupNow(groupId).then(()=>this.boards.patchTaskCallbackState(groupId,boardId,
        prior=>({...state,deliveredKeys:[...(prior?.deliveredKeys??[]),key].slice(-20),
          receipts:[...(prior?.receipts??[]),receipt!].slice(-20)}))).catch(()=>{
          console.warn("[群回传] 看板投影待修复",groupId);
          return state;
        });
      return {callback:receipt,idempotent:!!bound.receipt,taskCallbackState};
    };
    const job=run();
    this.inFlight.set(lock,job);
    try{return await job}finally{this.inFlight.delete(lock)}
  }

  schedule(groupId: string) {
    if (!this.receive || this.busy(groupId)) return;
    setImmediate(() => void this.check(groupId).catch(() => console.warn("协作群回传检查失败", groupId)));
  }

  private async check(groupId: string) {
    if (this.busy(groupId)) return;
    const board = await this.boards.syncGroupNow(groupId, true);
    if (!board?.tasks.some(t => t.dispatchedFrom?.autoCallback)) return;
    const index = await this.store.getMessageIndex(groupId);
    if (index.latestSeq !== board.lastProjectedSeq) return;
    const pending = new Set(index.pendingAsks?.map(a => a.seq));
    for (const task of board.tasks) {
      if (this.busy(groupId)) return;
      if (!canAutoCallback(task, pending) || await this.owned(groupId,task.rootSeq)) continue;
      const state = task.callbackState;
      if (state?.lastFinalSeq === task.latestSeq || state?.deliveredKeys?.includes(`${task.dispatchedFrom!.dispatchId}:${task.latestSeq}`)) continue;
      await this.send(task, {}, "auto", board.lastProjectedSeq)
        .catch(() => console.warn("协作群自动回传未送达", groupId, task.id));
    }
  }

  async manual(groupId: string, body: Record<string, unknown>) {
    const { taskId, messageSeq, summary, wakeSourceBot, force } = body;
    if ((taskId !== undefined && (typeof taskId !== "string" || !taskId.trim()))
      || (messageSeq !== undefined && (typeof messageSeq !== "number" || !Number.isSafeInteger(messageSeq) || messageSeq <= 0))
      || (!taskId && !messageSeq) || (summary !== undefined && typeof summary !== "string")
      || (wakeSourceBot !== undefined && typeof wakeSourceBot !== "boolean")
      || (force !== undefined && typeof force !== "boolean")) throw invalid();
    const task = await this.boards.lookupCallbackTask(groupId, taskId, messageSeq);
    if (!task) throw new BotGroupValidationError("未找到派单任务", "botgroup_callback_task_not_found", 404);
    if (!task.dispatchedFrom?.sourceBotId || (messageSeq && !task.steps.some(s => s.seq === messageSeq))) throw invalid();
    const owned=await this.owned(groupId,task.rootSeq);
    if (owned) {
      if (!owned.callback || !(messageSeq??owned.finalResultSeq)) throw invalid();
      return this.sendOwned(owned,messageSeq??owned.finalResultSeq!,{messageSeq,summary,wakeSourceBot,force});
    }
    return this.send(task, { messageSeq, summary, wakeSourceBot, force }, "manual");
  }

  private async send(task: BotGroupBoardTask, options: Options, mode: "manual" | "auto", cursor?: number): Promise<Result> {
    const seq = options.messageSeq ?? task.latestSeq;
    if (seq <= task.rootSeq || !task.steps.some(s => s.seq === seq)) throw invalid();
    const key = `${task.dispatchedFrom!.dispatchId}:${seq}`;
    const lock = `${task.groupId}:${key}`;
    const running = this.inFlight.get(lock);
    if (running) return { ...await running, idempotent: true };
    const state = task.callbackState;
    const prior = state?.receipts?.find(r => r.finalMessageSeq === seq);
    // force 仅重试失败，成功回执永不二次唤醒。
    if (prior && state) return { callback: prior, taskCallbackState: state, idempotent: true };
    const work = this.deliver(task, seq, key, options, mode, cursor);
    this.inFlight.set(lock, work);
    try { return await work; } finally { this.inFlight.delete(lock); }
  }

  private async deliver(task: BotGroupBoardTask, seq: number, key: string, options: Options,
    mode: "manual" | "auto", cursor?: number): Promise<Result> {
    const source = task.dispatchedFrom!;
    const groupId = task.groupId;
    const step = task.steps.find(s => s.seq === seq)!;
    const page = await this.store.queryMessages(groupId, { aroundSeq: seq, limit: 1 });
    const msg = page.messages.find(m => m.seq === seq);
    if (!msg || (msg.senderType !== "bot" && step.state !== "error")) throw invalid();
    // 无汇总者时仅拼入另外两个叶子的看板摘要，依旧只读一条完整群消息。
    const siblings = options.messageSeq ? [] : findLeafSteps(task.steps, task.edges)
      .filter(s => s.seq !== seq && s.summary).slice(-2).map(s => `${s.name}：${s.summary}`);
    const raw = options.summary?.trim() || [...siblings, msg.content.trim() || step.summary || "请查看群消息附件"].join("\n");
    const truncated = Boolean(msg.truncated) || raw.length > 4000;
    const summary = truncated ? raw.slice(0, 3980).replace(/[\uD800-\uDBFF]$/, "") + "…点击跳转群消息查看完整内容" : raw;
    const artifacts = callbackArtifacts(msg, [step.artifact, task.artifact, ...task.steps.map(s => s.artifact)]);
    if (mode === "auto") {
      const index = await this.store.getMessageIndex(groupId);
      if (this.busy(groupId) || index.latestSeq !== cursor || !canAutoCallback(task, new Set(index.pendingAsks?.map(a => a.seq)))) {
        throw invalid();
      }
    }
    let callback: CallbackReceipt;
    try {
      if (!this.receive) throw new BotGroupValidationError("回传服务不可用", "botgroup_callback_unavailable", 503);
      callback = await this.receive({ source, summary, wake: mode === "auto" ? source.wakeSourceBot !== false : options.wakeSourceBot !== false,
        meta: { groupId, groupName: task.groupName, dispatchId: source.dispatchId, rootMessageSeq: task.rootSeq,
          finalMessageSeq: seq, finalSenderName: step.name, taskTitle: task.title, artifacts, truncated,
          callbackDepth: 1, status: step.state === "error" || (!options.messageSeq && task.attentionReason === "error_interrupted") ? "failed" : "completed", mode } });
    } catch (error) {
      await this.boards.patchTaskCallbackState(groupId, task.id, current => ({
        ...current, status: "failed", mode, lastFinalSeq: seq,
        error: error instanceof BotGroupValidationError ? error.message : "回传失败，请重试",
      }));
      throw error;
    }
    const taskCallbackState = await this.boards.patchTaskCallbackState(groupId, task.id, current => ({
      status: "delivered", mode, lastFinalSeq: seq, deliveredAt: callback.deliveredAt, sourceMessageId: callback.callbackMessageId,
      deliveredKeys: [...(current?.deliveredKeys ?? []), key].slice(-20),
      receipts: [...(current?.receipts ?? []), callback].slice(-20),
    }));
    return { callback, taskCallbackState, idempotent: false };
  }
}


// 台账回传只提取已校验归属的结果消息，旧看板可另补产物名称。
function callbackArtifacts(msg: BotGroupMessage, refs: Array<string | undefined> = []) {
  const artifacts: TaskBotGroupCallbackArtifactRef[] = [];
  for (const link of msg.content.matchAll(/\[([^\]\n]{1,160})\]\(((?:file|https?):\/\/[^)\s]{1,2048})\)/gi)) {
    const [, label, target] = link;
    artifacts.push({ label, kind: "artifact", ...(/^file:/i.test(target) ? { path: target.slice(7) } : { url: target }) });
    if (artifacts.length >= 10) break;
  }
  for (const ref of new Set(refs)) {
    if (ref && artifacts.length < 10 && !artifacts.some(a => a.label === ref)) {
      artifacts.push({ label: ref, kind: "artifact" });
    }
  }
  for (const a of msg.attachments ?? []) {
    if (artifacts.length >= 10) break;
    artifacts.push({ label: a.originalName, kind: "attachment" });
  }
  return artifacts;
}
