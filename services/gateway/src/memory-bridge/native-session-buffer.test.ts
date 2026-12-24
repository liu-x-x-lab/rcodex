import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeSessionBuffer } from "./native-session-buffer.js";

test("原生模式八轮聚批、冷却、硬上限、二十次及跨日轮转", async t => {
  let now = Date.UTC(2026, 11, 21);
  const ids: string[] = [];
  const counts: number[] = [];
  const buffer = new NativeSessionBuffer(async (id, messages) => {
    ids.push(id);
    counts.push(messages.length);
    assert.ok(messages.reduce((n,m) => n + m.content.length,0) <= 12000);
  }, () => assert.fail(), () => now);
  t.after(() => buffer.clear());
  const add = (size = 100) => buffer.enqueue("id","thread","rev", [
    {role:"user",content:"a".repeat(size)}, {role:"assistant",content:"b".repeat(size)},
  ]);
  for (let i=0;i<7;i++) add();
  assert.equal(ids.length,0);
  add();
  await buffer.flush();
  assert.deepEqual(counts,[16]);
  add(8000);
  await buffer.flush();
  assert.equal(ids.length,1);
  assert.equal(buffer.status.commitCooldownSec,300);
  for(let i=1;i<=20;i++){
    now+=300000;
    if(i>1) add(3000);
    await buffer.flush();
  }
  assert.equal(ids.length,21);
  assert.equal(ids[0],ids[19]);
  assert.notEqual(ids[19],ids[20]);
  now+=86400000;
  add();
  await buffer.flush("thread");
  assert.notEqual(ids[20],ids[21]);
});

test("原生模式静默五分钟仅提交增量", async t => {
  t.mock.timers.enable({apis:["Date","setTimeout"]});
  const calls:string[]=[];
  const buffer=new NativeSessionBuffer(async (_,messages)=>{calls.push(messages[0].content)},()=>assert.fail());
  buffer.enqueue("id","thread","rev",[{role:"user",content:"一次独立的测试"}]);
  t.mock.timers.tick(299999);
  assert.equal(calls.length,0);
  t.mock.timers.tick(1);
  assert.deepEqual(calls,["一次独立的测试"]);
  await buffer.flush();
  buffer.clear();
});
