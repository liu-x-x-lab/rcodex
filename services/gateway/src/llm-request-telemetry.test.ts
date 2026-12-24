import test from "node:test";
import assert from "node:assert/strict";
import { LlmRequestTelemetryStore, type LlmRequestInput } from "./llm-request-telemetry-store.js";
import { LlmSessionTelemetry } from "./llm-session-telemetry.js";
import type { RemoteSession } from "./session.js";
const base: LlmRequestInput = { status: "ok", sourceType: "session", operation: "turn", sourceLabel: "会话",
  provider: "codex", providerName: "Codex", runtimeEngine: "codex", model: "gpt", pricingMode: "subscription",
  streaming: true, totalDurationMs: 5000 };

test("环形上限与逆序、筛选分页、费用及 P95 统计、脱敏白名单", () => {
  const store = new LlmRequestTelemetryStore(undefined, () => ({ version: 1, source: "fallback", modelCount: 1,
    entries: { gpt: { canonicalId: "gpt", providerId: "codex", modelId: "gpt", input: 5, output: 10, cacheRead: 1, contextWindow: 64000 } } }));
  for (let i = 0; i < 2001; i++) store.record({ ...base, model: i === 0 ? "expired" : "gpt", ttftMs: i,
    inputTokens: 100, cachedInputTokens: 75, outputTokens: 10, actorName: "sk-123456789",
    accountLabel: "test@example.com", providerName: "https://private", sourceLabel: "/home/secret/abc",
    jumpTarget: { kind: "session", id: "../bad" }, ...{ prompt: "FORBIDDEN", text: "FORBIDDEN" } });
  const response = store.getRecentRequests({ limit: 900 });
  assert.equal(response.totalBuffered,2000);
  assert.equal(response.items.length,200);
  assert.equal(response.items[0].ttftMs,2000);
  assert.equal(response.summary.p95TtftMs,1990);
  assert.equal(response.summary.avgTtftMs,1900.5);
  assert.equal(response.summary.cacheHitRate,75);
  assert.ok(response.summary.totalCacheSavedUsd > 0);
  assert.equal(response.items[0].contextWindowTokens,64000);
  assert.equal(store.getRecentRequests({ model: "expired" }).items.length,0);
  assert.equal(store.getRecentRequests({ sinceMs: Date.now()+5000 }).items.length,0);
  assert.doesNotMatch(JSON.stringify(response), /FORBIDDEN|sk-123|example.com|private|secret|jumpTarget/);
});

test("换号失败与成功轮分段计量，切号链最多四项，晚到事件不重复记账", () => {
  const store = new LlmRequestTelemetryStore();
  const turns = new LlmSessionTelemetry(store, () => ({ ...base, sourceType: "botgroup" }));
  const timestamp = new Date().toISOString(), sessionId = "s";
  const output = (eventType: string, jsonPayload = {}) => turns.observe({ type: "session-output", timestamp, sessionId,
    payload: { sessionId, eventType, jsonPayload, stream: "event", chunk: "FORBIDDEN" } });
  output("turn/started");
  output("item/started",{ item: { type: "commandExecution", args: "FORBIDDEN" } });
  for (let i = 0; i < 2; i++) output("thread/tokenUsage/updated", { tokenUsage: {
    last: { inputTokens: 999 }, turnUsage: { inputTokens: 60, cachedInputTokens: 30, outputTokens: 20 },
    turnSpeed: { totalMs: 823, tokensPerSecond: 12, ttftMs: 123, generationMs: 700 } } });
  for (let i = 0; i < 4; i++) output("account/failover", { fromAccountLabel: "user@domain.com", toAccountLabel: "pool"+i });
  output("thread/tokenUsage/updated", { tokenUsage: { turnUsage: { inputTokens: 17, outputTokens: 4 } } });
  const finish = () => turns.observe({ type: "session-finished", timestamp, sessionId,
    payload: { sessionId, status: "completed", exitCode: 0, session: { id: sessionId, status: "completed" } as RemoteSession } });
  finish();
  output("account/failover", { toAccountLabel: "user@domain.com" });
  finish();
  const r = store.getRecentRequests({ status: "ok", provider: "codex", sourceType: "botgroup", onlyFailover: true });
  assert.equal(r.totalBuffered,5);
  const failed = store.getRecentRequests({}).items.filter(row => row.errorCode === "account_failover");
  assert.equal(failed.length,4);
  assert.equal(failed.at(-1)?.accountLabel,"匿名账号");
  assert.equal(failed.at(-1)?.toolCallCount,1);
  assert.equal(failed.at(-1)?.ttftMs,123);
  assert.equal(store.getRecentRequests().summary.inputTokens,77);
  assert.equal(r.summary.inputTokens,17);
  assert.equal(r.summary.cachedInputTokens,0);
  assert.equal(r.summary.avgTtftMs,null);
  assert.equal(r.summary.failoverTotalCount,5);
  assert.equal(r.items[0].failoverChain?.length,4);
  assert.equal(r.items[0].toolCallCount,0);
  assert.doesNotMatch(JSON.stringify(r),/FORBIDDEN|domain.com/);
});

import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { setCallObserver } from "./llm-call-observer.js";
import { streamAssistantResponse } from "./assistant-api-client.js";

test("原子恢复最近2000条，单斜杠模型名仅限安全片段", () => {
  const dir = mkdtempSync(".llm-test-");
  try {
    const store = new LlmRequestTelemetryStore();
    store.enablePersistence(dir);
    for (let i=0;i<2000;i++) store.record({...base, model:"/private/path"});
    const last = store.record({...base,model:"vendor/model",accountLabel:"sk-FORBIDDEN"});
    store.flush();
    const raw = readFileSync(dir+"/llm-recent.json","utf8");
    assert.doesNotMatch(raw, /FORBIDDEN|private/);
    assert.equal(raw, JSON.stringify(JSON.parse(raw)));
    const restored = new LlmRequestTelemetryStore();
    restored.enablePersistence(dir);
    const r = restored.getRecentRequests();
    assert.equal(r.totalBuffered,2000);
    assert.equal(r.items[0].model,"vendor/model");
    assert.equal(r.items[0].id,last.id);
    assert.equal(r.items[0].timestamp,last.timestamp);
  } finally { rmSync(dir,{recursive:true}); }
});

test("复用会话新终态保留，直连请求按次计量且终态不重复", async () => {
  const store = new LlmRequestTelemetryStore();
  const turns = new LlmSessionTelemetry(store,()=>base);
  const finish = (turn:string,runtime?:"assistant-api") => turns.observe({type:"session-finished",timestamp:new Date().toISOString(),
    sessionId:"s",payload:{sessionId:"s",status:"failed",exitCode:1,session:{id:"s",status:"failed",lastCompletedTurnId:turn,runtime} as RemoteSession}});
  finish("a"); finish("a"); finish("b");
  assert.equal(store.getRecentRequests().totalBuffered,2);
  setCallObserver(row=>store.record(row));
  try {
    for (let i=0;i<2;i++) await assert.rejects(streamAssistantResponse({
      baseUrl:"https://test.invalid",apiKey:"dummy",model:"m",instructions:"",messages:[],tools:[],
      signal:new AbortController().signal,onText:()=>{},
      fetch:async()=>new Response('data: {"type":"response.incomplete","response":{"usage":{"input_tokens":11,"output_tokens":2}}}\n\n')
    }));
    finish("c","assistant-api");
    const r = store.getRecentRequests();
    assert.equal(r.totalBuffered,4);
    assert.equal(r.items[0].errorCode,"response_incomplete");
    assert.equal(r.summary.inputTokens,22);
  } finally { setCallObserver(); }
});

test("facets 仅受时间约束，跨页去重并按名称排序", () => {
  const store = new LlmRequestTelemetryStore();
  const expired = store.record({...base,provider:"old"});
  expired.timestamp = new Date(0).toISOString();
  for (const model of ["z","a","a"]) store.record({...base,model});
  store.record({...base,provider:"alpha",providerName:"Alpha",model:"beta",status:"error"});
  const r = store.getRecentRequests({limit:1,sinceMs:1,provider:"alpha",model:"beta",status:"error",sourceType:"session"});
  assert.equal(r.items.length,1);
  assert.deepEqual(r.facets,{providers:[{id:"alpha",name:"Alpha"},{id:"codex",name:"Codex"}],
    modelsByProvider:{codex:["a","z"],alpha:["beta"]}});
});

test("复用旧轮次 ID 的前置失败入账且重复终态去重", () => {
  const store = new LlmRequestTelemetryStore();
  const turns = new LlmSessionTelemetry(store,()=>base);
  for (const finishedAt of ["first","second","second"]) {
    turns.observe({type:"session-finished",sessionId:"s",timestamp:new Date().toISOString(),
      payload:{sessionId:"s",status:"failed",exitCode:1,session:{id:"s",status:"failed",lastCompletedTurnId:"old",finishedAt} as RemoteSession}});
  }
  assert.equal(store.getRecentRequests().totalBuffered,2);
});

test("插话立即结算，换号分段计量，普通取消只结算一次", () => {
  const store = new LlmRequestTelemetryStore();
  const turns = new LlmSessionTelemetry(store,()=>base);
  let status = "running";
  let time = 1000;
  const output = (eventType:string,jsonPayload={}) => turns.observe({type:"session-output",sessionId:"s",
    timestamp:new Date(time+=100).toISOString(),payload:{sessionId:"s",eventType,jsonPayload,stream:"event",chunk:""}},
    () => ({id:"s",status} as RemoteSession));
  const usage = (inputTokens:number) => output("thread/tokenUsage/updated",{tokenUsage:{turnUsage:{inputTokens,outputTokens:2}}});
  output("turn/started"); usage(10);
  output("turn/completed",{turn:{id:"t1",status:"cancelled"}});
  assert.equal(store.getRecentRequests().items[0].errorCode,"steered");
  output("turn/started"); usage(20);
  output("account/failover",{fromAccountLabel:"A",toAccountLabel:"B"});
  output("turn/started"); usage(30);
  status = "cancelled";
  output("turn/completed",{turn:{id:"t2",status}});
  turns.observe({type:"session-finished",sessionId:"s",timestamp:new Date(time+200).toISOString(),
    payload:{sessionId:"s",status:"cancelled",exitCode:1,session:{id:"s",status,lastCompletedTurnId:"t2"} as RemoteSession}});
  const rows = store.getRecentRequests().items;
  assert.deepEqual(rows.map(r=>r.inputTokens),[30,20,10]);
  assert.deepEqual(rows.map(r=>r.status),["cancelled","error","cancelled"]);
  assert.equal(rows[1].totalDurationMs,200);
  assert.equal(rows[1].accountLabel,"A");
  assert.deepEqual(rows[0].failoverChain,["A","B"]);
});

test("首字超出总耗时清除关联计时，修订时也生效，等于总耗时合法",()=>{
  const store=new LlmRequestTelemetryStore();
  const invalid={...base,totalDurationMs:230,ttftMs:4770,generationMs:200,tokensPerSecond:100};
  const row=store.record(invalid);
  assert.deepEqual([row.ttftMs,row.generationMs,row.tokensPerSecond],[undefined,undefined,undefined]);
  store.revise(row,{...base,ttftMs:5000});
  assert.equal(row.ttftMs,5000);
  store.revise(row,invalid);
  assert.equal(store.getRecentRequests().summary.avgTtftMs,null);
});
