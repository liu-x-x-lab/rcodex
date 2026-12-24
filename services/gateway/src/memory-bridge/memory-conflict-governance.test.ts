import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { MemoryBridgeService } from "./memory-bridge-service.js";
import { MemoryGovernanceService } from "./memory-governance-service.js";
import { handleMemoryGovernanceRoute } from "./memory-governance-route.js";
import { detectMemoryConflict } from "./memory-conflict-detector.js";
import type { MemoryConflict, MemoryEntryIndexRecord } from "./memory-governance-types.js";
import type { StoredProviderConfig } from "../provider-config.js";

const projectId = "p";
const relatedPaths = ["src/api/router.ts"];
const title = "网关缓存刷新周期约束";
const content = "网关缓存刷新周期必须限制在 30 秒，缓存刷新前需要校验当前项目状态。";
const draft = {title, content:content.replace("30","60"), kind:"decision" as const, relatedPaths};

async function fixture(t: TestContext, existingDir?:string) {
  const dataDir = existingDir ?? await fs.mkdtemp(path.resolve(".test-memory-"));
  const provider = {id:"test",type:"openai-compatible",enabled:true,baseUrl:"https://example.invalid",
    apiKey:"test",defaultModel:"gpt-mini",models:["gpt-mini"]} as StoredProviderConfig;
  let calls = 0;
  const bridge = new MemoryBridgeService({
    dataDir, autoGovernOnStartup:false,
    openViking:{ enabled:false, requestTimeoutMs:1500,circuitFailureThreshold:3,circuitCooldownMs:30000 },
    providers:{list:()=>[provider],get:()=>provider},
    fetchImpl:async (_,init) => {
      calls++;
      const stale = String(init?.body).includes("记忆保鲜核验器");
      const answer = {verdict:stale ? "outdated" : "replace",confidence:stale ? 0.9 : 0.4, reason:"待确认"};
      return Response.json({choices:[{message:{content:JSON.stringify(answer)}}]});
    },
  });
  t.after(async()=>{bridge.dispose(); if (!existingDir) await fs.rm(dataDir,{recursive:true,force:true});});
  await bridge.initialize();
  const service = new MemoryGovernanceService({bridge});
  const store = bridge.governanceStore;
  const create = async (pinned = false, project = projectId) => {
    const res = await service.createEntry({title,content,relatedPaths,projectId:project,pinned,scope:"project",kind:"decision",forceCreate:true});
    return (await store.getEntryById(res.entry!.id))!;
  };
  const post = async (suffix:string,body:object,authorized=true) => (await handleMemoryGovernanceRoute({
    pathname:"/memory/v2/"+suffix,method:"POST",authorized,searchParams:new URLSearchParams(),readBody:async()=>body,
  },service,bridge))!;
  return {dataDir,bridge,service,store,create,post,calls:()=>calls};
}

function row(entry:MemoryEntryIndexRecord,id:string, incoming=draft):MemoryConflict {
  const createdAt = new Date().toISOString();
  return {id,scope:"project",projectId:entry.projectId,existingEntryId:entry.id,
    existingSnapshot:{id:entry.id,uri:entry.uri,version:entry.version,title:entry.title,content,pinned:entry.pinned,hitCount:0,updatedAt:entry.updatedAt},
    incomingDraft:{...incoming,createdAt},status:"open",createdAt,conflictReason:"测试",overlapPaths:relatedPaths};
}

test("公共路径、泛否定、跨主题数字和回滚不误判；同主题阈值变化仍隔离",()=>{
  const detect = (file:string, text:string, incomingTitle:string) => detectMemoryConflict({
    scope:"project",projectId,kind:"decision",title:incomingTitle,content:text,relatedPaths:[file],
    candidates:[{title,overview:content,relatedPaths:[file],scope:"project",projectId,status:"active"} as MemoryEntryIndexRecord],
  });
  for (const file of ["AGENTS.md","services/gateway",relatedPaths[0]]) {
    assert.equal(detect(file,"不要将网页回滚入口放在偏好设置中。","菜单位置"),null);
    assert.equal(detect(file,"网关连接超时必须限制在 15 秒，重连不得影响路由。","请求超时"),null);
  }
  assert.ok(detect(relatedPaths[0],draft.content,title)?.thresholdChanged);
});

test("蒸馏调用自动裁决，重复 open 原位合并，已审队头不占后续额度",async t=>{
  const {bridge,create,store,calls} = await fixture(t);
  const old = await create();
  const result=await bridge.proposeInternal({projectId},draft,{fromBatchDistill:true});
  assert.equal(calls(),1);
  assert.ok(result.conflictId);
  const pending = await store.getConflict(result.conflictId);
  assert.ok(pending?.autoDecision);
  const retry=await bridge.proposeInternal({projectId},draft,{fromBatchDistill:true});
  assert.equal(retry.conflictId,result.conflictId);
  assert.equal(calls(),1);
  const repeated=await Promise.all(["a","b"].map(id=>store.appendConflict(row(old,id))));
  assert.ok(repeated.every(c=>c.id===result.conflictId));
  assert.ok(repeated[1].updatedAt);
  const next = await create();
  await store.appendConflict(row(next,"next"));
  const report=await bridge.autoGovernor.adjudicateOpenConflicts({maxLlm:1});
  assert.equal(report.skippedReviewed,1);
  assert.equal(calls(),2);
  assert.ok((await store.getConflict("next"))?.autoDecision);
  await bridge.autoGovernor.adjudicateOpenConflicts();
  assert.equal(calls(),2);
});

test("过期核验同提交并发只调一次，换提交或七天后重新核验，置顶不归档",async t=>{
  const {bridge,store,create,calls}=await fixture(t);
  const item=await create(true);
  await store.writeEntry({...item,status:"stale"},content);
  const verify=(headCommit:string)=>bridge.autoGovernor.verifyStaleEntries({headCommit,projectId});
  const [,second]=await Promise.all([verify("abc"),verify("abc")]);
  assert.equal(second.skippedReviewed,1);
  assert.equal(calls(),1);
  await verify("def");
  const current=(await store.getEntryById(item.id))!;
  assert.equal(current.staleVerifiedCommit,"def");
  assert.equal(current.status,"stale");
  assert.ok(current.pinned);
  await store.writeEntry({...current,staleVerifiedAt:"2020-01-01T00:00:00Z"},content);
  await verify("def");
  assert.equal(calls(),3);
});

test("启动同一规则流程一次消化 120 条历史冲突，零模型开销且不修改置顶",async t=>{
  const {dataDir,bridge,store,create}=await fixture(t);
  const old=await create(), pin=await create(true);
  // 构造升级前的磁盘队列，绕过新入队去重。
  const history=Array.from({length:120},(_,i)=>row(old,"legacy"+i,
    {...draft,title:"topic"+(i%60),content:"independent"+(i%60)}));
  history.push(row(pin,"pinned"));
  await fs.writeFile(store.conflictsFilePath,JSON.stringify(history));
  bridge.dispose();
  const {store:reloaded,post,calls}=await fixture(t,dataDir);
  const response=await post("auto-govern",{cleanupOnly:true,maxConflictLlm:50});
  assert.equal(response.statusCode,200);
  assert.deepEqual((response.body as {conflicts:object}).conflicts,{
    processed:121,deduped:60,skippedReviewed:0,keepBoth:60,replaced:0,keptExisting:0,leftOpen:1,
  });
  assert.equal((await reloaded.getConflict("pinned"))?.status,"open");
  assert.equal((await reloaded.getConflict("legacy0"))?.resolution,"keep_old");
  assert.equal((await reloaded.getConflict("legacy60"))?.resolution,"keep_both");
  assert.equal((await reloaded.getEntryById(pin.id))?.version,pin.version);
  assert.equal((await reloaded.listEntries()).length,62);
  const rerun=await post("auto-govern",{cleanupOnly:true});
  assert.equal((rerun.body as {conflicts:{processed:number}}).conflicts.processed,1);
  assert.equal(calls(),0);
});

test("批量鉴权、范围、上限、置顶跳过、单条共存与并发重试",async t=>{
  const {store,create,post,calls}=await fixture(t);
  const item=await create(), pin=await create(true), other=await create(false,"other");
  for (const [entry,id] of [[item,"first"],[pin,"pin"],[other,"other"]] as const) await store.appendConflict(row(entry,id));
  const batch=(extra:object,auth=true)=>post("conflicts/batch",{action:"keep_old",...extra},auth);
  assert.equal((await batch({applyToAllOpen:true},false)).statusCode,401);
  for(const body of [{},{conflictIds:[]},{applyToAllOpen:true,conflictIds:["first"]},{conflictIds:Array(101).fill("first")},
    {applyToAllOpen:true,projectId:" "},{action:"x",conflictIds:["first"]}]) assert.equal((await batch(body)).statusCode,400);
  const r=await batch({applyToAllOpen:true,projectId});
  assert.deepEqual(r.body,{action:"keep_old",processed:2,succeeded:1,skippedPinned:1,failed:[]});
  assert.equal(store.fingerprintMatcher.listAll().length,0);
  assert.equal((await store.getConflict("other"))?.status,"open");
  const resolve=()=>post("conflicts/other/resolve",{strategy:"keep_both",expectedExistingVersion:other.version});
  assert.deepEqual((await Promise.all([resolve(),resolve()])).map(r=>r.statusCode).sort(),[200,409]);
  assert.equal((await store.getEntryById(other.id))?.status,"active");
  assert.equal((await store.listEntries()).length,4);
  const confirmed=await batch({action:"keep_new",conflictIds:["pin"],confirmOverridePinned:true});
  assert.equal((confirmed.body as {succeeded:number}).succeeded,1);
  assert.equal((await store.getEntryById(pin.id))?.status,"superseded");
  assert.equal(calls(),0);
});
