import assert from "node:assert/strict";
import test from "node:test";
import { LlmRequestTelemetryStore } from "./llm-request-telemetry-store.js";

test("回填时间标准化后先排序再分页，同时间保留写入逆序", () => {
  const store = new LlmRequestTelemetryStore();
  const add = (timestamp:string) => store.record({timestamp, provider:"codex",providerName:"Codex",model:"m",
    sourceType:"session",operation:"turn_step",sourceLabel:"会话",runtimeEngine:"codex",pricingMode:"subscription",
    streaming:true,status:"ok",totalDurationMs:1});
  const a = add("2026-10-01T02:00:00Z");
  const b = add("2026-10-01T10:00:00+08:00");
  add("2026-10-01T01:00:00Z");
  assert.deepEqual(store.getRecentRequests({limit:2}).items.map(r=>r.id),[b.id,a.id]);
  assert.equal(b.timestamp,"2026-10-01T02:00:00.000Z");
  const now = Date.now();
  assert.ok(Date.parse(add("2020").timestamp) >= now);
});
