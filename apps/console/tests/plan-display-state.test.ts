import assert from "node:assert/strict"
import test from "node:test"
import type { BotGroupLiveActivity, PlanSnapshot } from "../src/lib/gateway-api.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"
import {
  arePlanSnapshotsEqual,
  buildPlanSignature,
  filterPlanActivities,
  INITIAL_GROUP_PLAN_FOCUS_STATE,
  resolveGroupPlanFocusState,
  summarizePlanSnapshot,
} from "../src/lib/plan-display-state.ts"

function makePlan(
  steps: Array<{ step: string; status: "pending" | "inProgress" | "completed" }>,
  opts: Partial<PlanSnapshot> = {}
): PlanSnapshot {
  return {
    steps,
    updatedAt: opts.updatedAt ?? "2026-12-13T10:00:00.000Z",
    ...(opts.explanation !== undefined ? { explanation: opts.explanation } : {}),
    ...(opts.interrupted !== undefined ? { interrupted: opts.interrupted } : {}),
  }
}

function makeActivity(
  botId: string,
  botName: string,
  plan?: PlanSnapshot,
  status = "running"
): BotGroupLiveActivity {
  return {
    botId,
    botName,
    status,
    updatedAt: plan?.updatedAt ?? "2026-12-13T10:00:00.000Z",
    ...(plan ? { plan } : {}),
  }
}

test("summarizePlanSnapshot 精确计算完成度、焦点步骤与纯中文留档状态", () => {
  const running = summarizePlanSnapshot(
    makePlan([
      { step: "梳理接口契约", status: "completed" },
      { step: "实现前端托盘", status: "inProgress" },
      { step: "补充单测", status: "pending" },
    ])
  )
  assert.equal(running.doneCount, 1)
  assert.equal(running.totalCount, 3)
  assert.equal(running.percent, 33)
  assert.equal(running.allDone, false)
  assert.equal(running.focusSummary, "实现前端托盘")
  assert.equal(running.archiveLabel, "任务清单 · 未全部完成")

  const interrupted = summarizePlanSnapshot(
    makePlan(
      [
        { step: "梳理接口契约", status: "completed" },
        { step: "实现前端托盘", status: "inProgress" },
      ],
      { interrupted: true }
    )
  )
  assert.equal(interrupted.doneCount, 1)
  assert.equal(interrupted.totalCount, 2)
  assert.equal(interrupted.allDone, false)
  assert.equal(interrupted.archiveLabel, "任务清单 · 已中断")
  assert.equal(interrupted.archiveTone, "interrupted")

  const completed = summarizePlanSnapshot(
    makePlan([
      { step: "梳理接口契约", status: "completed" },
      { step: "实现前端托盘", status: "completed" },
    ])
  )
  assert.equal(completed.doneCount, 2)
  assert.equal(completed.totalCount, 2)
  assert.equal(completed.percent, 100)
  assert.equal(completed.allDone, true)
  assert.equal(completed.focusSummary, "已全部完成")
  assert.equal(completed.archiveLabel, "任务清单 · 已完成")
})

test("arePlanSnapshotsEqual 与 buildPlanSignature 能准确感知步骤与中断态变更", () => {
  const base = makePlan(
    [
      { step: "步骤 A", status: "completed" },
      { step: "步骤 B", status: "inProgress" },
    ],
    { updatedAt: "2026-12-13T10:00:00.000Z" }
  )
  const same = makePlan(
    [
      { step: "步骤 A", status: "completed" },
      { step: "步骤 B", status: "inProgress" },
    ],
    { updatedAt: "2026-12-13T10:00:00.000Z" }
  )
  const interrupted = makePlan(
    [
      { step: "步骤 A", status: "completed" },
      { step: "步骤 B", status: "inProgress" },
    ],
    { updatedAt: "2026-12-13T10:00:00.000Z", interrupted: true }
  )
  const advanced = makePlan(
    [
      { step: "步骤 A", status: "completed" },
      { step: "步骤 B", status: "completed" },
    ],
    { updatedAt: "2026-12-13T10:00:05.000Z" }
  )

  assert.equal(arePlanSnapshotsEqual(base, same), true)
  assert.equal(arePlanSnapshotsEqual(base, interrupted), false)
  assert.equal(arePlanSnapshotsEqual(base, advanced), false)
  assert.notEqual(buildPlanSignature(base), buildPlanSignature(interrupted))
  assert.notEqual(buildPlanSignature(base), buildPlanSignature(advanced))
})

test("协作群多成员焦点锁定：忽略无 Plan 成员，展开态锁定焦点不因其他成员刷新而跳动", () => {
  const noPlanAct = makeActivity("ops", "运维")
  const emptyPlanAct = makeActivity("qa", "测试", makePlan([]))
  const pmAct = makeActivity(
    "pm",
    "产品经理",
    makePlan([{ step: "整理需求", status: "inProgress" }], {
      updatedAt: "2026-12-13T10:00:01.000Z",
    })
  )
  const devAct = makeActivity(
    "dev",
    "前端",
    makePlan([{ step: "写组件", status: "inProgress" }], {
      updatedAt: "2026-12-13T10:00:03.000Z",
    })
  )

  // 无 Plan 或空步骤成员不进入胶囊条
  assert.equal(filterPlanActivities([noPlanAct, emptyPlanAct]).length, 0)
  let state = resolveGroupPlanFocusState(INITIAL_GROUP_PLAN_FOCUS_STATE, {
    type: "sync",
    activities: [noPlanAct, emptyPlanAct],
    hasWaitingApproval: false,
  })
  assert.equal(state.expanded, false)
  assert.equal(state.focusedBotId, null)

  // 出现多成员带 Plan 时默认聚焦最新更新的成员（dev），保持折叠
  state = resolveGroupPlanFocusState(state, {
    type: "sync",
    activities: [noPlanAct, pmAct, devAct],
    hasWaitingApproval: false,
  })
  assert.equal(state.expanded, false)
  assert.equal(state.focusMode, "auto")
  assert.equal(state.focusedBotId, "dev")

  // 折叠态点击产品经理胶囊 -> 锁定聚焦 pm 并展开
  state = resolveGroupPlanFocusState(state, {
    type: "select_bot",
    botId: "pm",
    activities: [noPlanAct, pmAct, devAct],
  })
  assert.equal(state.expanded, true)
  assert.equal(state.focusMode, "locked")
  assert.equal(state.focusedBotId, "pm")

  // 此时 dev 推送更新（时间更新），锁定焦点 pm 纹丝不动
  const devUpdated = makeActivity(
    "dev",
    "前端",
    makePlan(
      [
        { step: "写组件", status: "completed" },
        { step: "跑单测", status: "inProgress" },
      ],
      { updatedAt: "2026-12-13T10:00:10.000Z" }
    )
  )
  state = resolveGroupPlanFocusState(state, {
    type: "sync",
    activities: [pmAct, devUpdated],
    hasWaitingApproval: false,
  })
  assert.equal(state.expanded, true)
  assert.equal(state.focusedBotId, "pm")

  // 再次点击当前已聚焦的 pm 胶囊 -> 收起回到折叠态
  state = resolveGroupPlanFocusState(state, {
    type: "select_bot",
    botId: "pm",
    activities: [pmAct, devUpdated],
  })
  assert.equal(state.expanded, false)
})

test("协作群聚焦成员离场平滑回退、待审批自动折叠让位与切群重置", () => {
  const pmAct = makeActivity(
    "pm",
    "产品经理",
    makePlan([{ step: "整理需求", status: "inProgress" }], {
      updatedAt: "2026-12-13T10:00:01.000Z",
    })
  )
  const devAct = makeActivity(
    "dev",
    "前端",
    makePlan([{ step: "写组件", status: "inProgress" }], {
      updatedAt: "2026-12-13T10:00:05.000Z",
    })
  )

  // 展开阅读 pm
  let state = resolveGroupPlanFocusState(INITIAL_GROUP_PLAN_FOCUS_STATE, {
    type: "select_bot",
    botId: "pm",
    activities: [pmAct, devAct],
  })
  assert.equal(state.expanded, true)
  assert.equal(state.focusedBotId, "pm")

  // 待审批出现 -> 自动收起让位
  state = resolveGroupPlanFocusState(state, {
    type: "sync",
    activities: [pmAct, devAct],
    hasWaitingApproval: true,
  })
  assert.equal(state.expanded, false)
  assert.equal(state.yieldedForApproval, true)

  // 审批持续期间用户仍可手动点开临时查阅，后续 sync 不会反复强制收起
  state = resolveGroupPlanFocusState(state, {
    type: "toggle_expand",
    activities: [pmAct, devAct],
  })
  assert.equal(state.expanded, true)
  state = resolveGroupPlanFocusState(state, {
    type: "sync",
    activities: [pmAct, devAct],
    hasWaitingApproval: true,
  })
  assert.equal(state.expanded, true)

  // 审批结束：若之前是收起让位，则保持折叠不自动弹开
  const collapsedDuringApproval = resolveGroupPlanFocusState(
    { expanded: true, focusMode: "reading", focusedBotId: "pm", yieldedForApproval: false },
    { type: "sync", activities: [pmAct, devAct], hasWaitingApproval: true }
  )
  const afterApproval = resolveGroupPlanFocusState(collapsedDuringApproval, {
    type: "sync",
    activities: [pmAct, devAct],
    hasWaitingApproval: false,
  })
  assert.equal(afterApproval.expanded, false)
  assert.equal(afterApproval.yieldedForApproval, false)

  // pm 本轮结束离场，仍有 dev -> 平滑切换至 dev 继续阅读
  state = resolveGroupPlanFocusState(state, {
    type: "sync",
    activities: [devAct],
    hasWaitingApproval: false,
  })
  assert.equal(state.expanded, true)
  assert.equal(state.focusMode, "reading")
  assert.equal(state.focusedBotId, "dev")

  // dev 也结束离场 -> 归零隐藏
  state = resolveGroupPlanFocusState(state, {
    type: "sync",
    activities: [],
    hasWaitingApproval: false,
  })
  assert.deepEqual(state, INITIAL_GROUP_PLAN_FOCUS_STATE)

  // 切群重置
  const dirtyState = {
    expanded: true,
    focusMode: "locked" as const,
    focusedBotId: "dev",
    yieldedForApproval: true,
  }
  assert.deepEqual(
    resolveGroupPlanFocusState(dirtyState, { type: "reset" }),
    INITIAL_GROUP_PLAN_FOCUS_STATE
  )
})

test("任务清单相关 UI 文案全部覆盖英文翻译", () => {
  const keys = [
    "任务清单",
    "任务清单 · 已完成",
    "任务清单 · 已中断",
    "任务清单 · 未全部完成",
    "已全部完成",
    "成员任务清单",
    "执行细节",
    "展开任务清单",
    "收起任务清单",
  ]
  for (const zh of keys) {
    const en = translateConsoleText(zh, "en")
    assert.notEqual(en, zh)
    assert.equal(/[\u4e00-\u9fff]/.test(en), false)
  }
})
