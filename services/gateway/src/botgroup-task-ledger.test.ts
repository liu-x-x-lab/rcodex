import test, {type TestContext} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { beginDelivery, BotGroupTaskLedger } from "./botgroup/botgroup-task-ledger.js";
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
    t.intents=Array.from({length:32},(_,n)=>({...t.intents[0]!,intentId:String(n)}));
    t.resultMessageSeqs=Array.from({length:64},(_,n)=>n+1);
    f.deliveredCallbacks=Array.from({length:200},(_,n)=>({key:"d:"+n,taskId:"group:1",deliveredAt:t.createdAt}));
  });
  for (const key of ["intent","result","receipt","size"]) await assert.rejects(l.update("group:1",2,(t,f)=>{
    if(key==="intent") t.intents.push({...t.intents[0]!,intentId:"extra"});
    if(key==="result") t.resultMessageSeqs.push(65);
    if(key==="receipt") f.deliveredCallbacks.push(f.deliveredCallbacks[0]!);
    if(key==="size") t.attentionReason="字".repeat(45000);
  }));
  assert.equal((await l.getTask("group:1")).revision,2);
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
