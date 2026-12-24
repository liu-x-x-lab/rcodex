import test from "node:test";
import assert from "node:assert/strict";
import {
  collectTurnSpeeds,
  sessionConversationEntries,
  filterSessionConversationEntries,
} from "./console-assets/console-session-stages.js";

test("发起工具独立呈现，后续流水和第二次发起不能并入其位置", () => {
  const user = { kind: "user", id: "u", turnId: "parent" };
  const before = { kind: "tool-call", id: "read", turnId: "parent", timestamp: "2026-11-02T10:00:00Z" };
  const launch = { kind: "tool-call", id: "launch", turnId: "parent", callId: "native", agentLaunch: true, text: "检查登录", timestamp: "2026-11-02T10:00:01Z" };
  const after = { kind: "tool-call", id: "after", turnId: "parent", timestamp: "2026-11-02T10:00:02Z" };
  const second = { ...launch, id: "launch-2", callId: "native-2" };
  const answer = { kind: "assistant", id: "answer", turnId: "parent", assistantPhase: "final_answer" };
  const initial = sessionConversationEntries([user, before, launch]);
  assert.deepEqual(initial.map((entry) => entry.id), ["u", "stage-read", "launch"]);
  const entries = sessionConversationEntries([user, before, launch, after, second, answer], { turnFileCounts: { parent: 2 } });
  assert.deepEqual(entries.map((entry) => entry.id), ["u", "stage-read", "launch", "stage-after", "launch-2", "answer"]);
  assert.equal(entries[2], launch);
  assert.equal(entries[1].elapsedMs, 1000);
  assert.deepEqual(entries[3].events, [after]);
  assert.equal(entries.at(-1).turnFileCount, 2);
  assert.deepEqual(filterSessionConversationEntries(entries, { filter: "tool-call", search: "检查登录" }), [launch, second]);
  const completed = { ...launch, text: "完成", status: "completed" };
  assert.deepEqual(sessionConversationEntries([user, before, completed, after]).map((entry) => entry.id), ["u", "stage-read", "launch", "stage-after"]);
});

test("后台命令晚到回执按父轮次与原生ID拆行，普通Bash仍折叠", () => {
  const user = { kind: "user", id: "u", turnId: "parent" };
  const normal = { kind: "event", id: "normal", label: "Bash", callId: "normal", turnId: "parent" };
  const bash = { ...normal, id: "background", callId: "native-bash" };
  const after = { ...normal, id: "later", callId: "later" };
  const agent = { id: "task", parentTurnId: "parent", originToolCallId: "native-bash" };
  assert.deepEqual(sessionConversationEntries([user, normal, bash]).map((view) => view.id), ["u", "stage-normal"]);
  const entries = sessionConversationEntries([user, normal, bash, after], { agents: [agent] });
  assert.deepEqual(entries.map((view) => view.id), ["u", "stage-normal", "background", "stage-later"]);
  assert.equal(entries[2].agentLaunch, true);
  assert.equal(bash.agentLaunch, undefined);
  const completed = sessionConversationEntries([user, normal, { ...bash, status: "completed" }, after], { agents: [agent] });
  assert.equal(completed[2].id, "background");
  assert.equal(completed[2].status, "completed");
  for (const invalid of [{ ...agent, parentTurnId: "other" }, { ...agent, originToolCallId: "display-hash" }, { id: "task", parentTurnId: "parent" }]) {
    assert.deepEqual(sessionConversationEntries([user, normal, bash], { agents: [invalid] }).map((view) => view.id), ["u", "stage-normal"]);
  }
});

test("缺少原生调用或父轮次的工具不伪造独立发起位置", () => {
  for (const partial of [{ callId: "call" }, { turnId: "turn" }, {}]) {
    const tool = { kind: "tool-call", id: "tool", agentLaunch: true, ...partial };
    const entries = sessionConversationEntries([{ kind: "user", id: "u" }, tool]);
    assert.equal(entries[1].kind, "stage");
    assert.deepEqual(entries[1].events, [tool]);
  }
});

test("本轮文件数只附着到对应的最终回答，未知轮次不猜测", () => {
  const views = [
    { kind: "user", id: "user-1", turnId: "turn-1" },
    { kind: "assistant", id: "answer-1", turnId: "turn-1", assistantPhase: "final_answer" },
    { kind: "user", id: "user-2", turnId: "turn-2" },
    { kind: "assistant", id: "answer-2", turnId: "turn-2", assistantPhase: "final_answer" },
    { kind: "user", id: "user-3", turnId: "old-turn" },
    { kind: "assistant", id: "answer-3", turnId: "old-turn", assistantPhase: "final_answer" },
  ];
  const entries = sessionConversationEntries(views, {
    turnFileCounts: { "turn-1": 2, "turn-2": 0 },
  });
  assert.equal(entries.find((view) => view.id === "answer-1")?.turnFileCount, 2);
  assert.equal(entries.find((view) => view.id === "answer-2")?.turnFileCount, 0);
  assert.equal(entries.find((view) => view.id === "answer-3")?.turnFileCount, undefined);
});

test("逐轮文件摘要只附着到对应的最终回答并优先于数量回退", () => {
  const views = [
    { kind: "user", id: "user-1", turnId: "turn-1" },
    { kind: "assistant", id: "answer-1", turnId: "turn-1", assistantPhase: "final_answer" },
    { kind: "user", id: "user-2", turnId: "turn-2" },
    { kind: "assistant", id: "answer-2", turnId: "turn-2", assistantPhase: "final_answer" },
  ];
  const turnFileChanges = {
    "turn-1": {
      totalCount: 11,
      truncated: false,
      files: Array.from({ length: 11 }, (_, index) => ({
        path: `src/file-${index}.ts`,
        status: "modified",
        insertions: index + 1,
        deletions: index,
        updatedAt: "2026-09-28T00:00:00.000Z",
      })),
    },
  };
  const entries = sessionConversationEntries(views, {
    turnFileCounts: { "turn-1": 11, "turn-2": 2 },
    turnFileChanges,
  });

  assert.equal(entries.find((view) => view.id === "answer-1")?.turnFileChanges, turnFileChanges["turn-1"]);
  assert.equal(entries.find((view) => view.id === "answer-1")?.turnFileCount, undefined);
  assert.equal(entries.find((view) => view.id === "answer-2")?.turnFileCount, 2);
  assert.equal(entries.find((view) => view.id === "answer-2")?.turnFileChanges, undefined);
});

test("collectTurnSpeeds 提取每轮精确速度并仅在回复结束且非流式时附着", () => {
  const speeds = collectTurnSpeeds([
    {
      message: {
        type: "session-output",
        payload: {
          eventType: "thread/tokenUsage/updated",
          jsonPayload: {
            turnId: "turn-1",
            tokenUsage: {
              turnSpeed: { tokensPerSecond: 74.2, outputTokens: 224, generationMs: 3020, ttftMs: 410 },
            },
          },
        },
      },
    },
    {
      message: {
        type: "session-output",
        payload: {
          eventType: "thread/tokenUsage/updated",
          jsonPayload: {
            turnId: "turn-streaming",
            tokenUsage: {
              turnSpeed: { tokensPerSecond: 50.0, outputTokens: 50, generationMs: 1000 },
            },
          },
        },
      },
    },
  ]);

  assert.deepEqual(speeds["turn-1"], {
    tokensPerSecond: 74.2,
    outputTokens: 224,
    generationMs: 3020,
    ttftMs: 410,
  });

  const finishedEntries = sessionConversationEntries([
    { kind: "user", id: "u-1", turnId: "turn-1" },
    { kind: "assistant", id: "a-1", turnId: "turn-1", assistantPhase: "final_answer", streaming: false },
  ], { turnSpeeds: speeds });
  assert.equal(finishedEntries.find((v) => v.id === "a-1")?.turnSpeed?.tokensPerSecond, 74.2);

  const streamingEntries = sessionConversationEntries([
    { kind: "user", id: "u-2", turnId: "turn-streaming" },
    { kind: "assistant", id: "a-2", turnId: "turn-streaming", assistantPhase: "final_answer", streaming: true },
  ], { turnSpeeds: speeds });
  assert.equal(streamingEntries.find((v) => v.id === "a-2")?.turnSpeed, undefined);
});

test("执行计划卡片独立呈现且不随工具调用阶段折叠", () => {
  const user = { kind: "user", id: "u-1", turnId: "turn-1" };
  const tool = { kind: "event", id: "tool-1", turnId: "turn-1", label: "读取", text: "Read file" };
  const plan = {
    kind: "plan",
    id: "plan-turn-1",
    turnId: "turn-1",
    label: "执行计划",
    steps: [
      { step: "分析事件流", status: "completed" },
      { step: "渲染计划卡片", status: "inProgress" },
    ],
    completedCount: 1,
    totalCount: 2,
    isCompleted: false,
  };
  const answer = { kind: "assistant", id: "a-1", turnId: "turn-1", assistantPhase: "final_answer" };
  const entries = sessionConversationEntries([user, tool, plan, answer]);
  assert.deepEqual(entries.map((entry) => entry.id), ["u-1", "stage-tool-1", "plan-turn-1", "a-1"]);
  assert.equal(entries[2], plan);
});

test("顶部计划栏展示进行中计划时，流水中隐藏同 ID 计划卡片；完成后自动回到流水中", () => {
  const user1 = { kind: "user", id: "u-1", turnId: "turn-1" };
  const historyPlan = {
    kind: "plan",
    id: "plan-turn-1",
    turnId: "turn-1",
    label: "执行计划",
    steps: [{ step: "历史步骤", status: "inProgress" }],
    completedCount: 0,
    totalCount: 1,
    isCompleted: false,
  };
  const user2 = { kind: "user", id: "u-2", turnId: "turn-2" };
  const activePlan = {
    kind: "plan",
    id: "plan-turn-2",
    turnId: "turn-2",
    label: "执行计划",
    steps: [
      { step: "修改代码", status: "completed" },
      { step: "验证构建", status: "inProgress" },
    ],
    completedCount: 1,
    totalCount: 2,
    isCompleted: false,
  };

  // 进行中：顶部展示 plan-turn-2，则流水中仅保留历史 plan-turn-1，隐藏重复的 plan-turn-2。
  const runningEntries = sessionConversationEntries(
    [user1, historyPlan, user2, activePlan],
    { sessionStatus: "running", activeFloatingPlanId: "plan-turn-2" },
  );
  assert.deepEqual(
    runningEntries.map((entry) => entry.id),
    ["u-1", "plan-turn-1", "u-2"],
  );

  // 计划完成后：即使仍传入 activeFloatingPlanId，已完成计划也在流水中显现。
  const completedPlan = {
    ...activePlan,
    steps: [
      { step: "修改代码", status: "completed" },
      { step: "验证构建", status: "completed" },
    ],
    completedCount: 2,
    isCompleted: true,
  };
  const completedEntries = sessionConversationEntries(
    [user1, historyPlan, user2, completedPlan],
    { sessionStatus: "running", activeFloatingPlanId: "plan-turn-2" },
  );
  assert.deepEqual(
    completedEntries.map((entry) => entry.id),
    ["u-1", "plan-turn-1", "u-2", "plan-turn-2"],
  );

  // 会话终态顶栏收起（activeFloatingPlanId 为空）：即便最后一步未标记完成，也回到流水中显示。
  const terminalEntries = sessionConversationEntries(
    [user1, historyPlan, user2, activePlan],
    { sessionStatus: "completed", activeFloatingPlanId: "" },
  );
  assert.deepEqual(
    terminalEntries.map((entry) => entry.id),
    ["u-1", "plan-turn-1", "u-2", "plan-turn-2"],
  );
});
