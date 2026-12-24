import test from "node:test";
import assert from "node:assert/strict";
import { BotGroupActionArbiter, type ArbitrationContext, type WaveArbitrationSnapshot } from "./botgroup/botgroup-action-arbiter.js";

const arb = new BotGroupActionArbiter();
for (const source of ["mcp_tool","text_block","action_repair","auto_infer"] as const) {
  test("T4 并行普通轮和无实际证据的汇总不得下发 " + source, () => {
    const branch = { botId:"dev", intentId:"i", status:"completed" as const, resultSeq:97 };
    const wave: WaveArbitrationSnapshot = { taskId:"g:1", waveKey:"g:1:w:1", revision:2, fanInEnabled:true,
      participantBotIds:["lead","dev"], otherActiveBranchBotIds:[], synthesizerBotId:"lead", pendingSuggestionIds:["s"],
      isExplicitSynthesisTurn:false, alreadyDispatchedTargets:new Set(), branchOutcomes:new Map([
        ["dev",branch],["lead",{botId:"lead",intentId:"j",status:"passed"}]]) };
    const ctx: ArbitrationContext = { taskId:"g:1", origin:"human", senderBotId:"lead", wave,
      availableMemberIds:new Set(["dev","lead","qa"]), currentHop:1,maxHops:4,remainingHops:3,
      autonomousEnabled:true,turnInterrupted:false,senderConsumedThroughSeq:100 };
    const c = { source, action:"delegate" as const, handoffs:[{botId:"qa",task:"验收"}] };
    assert.equal(arb.arbitrate(c,ctx).deferredHandoffSuggestions.length,1);
    wave.isExplicitSynthesisTurn = true;
    ctx.synthesis = { taskId:"g:1",waveKey:wave.waveKey,revision:2,turnId:"turn",senderBotId:"lead",
      included:[],handledSuggestionIds:["s"],consumedThroughSeq:100 };
    assert.equal(arb.arbitrate(c,ctx).effectiveAction,"reply");
    ctx.synthesis.included = [branch];
    ctx.synthesis.consumedThroughSeq = 1;
    assert.equal(arb.arbitrate(c,ctx).effectiveAction,"delegate");
    assert.equal(arb.evaluateFanInCoverage(wave,ctx.synthesis).next,"synthesize");
    ctx.synthesis.completedAtSeq = 98;
    assert.equal(arb.evaluateFanInCoverage(wave,ctx.synthesis).next,"settled");
    for (const patch of [{origin:"schedule" as const},{turnInterrupted:true},{remainingHops:0},{autonomousEnabled:false}])
      assert.equal(arb.arbitrate(c,{...ctx,...patch}).effectiveAction,"reply");
    wave.revision++;
    assert.equal(arb.arbitrate(c,ctx).effectiveAction,"reply");
  });
}

import { readContinuous,batchKey,type BotGroupDeliveryItem } from "./botgroup/botgroup-delivery.js";
test("T2 连续游标封顶 96，遇缺口停止；T3 缺身份不合批",async()=>{
  for(const n of [24,25,49,96,97]){
    let pages=0;
    const rows=await readContinuous(0,async after=>{
      pages++;
      return {latestSeq:n,messages:Array.from({length:Math.min(24,n-after)},(_,k)=>({seq:after+k+1})) as any};
    });
    assert.equal(rows.length,Math.min(96,n));
    assert.ok(pages<=4);
  }
  assert.equal((await readContinuous(0,async()=>({latestSeq:97,messages:[{seq:1},{seq:3}] as any}))).length,1);
  const item={groupId:"g",generation:1,targetBotId:"a"} as BotGroupDeliveryItem;
  assert.equal(batchKey(item),undefined);
  item.scope={taskId:"g:1",origin:"human",waveKey:"g:1:w:1",intents:{}};
  assert.notEqual(batchKey(item),batchKey({...item,scope:{...item.scope,replyToAskSeq:2}}));
});

import {
  computeAllowedDelegateTargetBotIds,
  getDelegateTargetBlockReason,
} from "./botgroup/botgroup-action-arbiter.js";

test("显式汇总轮放行上一波参与者，非汇总并行分支禁互派，recoveryOnly/planOnly/去重/跳数/Partial Drop 全矩阵", () => {
  const buffaloOutcome = { botId: "buffalo", intentId: "i1", status: "completed" as const, resultSeq: 101 };
  const leadOutcome = { botId: "lead", intentId: "i2", status: "completed" as const, resultSeq: 102 };
  const baseWave: WaveArbitrationSnapshot = {
    taskId: "g:1399",
    waveKey: "g:1399:w:6",
    revision: 2,
    fanInEnabled: true,
    pendingSuggestionIds: [],
    participantBotIds: ["buffalo", "lead"],
    otherActiveBranchBotIds: [],
    synthesizerBotId: "horse",
    isExplicitSynthesisTurn: true,
    alreadyDispatchedTargets: new Set(),
    branchOutcomes: new Map([
      ["buffalo", buffaloOutcome],
      ["lead", leadOutcome],
    ]),
  };
  const baseCtx: ArbitrationContext = {
    taskId: "g:1399",
    origin: "human",
    autonomousEnabled: true,
    senderBotId: "horse",
    availableMemberIds: new Set(["buffalo", "lead", "horse", "qa"]),
    currentHop: 3,
    maxHops: 8,
    remainingHops: 5,
    turnInterrupted: false,
    senderConsumedThroughSeq: 105,
    wave: baseWave,
    synthesis: {
      taskId: "g:1399",
      waveKey: "g:1399:w:6",
      revision: 2,
      turnId: "t-syn",
      senderBotId: "horse",
      consumedThroughSeq: 105,
      included: [buffaloOutcome, leadOutcome],
      handledSuggestionIds: [],
    },
  };

  // 共享白名单函数：显式汇总轮包含上一波参与者，不包含自身
  const allowedInSynthesis = computeAllowedDelegateTargetBotIds({
    senderBotId: "horse",
    availableMemberIds: baseCtx.availableMemberIds,
    origin: "human",
    wave: baseWave,
  });
  assert.deepEqual([...allowedInSynthesis].sort(), ["buffalo", "lead", "qa"]);

  // 显式汇总轮回传水牛 Round 2 放行
  const approved = arb.arbitrate(
    { source: "mcp_tool", action: "delegate", handoffs: [{ botId: "buffalo", task: "Round 2 复审" }] },
    baseCtx,
  );
  assert.equal(approved.effectiveAction, "delegate");
  assert.deepEqual(approved.approvedHandoffs, [{ botId: "buffalo", task: "Round 2 复审" }]);
  assert.deepEqual(approved.audit.droppedTargets, []);

  // Partial Drop：合法目标获批 + 自身与重复目标记录到 droppedTargets
  const partial = arb.arbitrate(
    {
      source: "mcp_tool",
      action: "delegate",
      handoffs: [
        { botId: "buffalo", task: "Round 2 复审" },
        { botId: "horse", task: "不能自派" },
        { botId: "buffalo", task: "重复目标" },
      ],
    },
    baseCtx,
  );
  assert.equal(partial.effectiveAction, "delegate");
  assert.deepEqual(partial.approvedHandoffs.map((h) => h.botId), ["buffalo"]);
  assert.deepEqual(partial.audit.droppedTargets, [
    { botId: "horse", reason: "self_target" },
    { botId: "buffalo", reason: "duplicate_target" },
  ]);

  // 非显式汇总轮仍禁止向同波参与者互派
  const parallelCtx: ArbitrationContext = {
    ...baseCtx,
    senderBotId: "buffalo",
    wave: { ...baseWave, isExplicitSynthesisTurn: false },
  };
  assert.equal(
    getDelegateTargetBlockReason("lead", "互派", {
      senderBotId: "buffalo",
      availableMemberIds: baseCtx.availableMemberIds,
      wave: parallelCtx.wave,
    }),
    "parallel_branch_active",
  );
  const parallelDeny = arb.arbitrate(
    { source: "mcp_tool", action: "delegate", handoffs: [{ botId: "lead", task: "互派" }] },
    parallelCtx,
  );
  assert.equal(parallelDeny.effectiveAction, "reply");
  assert.equal(parallelDeny.audit.downgradedReason, "parallel_branch_active");
  assert.deepEqual(parallelDeny.audit.droppedTargets, [{ botId: "lead", reason: "parallel_branch_active" }]);

  // recoveryOnly 禁止再次派单
  const recoveryDeny = arb.arbitrate(
    { source: "mcp_tool", action: "delegate", handoffs: [{ botId: "buffalo", task: "不应派单" }] },
    { ...baseCtx, recoveryOnly: true },
  );
  assert.equal(recoveryDeny.effectiveAction, "reply");
  assert.equal(recoveryDeny.audit.downgradedReason, "recovery_only");
  assert.deepEqual(recoveryDeny.audit.droppedTargets, [{ botId: "buffalo", reason: "recovery_only" }]);

  // planOnly 禁止派单
  const planDeny = arb.arbitrate(
    { source: "mcp_tool", action: "delegate", handoffs: [{ botId: "buffalo", task: "不应派单" }] },
    { ...baseCtx, planOnly: true },
  );
  assert.equal(planDeny.effectiveAction, "reply");
  assert.equal(planDeny.audit.downgradedReason, "plan_only");

  // alreadyDispatchedTargets 防同轮重入
  const dupWaveDeny = arb.arbitrate(
    { source: "mcp_tool", action: "delegate", handoffs: [{ botId: "buffalo", task: "重入" }] },
    { ...baseCtx, wave: { ...baseWave, alreadyDispatchedTargets: new Set(["buffalo"]) } },
  );
  assert.equal(dupWaveDeny.effectiveAction, "reply");
  assert.equal(dupWaveDeny.audit.downgradedReason, "duplicate_wave_target");
  assert.deepEqual(dupWaveDeny.audit.droppedTargets, [{ botId: "buffalo", reason: "duplicate_wave_target" }]);

  // deploy_verify 仅放行白名单目标
  const verifyDeny = arb.arbitrate(
    { source: "mcp_tool", action: "delegate", handoffs: [{ botId: "buffalo", task: "验证" }] },
    { ...baseCtx, origin: "deploy_verify", allowedVerifyTargets: new Set(["qa"]) },
  );
  assert.equal(verifyDeny.effectiveAction, "reply");
  assert.equal(verifyDeny.audit.downgradedReason, "scheduled_or_verify");

  // 跳数耗尽记录 hop_limit 与 droppedTargets
  const hopDeny = arb.arbitrate(
    { source: "mcp_tool", action: "delegate", handoffs: [{ botId: "buffalo", task: "超限" }] },
    { ...baseCtx, remainingHops: 0 },
  );
  assert.equal(hopDeny.effectiveAction, "reply");
  assert.equal(hopDeny.audit.downgradedReason, "hop_limit");
  assert.deepEqual(hopDeny.audit.droppedTargets, [{ botId: "buffalo", reason: "hop_limit" }]);

  // synthesis.waveKey 不一致返回 stale_wave
  const staleWaveDeny = arb.arbitrate(
    { source: "mcp_tool", action: "delegate", handoffs: [{ botId: "buffalo", task: "旧波次" }] },
    { ...baseCtx, synthesis: { ...baseCtx.synthesis!, waveKey: "g:1399:w:5" } },
  );
  assert.equal(staleWaveDeny.effectiveAction, "reply");
  assert.equal(staleWaveDeny.audit.downgradedReason, "stale_wave");
});
