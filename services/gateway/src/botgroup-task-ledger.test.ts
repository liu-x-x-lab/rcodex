import test, {type TestContext} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {
  beginDelivery,
  BOTGROUP_LEDGER_MAX_RESULT_SEQS,
  BOTGROUP_LEDGER_MAX_TASK_INTENTS,
  BotGroupTaskLedger,
  compactSettledHistory,
} from "./botgroup/botgroup-task-ledger.js";
import type { BotGroupTaskIdentity } from "./botgroup/botgroup-types.js";
async function setup(t:TestContext) {
  const root = await fs.mkdtemp(".test-ledger-");
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  await fs.mkdir(root+"/group");
  const ledger = new BotGroupTaskLedger(root+"/group","group");
  await ledger.recoverGroup();
  return ledger;
}
const identity = (n:number):BotGroupTaskIdentity => ({groupId:"group",rootSeq:n,taskId:`group:${n}`,origin:"human"});
test("64 个并发根串行写入，65 拒绝，不覆盖活动意图",async t => {
  const l = await setup(t);
  const start = performance.now();
  await Promise.all(Array.from({length:64},(_,i)=>l.createTask(identity(i+1),["dev"],"root")));
  const ms = performance.now()-start;
  console.log("台账写入观测",JSON.stringify(l.metrics));
  console.log("64 tasks bytes/ms", (await fs.stat(l.dir+"/task-ledger.json")).size,ms);
  await assert.rejects(l.createTask(identity(65),["dev"],"root"));
  assert.equal(Object.keys((await l.read()).tasks).length,64);
});
test("未来版本、损坏和启用后丢失均拒绝恢复",async t => {
  const l = await setup(t);
  const file = l.dir+"/task-ledger.json";
  for(const data of ["{",JSON.stringify({...await l.read(),schemaVersion:2})]){
    await fs.writeFile(file,data);
    await assert.rejects(l.recoverGroup());
    assert.equal(await fs.readFile(file,"utf8"),data);
  }
  await fs.unlink(file);
  await assert.rejects(l.recoverGroup());
});
test("R1/R2 不重放；R3 只认终结回传，单飞确认",async t => {
  const l=await setup(t);
  await l.createTask(identity(1),["a","b"],"root");
  await l.update("group:1",1,t=>{t.intents[1]!.status="dispatched"});
  const r=await l.createTask({...identity(2),origin:"dispatch",dispatchId:"d"},["b"],"r",undefined,
    {dispatchId:"d",sourceBotId:"src",sourceThreadId:"th",wakeSourceBot:true,autoCallback:true,status:"tracking",attempts:0});
  await l.recordOutcome("group:2",1,{botId:"b",intentId:r.intents[0]!.intentId,status:"completed",resultSeq:3});
  assert.deepEqual(await l.recoverGroup(),["group:2"]);
  assert.ok((await l.getTask("group:1")).intents.every(i=>i.status==="interrupted_by_restart"));
  const c=await l.claimCallback("group:2",3,false);
  assert.ok(c);
  assert.equal(await l.claimCallback("group:2",3,false),undefined);
  await l.ackCallback("group:2",c.claimId!,"receipt");
  assert.deepEqual(await l.recoverGroup(),[]);
});
test("意图、结果、回执与 UTF8 上限，失败后保留上次快照",async t=>{
  const l=await setup(t);
  await l.createTask(identity(1),["a"],"root");
  await l.update("group:1",1,(t,f)=>{
    t.intents=Array.from({length:BOTGROUP_LEDGER_MAX_TASK_INTENTS},(_,n)=>({...t.intents[0]!,intentId:String(n)}));
    t.resultMessageSeqs=Array.from({length:BOTGROUP_LEDGER_MAX_RESULT_SEQS},(_,n)=>n+1);
    f.deliveredCallbacks=Array.from({length:200},(_,n)=>({key:"d:"+n,taskId:"group:1",deliveredAt:t.createdAt}));
  });
  for (const key of ["intent","result","receipt","size"]) await assert.rejects(l.update("group:1",2,(t,f)=>{
    if(key==="intent") t.intents.push({...t.intents[0]!,intentId:"extra"});
    if(key==="result") t.resultMessageSeqs.push(BOTGROUP_LEDGER_MAX_RESULT_SEQS + 1);
    if(key==="receipt") f.deliveredCallbacks.push(f.deliveredCallbacks[0]!);
    if(key==="size") t.attentionReason="字".repeat(90000);
  }));
  assert.equal((await l.getTask("group:1")).revision,2);
});

test("长流水线自动按波次压缩已结算历史：突破旧 32 条上限、保留最近波次与 pendingAsk 锚点", async (t) => {
  const l = await setup(t);
  let seq = 2;
  const first = await l.createTask(identity(1), ["a", "b"], "root", "lead");
  let waveKey = first.intents[0]!.waveKey;
  let intentA = first.intents.find((i) => i.targetBotId === "a")!;
  let intentB = first.intents.find((i) => i.targetBotId === "b")!;

  await beginDelivery(l, "group:1", waveKey, "a", intentA.intentId, false, 1);
  await beginDelivery(l, "group:1", waveKey, "b", intentB.intentId, false, 1);
  await l.recordOutcome("group:1", undefined, { botId: "a", intentId: intentA.intentId, status: "completed", resultSeq: seq++ });
  await l.recordOutcome("group:1", undefined, { botId: "b", intentId: intentB.intentId, status: "completed", resultSeq: seq++ });
  const syn1 = await beginDelivery(l, "group:1", waveKey, "lead", undefined, true, 2);

  // 连续推进 45 个并行+汇总波次（模拟长链路：当前汇总轮派单开下一波再结算当前汇总，累计 > 135 条意图与结果序号）
  let pendingSyn = syn1;
  for (let round = 0; round < 45; round += 1) {
    const cur = (await l.getTask("group:1"))!;
    const created = await l.recordDispatchIntents("group:1", cur.revision, ["a", "b"], `turn-${round}`, round + 2, "lead");
    await l.recordOutcome("group:1", undefined, { botId: "lead", intentId: pendingSyn.intentId, status: "completed", resultSeq: seq++ });
    waveKey = created[0]!.waveKey;
    intentA = created.find((i) => i.targetBotId === "a")!;
    intentB = created.find((i) => i.targetBotId === "b")!;
    await beginDelivery(l, "group:1", waveKey, "a", intentA.intentId, false, round + 2);
    await beginDelivery(l, "group:1", waveKey, "b", intentB.intentId, false, round + 2);
    await l.recordOutcome("group:1", undefined, { botId: "a", intentId: intentA.intentId, status: "completed", resultSeq: seq++ });
    await l.recordOutcome("group:1", undefined, { botId: "b", intentId: intentB.intentId, status: "completed", resultSeq: seq++ });
    pendingSyn = await beginDelivery(l, "group:1", waveKey, "lead", undefined, true, round + 3);
  }
  await l.recordOutcome("group:1", undefined, { botId: "lead", intentId: pendingSyn.intentId, status: "completed", resultSeq: seq++ });

  const finalTask = (await l.getTask("group:1"))!;
  assert.equal(finalTask.status, "completed");
  assert.ok(finalTask.intents.length <= BOTGROUP_LEDGER_MAX_TASK_INTENTS);
  assert.ok(finalTask.resultMessageSeqs.length <= BOTGROUP_LEDGER_MAX_RESULT_SEQS);
  // 最近 4 个波次必须保留，更早已结算无引用波次（如 w:1）应已被自动压缩清理
  assert.ok(finalTask.waves["group:1:w:46"]);
  assert.ok(finalTask.waves["group:1:w:45"]);
  assert.ok(finalTask.waves["group:1:w:44"]);
  assert.ok(finalTask.waves["group:1:w:43"]);
  assert.equal(finalTask.waves["group:1:w:1"], undefined);

  // 独立校验 compactSettledHistory 对 pendingAskSeqs 锚点的保护：绝不删除带有未核销拍板序号的旧波次
  const protectedWaveKey = Object.keys(finalTask.waves).sort()[0]!;
  const protectedSeq = finalTask.intents.find((i) => i.waveKey === protectedWaveKey && i.resultMessageSeq)?.resultMessageSeq!;
  assert.ok(protectedSeq);
  const cloned = structuredClone(finalTask);
  cloned.pendingAskSeqs = [protectedSeq];
  // 人工塞入足够多已结算旧波次触发压缩
  for (let extra = 100; extra < 130; extra += 1) {
    const wk = `group:1:w:${extra}`;
    const id = `extra-intent-${extra}`;
    cloned.waves[wk] = {
      waveKey: wk,
      participantBotIds: ["a"],
      branchResults: { a: { botId: "a", intentId: id, status: "completed", resultSeq: 500 + extra } },
      revision: 1,
      synthesisState: "settled",
      dispatchedTargets: [],
      deferredAskUserBotIds: [],
      suggestions: [],
    };
    cloned.intents.push({
      intentId: id,
      waveKey: wk,
      sourceTurnId: `src-${extra}`,
      targetBotId: "a",
      hop: 2,
      delivery: "queue",
      status: "completed",
      resultMessageSeq: 500 + extra,
      createdAt: cloned.createdAt,
      updatedAt: cloned.updatedAt,
    });
    cloned.resultMessageSeqs.push(500 + extra);
  }
  const removedCount = compactSettledHistory(cloned, 2);
  assert.ok(removedCount > 0);
  assert.ok(cloned.waves[protectedWaveKey], "带 pendingAskSeqs 锚点的历史波次不得被压缩删除");
  assert.ok(cloned.resultMessageSeqs.includes(protectedSeq));
});

test("手动独立领取不继承自动回传的保护标识，重启仅核对",async t=>{
  const l=await setup(t);
  const r=await l.createTask({...identity(1),origin:"dispatch",dispatchId:"d"},["a"],"r",undefined,
    {dispatchId:"d",sourceBotId:"bot",sourceThreadId:"primary",wakeSourceBot:false,autoCallback:false,status:"tracking",attempts:0});
  await l.recordOutcome("group:1",1,{botId:"a",intentId:r.intents[0]!.intentId,status:"completed",resultSeq:2});
  const c=await l.claimCallback("group:1",2,false,true);
  assert.ok(c?.manual);
  assert.deepEqual(await l.recoverGroup(),["group:1"]);
  assert.equal((await l.getTask("group:1")).callback?.status,"tracking");
});

test("recordSteeredMessage 仅记录在途 dispatched 意图锚点，不改状态且支持 beginDelivery 汇总纳入与正常结算", async (t) => {
  const l = await setup(t);
  const task = await l.createTask(identity(1), ["a", "b"], "root", "a");
  const intentA = task.intents.find((i) => i.targetBotId === "a")!;
  const intentB = task.intents.find((i) => i.targetBotId === "b")!;
  // prepared 状态不可记录 steeredMessageSeqs
  assert.equal(await l.recordSteeredMessage("group:1", intentA.intentId, 2), false);

  await beginDelivery(l, "group:1", intentA.waveKey, "a", intentA.intentId, false, 1);
  // 写入并去重，同时超过 24 条时只保留最近 24 条
  assert.equal(await l.recordSteeredMessage("group:1", intentA.intentId, 2), true);
  assert.equal(await l.recordSteeredMessage("group:1", intentA.intentId, 2), false);
  for (let seq = 10; seq < 40; seq += 1) {
    assert.equal(await l.recordSteeredMessage("group:1", intentA.intentId, seq), true);
  }

  const afterSteer = await l.getTask("group:1");
  assert.ok(afterSteer);
  assert.equal(Object.keys(afterSteer.waves).length, 1);
  assert.equal(afterSteer.intents.length, 2);
  const updatedA = afterSteer.intents.find((i) => i.intentId === intentA.intentId)!;
  assert.equal(updatedA.status, "dispatched");
  assert.equal(updatedA.steeredMessageSeqs?.length, 24);
  assert.equal(updatedA.steeredMessageSeqs?.[0], 16);
  assert.equal(updatedA.steeredMessageSeqs?.at(-1), 39);

  // 同任务后续波次 beginDelivery 返回的 anchors 须纳入 steeredMessageSeqs
  const dB = await beginDelivery(l, "group:1", intentB.waveKey, "b", intentB.intentId, false, 1);
  assert.ok(dB.anchors.includes(1));
  assert.ok(dB.anchors.includes(16));
  assert.ok(dB.anchors.includes(39));

  // 完成两个分支与汇总后正常进入 completed，重启恢复不误标 interrupted_by_restart
  await l.recordOutcome("group:1", undefined, { botId: "a", intentId: intentA.intentId, status: "completed", resultSeq: 50 });
  await l.recordOutcome("group:1", undefined, { botId: "b", intentId: intentB.intentId, status: "completed", resultSeq: 51 });
  const syn = await beginDelivery(l, "group:1", intentA.waveKey, "a", undefined, true, 2);
  assert.ok(syn.anchors.includes(39));
  await l.recordOutcome("group:1", undefined, { botId: "a", intentId: syn.intentId, status: "completed", resultSeq: 52 });
  assert.equal((await l.getTask("group:1"))?.status, "completed");
  assert.equal((await l.recordSteeredMessage("group:1", intentA.intentId, 60)), false);

  const recovery = await l.recoverWithSummary();
  assert.deepEqual(recovery.interrupted, []);
  assert.equal((await l.getTask("group:1"))?.status, "completed");
});
