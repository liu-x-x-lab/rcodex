import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { LlmSessionTelemetry } from "./llm-session-telemetry.js";
import { LlmRequestTelemetryStore } from "./llm-request-telemetry-store.js";
import type { RemoteSession } from "./session.js";
import type { ServerMessage } from "./protocol.js";

const iso = (time:number) => new Date(time).toISOString();
function fixture(home?: string) {
  const store = new LlmRequestTelemetryStore();
  const provider = home ? "antigravity" : "codex";
  const session = {id:"s",provider,antigravityAccountId:"slot",providerSessionId:"parent_01"} as RemoteSession;
  const turns = new LlmSessionTelemetry(store,()=>({provider,providerName:provider,model:"fallback",
    sourceType:"session",operation:"turn",sourceLabel:"会话",runtimeEngine:provider,pricingMode:"subscription"}),
    undefined, account => account === "slot" ? home : undefined);
  const emit = (time:number,eventType:string,jsonPayload:object={}) => turns.observe({
    type:"session-output",sessionId:"s",timestamp:iso(time),payload:{sessionId:"s",stream:"event",chunk:"",eventType,jsonPayload}
  },()=>session);
  const finish = (time:number,status="completed") => turns.observe({type:"session-finished",sessionId:"s",
    timestamp:iso(time),payload:{session:{...session,status,finishedAt:iso(time)}}} as ServerMessage);
  const usage = (time:number,n:number) => {
    const block = (x:number) => ({inputTokens:x*10,cachedInputTokens:x*3,outputTokens:x*2,reasoningOutputTokens:x});
    emit(time,"thread/tokenUsage/updated",{tokenUsage:{total:block(n),last:block(1)}});
  };
  emit(100,"turn/started");
  return {store,session,turns,emit,finish,usage,rows:()=>store.getRecentRequests().items};
}

test("Codex 只记三步，首次排除历史用量，重复累计不记账，迟到新增量另记",()=>{
  const {emit,usage,rows,finish} = fixture();
  emit(120,"item/reasoning/summaryTextDelta");
  usage(200,10);
  usage(300,12);
  usage(350,12);
  usage(500,13);
  assert.equal(rows().length,3);
  finish(600);
  assert.deepEqual(rows().map(r=>[r.operationLabel,r.totalTokens,r.inputTokens,r.cachedInputTokens,
    r.outputTokens,r.reasoningTokens,r.totalDurationMs,r.ttftMs]),[
    ["模型步骤",12,10,3,2,1,200,undefined],["模型步骤",24,20,6,4,2,100,undefined],["模型步骤",12,10,3,2,1,100,20]]);
  usage(700,14);
  usage(800,14);
  assert.equal(rows().length,4);
  assert.equal(rows().reduce((n,r)=>n+r.totalTokens,0),60);
});

test("提前失败只回填原行，已拆步失败只补零用量错误行",()=>{
  const f = fixture();
  f.finish(200,"failed");
  const id = f.rows()[0].id;
  f.usage(300,1);
  assert.deepEqual(f.rows().map(r=>[r.id,r.totalTokens,r.status]),[[id,12,"error"]]);
  const g = fixture();
  g.usage(200,1);
  g.finish(300,"failed");
  g.emit(310,"turn/completed",{turn:{status:"failed",error:{codexErrorInfo:"usageLimitExceeded"}}});
  assert.deepEqual(g.rows().map(r=>[r.totalTokens,r.errorCode]),[[0,"rate_limit"],[12,undefined]]);
});

test("切号和插话仅补终态，直连 API 不拆步",()=>{
  const f = fixture();
  f.usage(200,1);
  f.emit(300,"account/failover",{fromAccountLabel:"A",toAccountLabel:"B"});
  f.usage(400,2);
  f.emit(500,"turn/completed",{turn:{status:"cancelled"}});
  assert.deepEqual(f.rows().map(r=>[r.totalTokens,r.errorCode]),[
    [0,"steered"],[12,undefined],[0,"account_failover"],[12,undefined]]);
  const g = fixture();
  g.session.runtime = "assistant-api";
  g.usage(200,1);
  g.finish(300);
  assert.equal(g.rows().length,0);
});

function agy(t:TestContext) {
  const home = mkdtempSync(".test-agy-turn-");
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const file = (id="parent_01") => {
    const dir = join(home,"brain",id,".system_generated","logs");
    mkdirSync(dir,{recursive:true});
    return join(dir,"transcript.jsonl");
  };
  const write = (id:string,model:string,times:number[]) => writeFileSync(file(id),times.map((time,step_index)=>
    JSON.stringify({type:"PLANNER_RESPONSE",model,step_index,created_at:iso(time),input_tokens:4,
      cache_read_tokens:6,output_tokens:2,content:"FORBIDDEN",thinking:"FORBIDDEN"})).join("\n")+"\n");
  return {...fixture(home),home,file,write};
}

test("AGY 主子各两步，真实模型、时间与缓存比例，内存与快照无正文",async t=>{
  const {home,store,write,emit,usage,finish,turns,rows} = agy(t);
  store.enablePersistence(home);
  write("parent_01","gemini-4-neon-high",[200,500]);
  write("child_001","gemini-4-hydrogen",[300,400]);
  for (const e of ["item/started","item/completed"]) emit(250,e,{item:{subagent:{
    conversationId:"child_001",role:"研究员",prompt:"FORBIDDEN"}}});
  usage(550,20);
  finish(600);
  finish(600);
  await turns.drain();
  assert.deepEqual(rows().map(r=>[r.operationLabel,r.timestamp,r.totalDurationMs]),[
    ["模型步骤",iso(500),300],["子任务步骤",iso(400),100],["子任务步骤",iso(300),50],["模型步骤",iso(200),100]]);
  assert.ok(rows().every(r=>r.ttftMs === undefined && r.totalTokens===12 && r.cacheHitRate===60));
  for (const row of rows().filter(r=>r.operation==="subagent_step")) assert.deepEqual(timing(row),blank);
  assert.equal(rows()[1].actorName,"主会话 · 研究员");
  assert.deepEqual(store.getRecentRequests().facets.modelsByProvider.antigravity,["gemini-4-hydrogen","gemini-4-neon-high"]);
  assert.doesNotMatch(JSON.stringify(rows()),/FORBIDDEN/);
  store.flush();
  assert.doesNotMatch(readFileSync(join(home,"llm-recent.json"),"utf8"),/FORBIDDEN/);
});

test("AGY 排队期间继续会话，旧记录和下一轮不串账",async t=>{
  const f = agy(t);
  f.write("parent_01","model",[50,150,350]);
  f.finish(200);
  f.emit(300,"turn/started");
  f.finish(400,"failed");
  await f.turns.drain();
  assert.deepEqual(f.rows().map(r=>[r.timestamp,r.status]),[[iso(350),"error"],[iso(150),"ok"]]);
});

test("AGY 缺失、损坏、超限残行与链接均回退整轮",async t=>{
  for (const mode of ["missing","broken","large","link"]) {
    const f = agy(t);
    if (mode==="broken") writeFileSync(f.file(),"bad\n");
    if (mode==="large") writeFileSync(f.file(),"x".repeat(2*1024*1024+10));
    if (mode==="link") {
      f.write("other_123","model",[150]);
      symlinkSync(resolve(f.file("other_123")),f.file());
    }
    f.usage(200,2);
    f.finish(300,"failed");
    await f.turns.drain();
    assert.deepEqual(f.rows().map(r=>[r.operation,r.status,r.totalTokens]),[["turn","error",24]]);
  }
});

test("Codex 轮内累计覆盖和增量包分别只计新增用量，正常切号保留一次切号链",()=>{
  const f = fixture();
  const report = (time:number,tokenUsage:object) => f.emit(time,"thread/tokenUsage/updated",{tokenUsage});
  for (const inputTokens of [5,5,9]) report(200+inputTokens,{turnUsage:{inputTokens}});
  f.emit(300,"account/failover",{fromAccountLabel:"A",toAccountLabel:"B"});
  for (const time of [400,500]) report(time,{mode:"delta",last:{inputTokens:2}});
  f.finish(600);
  assert.deepEqual(f.rows().map(r=>r.totalTokens),[2,2,0,4,5]);
  assert.equal(f.rows().reduce((n,r)=>n+r.failoverCount,0),1);
  assert.deepEqual(f.rows()[0].failoverChain,["A","B"]);
});

const deltaEvent = "item/agentMessage/delta";
const tool = {item:{type:"commandExecution",id:"cmd"}};
function timing(r: {ttftMs?:number;generationMs?:number;tokensPerSecond?:number}) {
  return [r.ttftMs,r.generationMs,r.tokensPerSecond];
}
const blank = [undefined,undefined,undefined];

test("Codex 正序与反序都排除 5 秒工具耗时，重复用量不重置窗口",()=>{
  for (const reverse of [false,true]) {
    const f = fixture();
    f.emit(150,"item/reasoning/summaryTextDelta");
    if (!reverse) f.usage(250,1);
    f.emit(reverse ? 250 : 260,"item/started",tool);
    if (reverse) f.usage(300,1);
    f.emit(5260,"item/completed",tool);
    f.emit(5360,deltaEvent);
    f.usage(5400,1);
    f.usage(5560,2);
    f.finish(5600);
    assert.deepEqual(f.rows().map(r=>[...timing(r),r.totalDurationMs]),[[100,200,10,300],[50,100,20,150]]);
    assert.equal(f.rows().reduce((n,r)=>n+r.totalTokens,0),24);
    f.usage(5900,3);
    assert.deepEqual(timing(f.rows()[0]),blank);
  }
});

test("Codex 并行工具最后一个完成后起算，未闭合工具、短步和零输出不报虚假速率",()=>{
  const f = fixture();
  f.emit(120,deltaEvent);
  f.usage(150,1);
  assert.deepEqual(timing(f.rows()[0]),[20,undefined,undefined]);
  f.emit(180,"item/started",tool);
  const other = {item:{type:"fileChange"},itemId:"two"};
  f.emit(190,"item/started",other);
  f.emit(300,"item/completed",tool);
  f.emit(500,"item/completed",other);
  f.emit(550,deltaEvent);
  f.usage(650,2);
  assert.deepEqual(timing(f.rows()[0]),[50,100,20]);
  f.emit(700,"item/started",{item:{type:"tool"}});
  f.emit(1100,deltaEvent);
  f.usage(1200,3);
  assert.deepEqual(timing(f.rows()[0]),blank);
  f.emit(1300,deltaEvent);
  f.emit(1450,"thread/tokenUsage/updated",{tokenUsage:{mode:"delta",last:{inputTokens:7}}});
  assert.deepEqual(timing(f.rows()[0]),[100,undefined,undefined]);
});

test("AGY 单步使用主会话流式窗口，子任务首步从首次捕获算起",async t=>{
  const f = agy(t);
  f.write("parent_01","main",[300]);
  f.write("child_001","child",[270]);
  f.emit(150,"item/reasoning/textDelta");
  for (const at of [200,250]) f.emit(at,at===200?"item/started":"item/completed",
    {item:{subagent:{conversationId:"child_001",role:at===250?"分析":undefined}}});
  f.finish(350);
  await f.turns.drain();
  const [main,child] = f.rows();
  assert.deepEqual(timing(main),[50,200,10]);
  assert.deepEqual(timing(child),blank);
  assert.equal(child.actorName,"主会话 · 分析");
  assert.equal(child.totalDurationMs,70);
});

test("AGY 逐窗对齐，缺窗的步骤不借用相邻首字",async t=>{
  for (const times of [[300,5600],[300,400,5600],[300,1500]]) {
    const f = agy(t);
    f.write("parent_01","main",times);
    f.emit(150,deltaEvent);
    f.emit(300,"item/started",tool);
    f.emit(5300,"item/completed",tool);
    f.emit(5400,deltaEvent);
    f.finish(5600);
    await f.turns.drain();
    const rows = f.rows().reverse();
    assert.equal(rows.length,times.length);
    assert.deepEqual(timing(rows[0]),[50,150,13.3]);
    assert.equal(rows[0].totalDurationMs,200);
    for (const row of rows.slice(1)) {
      assert.deepEqual(timing(row),row.timestamp===iso(5600)?[100,200,10]:blank);
    }
  }
});

test("首个工具未闭合就进入新流时，不能套用旧窗口的生成速率",()=>{
  const f = fixture();
  f.emit(300,"item/started",tool);
  f.emit(500,deltaEvent);
  f.usage(600,1);
  assert.deepEqual(timing(f.rows()[0]),blank);
});

test("慢工具与子任务风暴下限制工具键、实时窗口和子会话数量",()=>{
  const f = fixture();
  for (let i=0; i<70; i++) {
    f.emit(200+i*100,deltaEvent);
    f.emit(260+i*100,"item/started",tool);
    f.emit(280+i*100,"item/completed",tool);
  }
  for (let i=0; i<150; i++) {
    f.emit(8000+i,"item/started",{item:{type:"tool",id:String(i),subagent:{conversationId:"child_000"+i}}});
  }
  const state = f.turns["active"].get("s")!;
  assert.equal(state.activeToolKeys.size,128);
  assert.equal(state.liveWindows.length,64);
  assert.equal(state.windowsOverflow,true);
  assert.equal(state.subagents.size,16);
});

test("AGY 长生成按创建时间对齐，中间缺窗不拼接后续首字",async t=>{
  for (const missing of [false,true]) {
    const f=agy(t);
    f.write("parent_01","main",missing?[330,15000,20000]:[330,20000]);
    f.emit(4870,deltaEvent);
    f.emit(8100,"item/started",tool);
    f.emit(20000,"item/completed",tool);
    f.emit(21000,deltaEvent);
    f.finish(51000);
    await f.turns.drain();
    const rows=f.rows().reverse();
    assert.deepEqual(rows.map(r=>[r.ttftMs,r.generationMs,r.totalDurationMs]),
      [[4770,3230,8000],...(missing?[[undefined,undefined,14670]]:[]),[1000,30000,31000]]);
  }
});

test("AGY 重叠容差优先最近起点，跳过的窗口不可回用",async t=>{
  const f=agy(t);
  f.write("parent_01","main",[2000,2100]);
  f.emit(150,deltaEvent);
  f.emit(1500,"item/started",tool);
  f.emit(2000,"item/completed",tool);
  f.emit(2300,deltaEvent);
  f.finish(9000);
  await f.turns.drain();
  assert.deepEqual(f.rows().reverse().map(r=>r.ttftMs),[300,undefined]);
});
