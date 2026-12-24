import { test } from "node:test";
import assert from "node:assert/strict";
import { compactBranch, prepareSynthesis } from "./botgroup/botgroup-synthesis.js";
import type { BotGroupMessage } from "./botgroup/botgroup-types.js";
import type { PersistedWaveRecord } from "./botgroup/botgroup-task-ledger.js";

const wave: PersistedWaveRecord = {
  waveKey:"g:1:w:1", revision:2, participantBotIds:["a","b"], synthesisState:"running",
  deferredAskUserBotIds:[], suggestions:[], dispatchedTargets:[],
  branchResults:{
    a:{ botId:"a", resultSeq:3, status:"completed", intentId:"i1" },
    b:{ botId:"b", resultSeq:4, status:"completed", intentId:"i2" },
  },
};
function msg(seq:number, content:string):BotGroupMessage {
  return {seq, content, id:String(seq), groupId:"g", kind:"chat", mentions:[], createdAt:"", senderName:"test",
    senderType:seq<3?"user":"bot", senderBotId:seq===3?"a":"b", meta:{taskId:"g:1",waveKey:wave.waveKey}};
}
for (const size of [2787,14345,28000]) test("汇总保留需求、纠正和完整分支引用 "+size, async () => {
  const pad = "甲".repeat(Math.floor(size/4));
  const text = pad+" 风险：尚未部署 file:///tmp/test.md abc12345 src/entry.ts "+pad+"尾部结论";
  const result = await prepareSynthesis("g:1",wave,[1,2],[msg(1,"原始需求"),msg(3,text)],async missing=>{
    assert.deepEqual(missing,[2,4]);
    return new Map([[2,msg(2,"更正需求")],[4,msg(4,text)]]);
  });
  const context = result.render(16000);
  assert.ok(context.length<=16000);
  assert.equal(result.included.length,2);
  for (const part of ["原始需求","更正需求","#3","#4","风险","file:///tmp/test.md","abc12345","src/entry.ts","尾部结论"])
    assert.ok(context.includes(part),part);
  assert.equal(context.includes(text),size<16000);
  if (size===28000) {
    const stored=compactBranch(text,12288);
    assert.ok(Buffer.byteLength(stored)<=12288);
    assert.match(stored,/尾部结论/);
  }
});

test("完成分支精准补查后缺失或归属不符，不能伪造证据",async()=>{
  for (const result of [new Map(),new Map([[4,msg(3,"错误成员")]])]) {
    await assert.rejects(prepareSynthesis("g:1",wave,[],[msg(3,"完整")],async seqs=>{
      assert.deepEqual(seqs,[4]);
      return result;
    }),/synthesis_branch_missing/);
  }
});
