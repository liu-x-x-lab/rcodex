import { LlmSessionTelemetry } from "./llm-session-telemetry.js";
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { RemoteSession } from "./session.js";
import { PluginTelemetryService } from "./user-plugins/telemetry-service.js";
import { CodexEventHandler } from "./session/runtimes/codex-event-handler.js";
import { LlmRequestTelemetryStore } from "./llm-request-telemetry-store.js";
import { codexFailureCode } from "./llm-turn-usage.js";

const session = {id:"s",provider:"codex",providerConfigId:"p",workspacePath:"C:\\private\\project",
  title:"分析用量",prompt:"FORBIDDEN",providerSessionId:"thread"} as RemoteSession;

function fixture() {
  const snap = {turnId:"prior",totalInputTokens:100,totalOutputTokens:20,totalTokens:120,
    lastTokens:6000,lastEventTokens:800,modelContextWindow:4096};
  const service = new PluginTelemetryService({
    getTokenUsage:()=>snap, getProviders:()=>[{id:"p",type:"codex",defaultModel:"gpt-test"}],
    resolveAccountLabel:()=>"开发专用",resolveScheduleName:()=>"每日巡检",
    resolveSessionAttributions:()=>new Map([["group",{groupId:"g",groupName:"产品群",botId:"b",botName:"助手"}]]),
  } as never);
  let at = 10000;
  const output = (eventType:string, turnId:string, data:object={}) => service.turns.observe({
    type:"session-output",timestamp:new Date(at+=100).toISOString(),sessionId:"s",
    payload:{sessionId:"s",stream:"event",chunk:"",eventType,jsonPayload:{turnId,...data}},
  });
  const finish = (id:string,status:"completed"|"failed"="completed")=>service.turns.observe({
    type:"session-finished",sessionId:"s",timestamp:new Date(at+=100).toISOString(),
    payload:{sessionId:"s",status,exitCode:status==="failed"?1:0,session:{...session,status,lastCompletedTurnId:id}},
  });
  const usage = (id:string,tokenUsage:object) => output("thread/tokenUsage/updated",id,{tokenUsage});
  return {service,output,finish,usage,rows:()=>service.requests.getRecentRequests().items};
}

test("Codex 固定起始基线，多步累计覆盖，尾包回填同一条记录",()=>{
  const {output,finish,usage,rows}=fixture();
  output("turn/started","a");
  output("item/reasoning/summaryTextDelta","a");
  for (const n of [110,140,140]) usage("a",{total:{inputTokens:n,outputTokens:30},last:{inputTokens:10}});
  finish("a","failed");
  const id=rows()[0].id;
  assert.equal(rows()[0].inputTokens,40);
  output("turn/completed","a",{turn:{status:"failed",error:{codexErrorInfo:{usageLimitExceeded:{}},message:"FORBIDDEN"}}});
  usage("a",{total:{inputTokens:150,outputTokens:40},turnSpeed:{tokensPerSecond:20}});
  const [r]=rows();
  assert.equal(r.id,id);
  assert.equal(r.errorCode,"rate_limit");
  assert.equal(r.ttftMs,100);
  assert.equal(r.tokensPerSecond,20);
  assert.equal(r.totalTokens,70);
  assert.equal(r.contextUsedTokens,800);
  assert.equal(r.accountLabel,"开发专用");
  assert.equal(r.model,"gpt-test");
  assert.equal(r.locationDetail,"project · 分析用量");
  assert.equal(r.operationLabel,"对话回合");
  assert.doesNotMatch(JSON.stringify(r),/FORBIDDEN|private/);
  output("turn/started","b");
  usage("a",{total:{inputTokens:10000}});
  usage("b",{total:{inputTokens:160,outputTokens:50}});
  finish("b");
  assert.equal(rows().length,2);
  assert.equal(rows()[0].totalTokens,20);
});

test("累计重置回退 last、整轮覆盖、真实增量累加与失败码白名单",()=>{
  const {output,finish,usage,rows}=fixture();
  output("turn/started","a");
  for(const n of [130,30,30]) usage("a",{total:{inputTokens:n},last:{inputTokens:8}});
  finish("a");
  output("turn/started","b");
  for(const n of [10,15,15]) usage("b",{mode:"delta",turnUsage:{inputTokens:n}});
  finish("b");
  output("turn/started","c");
  for(const n of [4,6]) usage("c",{mode:"delta",last:{inputTokens:n}});
  output("turn/completed","c",{turn:{status:"failed",error:{codexErrorInfo:"contextWindowExceeded"}}});
  finish("c","failed");
  assert.deepEqual(rows().map(r=>r.inputTokens),[10,15,8]);
  assert.equal(rows()[0].errorCode,"context_length_exceeded");
  assert.deepEqual(["unauthorized","timeout","serverOverloaded","secret"].map(codexFailureCode),
    ["auth_expired","timeout","upstream_error",undefined]);
});

test("受控标题、归属和快照白名单，旧记录缺少位置字段仍可读",()=>{
  const {service,finish,rows}=fixture();
  const location=service.requestLocation({...session,id:"group",internalOrigin:"botgroup"});
  assert.equal(location.locationDetail,"产品群 · 助手 · project");
  assert.deepEqual(location.jumpTarget,{kind:"botgroup",id:"g"});
  assert.equal(service.requestLocation({...session,scheduleId:"daily"}).locationDetail,"每日巡检 · project");
  assert.doesNotMatch(JSON.stringify(service.requestLocation({...session,title:"FORBIDDEN"})),/FORBIDDEN/);
  const dir=mkdtempSync(".location-");
  try {
    service.requests.enablePersistence(dir);
    finish("a");
    const input=rows()[0];
    service.requests.record({...input, workspaceName:"/private/path",locationDetail:"a@example.org",operationLabel:"sk-FORBIDDEN"});
    service.requests.record({...input,workspaceName:"项".repeat(60),locationDetail:"位".repeat(120),operationLabel:"动".repeat(50)});
    service.requests.flush();
    const path=dir+"/llm-recent.json";
    const text=readFileSync(path,"utf8");
    assert.doesNotMatch(text,/FORBIDDEN|private|example.org/);
    const data=JSON.parse(text);
    delete data[1].operationLabel;
    data[1].locationDetail="C:\\private\\data";
    writeFileSync(path,JSON.stringify(data));
    const restored=new LlmRequestTelemetryStore();
    restored.enablePersistence(dir);
    const [long,old,first]=restored.getRecentRequests().items;
    assert.deepEqual([long.workspaceName?.length,long.locationDetail?.length,long.operationLabel?.length],[48,96,32]);
    assert.equal(old.locationDetail,undefined);
    assert.equal(old.workspaceName,undefined);
    assert.equal(first.locationDetail,input.locationDetail);
  } finally { rmSync(dir,{recursive:true}); }
});

test("Codex thread/started 从嵌套线程补齐模型与档位，不覆盖既有配置",()=>{
  let current={...session};
  const handler=new CodexEventHandler({
    findSessionByThreadId:(id:string)=>id==="thread"?current:undefined,
    sessionStore:{updateSession:(_id:string,fn:(s:RemoteSession)=>RemoteSession)=>current=fn(current)},
    sessionReconciliation:{ignoreLateNotification:()=>false,observe(){}},
    touchActiveTurn(){}, generatedImages:{captureEvent(){},appendToAgentMessage:(_:unknown,__:unknown,p:unknown)=>p},
    subagents:{getLatest:()=>[]},events:{emitSessionOutput(){}},
  } as never);
  for(const model of ["model-a","model-b"]) handler.handleNotification({method:"thread/started",params:{thread:{id:"thread",model,effort:"high"}}});
  assert.equal(current.modelLabel,"model-a");
  assert.equal(current.reasoningEffort,"high");
});

test("多步纯工具交接后 10ms 到达用量，保留封存耗时且不计命令输出",()=>{
  const store=new LlmRequestTelemetryStore();
  const turns=new LlmSessionTelemetry(store,()=>({provider:"codex",providerName:"Codex",model:"gpt",
    sourceType:"session",operation:"turn",sourceLabel:"会话",runtimeEngine:"codex",pricingMode:"subscription"}));
  const emit=(ms:number,eventType:string,jsonPayload:object={})=>turns.observe({
    type:"session-output",sessionId:"s",timestamp:new Date(ms).toISOString(),
    payload:{sessionId:"s",stream:"event",chunk:"",eventType,jsonPayload}
  },()=>session);
  const usage=(ms:number,n:number)=>emit(ms,"thread/tokenUsage/updated",
    {tokenUsage:{total:{inputTokens:10*n,outputTokens:2*n},last:{inputTokens:10,outputTokens:2}}});
  const tool={item:{id:"cmd",type:"commandExecution"}};
  emit(100,"turn/started");
  usage(400,1);
  emit(500,"item/started",tool);
  emit(1000,"item/completed",tool);
  for(const [start,n] of [[1000,2],[3000,3],[5000,4]]) {
    if(n===4) emit(start+200,"response.function_call_arguments.delta",{delta:"{"});
    emit(start+800,"item/started",tool);
    emit(start+900,"item/commandExecution/outputDelta",{delta:"stdout"});
    emit(start+2000,"item/completed",tool);
    usage(start+2010,n);
  }
  const rows=store.getRecentRequests().items.reverse();
  assert.deepEqual(rows.map(r=>[r.totalDurationMs,r.ttftMs]),[[300,undefined],[800,undefined],[800,undefined],[800,200]]);
  usage(7020,5);
  assert.equal(store.getRecentRequests().items[0].tokensPerSecond,undefined);
});
