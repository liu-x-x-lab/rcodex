import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AntigravityTranscriptTailer } from "./antigravity-transcript-tailer.js";

function fixture(t: TestContext) {
  const home = mkdtempSync(".test-agy-");
  t.after(() => rmSync(home,{ recursive:true, force:true }));
  const id = "test_1234";
  const dir = join(home,"brain",id,".system_generated","logs");
  mkdirSync(dir,{recursive:true});
  return { home, id, file:join(dir,"transcript.jsonl"), tail:new AntigravityTranscriptTailer() };
}
const line = (step_index:number) => JSON.stringify({ type:"PLANNER_RESPONSE", step_index,
  created_at:new Date(1000+step_index).toISOString(), model:"gemini-4-neon-high", input_tokens:3,
  cache_read_tokens:7, output_tokens:1, content:"正文", thinking:"思考", prompt:"指令" });

test("增量只消费完整行，跳过坏行、非模型事件和重复步骤，截断后重置",async t => {
  const {home,id,file,tail} = fixture(t);
  writeFileSync(file, 'bad\n{"type":"USER_INPUT"}\n'+line(1)+"\n"+line(2));
  const steps = await tail.read(home,id);
  assert.deepEqual(steps,[{ index:1, timestamp:new Date(1001).toISOString(),model:"gemini-4-neon-high",
    inputTokens:10,cachedInputTokens:7,outputTokens:1,totalTokens:11 }]);
  appendFileSync(file,"\n"+line(2)+"\n"+line(3)+"\n");
  assert.deepEqual((await tail.read(home,id)).map(s=>s.index),[2,3]);
  assert.deepEqual(await tail.read(home,id),[]);
  writeFileSync(file,line(0)+"\n");
  assert.equal((await tail.read(home,id))[0].index,0);
});

test("超限跳过残行，只消费末尾完整步骤",async t => {
  const {home,id,file,tail} = fixture(t);
  writeFileSync(file,line(0)+"\n"+"x".repeat(2*1024*1024)+"\n"+line(1)+"\n");
  assert.deepEqual((await tail.read(home,id)).map(s=>s.index),[1]);
});

test("拒绝路径穿越、文件和目录链接",async t => {
  const {home,id,file,tail} = fixture(t);
  const target = join(process.cwd(),home,"actual");
  writeFileSync(target,line(0)+"\n");
  symlinkSync(target,file);
  assert.deepEqual(await tail.read(home,id),[]);
  rmSync(file);
  writeFileSync(file,line(1)+"\n");
  symlinkSync(id,join(home,"brain","alias_123"));
  assert.deepEqual(await tail.read(home,"alias_123"),[]);
  assert.deepEqual(await tail.read(home,"../brain/"+id),[]);
});
