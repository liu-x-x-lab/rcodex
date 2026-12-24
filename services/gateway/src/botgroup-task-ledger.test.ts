import test, {type TestContext} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { BotGroupTaskLedger } from "./botgroup/botgroup-task-ledger.js";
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
